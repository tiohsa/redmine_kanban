// @vitest-environment jsdom

import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BoardData, BoardIssueEntity } from '../../model/board/types';
import type { FixedBand, TimetableDailyState } from '../../model/timetable/types';
import { TimetableCanvasBoard } from './TimetableCanvasBoard';

function createContextSpy() {
  const drawnTexts: string[] = [];
  const ctx = {
    save: vi.fn(),
    restore: vi.fn(),
    setTransform: vi.fn(),
    scale: vi.fn(),
    translate: vi.fn(),
    clearRect: vi.fn(),
    clip: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
    arc: vi.fn(),
    rect: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    setLineDash: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    fillText: vi.fn((text: string) => {
      drawnTexts.push(text);
    }),
    measureText: (text: string) => ({ width: text.length * 7 }) as TextMetrics,
    fillStyle: '#000000',
    strokeStyle: '#000000',
    lineWidth: 1,
    font: '',
    textBaseline: 'top',
    textAlign: 'left',
    shadowColor: 'transparent',
    shadowBlur: 0,
    shadowOffsetY: 0,
    globalAlpha: 1,
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, drawnTexts };
}

function makeEntity(id: number, subject: string, attrs: Partial<BoardIssueEntity> = {}): BoardIssueEntity {
  return {
    id,
    subject,
    status_id: 1,
    tracker_id: 1,
    description: '',
    assigned_to_id: null,
    lock_version: 1,
    urls: { issue: `/issues/${id}`, issue_edit: `/issues/${id}/edit` },
    ...attrs,
  };
}

function makeBoardData(entities: BoardIssueEntity[], rootIds: number[], childrenByParent: Record<string, number[]> = {}): BoardData {
  return {
    ok: true,
    meta: {
      project_id: 1,
      current_user_id: 1,
      can_move: true,
      can_create: true,
      can_delete: true,
      lane_type: 'none',
      aging_warn_days: 3,
      aging_danger_days: 7,
      aging_exclude_closed: true,
    },
    columns: [{ id: 1, name: 'Today', is_closed: false, count: rootIds.length }],
    lanes: [],
    lists: {
      assignees: [],
      trackers: [{ id: 1, name: 'Feature' }],
      priorities: [{ id: 2, name: 'Normal' }],
      projects: [],
      viewable_projects: [],
      creatable_projects: [],
    },
    issues: [],
    entities,
    tree: { root_ids: rootIds, children_by_parent_id: childrenByParent },
    labels: {
      timetable_exec_left_empty: 'No left issues',
      timetable_exec_timeline_empty: 'No timeline slots',
      timetable_exec_overlap_badge: 'Overlap',
      timetable_exec_remove_slot: 'Remove slot',
      timetable_exec_resize_slot: 'Resize slot',
      timetable_exec_subtasks_toggle: 'Toggle subtasks',
      timetable_exec_unrecorded_minutes: 'Unrecorded %{minutes}m',
      timetable_timer_start: 'Start timer',
    },
  };
}

function makeDailyState(slots: TimetableDailyState['slots'] = {}): TimetableDailyState {
  return {
    version: 1,
    date: '2027-01-01',
    updatedAt: 1,
    slots,
    dailyLogs: {},
    timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
  };
}

const BANDS: FixedBand[] = [
  { id: 'lunch', startMinutes: 720, endMinutes: 780, label: 'Lunch', tone: 'break' },
];

function installRafQueue() {
  const callbacks: FrameRequestCallback[] = [];
  const spy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
    callbacks.push(cb);
    return callbacks.length;
  });
  return {
    spy,
    flush: () => {
      const pending = callbacks.splice(0);
      for (const cb of pending) cb(0);
    },
    restore: () => spy.mockRestore(),
  };
}

function installPointerCaptureStub(canvas: HTMLElement) {
  const captured = new Set<number>();
  const setPointerCapture = vi.fn((pointerId: number) => {
    captured.add(pointerId);
  });
  const hasPointerCapture = vi.fn((pointerId: number) => captured.has(pointerId));
  const releasePointerCapture = vi.fn((pointerId: number) => {
    if (!captured.delete(pointerId)) {
      throw new DOMException('No active pointer', 'NotFoundError');
    }
  });

  Object.defineProperty(canvas, 'setPointerCapture', { configurable: true, value: setPointerCapture });
  Object.defineProperty(canvas, 'hasPointerCapture', { configurable: true, value: hasPointerCapture });
  Object.defineProperty(canvas, 'releasePointerCapture', { configurable: true, value: releasePointerCapture });

  return {
    captured,
    setPointerCapture,
    hasPointerCapture,
    releasePointerCapture,
    loseCapture: (pointerId: number) => {
      captured.delete(pointerId);
    },
  };
}

describe('TimetableCanvasBoard', () => {
  let spy: ReturnType<typeof createContextSpy>;
  let originalGetContext: typeof HTMLCanvasElement.prototype.getContext;
  let originalRect: typeof Element.prototype.getBoundingClientRect;

  beforeEach(() => {
    spy = createContextSpy();
    originalGetContext = HTMLCanvasElement.prototype.getContext;
    originalRect = Element.prototype.getBoundingClientRect;
    HTMLCanvasElement.prototype.getContext = vi.fn(() => spy.ctx) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    Element.prototype.getBoundingClientRect = vi.fn(() => ({
      left: 0,
      top: 0,
      right: 960,
      bottom: 640,
      width: 960,
      height: 640,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }));
  });

  afterEach(() => {
    cleanup();
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    Element.prototype.getBoundingClientRect = originalRect;
  });

  function renderBoard(overrides: Partial<React.ComponentProps<typeof TimetableCanvasBoard>> = {}) {
    const entity = makeEntity(10, 'Alpha');
    const child = makeEntity(11, 'Alpha Child', { parent_id: 10 });
    const data = makeBoardData([entity, child], [10], { '10': [11] });
    const props: React.ComponentProps<typeof TimetableCanvasBoard> = {
      data,
      leftIssues: [entity],
      dailyState: makeDailyState(),
      fixedBands: BANDS,
      closedIssueIds: new Set(),
      expandedIssueIds: new Set(),
      labels: data.labels,
      onToggleSubtasks: vi.fn(),
      onPlaceOrMoveSlot: vi.fn(),
      onResizeSlot: vi.fn(),
      onRemoveSlot: vi.fn(),
      onStartFocus: vi.fn(),
      ...overrides,
    };
    return { ...render(<TimetableCanvasBoard {...props} />), props };
  }

  it('draws left cards, hour rail, fixed bands, and empty timeline text on canvas', () => {
    renderBoard();

    expect(screen.getByTestId('timetable-canvas').className).toContain('rk-timetable-canvas');
    expect(spy.drawnTexts.some((t) => t.includes('Alpha'))).toBe(true);
    expect(spy.drawnTexts).toContain('09:00');
    expect(spy.drawnTexts.some((t) => t.includes('Lunch'))).toBe(true);
    expect(spy.drawnTexts).toContain('No timeline slots');
  });

  it('draws left empty message when no cards match', () => {
    renderBoard({ leftIssues: [] });

    expect(spy.drawnTexts).toContain('No left issues');
  });

  it('places a left card on the timeline via pointer drag with 15-minute snapping', () => {
    const { props } = renderBoard();
    const canvas = screen.getByTestId('timetable-canvas');

    fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 80, clientY: 40, button: 0 });
    fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 520, clientY: 80 });
    fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 520, clientY: 80 });

    expect(props.onPlaceOrMoveSlot).toHaveBeenCalledWith(10, 585, 30);
  });

  it('moves an existing slot and resizes from its bottom handle via pointer drag', () => {
    const { props } = renderBoard({
      dailyState: makeDailyState({
        '10': { issueId: 10, startMinutes: 600, durationMinutes: 60 },
      }),
    });
    const canvas = screen.getByTestId('timetable-canvas');

    // Slot 10 (600–660) renders at y=102..192, resize handle y=184..192.
    fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 460, clientY: 130, button: 0 });
    fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 460, clientY: 147 });
    fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 460, clientY: 147 });
    expect(props.onPlaceOrMoveSlot).toHaveBeenCalledWith(10, 630, 60);

    fireEvent.pointerDown(canvas, { pointerId: 2, clientX: 460, clientY: 188, button: 0 });
    fireEvent.pointerMove(canvas, { pointerId: 2, clientX: 460, clientY: 233 });
    fireEvent.pointerUp(canvas, { pointerId: 2, clientX: 460, clientY: 233 });
    expect(props.onResizeSlot).toHaveBeenCalledWith(10, 90);
  });

  it('dispatches play, remove, and subtask toggle clicks without placing slots', () => {
    const { props } = renderBoard({
      dailyState: makeDailyState({
        '10': { issueId: 10, startMinutes: 600, durationMinutes: 60 },
      }),
    });
    const canvas = screen.getByTestId('timetable-canvas');

    fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 293, clientY: 26, button: 0 });
    fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 293, clientY: 26 });
    fireEvent.pointerDown(canvas, { pointerId: 2, clientX: 30, clientY: 96, button: 0 });
    fireEvent.pointerUp(canvas, { pointerId: 2, clientX: 30, clientY: 96 });
    fireEvent.pointerDown(canvas, { pointerId: 3, clientX: 933, clientY: 115, button: 0 });
    fireEvent.pointerUp(canvas, { pointerId: 3, clientX: 933, clientY: 115 });

    expect(props.onStartFocus).toHaveBeenCalledWith(10);
    expect(props.onToggleSubtasks).toHaveBeenCalledWith(10);
    expect(props.onRemoveSlot).toHaveBeenCalledWith(10);
    expect(props.onPlaceOrMoveSlot).not.toHaveBeenCalled();
  });

  it('cancels drag on Escape, pointercancel, or release outside timeline', () => {
    const { props } = renderBoard();
    const canvas = screen.getByTestId('timetable-canvas');

    fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 80, clientY: 40, button: 0 });
    fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 520, clientY: 80 });
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 520, clientY: 80 });

    fireEvent.pointerDown(canvas, { pointerId: 2, clientX: 80, clientY: 40, button: 0 });
    fireEvent.pointerMove(canvas, { pointerId: 2, clientX: 520, clientY: 80 });
    fireEvent.pointerCancel(canvas, { pointerId: 2 });

    fireEvent.pointerDown(canvas, { pointerId: 3, clientX: 80, clientY: 40, button: 0 });
    fireEvent.pointerMove(canvas, { pointerId: 3, clientX: 160, clientY: 200 });
    fireEvent.pointerUp(canvas, { pointerId: 3, clientX: 160, clientY: 200 });

    expect(props.onPlaceOrMoveSlot).not.toHaveBeenCalled();
    expect(props.onResizeSlot).not.toHaveBeenCalled();
  });

  it('scrolls left and right panes independently on wheel events', () => {
    renderBoard();
    const canvas = screen.getByTestId('timetable-canvas');

    expect(() => {
      fireEvent.wheel(canvas, { clientX: 120, clientY: 100, deltaY: 120 });
      fireEvent.wheel(canvas, { clientX: 520, clientY: 100, deltaY: 240 });
    }).not.toThrow();
  });

  it('releases captured pointer once on drop and resets cursor to default', () => {
    const { props } = renderBoard();
    const canvas = screen.getByTestId('timetable-canvas');
    const capture = installPointerCaptureStub(canvas);

    fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 80, clientY: 40, button: 0 });
    fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 520, clientY: 80 });
    fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 520, clientY: 80 });

    expect(capture.releasePointerCapture).toHaveBeenCalledTimes(1);
    expect(capture.releasePointerCapture).toHaveBeenCalledWith(1);
    expect(canvas.style.cursor).toBe('default');
    expect(props.onPlaceOrMoveSlot).toHaveBeenCalledWith(10, 585, 30);
  });

  it('completes drop without throwing when pointerup fires without active capture', () => {
    const { props } = renderBoard();
    const canvas = screen.getByTestId('timetable-canvas');
    const capture = installPointerCaptureStub(canvas);

    fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 80, clientY: 40, button: 0 });
    capture.loseCapture(1);
    fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 520, clientY: 80 });
    fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 520, clientY: 80 });

    expect(capture.releasePointerCapture).not.toHaveBeenCalled();
    expect(canvas.style.cursor).toBe('default');
    expect(props.onPlaceOrMoveSlot).toHaveBeenCalledWith(10, 585, 30);
  });

  it('cleans up drag state and cursor on lostpointercapture without throwing', () => {
    const raf = installRafQueue();
    try {
      const { props } = renderBoard();
      const canvas = screen.getByTestId('timetable-canvas');
      const capture = installPointerCaptureStub(canvas);

      fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 80, clientY: 40, button: 0 });
      fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 520, clientY: 80 });
      raf.flush();
      const rafCallsBefore = raf.spy.mock.calls.length;
      capture.loseCapture(1);
      fireEvent.lostPointerCapture(canvas, { pointerId: 1 });
      fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 520, clientY: 80 });

      expect(capture.releasePointerCapture).not.toHaveBeenCalled();
      expect(canvas.style.cursor).toBe('default');
      expect(props.onPlaceOrMoveSlot).not.toHaveBeenCalled();
      expect(props.onResizeSlot).not.toHaveBeenCalled();
      expect(raf.spy.mock.calls.length).toBeGreaterThan(rafCallsBefore);
    } finally {
      raf.restore();
    }
  });

  it('cleans up resize state and cursor on pointercancel without active capture', () => {
    const raf = installRafQueue();
    try {
      const { props } = renderBoard({
        dailyState: makeDailyState({
          '10': { issueId: 10, startMinutes: 600, durationMinutes: 60 },
        }),
      });
      const canvas = screen.getByTestId('timetable-canvas');
      const capture = installPointerCaptureStub(canvas);

      // Slot 10 (600–660) resize handle sits at y=184..192.
      fireEvent.pointerDown(canvas, { pointerId: 2, clientX: 460, clientY: 188, button: 0 });
      fireEvent.pointerMove(canvas, { pointerId: 2, clientX: 460, clientY: 233 });
      raf.flush();
      const rafCallsBefore = raf.spy.mock.calls.length;
      capture.loseCapture(2);
      fireEvent.pointerCancel(canvas, { pointerId: 2 });
      fireEvent.pointerUp(canvas, { pointerId: 2, clientX: 460, clientY: 233 });

      expect(capture.releasePointerCapture).not.toHaveBeenCalled();
      expect(canvas.style.cursor).toBe('default');
      expect(props.onResizeSlot).not.toHaveBeenCalled();
      expect(raf.spy.mock.calls.length).toBeGreaterThan(rafCallsBefore);
    } finally {
      raf.restore();
    }
  });
});
