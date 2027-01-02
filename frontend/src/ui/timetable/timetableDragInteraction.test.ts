import { describe, expect, it } from 'vitest';
import type { Issue } from '../../model/board/types';
import { getMetrics } from '../board/metrics';
import {
  computeTimetableCanvasGeometry,
  minutesToTimelineY,
  PIXELS_PER_MINUTE,
  hitTestTimetableCanvas,
  LEFT_PANE_WIDTH,
  type TimetableHitSnapshot,
} from './timetableCanvasLayout';
import {
  advanceTimetablePointer,
  cancelTimetablePointer,
  createTimetablePointerState,
  finishTimetablePointer,
  getTimetableCursor,
  startTimetableCardPress,
  startTimetablePaneResize,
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
    const dividerHit = hitTestTimetableCanvas({ x: LEFT_PANE_WIDTH + 2, y: 120 }, hitSnapshot, { left: 0, right: 0 });
    const scrolledToggle = hitTestTimetableCanvas({ x: 30, y: 115 }, hitSnapshot, { left: 50, right: 0 });
    const slotRemove = hitTestTimetableCanvas({ x: 605, y: 92 }, hitSnapshot, { left: 0, right: 20 });
    const slotResize = hitTestTimetableCanvas({ x: 450, y: 166 }, hitSnapshot, { left: 0, right: 20 });
    const slotBody = hitTestTimetableCanvas({ x: 450, y: 110 }, hitSnapshot, { left: 0, right: 20 });

    expect(scrolledPlay).toEqual({
      kind: 'left_card',
      issueId: 10,
      body: { x: 10, y: 100, width: 300, height: 80 },
    });
    expect(dividerHit).toEqual({ kind: 'pane_divider' });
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

describe('timetable timeline range geometry', () => {
  const metrics = getMetrics(13);
  const range = { startMinutes: 420, endMinutes: 1200 };

  it('sizes the dropzone and places slots relative to the configured range', () => {
    const geometry = computeTimetableCanvasGeometry({
      canvasWidth: 960,
      canvasHeight: 600,
      leftIssues: [makeIssue(10)],
      slots: { '10': { issueId: 10, startMinutes: 480, durationMinutes: 30 } },
      expandedIssueIds: new Set(),
      unrecordedIssueIds: new Set(),
      metrics,
      fontSize: 13,
      cardDisplayMode: 'standard',
      currentProjectId: 1,
      timelineRange: range,
    });

    expect(geometry.dropzoneRect.height).toBe((1200 - 420) * PIXELS_PER_MINUTE);
    expect(geometry.slots[0].rect.y).toBe(minutesToTimelineY(480, range));
    expect(minutesToTimelineY(420, range)).toBe(geometry.dropzoneRect.y);
  });
});

describe('timetableDragInteraction', () => {
  const dropzone = { x: LEFT_PANE_WIDTH + 56, y: 12, width: 560, height: 810 };

  it('stays pressed below threshold and transitions to dragging with 1-min snap preview', () => {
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

    const overTimeline = advanceTimetablePointer(slightMove, { x: dropzone.x + 120, y: dropzone.y + 68 }, dropzone, 0, null, 1);
    expect(overTimeline).toMatchObject({ phase: 'dragging', previewStartMinutes: 572 });
    const overTimelineDefault = advanceTimetablePointer(slightMove, { x: dropzone.x + 120, y: dropzone.y + 68 }, dropzone, 0);
    expect(overTimelineDefault).toMatchObject({ phase: 'dragging', previewStartMinutes: 570 });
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

    // Card top = (12 + 150 - 80) + 90 = 172 -> (172 - 12) / 1.5 = 106.67m -> 647 (1m) / 645 (15m).
    const dragged1m = advanceTimetablePointer(pressed, { x: dropzone.x + 100, y: dropzone.y + 150 }, dropzone, 90, null, 1);
    expect(dragged1m).toMatchObject({ phase: 'dragging', previewStartMinutes: 647 });
    const dragged5m = advanceTimetablePointer(pressed, { x: dropzone.x + 100, y: dropzone.y + 150 }, dropzone, 90, null, 5);
    expect(dragged5m).toMatchObject({ phase: 'dragging', previewStartMinutes: 645 });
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

    const dragged = advanceTimetablePointer(pressed, { x: dropzone.x + 100, y: dropzone.y + 95 }, dropzone, 0, null, 1);
    const dropResult = finishTimetablePointer(dragged);
    expect(dropResult.action).toEqual({ kind: 'place_or_move', issueId: 10, startMinutes: 597, durationMinutes: 45, source: 'slot' });
  });

  it('snaps resize duration to configurable steps and clamps between 15m and 18:00', () => {
    const resizing = startTimetableResize({
      issueId: 10,
      pointerId: 3,
      startY: 200,
      startMinutes: 1050,
      initialDurationMinutes: 15,
    });

    const singleMinute = advanceTimetablePointer(resizing, { x: 400, y: 201.5 }, dropzone, 0, null, 1);
    const defaultSnap = advanceTimetablePointer(resizing, { x: 400, y: 201.5 }, dropzone, 0);
    const extended = advanceTimetablePointer(resizing, { x: 400, y: 290 }, dropzone, 0, null, 1);
    const tooShort = advanceTimetablePointer(resizing, { x: 400, y: 110 }, dropzone, 0, null, 1);
    const finished = finishTimetablePointer(extended);

    expect(singleMinute).toMatchObject({ phase: 'resizing', previewDurationMinutes: 16 });
    expect(defaultSnap).toMatchObject({ phase: 'resizing', previewDurationMinutes: 15 });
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

  const leftPane = { x: 0, y: 0, width: LEFT_PANE_WIDTH, height: 600 };

  it('marks left-pane remove preview when dragging a slot over the left pane and clears on exit', () => {
    const pressed = startTimetableCardPress({
      issueId: 10,
      source: 'slot',
      pointerId: 4,
      point: { x: 450, y: 120 },
      offset: { x: 20, y: 10 },
      durationMinutes: 45,
    });

    const overLeftPane = advanceTimetablePointer(pressed, { x: 120, y: 140 }, dropzone, 0, leftPane);
    const overHourRail = advanceTimetablePointer(overLeftPane, { x: LEFT_PANE_WIDTH + 20, y: 140 }, dropzone, 0, leftPane);
    const finished = finishTimetablePointer(overLeftPane);

    expect(overLeftPane).toMatchObject({ phase: 'dragging', previewRemoveOnLeftPane: true, previewStartMinutes: null });
    expect(overHourRail).toMatchObject({ phase: 'dragging', previewRemoveOnLeftPane: false, previewStartMinutes: null });
    expect(finished.action).toEqual({ kind: 'remove_slot', issueId: 10 });
    expect(finished.nextState).toEqual(createTimetablePointerState());
  });

  it('never marks remove preview when dragging a left-pane card over the left pane', () => {
    const pressed = startTimetableCardPress({
      issueId: 10,
      source: 'left',
      pointerId: 5,
      point: { x: 80, y: 40 },
      offset: { x: 20, y: 10 },
      durationMinutes: 30,
    });

    const draggedLeft = advanceTimetablePointer(pressed, { x: 150, y: 180 }, dropzone, 0, leftPane);
    const finished = finishTimetablePointer(draggedLeft);

    expect(draggedLeft).toMatchObject({ phase: 'dragging', previewRemoveOnLeftPane: false, previewStartMinutes: null });
    expect(finished.action).toEqual({ kind: 'cancel' });
  });

  it('cancels when releasing a dragged slot on the hour rail or after cancel', () => {
    const pressed = startTimetableCardPress({
      issueId: 10,
      source: 'slot',
      pointerId: 6,
      point: { x: 450, y: 120 },
      offset: { x: 20, y: 10 },
      durationMinutes: 30,
    });

    const overHourRail = advanceTimetablePointer(pressed, { x: LEFT_PANE_WIDTH + 20, y: 140 }, dropzone, 0, leftPane);
    const releaseResult = finishTimetablePointer(overHourRail);
    const overLeftPane = advanceTimetablePointer(pressed, { x: 120, y: 140 }, dropzone, 0, leftPane);

    expect(releaseResult.action).toEqual({ kind: 'cancel' });
    expect(cancelTimetablePointer(overLeftPane)).toEqual({ phase: 'idle' });
  });

  it('resizes the left pane divider with safe clamping and supports cancellation', () => {
    const start = startTimetablePaneResize({
      pointerId: 9,
      startX: 320,
      initialWidth: 320,
      canvasWidth: 960,
    });

    const widened = advanceTimetablePointer(start, { x: 520, y: 120 }, dropzone, 0);
    expect(widened).toMatchObject({ phase: 'resizing_pane', previewWidth: 520 });

    const tooWide = advanceTimetablePointer(widened, { x: 1200, y: 120 }, dropzone, 0);
    expect(tooWide).toMatchObject({ phase: 'resizing_pane', previewWidth: 740 });

    const tooNarrow = advanceTimetablePointer(widened, { x: 50, y: 120 }, dropzone, 0);
    expect(tooNarrow).toMatchObject({ phase: 'resizing_pane', previewWidth: 240 });

    const finished = finishTimetablePointer(widened);
    expect(finished.action).toEqual({ kind: 'resize_pane', width: 520 });
    expect(finished.nextState).toEqual({ phase: 'idle' });
    expect(cancelTimetablePointer(widened)).toEqual({ phase: 'idle' });
  });

  it('maps timetable pointer phases and hit targets to Kanban-aligned cursors', () => {
    expect(getTimetableCursor('idle', 'none')).toBe('default');
    expect(getTimetableCursor('idle', 'left_card')).toBe('move');
    expect(getTimetableCursor('idle', 'slot_body')).toBe('move');
    expect(getTimetableCursor('idle', 'pane_divider')).toBe('col-resize');
    expect(getTimetableCursor('idle', 'slot_resize')).toBe('ns-resize');

    const pointerHits = [
      'slot_play',
      'slot_remove',
      'left_subtask_toggle',
      'left_card_subject',
      'left_edit',
      'left_delete',
      'left_priority',
      'left_date',
      'left_progress',
      'left_subtask_check',
      'left_subtask_subject',
      'left_subtask_progress',
      'left_subtask_edit',
      'left_subtask_delete',
      'slot_subject',
      'slot_edit',
      'slot_priority',
      'slot_date',
      'slot_progress',
    ] as const;
    for (const hitKind of pointerHits) {
      expect(getTimetableCursor('idle', hitKind)).toBe('pointer');
    }

    expect(getTimetableCursor('dragging', 'none')).toBe('move');
    expect(getTimetableCursor('resizing_pane', 'none')).toBe('col-resize');
    expect(getTimetableCursor('resizing', 'none')).toBe('ns-resize');
  });
});

describe('timetableDragInteraction with a configured timeline range', () => {
  const range = { startMinutes: 420, endMinutes: 1200 };
  const dropzone = { x: LEFT_PANE_WIDTH + 56, y: 12, width: 560, height: (1200 - 420) * PIXELS_PER_MINUTE };

  it('maps drop preview to the range start and clamps to the range end', () => {
    const pressed = startTimetableCardPress({
      issueId: 10,
      source: 'left',
      pointerId: 1,
      point: { x: 100, y: 30 },
      offset: { x: 40, y: 0 },
      durationMinutes: 30,
    });
    const top = advanceTimetablePointer(pressed, { x: dropzone.x + 100, y: dropzone.y + 1 }, dropzone, 0, null, 15, range);
    const bottom = advanceTimetablePointer(pressed, { x: dropzone.x + 100, y: dropzone.y + 5000 }, dropzone, 0, null, 15, range);

    expect(top).toMatchObject({ phase: 'dragging', previewStartMinutes: 420 });
    expect(bottom).toMatchObject({ phase: 'dragging', previewStartMinutes: 1185 });
  });
});

describe('timetableDragInteraction multi-day columns', () => {
  const range = { startMinutes: 540, endMinutes: 1080 };
  const dropzone = { x: 376, y: 40, width: 570, height: 810 };
  const dayColumns = [
    { date: '2026-05-09', dropzoneRect: { x: 376, y: 40, width: 190, height: 810 } },
    { date: '2026-05-10', dropzoneRect: { x: 566, y: 40, width: 190, height: 810 } },
    { date: '2026-05-11', dropzoneRect: { x: 756, y: 40, width: 190, height: 810 } },
  ];
  const leftPane = { x: 0, y: 44, width: 320, height: 600 };

  it('resolves target date on cross-day drag move and returns date on release', () => {
    const pressed = startTimetableCardPress({
      issueId: 10,
      source: 'slot',
      sourceDate: '2026-05-10',
      pointerId: 1,
      point: { x: 600, y: 130 },
      offset: { x: 20, y: 0 },
      durationMinutes: 45,
    });
    const overNextDay = advanceTimetablePointer(
      pressed,
      { x: 800, y: 130 },
      dropzone,
      0,
      leftPane,
      15,
      range,
      dayColumns,
    );
    expect(overNextDay).toMatchObject({ phase: 'dragging', previewDate: '2026-05-11', previewStartMinutes: 600 });

    const finished = finishTimetablePointer(overNextDay);
    expect(finished.action).toEqual({
      kind: 'place_or_move',
      issueId: 10,
      startMinutes: 600,
      durationMinutes: 45,
      date: '2026-05-11',
      source: 'slot',
      sourceDate: '2026-05-10',
    });
  });

  it('preserves sourceDate for left-pane removal and date for slot resize, and cancels outside columns', () => {
    const pressed = startTimetableCardPress({
      issueId: 10,
      source: 'slot',
      sourceDate: '2026-05-09',
      pointerId: 2,
      point: { x: 420, y: 130 },
      offset: { x: 10, y: 0 },
      durationMinutes: 30,
    });
    const overLeft = advanceTimetablePointer(pressed, { x: 100, y: 150 }, dropzone, 0, leftPane, 15, range, dayColumns);
    expect(finishTimetablePointer(overLeft).action).toEqual({ kind: 'remove_slot', issueId: 10, date: '2026-05-09' });

    const overRail = advanceTimetablePointer(pressed, { x: 340, y: 150 }, dropzone, 0, leftPane, 15, range, dayColumns);
    expect(finishTimetablePointer(overRail).action).toEqual({ kind: 'cancel' });

    const resize = startTimetableResize({
      issueId: 10,
      date: '2026-05-11',
      pointerId: 3,
      startY: 130,
      startMinutes: 600,
      initialDurationMinutes: 30,
    });
    const resized = advanceTimetablePointer(resize, { x: 800, y: 175 }, dropzone, 0, leftPane, 15, range, dayColumns);
    expect(finishTimetablePointer(resized).action).toEqual({
      kind: 'resize',
      issueId: 10,
      durationMinutes: 60,
      date: '2026-05-11',
    });
  });

  it('rejects drops onto the yesterday column while allowing drags out of yesterday to today or future', () => {
    const columnsWithRoles = [
      { date: '2026-05-09', dropzoneRect: { x: 376, y: 40, width: 190, height: 810 }, role: 'yesterday' as const },
      { date: '2026-05-10', dropzoneRect: { x: 566, y: 40, width: 190, height: 810 }, role: 'today' as const },
      { date: '2026-05-11', dropzoneRect: { x: 756, y: 40, width: 190, height: 810 }, role: 'future' as const },
    ];

    const fromLeft = startTimetableCardPress({
      issueId: 20,
      source: 'left',
      pointerId: 4,
      point: { x: 100, y: 100 },
      offset: { x: 20, y: 0 },
      durationMinutes: 30,
    });
    const overYesterday = advanceTimetablePointer(fromLeft, { x: 420, y: 130 }, dropzone, 0, leftPane, 15, range, columnsWithRoles);
    expect(overYesterday).toMatchObject({ phase: 'dragging', previewStartMinutes: null, previewDate: null });
    expect(finishTimetablePointer(overYesterday).action).toEqual({ kind: 'cancel' });

    const fromYesterday = startTimetableCardPress({
      issueId: 30,
      source: 'slot',
      sourceDate: '2026-05-09',
      pointerId: 5,
      point: { x: 420, y: 130 },
      offset: { x: 10, y: 0 },
      durationMinutes: 30,
    });
    const overToday = advanceTimetablePointer(fromYesterday, { x: 640, y: 130 }, dropzone, 0, leftPane, 15, range, columnsWithRoles);
    expect(finishTimetablePointer(overToday).action).toEqual({
      kind: 'place_or_move',
      issueId: 30,
      startMinutes: 600,
      durationMinutes: 30,
      date: '2026-05-10',
      source: 'slot',
      sourceDate: '2026-05-09',
    });

    const backToYesterday = advanceTimetablePointer(fromYesterday, { x: 430, y: 175 }, dropzone, 0, leftPane, 15, range, columnsWithRoles);
    expect(finishTimetablePointer(backToYesterday).action).toEqual({ kind: 'cancel' });
  });

  it('propagates source, sourceDate, and slotId across place_or_move, remove_slot, and resize actions', () => {
    const slotDrag = startTimetableCardPress({
      issueId: 10,
      slotId: '10#2',
      source: 'slot',
      sourceDate: '2026-05-10',
      pointerId: 10,
      point: { x: 580, y: 130 },
      offset: { x: 10, y: 0 },
      durationMinutes: 45,
    });
    const overNextDay = advanceTimetablePointer(slotDrag, { x: 800, y: 130 }, dropzone, 0, leftPane, 15, range, [
      { date: '2026-05-10', dropzoneRect: { x: 566, y: 40, width: 190, height: 810 }, role: 'today' as const },
      { date: '2026-05-11', dropzoneRect: { x: 756, y: 40, width: 190, height: 810 }, role: 'future' as const },
    ]);
    expect(finishTimetablePointer(overNextDay).action).toEqual({
      kind: 'place_or_move',
      issueId: 10,
      startMinutes: 600,
      durationMinutes: 45,
      date: '2026-05-11',
      source: 'slot',
      sourceDate: '2026-05-10',
      slotId: '10#2',
    });

    const overLeft = advanceTimetablePointer(slotDrag, { x: 100, y: 130 }, dropzone, 0, leftPane, 15, range);
    expect(finishTimetablePointer(overLeft).action).toEqual({
      kind: 'remove_slot',
      issueId: 10,
      date: '2026-05-10',
      slotId: '10#2',
    });

    const resize = startTimetableResize({
      issueId: 10,
      slotId: '10#2',
      date: '2026-05-10',
      pointerId: 11,
      startY: 130,
      startMinutes: 600,
      initialDurationMinutes: 30,
    });
    const resized = advanceTimetablePointer(resize, { x: 580, y: 175 }, dropzone, 0, leftPane, 15, range);
    expect(finishTimetablePointer(resized).action).toEqual({
      kind: 'resize',
      issueId: 10,
      durationMinutes: 60,
      date: '2026-05-10',
      slotId: '10#2',
    });
  });

  it('sets source: left on place_or_move actions dragged from the left pane', () => {
    const leftDrag = startTimetableCardPress({
      issueId: 10,
      source: 'left',
      pointerId: 12,
      point: { x: 100, y: 100 },
      offset: { x: 10, y: 0 },
      durationMinutes: 30,
    });
    const overTimeline = advanceTimetablePointer(leftDrag, { x: 420, y: 130 }, dropzone, 0, leftPane, 15, range);
    expect(finishTimetablePointer(overTimeline).action).toEqual({
      kind: 'place_or_move',
      issueId: 10,
      startMinutes: 600,
      durationMinutes: 30,
      source: 'left',
    });
  });
});
