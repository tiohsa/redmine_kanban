import { describe, expect, it } from 'vitest';
import type { Issue } from '../../model/board/types';
import { getMetrics } from '../board/metrics';
import {
  computeTimetableCanvasGeometry,
  hitTestTimetableCanvas,
  LEFT_PANE_WIDTH,
  type TimetableHitSnapshot,
} from './timetableCanvasLayout';
import {
  advanceTimetablePointer,
  cancelTimetablePointer,
  createTimetablePointerState,
  finishTimetablePointer,
  startTimetableCardPress,
  startTimetableResize,
} from './timetableDragInteraction';

function makeIssue(id: number, attrs: Partial<Issue> = {}): Issue {
  return {
    id,
    subject: `Issue ${id}`,
    status_id: 1,
    tracker_id: 1,
    description: '',
    assigned_to_id: null,
    urls: { issue: `/issues/${id}`, issue_edit: `/issues/${id}/edit` },
    ...attrs,
  };
}

describe('timetableCanvasLayout', () => {
  const metrics = getMetrics(13);

  it('computes stacked left card rects and overlapped 09:00-18:00 timeline slot rects', () => {
    const geometry = computeTimetableCanvasGeometry({
      canvasWidth: 960,
      canvasHeight: 600,
      leftIssues: [makeIssue(10), makeIssue(20)],
      slots: {
        '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 },
        '20': { issueId: 20, startMinutes: 615, durationMinutes: 15 },
      },
      expandedIssueIds: new Set(),
      unrecordedIssueIds: new Set(),
      metrics,
      fontSize: 13,
      cardDisplayMode: 'standard',
      currentProjectId: 1,
    });

    expect(geometry.leftCards).toHaveLength(2);
    expect(geometry.leftCards[1].rect.y).toBeGreaterThan(geometry.leftCards[0].rect.y + geometry.leftCards[0].rect.height);
    expect(geometry.slots).toHaveLength(2);
    expect(geometry.slots[0].isOverlapping).toBe(true);
    expect(geometry.slots[1].rect.height).toBe(22.5);
  });

  it('prioritizes action buttons and resize handle over card/slot bodies with scroll offsets', () => {
    const hitSnapshot: TimetableHitSnapshot = {
      leftCards: [{
        issueId: 10,
        body: { x: 10, y: 100, width: 300, height: 80 },
        playButton: { x: 280, y: 106, width: 22, height: 22 },
        subtaskToggle: { x: 20, y: 158, width: 40, height: 18 },
      }],
      slots: [{
        issueId: 10,
        startMinutes: 600,
        durationMinutes: 60,
        body: { x: 380, y: 100, width: 240, height: 90 },
        playButton: { x: 540, y: 104, width: 18, height: 18 },
        removeButton: { x: 596, y: 104, width: 18, height: 18 },
        resizeHandle: { x: 380, y: 182, width: 240, height: 8 },
      }],
    };

    const scrolledPlay = hitTestTimetableCanvas({ x: 290, y: 65 }, hitSnapshot, { left: 50, right: 0 });
    const scrolledToggle = hitTestTimetableCanvas({ x: 30, y: 115 }, hitSnapshot, { left: 50, right: 0 });
    const slotRemove = hitTestTimetableCanvas({ x: 605, y: 92 }, hitSnapshot, { left: 0, right: 20 });
    const slotResize = hitTestTimetableCanvas({ x: 450, y: 166 }, hitSnapshot, { left: 0, right: 20 });
    const slotBody = hitTestTimetableCanvas({ x: 450, y: 110 }, hitSnapshot, { left: 0, right: 20 });

    expect(scrolledPlay).toEqual({ kind: 'left_play', issueId: 10 });
    expect(scrolledToggle).toEqual({ kind: 'left_subtask_toggle', issueId: 10 });
    expect(slotRemove).toEqual({ kind: 'slot_remove', issueId: 10 });
    expect(slotResize).toEqual({ kind: 'slot_resize', issueId: 10, startMinutes: 600, durationMinutes: 60 });
    expect(slotBody).toEqual({
      kind: 'slot_body',
      issueId: 10,
      startMinutes: 600,
      durationMinutes: 60,
      body: { x: 380, y: 100, width: 240, height: 90 },
    });
  });
});

describe('timetableDragInteraction', () => {
  const dropzone = { x: LEFT_PANE_WIDTH + 56, y: 12, width: 560, height: 810 };

  it('stays pressed below threshold and transitions to dragging with 15-min snap preview', () => {
    const pressed = startTimetableCardPress({
      issueId: 10,
      source: 'left',
      pointerId: 1,
      point: { x: 100, y: 50 },
      offset: { x: 40, y: 20 },
      durationMinutes: 30,
    });

    const slightMove = advanceTimetablePointer(pressed, { x: 102, y: 52 }, dropzone, 0);
    expect(slightMove.phase).toBe('pressed');

    const overTimeline = advanceTimetablePointer(slightMove, { x: dropzone.x + 120, y: dropzone.y + 68 }, dropzone, 0);
    expect(overTimeline).toMatchObject({ phase: 'dragging', previewStartMinutes: 570 });
  });

  it('aligns preview start time to the dragged card top edge with right scroll offset', () => {
    const pressed = startTimetableCardPress({
      issueId: 10,
      source: 'left',
      pointerId: 1,
      point: { x: 100, y: 90 },
      offset: { x: 40, y: 80 },
      durationMinutes: 30,
    });

    // Card top = (12 + 150 - 80) + 90 = 172 -> (172 - 12) / 1.5 = 106.67m -> 645 (10:45).
    const dragged = advanceTimetablePointer(pressed, { x: dropzone.x + 100, y: dropzone.y + 150 }, dropzone, 90);
    expect(dragged).toMatchObject({ phase: 'dragging', previewStartMinutes: 645 });
  });

  it('clamps preview start time to 09:00-17:45 when the dragged card top extends past timeline bounds', () => {
    const pressedLow = startTimetableCardPress({
      issueId: 10,
      source: 'left',
      pointerId: 1,
      point: { x: 100, y: 90 },
      offset: { x: 40, y: 80 },
      durationMinutes: 30,
    });
    const aboveTop = advanceTimetablePointer(pressedLow, { x: dropzone.x + 100, y: dropzone.y + 20 }, dropzone, 0);

    const pressedHigh = startTimetableCardPress({
      issueId: 10,
      source: 'left',
      pointerId: 2,
      point: { x: 100, y: 30 },
      offset: { x: 40, y: 20 },
      durationMinutes: 30,
    });
    const belowBottom = advanceTimetablePointer(pressedHigh, { x: dropzone.x + 100, y: dropzone.y + 900 }, dropzone, 0);

    expect(aboveTop).toMatchObject({ phase: 'dragging', previewStartMinutes: 540 });
    expect(belowBottom).toMatchObject({ phase: 'dragging', previewStartMinutes: 1065 });
  });

  it('clears preview outside timeline dropzone and finishes with cancel', () => {
    const pressed = startTimetableCardPress({
      issueId: 10,
      source: 'left',
      pointerId: 1,
      point: { x: 100, y: 50 },
      offset: { x: 40, y: 20 },
      durationMinutes: 30,
    });

    const draggedOutside = advanceTimetablePointer(pressed, { x: 140, y: 200 }, dropzone, 0);
    const result = finishTimetablePointer(draggedOutside);

    expect(draggedOutside).toMatchObject({ phase: 'dragging', previewStartMinutes: null });
    expect(result.action).toEqual({ kind: 'cancel' });
    expect(result.nextState).toEqual(createTimetablePointerState());
  });

  it('finishes pressed as click and dragging over timeline as place_or_move', () => {
    const pressed = startTimetableCardPress({
      issueId: 10,
      source: 'slot',
      pointerId: 2,
      point: { x: 450, y: 100 },
      offset: { x: 20, y: 10 },
      durationMinutes: 45,
    });
    const clickResult = finishTimetablePointer(pressed);
    expect(clickResult.action).toEqual({ kind: 'click', issueId: 10, source: 'slot' });

    const dragged = advanceTimetablePointer(pressed, { x: dropzone.x + 100, y: dropzone.y + 95 }, dropzone, 0);
    const dropResult = finishTimetablePointer(dragged);
    expect(dropResult.action).toEqual({ kind: 'place_or_move', issueId: 10, startMinutes: 600, durationMinutes: 45 });
  });

  it('snaps resize duration to 15-minute steps and clamps between 15m and 18:00', () => {
    const resizing = startTimetableResize({
      issueId: 10,
      pointerId: 3,
      startY: 200,
      startMinutes: 1050,
      initialDurationMinutes: 15,
    });

    const extended = advanceTimetablePointer(resizing, { x: 400, y: 290 }, dropzone, 0);
    const tooShort = advanceTimetablePointer(resizing, { x: 400, y: 110 }, dropzone, 0);
    const finished = finishTimetablePointer(extended);

    expect(extended).toMatchObject({ phase: 'resizing', previewDurationMinutes: 30 });
    expect(tooShort).toMatchObject({ phase: 'resizing', previewDurationMinutes: 15 });
    expect(finished.action).toEqual({ kind: 'resize', issueId: 10, durationMinutes: 30 });
  });

  it('resets any active interaction to idle on cancel', () => {
    const resizing = startTimetableResize({
      issueId: 10,
      pointerId: 3,
      startY: 200,
      startMinutes: 600,
      initialDurationMinutes: 30,
    });

    expect(cancelTimetablePointer(resizing)).toEqual({ phase: 'idle' });
  });
});
