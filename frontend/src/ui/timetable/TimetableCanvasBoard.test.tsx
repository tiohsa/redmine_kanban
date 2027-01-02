// @vitest-environment jsdom

import React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BoardData, BoardIssueEntity } from '../../model/board/types';
import { createEmptyTimetableDailyState } from '../../model/timetable/defaults';
import { placeOrMoveSlot } from '../../model/timetable/domain';
import type { FixedBand, TimetableDailyState } from '../../model/timetable/types';
import { TimetableCanvasBoard } from './TimetableCanvasBoard';
import { PIXELS_PER_MINUTE, minutesToTimelineY } from './timetableCanvasLayout';

function createContextSpy() {
  const drawnTexts: string[] = [];
  const overlayTexts: string[] = [];
  const overlayCardFills: Array<{ topY: number; bottomY: number }> = [];
  const placedCardFills: Array<{ leftX: number; rightX: number; topY: number; bottomY: number }> = [];
  const playIconPoints: Array<{ x: number; y: number }> = [];
  const dashedStrokeRects: Array<{ leftX: number; rightX: number; topY: number; bottomY: number }> = [];
  const dashedBorderRects: Array<{ leftX: number; rightX: number; topY: number; bottomY: number; strokeStyle: string }> = [];
  const fillRectCalls: Array<{
    x: number;
    y: number;
    width: number;
    height: number;
    fillStyle: string;
    globalAlpha: number;
    shadowBlur: number;
  }> = [];
  const lineStrokes: Array<{ y: number; strokeStyle: string; dash: number[]; lineWidth: number }> = [];
  const textFills: Array<{ text: string; fillStyle: string }> = [];
  const textCalls: Array<{ text: string; x: number; y: number }> = [];
  const arcCalls: Array<{ x: number; y: number; radius: number }> = [];
  const drawEvents: Array<{ kind: 'line' | 'text' | 'overlay'; strokeStyle?: string; y?: number; leftX?: number; rightX?: number; text?: string }> = [];
  let pathMinX = Number.POSITIVE_INFINITY;
  let pathMaxX = Number.NEGATIVE_INFINITY;
  let pathMinY = Number.POSITIVE_INFINITY;
  let pathMaxY = Number.NEGATIVE_INFINITY;
  let currentDash: number[] = [];
  const stateStack: Array<{ globalAlpha: number; dash: number[] }> = [];

  const recordPoint = (x: number, y: number) => {
    if (x < pathMinX) pathMinX = x;
    if (x > pathMaxX) pathMaxX = x;
    if (y < pathMinY) pathMinY = y;
    if (y > pathMaxY) pathMaxY = y;
  };

  const ctx = {
    save: vi.fn(() => {
      stateStack.push({ globalAlpha: ctx.globalAlpha, dash: currentDash });
    }),
    restore: vi.fn(() => {
      const prev = stateStack.pop();
      if (prev) {
        ctx.globalAlpha = prev.globalAlpha;
        currentDash = prev.dash;
      }
    }),
    setTransform: vi.fn(),
    scale: vi.fn(),
    translate: vi.fn(),
    clearRect: vi.fn(),
    clip: vi.fn(),
    beginPath: vi.fn(() => {
      pathMinX = Number.POSITIVE_INFINITY;
      pathMaxX = Number.NEGATIVE_INFINITY;
      pathMinY = Number.POSITIVE_INFINITY;
      pathMaxY = Number.NEGATIVE_INFINITY;
    }),
    closePath: vi.fn(),
    moveTo: vi.fn((x: number, y: number) => {
      recordPoint(x, y);
    }),
    lineTo: vi.fn((x: number, y: number) => {
      recordPoint(x, y);
    }),
    quadraticCurveTo: vi.fn((cpx: number, cpy: number, x: number, y: number) => {
      recordPoint(cpx, cpy);
      recordPoint(x, y);
    }),
    arc: vi.fn((x: number, y: number, radius: number) => {
      arcCalls.push({ x, y, radius });
    }),
    rect: vi.fn((x: number, y: number, w: number, h: number) => {
      recordPoint(x, y);
      recordPoint(x + w, y + h);
    }),
    fillRect: vi.fn((x: number, y: number, width: number, height: number) => {
      fillRectCalls.push({
        x,
        y,
        width,
        height,
        fillStyle: String(ctx.fillStyle),
        globalAlpha: ctx.globalAlpha,
        shadowBlur: ctx.shadowBlur,
      });
    }),
    strokeRect: vi.fn((x: number, y: number, width: number, height: number) => {
      if (currentDash.length > 0 && width > 0 && height > 0) {
        dashedBorderRects.push({
          leftX: x,
          rightX: x + width,
          topY: y,
          bottomY: y + height,
          strokeStyle: String(ctx.strokeStyle),
        });
      }
    }),
    setLineDash: vi.fn((segments: number[]) => {
      currentDash = segments;
    }),
    fill: vi.fn(() => {
      if (ctx.globalAlpha === 0.9 && Number.isFinite(pathMinY) && Number.isFinite(pathMaxY)) {
        overlayCardFills.push({ topY: pathMinY, bottomY: pathMaxY });
        drawEvents.push({ kind: 'overlay', y: pathMinY });
      }
      if (ctx.globalAlpha === 0.06 && Number.isFinite(pathMinX) && Number.isFinite(pathMaxX) && Number.isFinite(pathMinY) && Number.isFinite(pathMaxY)) {
        placedCardFills.push({ leftX: pathMinX, rightX: pathMaxX, topY: pathMinY, bottomY: pathMaxY });
      }
    }),
    stroke: vi.fn(() => {
      if (Number.isFinite(pathMinY) && Number.isFinite(pathMaxY)) {
        if (pathMaxY === pathMinY && pathMaxX > pathMinX) {
          lineStrokes.push({
            y: pathMinY,
            strokeStyle: String(ctx.strokeStyle),
            dash: [...currentDash],
            lineWidth: ctx.lineWidth,
          });
          drawEvents.push({ kind: 'line', strokeStyle: String(ctx.strokeStyle), y: pathMinY, leftX: pathMinX, rightX: pathMaxX });
        } else if (currentDash.length > 0 && pathMaxY > pathMinY && pathMaxX > pathMinX) {
          dashedStrokeRects.push({
            leftX: pathMinX,
            rightX: pathMaxX,
            topY: pathMinY,
            bottomY: pathMaxY,
          });
        }
      }
    }),
    fillText: vi.fn((text: string, x?: number, y?: number) => {
      drawnTexts.push(text);
      textFills.push({ text, fillStyle: String(ctx.fillStyle) });
      if (typeof x === 'number' && typeof y === 'number') {
        textCalls.push({ text, x, y });
      }
      drawEvents.push({ kind: 'text', text });
      if (text === '▶' && typeof x === 'number' && typeof y === 'number') {
        playIconPoints.push({ x, y });
      }
      if (ctx.globalAlpha === 0.9) {
        overlayTexts.push(text);
      }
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
  return {
    ctx: ctx as unknown as CanvasRenderingContext2D,
    drawnTexts,
    overlayTexts,
    overlayCardFills,
    placedCardFills,
    playIconPoints,
    dashedStrokeRects,
    dashedBorderRects,
    fillRectCalls,
    lineStrokes,
    textFills,
    textCalls,
    arcCalls,
    drawEvents,
    translateCalls: ctx.translate.mock.calls,
  };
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

  it('places a left card on the timeline via pointer drag with configurable snap step', () => {
    const { props } = renderBoard({ snapMinutes: 1 });
    const canvas = screen.getByTestId('timetable-canvas');

    fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 80, clientY: 40, button: 0 });
    fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 520, clientY: 80 });
    fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 520, clientY: 80 });

    // Card 10 starts at y=10; grabbing at y=40 gives offset.y=30 -> card top at y=50 -> 565.3m -> 565.
    expect(props.onPlaceOrMoveSlot).toHaveBeenCalledWith(10, 565, 30);
  });

  it('moves an existing slot and resizes from its bottom handle via pointer drag', () => {
    const { props } = renderBoard({
      snapMinutes: 1,
      dailyState: makeDailyState({
        '10': { issueId: 10, startMinutes: 600, durationMinutes: 60 },
      }),
    });
    const canvas = screen.getByTestId('timetable-canvas');

    // Slot 10 (600–660) renders at y=102..192, resize handle y=184..192.
    // Grabbing at y=130 gives offset.y=28 -> drop at y=147 puts slot top at 119 -> 611.3m -> 611.
    fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 460, clientY: 130, button: 0 });
    fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 460, clientY: 147 });
    fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 460, clientY: 147 });
    expect(props.onPlaceOrMoveSlot).toHaveBeenCalledWith(10, 611, 60);

    fireEvent.pointerDown(canvas, { pointerId: 2, clientX: 460, clientY: 188, button: 0 });
    fireEvent.pointerMove(canvas, { pointerId: 2, clientX: 460, clientY: 233 });
    fireEvent.pointerUp(canvas, { pointerId: 2, clientX: 460, clientY: 233 });
    expect(props.onResizeSlot).toHaveBeenCalledWith(10, 90);
  });

  it('dispatches slot play, remove, and left subtask toggle clicks without starting focus from left pane or placing slots', () => {
    const { props } = renderBoard({
      dailyState: makeDailyState({
        '10': { issueId: 10, startMinutes: 600, durationMinutes: 60 },
      }),
    });
    const canvas = screen.getByTestId('timetable-canvas');
    const playCalls = vi.mocked(spy.ctx.fillText).mock.calls.filter(([text]) => text === '▶');
    expect(playCalls).toHaveLength(1);
    const [, slotPlayX, slotPlayY] = playCalls[0] as [string, number, number];

    fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 293, clientY: 26, button: 0 });
    fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 293, clientY: 26 });
    expect(props.onStartFocus).not.toHaveBeenCalled();

    fireEvent.pointerDown(canvas, { pointerId: 4, clientX: slotPlayX, clientY: slotPlayY, button: 0 });
    fireEvent.pointerUp(canvas, { pointerId: 4, clientX: slotPlayX, clientY: slotPlayY });
    fireEvent.pointerDown(canvas, { pointerId: 2, clientX: 30, clientY: 96, button: 0 });
    fireEvent.pointerUp(canvas, { pointerId: 2, clientX: 30, clientY: 96 });
    fireEvent.pointerDown(canvas, { pointerId: 3, clientX: 933, clientY: 115, button: 0 });
    fireEvent.pointerUp(canvas, { pointerId: 3, clientX: 933, clientY: 115 });

    expect(props.onStartFocus).toHaveBeenCalledTimes(1);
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

  it('scrolls left and right panes independently on wheel events and prevents outer scroll', () => {
    const raf = installRafQueue();
    try {
      const manyIssues = Array.from({ length: 12 }, (_, index) => (
        makeEntity((index + 1) * 10, `Issue ${index + 1}`)
      ));
      renderBoard({
        data: makeBoardData(manyIssues, manyIssues.map((item) => item.id)),
        leftIssues: manyIssues,
      });
      const canvas = screen.getByTestId('timetable-canvas');

      const leftBoundaryWheel = new WheelEvent('wheel', {
        clientX: 120,
        clientY: 100,
        deltaY: -120,
        bubbles: true,
        cancelable: true,
      });
      canvas.dispatchEvent(leftBoundaryWheel);
      raf.flush();
      expect(leftBoundaryWheel.defaultPrevented).toBe(true);
      expect(spy.translateCalls.slice(-2)).toEqual([[0, -0], [0, -0]]);

      const leftWheel = new WheelEvent('wheel', {
        clientX: 120,
        clientY: 100,
        deltaY: 120,
        bubbles: true,
        cancelable: true,
      });
      canvas.dispatchEvent(leftWheel);
      raf.flush();
      expect(leftWheel.defaultPrevented).toBe(true);
      expect(spy.translateCalls.slice(-2)).toEqual([[0, -120], [0, -0]]);

      const rightWheel = new WheelEvent('wheel', {
        clientX: 520,
        clientY: 100,
        deltaY: 150,
        bubbles: true,
        cancelable: true,
      });
      canvas.dispatchEvent(rightWheel);
      raf.flush();
      expect(rightWheel.defaultPrevented).toBe(true);
      expect(spy.translateCalls.slice(-2)).toEqual([[0, -120], [0, -150]]);

      const rightOverScrollWheel = new WheelEvent('wheel', {
        clientX: 520,
        clientY: 100,
        deltaY: 500,
        bubbles: true,
        cancelable: true,
      });
      canvas.dispatchEvent(rightOverScrollWheel);
      raf.flush();
      expect(rightOverScrollWheel.defaultPrevented).toBe(true);
      expect(spy.translateCalls.slice(-2)).toEqual([[0, -120], [0, -198]]);
    } finally {
      raf.restore();
    }
  });

  it('registers a non-passive wheel listener on the canvas host and cleans it up on unmount', () => {
    const addSpy = vi.spyOn(HTMLDivElement.prototype, 'addEventListener');
    const removeSpy = vi.spyOn(HTMLDivElement.prototype, 'removeEventListener');
    try {
      const { unmount } = renderBoard();
      const host = screen.getByTestId('timetable-timeline-dropzone');
      const wheelCallIndex = addSpy.mock.calls.findIndex(
        (call, index) => call[0] === 'wheel' && addSpy.mock.instances[index] === host,
      );
      const wheelRegistration = wheelCallIndex >= 0 ? addSpy.mock.calls[wheelCallIndex] : undefined;
      expect(wheelRegistration?.[0]).toBe('wheel');
      expect(wheelRegistration?.[2]).toEqual({ passive: false });
      const registeredListener = wheelRegistration?.[1];

      const hostBoundaryWheel = new WheelEvent('wheel', {
        clientX: 520,
        clientY: 100,
        deltaY: -120,
        bubbles: true,
        cancelable: true,
      });
      host.dispatchEvent(hostBoundaryWheel);
      expect(hostBoundaryWheel.defaultPrevented).toBe(true);

      unmount();
      const removedWheel = removeSpy.mock.calls.find(
        (call, index) => (
          addSpy.mock.instances[wheelCallIndex] === removeSpy.mock.instances[index]
          && call[0] === 'wheel'
          && call[1] === registeredListener
        ),
      );
      expect(removedWheel?.[0]).toBe('wheel');
      expect(removedWheel?.[1]).toBe(registeredListener);
    } finally {
      addSpy.mockRestore();
      removeSpy.mockRestore();
    }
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
    expect(props.onPlaceOrMoveSlot).toHaveBeenCalledWith(10, 570, 30);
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
    expect(props.onPlaceOrMoveSlot).toHaveBeenCalledWith(10, 570, 30);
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

  it('slides a post-drop-sized timeline slot card snapped on the timeline without a dashed preview box', () => {
    const raf = installRafQueue();
    try {
      const { props } = renderBoard({
        snapMinutes: 1,
        dailyState: {
          ...makeDailyState(),
          dailyLogs: { '10': { unrecordedSeconds: 600, recordedSeconds: 0, extensionCount: 0 } },
        },
        expandedIssueIds: new Set([10]),
        cardDisplayMode: 'standard',
      });
      const canvas = screen.getByTestId('timetable-canvas');

      spy.drawnTexts.length = 0;
      spy.overlayTexts.length = 0;
      spy.overlayCardFills.length = 0;
      spy.dashedStrokeRects.length = 0;

      // Card 10 starts at y=10; grabbing at y=80 gives offset.y=70.
      // Moving to y=160 puts card top at 90 -> (90 - 12)/1.5 = 52m -> snapped 592 (09:52, y=90).
      fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 80, clientY: 80, button: 0 });
      fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 520, clientY: 160 });
      raf.flush();

      expect(spy.dashedStrokeRects).toHaveLength(0);
      expect(spy.overlayTexts.some((t) => t.startsWith('09:52–10:22'))).toBe(true);
      expect(spy.overlayCardFills[0].topY).toBe(90);
      expect(spy.overlayCardFills[0].bottomY - spy.overlayCardFills[0].topY).toBe(45);

      fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 520, clientY: 160 });
      expect(props.onPlaceOrMoveSlot).toHaveBeenCalledWith(10, 592, 30);
    } finally {
      raf.restore();
    }
  });

  it('draws only the period badge (without the duplicate HH:mm pill) while dragging over the timeline, and clears it on Escape', () => {
    const raf = installRafQueue();
    try {
      renderBoard({ snapMinutes: 1 });
      const canvas = screen.getByTestId('timetable-canvas');

      fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 80, clientY: 80, button: 0 });
      spy.drawnTexts.length = 0;
      fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 520, clientY: 160 });
      raf.flush();

      expect(spy.drawnTexts.filter((t) => t === '09:52')).toHaveLength(0);
      expect(spy.drawnTexts).toContain('09:52 – 10:22 (30m)');
      const badgeFill = spy.textFills.find((t) => t.text === '09:52 – 10:22 (30m)');
      expect(badgeFill?.fillStyle).toBe('#ffffff');

      fireEvent.keyDown(window, { key: 'Escape' });
      spy.drawnTexts.length = 0;
      raf.flush();
      expect(spy.drawnTexts.filter((t) => t.includes(' – '))).toHaveLength(0);
    } finally {
      raf.restore();
    }
  });

  it('draws and updates the period badge while resizing a slot from its bottom handle and clears it on release', () => {
    const raf = installRafQueue();
    try {
      const { props } = renderBoard({
        snapMinutes: 1,
        dailyState: makeDailyState({
          '10': { issueId: 10, startMinutes: 600, durationMinutes: 60 },
        }),
      });
      const canvas = screen.getByTestId('timetable-canvas');

      // Slot 10 (600–660) resize handle sits at y=184..192.
      fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 460, clientY: 188, button: 0 });
      expect(canvas.classList.contains('is-dragging')).toBe(true);
      spy.drawnTexts.length = 0;
      spy.textFills.length = 0;
      fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 460, clientY: 233 });
      raf.flush();

      expect(spy.drawnTexts).toContain('10:00 – 11:30 (90m)');
      expect(spy.textFills.find((t) => t.text === '10:00 – 11:30 (90m)')?.fillStyle).toBe('#ffffff');

      fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 460, clientY: 233 });
      expect(canvas.classList.contains('is-dragging')).toBe(false);
      expect(props.onResizeSlot).toHaveBeenCalledWith(10, 90);
    } finally {
      raf.restore();
    }
  });

  it('clears the resize period badge and is-dragging class on Escape without resizing', () => {
    const raf = installRafQueue();
    try {
      const { props } = renderBoard({
        snapMinutes: 1,
        dailyState: makeDailyState({
          '10': { issueId: 10, startMinutes: 600, durationMinutes: 60 },
        }),
      });
      const canvas = screen.getByTestId('timetable-canvas');

      fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 460, clientY: 188, button: 0 });
      spy.drawnTexts.length = 0;
      fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 460, clientY: 233 });
      raf.flush();
      expect(spy.drawnTexts).toContain('10:00 – 11:30 (90m)');
      expect(canvas.classList.contains('is-dragging')).toBe(true);

      fireEvent.keyDown(window, { key: 'Escape' });
      spy.drawnTexts.length = 0;
      raf.flush();
      expect(canvas.classList.contains('is-dragging')).toBe(false);
      expect(spy.drawnTexts.filter((t) => t.includes(' – '))).toHaveLength(0);
      expect(props.onResizeSlot).not.toHaveBeenCalled();
    } finally {
      raf.restore();
    }
  });

  it('omits the drop time badge while dragging outside the timeline', () => {
    const raf = installRafQueue();
    try {
      renderBoard({ snapMinutes: 1 });
      const canvas = screen.getByTestId('timetable-canvas');

      fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 80, clientY: 80, button: 0 });
      spy.drawnTexts.length = 0;
      fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 100, clientY: 200 });
      raf.flush();

      expect(spy.drawnTexts.filter((t) => t.includes(' – '))).toHaveLength(0);
    } finally {
      raf.restore();
    }
  });

  it('hides the original stationary slot while sliding an existing slot card to its snapped target', () => {
    const raf = installRafQueue();
    try {
      const { props } = renderBoard({
        snapMinutes: 1,
        dailyState: makeDailyState({
          '10': { issueId: 10, startMinutes: 600, durationMinutes: 60 },
        }),
      });
      const canvas = screen.getByTestId('timetable-canvas');

      spy.drawnTexts.length = 0;
      spy.overlayTexts.length = 0;
      spy.overlayCardFills.length = 0;
      spy.dashedStrokeRects.length = 0;

      // Slot 10 (600–660) renders at y=102..192; grabbing at y=130 gives offset.y=28.
      // Moving to y=147 puts slot top at 119 -> (119 - 12)/1.5 = 71.3m -> snapped 611 (10:11, y=118.5).
      fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 460, clientY: 130, button: 0 });
      fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 460, clientY: 147 });
      raf.flush();

      expect(spy.dashedStrokeRects).toHaveLength(0);
      expect(spy.drawnTexts.some((t) => t.startsWith('10:00–11:00'))).toBe(false);
      expect(spy.overlayTexts.some((t) => t.startsWith('10:11–11:11'))).toBe(true);
      expect(spy.overlayCardFills[0].bottomY - spy.overlayCardFills[0].topY).toBe(90);

      fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 460, clientY: 147 });
      expect(props.onPlaceOrMoveSlot).toHaveBeenCalledWith(10, 611, 60);
    } finally {
      raf.restore();
    }
  });

  it('draws a post-drop slot-sized floating card while dragging outside the timeline', () => {
    const raf = installRafQueue();
    try {
      renderBoard({
        dailyState: makeDailyState(),
        expandedIssueIds: new Set([10]),
        cardDisplayMode: 'standard',
      });
      const canvas = screen.getByTestId('timetable-canvas');

      spy.overlayTexts.length = 0;
      spy.overlayCardFills.length = 0;

      // Staying within left pane (x=140) keeps previewStartMinutes null.
      fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 80, clientY: 20, button: 0 });
      fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 140, clientY: 120 });
      raf.flush();

      expect(spy.overlayTexts.some((t) => t.includes('Alpha'))).toBe(true);
      expect(spy.overlayCardFills[0].bottomY - spy.overlayCardFills[0].topY).toBe(45);
    } finally {
      raf.restore();
    }
  });

  it('highlights the left pane and removes a placed slot when dragged onto the left pane', () => {
    const raf = installRafQueue();
    try {
      const { props } = renderBoard({
        dailyState: makeDailyState({
          '10': { issueId: 10, startMinutes: 600, durationMinutes: 60 },
        }),
      });
      const canvas = screen.getByTestId('timetable-canvas');
      spy.dashedStrokeRects.length = 0;

      // Slot 10 (600–660) renders at y=102..192 in the right pane.
      fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 460, clientY: 130, button: 0 });
      fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 120, clientY: 160 });
      raf.flush();

      expect(spy.dashedStrokeRects).toHaveLength(1);
      expect(spy.dashedStrokeRects[0].leftX).toBeLessThan(320);
      expect(spy.dashedStrokeRects[0].rightX).toBeLessThanOrEqual(320);

      fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 120, clientY: 160 });
      expect(props.onRemoveSlot).toHaveBeenCalledWith(10);
      expect(props.onPlaceOrMoveSlot).not.toHaveBeenCalled();
    } finally {
      raf.restore();
    }
  });

  it('removes a placed slot dropped onto an empty or scrolled left pane', () => {
    const { props } = renderBoard({
      leftIssues: [],
      dailyState: makeDailyState({
        '10': { issueId: 10, startMinutes: 600, durationMinutes: 60 },
      }),
    });
    const canvas = screen.getByTestId('timetable-canvas');

    fireEvent.wheel(canvas, { clientX: 120, clientY: 100, deltaY: 120 });
    fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 460, clientY: 130, button: 0 });
    fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 100, clientY: 200 });
    fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 100, clientY: 200 });

    expect(props.onRemoveSlot).toHaveBeenCalledWith(10);
    expect(props.onPlaceOrMoveSlot).not.toHaveBeenCalled();
  });

  it('does not highlight or remove a slot when dragging a left-pane card onto the left pane', () => {
    const raf = installRafQueue();
    try {
      const { props } = renderBoard({
        dailyState: makeDailyState({
          '10': { issueId: 10, startMinutes: 600, durationMinutes: 60 },
        }),
      });
      const canvas = screen.getByTestId('timetable-canvas');
      spy.dashedStrokeRects.length = 0;

      fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 80, clientY: 40, button: 0 });
      fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 150, clientY: 180 });
      raf.flush();
      fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 150, clientY: 180 });

      expect(spy.dashedStrokeRects).toHaveLength(0);
      expect(props.onRemoveSlot).not.toHaveBeenCalled();
      expect(props.onPlaceOrMoveSlot).not.toHaveBeenCalled();
    } finally {
      raf.restore();
    }
  });

  it('cancels slot removal on Escape, pointercancel, lostpointercapture, or hour-rail release', () => {
    const { props } = renderBoard({
      dailyState: makeDailyState({
        '10': { issueId: 10, startMinutes: 600, durationMinutes: 60 },
      }),
    });
    const canvas = screen.getByTestId('timetable-canvas');

    fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 460, clientY: 130, button: 0 });
    fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 120, clientY: 160 });
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 120, clientY: 160 });

    fireEvent.pointerDown(canvas, { pointerId: 2, clientX: 460, clientY: 130, button: 0 });
    fireEvent.pointerMove(canvas, { pointerId: 2, clientX: 120, clientY: 160 });
    fireEvent.pointerCancel(canvas, { pointerId: 2 });

    fireEvent.pointerDown(canvas, { pointerId: 3, clientX: 460, clientY: 130, button: 0 });
    fireEvent.pointerMove(canvas, { pointerId: 3, clientX: 120, clientY: 160 });
    fireEvent.lostPointerCapture(canvas, { pointerId: 3 });

    fireEvent.pointerDown(canvas, { pointerId: 4, clientX: 460, clientY: 130, button: 0 });
    fireEvent.pointerMove(canvas, { pointerId: 4, clientX: 340, clientY: 160 });
    fireEvent.pointerUp(canvas, { pointerId: 4, clientX: 340, clientY: 160 });

    expect(canvas.style.cursor).toBe('default');
    expect(props.onRemoveSlot).not.toHaveBeenCalled();
    expect(props.onPlaceOrMoveSlot).not.toHaveBeenCalled();
  });

  it('dispatches edit, delete, view, inline popup, and subtask actions while respecting permissions and busyIssueIds', () => {
    const onView = vi.fn();
    const onEdit = vi.fn();
    const onDelete = vi.fn();
    const onPriorityClick = vi.fn();
    const onDateClick = vi.fn();
    const onProgressClick = vi.fn();
    const onSubtaskToggle = vi.fn();

    const parentEntity = makeEntity(10, 'Alpha', {
      priority_id: 2,
      priority_name: 'Normal',
      due_date: '2027-01-15',
      done_ratio: 40,
      can_log_time: true,
      permissions: { can_move: true, can_edit: true, can_delete: true, can_edit_done_ratio: true },
    });
    const childEntity = makeEntity(11, 'Alpha Child', {
      parent_id: 10,
      permissions: { can_move: true, can_edit: true, can_delete: true, can_edit_done_ratio: true },
    });
    const dataWithPerms = makeBoardData([parentEntity, childEntity], [10], { '10': [11] });

    const { props } = renderBoard({
      data: dataWithPerms,
      leftIssues: [parentEntity],
      dailyState: makeDailyState({
        '10': { issueId: 10, startMinutes: 600, durationMinutes: 60 },
      }),
      expandedIssueIds: new Set([10]),
      onView,
      onEdit,
      onDelete,
      onPriorityClick,
      onDateClick,
      onProgressClick,
      onSubtaskToggle,
    });

    const leftCard = screen.getByTestId('timetable-left-card-10');
    fireEvent.click(leftCard.querySelector('button[aria-label="View #10"]')!);
    fireEvent.click(leftCard.querySelector('button[aria-label="Priority #10"]')!);
    fireEvent.click(leftCard.querySelector('button[aria-label="Due date #10"]')!);
    fireEvent.click(leftCard.querySelector('button[aria-label="Done ratio #10"]')!);
    fireEvent.click(leftCard.querySelector('button[aria-label="Edit #10"]')!);
    fireEvent.click(leftCard.querySelector('button[aria-label="Delete #10"]')!);
    fireEvent.click(leftCard.querySelector('button[aria-label="Toggle subtask #11"]')!);

    expect(onView).toHaveBeenCalledWith(10);
    expect(onPriorityClick).toHaveBeenCalledWith(10, 2, expect.any(Number), expect.any(Number), expect.any(HTMLElement));
    expect(onDateClick).toHaveBeenCalledWith(10, '2027-01-15', expect.any(Number), expect.any(Number), expect.any(HTMLElement));
    expect(onProgressClick).toHaveBeenCalledWith(10, 40, expect.any(Number), expect.any(Number), expect.any(HTMLElement));
    expect(onEdit).toHaveBeenCalledWith(10);
    expect(onDelete).toHaveBeenCalledWith(10);
    expect(onSubtaskToggle).toHaveBeenCalledWith(11, false);
    expect(props.onPlaceOrMoveSlot).not.toHaveBeenCalled();

    const slot = screen.getByTestId('timetable-slot-10');
    expect(slot.querySelector('button[aria-label="Delete slot #10"]')).toBeNull();
    fireEvent.click(slot.querySelector('button[aria-label="View slot #10"]')!);
    fireEvent.click(slot.querySelector('button[aria-label="Edit slot #10"]')!);
    fireEvent.click(slot.querySelector('button[aria-label="Priority slot #10"]')!);
    fireEvent.click(slot.querySelector('button[aria-label="Due date slot #10"]')!);
    fireEvent.click(slot.querySelector('button[aria-label="Done ratio slot #10"]')!);
    expect(onView).toHaveBeenCalledTimes(2);
    expect(onEdit).toHaveBeenCalledTimes(2);
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(onPriorityClick).toHaveBeenCalledTimes(2);
    expect(onDateClick).toHaveBeenCalledTimes(2);
    expect(onProgressClick).toHaveBeenCalledTimes(2);
    expect(props.onRemoveSlot).not.toHaveBeenCalled();

    cleanup();
    onEdit.mockClear();
    onDelete.mockClear();
    renderBoard({
      data: dataWithPerms,
      leftIssues: [parentEntity],
      dailyState: makeDailyState({
        '10': { issueId: 10, startMinutes: 600, durationMinutes: 60 },
      }),
      busyIssueIds: new Set([10]),
      onEdit,
      onDelete,
    });
    const busyLeft = screen.getByTestId('timetable-left-card-10');
    expect((busyLeft.querySelector('button[aria-label="Edit #10"]') as HTMLButtonElement).disabled).toBe(true);
    expect((busyLeft.querySelector('button[aria-label="Delete #10"]') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(busyLeft.querySelector('button[aria-label="Edit #10"]')!);
    expect(onEdit).not.toHaveBeenCalled();
  });

  it('hides edit and delete actions when permissions are denied', () => {
    const readOnlyParent = makeEntity(10, 'Alpha', {
      permissions: { can_move: true, can_edit: false, can_delete: false, can_edit_done_ratio: false },
    });
    const readOnlyData = makeBoardData([readOnlyParent], [10]);

    renderBoard({
      data: readOnlyData,
      leftIssues: [readOnlyParent],
      dailyState: makeDailyState({
        '10': { issueId: 10, startMinutes: 600, durationMinutes: 60 },
      }),
      onEdit: vi.fn(),
      onDelete: vi.fn(),
      onPriorityClick: vi.fn(),
      onDateClick: vi.fn(),
      onProgressClick: vi.fn(),
    });

    const leftCard = screen.getByTestId('timetable-left-card-10');
    expect(leftCard.querySelector('button[aria-label="Edit #10"]')).toBeNull();
    expect(leftCard.querySelector('button[aria-label="Delete #10"]')).toBeNull();
    expect(leftCard.querySelector('button[aria-label="Priority #10"]')).toBeNull();
    expect(leftCard.querySelector('button[aria-label="Due date #10"]')).toBeNull();
    expect(leftCard.querySelector('button[aria-label="Done ratio #10"]')).toBeNull();

    const slot = screen.getByTestId('timetable-slot-10');
    expect(slot.querySelector('button[aria-label="Edit slot #10"]')).toBeNull();
    expect(slot.querySelector('button[aria-label="Delete slot #10"]')).toBeNull();
  });

  it('uses Kanban-aligned hover and drag cursors and resets to default on pointerleave', () => {
    renderBoard({
      dailyState: makeDailyState({
        '10': { issueId: 10, startMinutes: 600, durationMinutes: 60 },
      }),
    });
    const canvas = screen.getByTestId('timetable-canvas');

    fireEvent.pointerMove(canvas, { clientX: 80, clientY: 60 });
    expect(canvas.style.cursor).toBe('move');

    fireEvent.pointerMove(canvas, { clientX: 60, clientY: 22 });
    expect(canvas.style.cursor).toBe('pointer');

    fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 80, clientY: 60, button: 0 });
    fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 120, clientY: 120 });
    expect(canvas.style.cursor).toBe('move');

    fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 120, clientY: 120 });
    fireEvent.pointerLeave(canvas);
    expect(canvas.style.cursor).toBe('default');
  });

  it('re-synchronizes cursor after pointerup over a card and after wheel scroll without pointermove', () => {
    const raf = installRafQueue();
    try {
      const manyIssues = Array.from({ length: 12 }, (_, index) => (
        makeEntity((index + 1) * 10, `Issue ${index + 1}`)
      ));
      renderBoard({
        data: makeBoardData(manyIssues, manyIssues.map((item) => item.id)),
        leftIssues: manyIssues,
      });
      const canvas = screen.getByTestId('timetable-canvas');

      // Click without dragging on card 10 body -> cursor stays 'move'
      fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 80, clientY: 60, button: 0 });
      fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 80, clientY: 60 });
      expect(canvas.style.cursor).toBe('move');

      // Hover top empty gap (above card 10 at y=10) then scroll down so card 10 slides under pointer
      fireEvent.pointerMove(canvas, { clientX: 80, clientY: 6 });
      expect(canvas.style.cursor).toBe('default');
      fireEvent.wheel(canvas, { clientX: 80, clientY: 6, deltaY: 50 });
      raf.flush();
      expect(canvas.style.cursor).toBe('move');
    } finally {
      raf.restore();
    }
  });

  it('draws light-theme timeline background, solid 1h gridlines, and dashed 30m gridlines', () => {
    renderBoard({ colorTheme: 'light', fixedBands: [] });

    const bgFill = spy.fillRectCalls.find((call) => call.x >= 320 && call.width > 200 && call.height > 200);
    expect(bgFill?.fillStyle).toBe('#f8fafc');
    expect(spy.lineStrokes.filter((line) => line.strokeStyle === '#e2e8f0' && line.dash.length === 0)).toHaveLength(10);
    expect(spy.lineStrokes.filter((line) => line.strokeStyle === '#f1f5f9' && line.dash.length > 0)).toHaveLength(9);
  });

  it('draws a non-15-minute band at minute precision with its exact time label', () => {
    renderBoard({
      colorTheme: 'light',
      fixedBands: [{ id: 'odd', startMinutes: 620, endMinutes: 635, label: 'Short', tone: 'neutral' }],
    });

    const bandFills = spy.fillRectCalls.filter((call) => call.fillStyle === '#f1f5f9' && call.x >= 320);
    expect(bandFills).toHaveLength(1);
    expect(bandFills[0].height).toBe(15 * PIXELS_PER_MINUTE);
    expect(spy.textFills).toContainEqual({ text: '10:20–10:35 Short', fillStyle: '#64748b' });
  });

  it('draws both neutral and break fixed bands with recessed background, dashed border, no shadow, and #64748b text', () => {
    renderBoard({
      colorTheme: 'light',
      fixedBands: [
        { id: 'triage', startMinutes: 540, endMinutes: 585, label: 'Triage', tone: 'neutral' },
        { id: 'lunch', startMinutes: 720, endMinutes: 780, label: 'Lunch', tone: 'break' },
      ],
    });

    const bandFills = spy.fillRectCalls.filter((call) => call.fillStyle === '#f1f5f9' && call.x >= 320);
    expect(bandFills).toHaveLength(2);
    expect(bandFills.every((call) => call.shadowBlur === 0 && call.globalAlpha === 1)).toBe(true);
    expect(spy.dashedBorderRects.filter((rect) => rect.strokeStyle === '#cbd5e1')).toHaveLength(2);
    expect(spy.textFills).toContainEqual({ text: '09:00–09:45 Triage', fillStyle: '#64748b' });
    expect(spy.textFills).toContainEqual({ text: '12:00–13:00 Lunch', fillStyle: '#64748b' });
  });

  it('falls back to dark palette colors when colorTheme is dark', () => {
    renderBoard({
      colorTheme: 'dark',
      fixedBands: [
        { id: 'triage', startMinutes: 540, endMinutes: 585, label: 'Triage', tone: 'neutral' },
      ],
    });

    const bgFill = spy.fillRectCalls.find((call) => call.x >= 320 && call.width > 200 && call.height > 200);
    expect(bgFill?.fillStyle).not.toBe('#f8fafc');
    expect(spy.fillRectCalls.some((call) => call.fillStyle === '#f1f5f9' && call.x >= 320)).toBe(false);
    expect(spy.lineStrokes.some((line) => line.strokeStyle === '#f1f5f9')).toBe(false);
  });

  it('uses defaultSlotDurationMinutes for the drag preview badge and dropped slot duration', () => {
    const raf = installRafQueue();
    const onPlaceOrMoveSlot = vi.fn();
    try {
      renderBoard({ snapMinutes: 1, defaultSlotDurationMinutes: 20, onPlaceOrMoveSlot });
      const canvas = screen.getByTestId('timetable-canvas');

      fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 80, clientY: 80, button: 0 });
      spy.drawnTexts.length = 0;
      fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 520, clientY: 160 });
      raf.flush();

      expect(spy.drawnTexts).toContain('09:52 – 10:12 (20m)');

      fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 520, clientY: 160 });
      expect(onPlaceOrMoveSlot).toHaveBeenCalledWith(10, 592, 20);
    } finally {
      raf.restore();
    }
  });

  it('keeps preview badge and committed slot duration identical when snapMinutes is 15 and defaultSlotDurationMinutes is 20', () => {
    const raf = installRafQueue();
    const range = { startMinutes: 540, endMinutes: 1080 };
    let committedState = createEmptyTimetableDailyState('2026-05-01', 100);
    const onPlaceOrMoveSlot = vi.fn((issueId: number, startMinutes: number, durationMinutes?: number) => {
      committedState = placeOrMoveSlot(
        committedState,
        issueId,
        startMinutes,
        durationMinutes ?? 30,
        200,
        15,
        range,
      );
    });
    try {
      renderBoard({
        dailyState: committedState,
        snapMinutes: 15,
        defaultSlotDurationMinutes: 20,
        timelineRange: range,
        onPlaceOrMoveSlot,
      });
      const canvas = screen.getByTestId('timetable-canvas');

      // Card 10 starts at y=10; grabbing at y=80 gives offset.y=70.
      // Moving to y=172 puts card top at 102 -> (102 - 12)/1.5 = 60m -> snapped 600 (10:00).
      fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 80, clientY: 80, button: 0 });
      spy.drawnTexts.length = 0;
      fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 520, clientY: 172 });
      raf.flush();

      expect(spy.drawnTexts).toContain('10:00 – 10:20 (20m)');

      fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 520, clientY: 172 });
      expect(onPlaceOrMoveSlot).toHaveBeenCalledWith(10, 600, 20);
      expect(committedState.slots['10']).toEqual({
        issueId: 10,
        startMinutes: 600,
        durationMinutes: 20,
      });
    } finally {
      raf.restore();
    }
  });

  it('clamps preview badge and dropped duration to the timeline end when defaultSlotDurationMinutes overflows', () => {
    const raf = installRafQueue();
    const onPlaceOrMoveSlot = vi.fn();
    try {
      renderBoard({
        snapMinutes: 15,
        defaultSlotDurationMinutes: 60,
        timelineRange: { startMinutes: 540, endMinutes: 1080 },
        onPlaceOrMoveSlot,
      });
      const canvas = screen.getByTestId('timetable-canvas');

      fireEvent.wheel(canvas, { clientX: 520, clientY: 300, deltaY: 300 });
      raf.flush();

      fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 80, clientY: 20, button: 0 });
      spy.drawnTexts.length = 0;
      fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 520, clientY: 589 });
      raf.flush();

      expect(spy.drawnTexts).toContain('17:30 – 18:00 (30m)');

      fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 520, clientY: 589 });
      expect(onPlaceOrMoveSlot).toHaveBeenCalledWith(10, 1050, 30);
    } finally {
      raf.restore();
    }
  });

  it('raises the canvas above the left-pane header only while dragging and clears it on release or Escape', () => {
    const raf = installRafQueue();
    try {
      renderBoard({
        leftPaneHeader: <span>Unplaced only</span>,
        leftPaneHeaderAriaLabel: 'Target issues',
      });
      const canvas = screen.getByTestId('timetable-canvas');
      expect(canvas.classList.contains('is-dragging')).toBe(false);

      fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 80, clientY: 80, button: 0 });
      expect(canvas.classList.contains('is-dragging')).toBe(false);

      fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 520, clientY: 80 });
      raf.flush();
      expect(canvas.classList.contains('is-dragging')).toBe(true);

      fireEvent.keyDown(window, { key: 'Escape' });
      expect(canvas.classList.contains('is-dragging')).toBe(false);

      fireEvent.pointerDown(canvas, { pointerId: 2, clientX: 80, clientY: 80, button: 0 });
      fireEvent.pointerMove(canvas, { pointerId: 2, clientX: 520, clientY: 160 });
      expect(canvas.classList.contains('is-dragging')).toBe(true);

      fireEvent.pointerUp(canvas, { pointerId: 2, clientX: 520, clientY: 160 });
      expect(canvas.classList.contains('is-dragging')).toBe(false);
    } finally {
      raf.restore();
    }
  });

  describe('current time line', () => {
    const originalVisibilityState = Object.getOwnPropertyDescriptor(document, 'visibilityState');

    const localTime = (hour: number, minute: number, second = 0) =>
      new Date(2027, 0, 2, hour, minute, second, 0);

    const findCurrentTimeLines = (color = '#ef4444') =>
      spy.lineStrokes.filter((line) => line.strokeStyle === color && line.lineWidth === 2 && line.dash.length === 0);

    const clearDrawSpy = () => {
      spy.lineStrokes.length = 0;
      spy.arcCalls.length = 0;
      spy.drawEvents.length = 0;
      spy.drawnTexts.length = 0;
    };

    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(localTime(10, 30, 0));
    });

    afterEach(() => {
      vi.useRealTimers();
      if (originalVisibilityState) {
        Object.defineProperty(document, 'visibilityState', originalVisibilityState);
      }
    });

    it('draws the red line and left dot above placed slots in light theme', () => {
      const slotState = {
        ...createEmptyTimetableDailyState('2027-01-02', 100),
        slots: { '10': { issueId: 10, startMinutes: 600, durationMinutes: 60 } },
      };
      renderBoard({ colorTheme: 'light', dailyState: slotState });

      const expectedY = minutesToTimelineY(630);
      const lineIndex = spy.drawEvents.findIndex(
        (event) => event.kind === 'line' && event.strokeStyle === '#ef4444' && event.y === expectedY,
      );
      const slotTextIndex = spy.drawEvents.findIndex(
        (event) => event.kind === 'text' && event.text?.includes('#10'),
      );

      expect(findCurrentTimeLines('#ef4444')).toEqual([{ y: expectedY, strokeStyle: '#ef4444', dash: [], lineWidth: 2 }]);
      expect(spy.arcCalls).toContainEqual({ x: 376, y: expectedY, radius: 4 });
      expect(lineIndex).toBeGreaterThan(slotTextIndex);
    });

    it('updates automatically when a minute passes and when the tab becomes visible', () => {
      renderBoard({ colorTheme: 'light' });

      clearDrawSpy();
      act(() => {
        vi.advanceTimersByTime(60_000);
      });
      const afterMinute = findCurrentTimeLines('#ef4444');
      expect(afterMinute[afterMinute.length - 1]?.y).toBe(minutesToTimelineY(631));

      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
      vi.setSystemTime(localTime(11, 15, 0));
      clearDrawSpy();
      act(() => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
        document.dispatchEvent(new Event('visibilitychange'));
      });
      const afterVisibility = findCurrentTimeLines('#ef4444');
      expect(afterVisibility[afterVisibility.length - 1]?.y).toBe(minutesToTimelineY(675));
    });

    it('positions the line using a custom timelineRange', () => {
      const range = { startMinutes: 420, endMinutes: 1200 };
      vi.setSystemTime(localTime(8, 0, 0));

      renderBoard({ colorTheme: 'light', timelineRange: range });

      expect(findCurrentTimeLines('#ef4444').map((line) => line.y)).toEqual([minutesToTimelineY(480, range)]);
    });

    it('uses the dark theme danger color when colorTheme is dark', () => {
      renderBoard({ colorTheme: 'dark' });

      expect(findCurrentTimeLines('#f87171').map((line) => line.y)).toEqual([minutesToTimelineY(630)]);
      expect(findCurrentTimeLines('#ef4444')).toEqual([]);
    });

    it.each([
      [8, 59],
      [18, 1],
    ])('hides the line when current time %i:%i is outside the default range', (hour, minute) => {
      vi.setSystemTime(localTime(hour, minute, 0));

      renderBoard({ colorTheme: 'light' });

      expect(findCurrentTimeLines('#ef4444')).toEqual([]);
      expect(spy.arcCalls).toEqual([]);
    });

    it.each([
      [9, 0, 540],
      [18, 0, 1080],
    ])('shows the line at range boundary %i:%i', (hour, minute, minutes) => {
      vi.setSystemTime(localTime(hour, minute, 0));

      renderBoard({ colorTheme: 'light' });

      expect(findCurrentTimeLines('#ef4444').map((line) => line.y)).toEqual([minutesToTimelineY(minutes)]);
    });

    it('keeps slots interactive and renders drag preview and indicator above the red line', () => {
      const raf = installRafQueue();
      const onPlaceOrMoveSlot = vi.fn();
      const slotState = {
        ...createEmptyTimetableDailyState('2027-01-02', 100),
        slots: { '10': { issueId: 10, startMinutes: 600, durationMinutes: 60 } },
      };
      try {
        renderBoard({ colorTheme: 'light', dailyState: slotState, onPlaceOrMoveSlot });
        const canvas = screen.getByTestId('timetable-canvas');
        const slotCenterY = minutesToTimelineY(630);

        fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 520, clientY: slotCenterY, button: 0 });
        clearDrawSpy();
        fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 520, clientY: slotCenterY + 45 });
        raf.flush();

        const redLineIndex = spy.drawEvents.findIndex(
          (event) => event.kind === 'line' && event.strokeStyle === '#ef4444',
        );
        const overlayIndex = spy.drawEvents.findIndex((event) => event.kind === 'overlay');
        const badgeIndex = spy.drawEvents.findIndex(
          (event) => event.kind === 'text' && event.text?.includes('10:30 – 11:30'),
        );
        expect(redLineIndex).toBeGreaterThanOrEqual(0);
        expect(overlayIndex).toBeGreaterThan(redLineIndex);
        expect(badgeIndex).toBeGreaterThan(redLineIndex);

        fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 520, clientY: slotCenterY + 45 });
        expect(onPlaceOrMoveSlot).toHaveBeenCalledWith(10, 630, 60);
      } finally {
        raf.restore();
      }
    });
  });

  describe('multi-day columns', () => {
    const fiveDayColumns = [
      { date: '2026-05-09', offsetDays: -1, role: 'yesterday' as const },
      { date: '2026-05-10', offsetDays: 0, role: 'today' as const },
      { date: '2026-05-11', offsetDays: 1, role: 'future' as const },
      { date: '2026-05-12', offsetDays: 2, role: 'future' as const },
      { date: '2026-05-13', offsetDays: 3, role: 'future' as const },
    ];

    it('renders day column headers in order and draws current time line only across the today column', () => {
      vi.setSystemTime(new Date(2026, 4, 10, 10, 30, 0));
      const raf = installRafQueue();
      try {
        renderBoard({
          dayColumns: fiveDayColumns,
          dailyState: {
            version: 1,
            date: '2026-05-10',
            updatedAt: 1,
            slots: { '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 } },
            slotsByDate: {
              '2026-05-09': { '20': { issueId: 20, startMinutes: 660, durationMinutes: 30 } },
              '2026-05-10': { '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 } },
            },
            dailyLogs: {},
            timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
          },
        });
        raf.flush();

        expect(screen.getByTestId('timetable-day-header-2026-05-09').textContent).toBe('Yesterday 05/09');
        expect(screen.getByTestId('timetable-day-header-2026-05-10').textContent).toBe('Today 05/10');
        expect(screen.getByTestId('timetable-day-header-2026-05-11').textContent).toBe('+1d 05/11');
        expect(screen.getByTestId('timetable-day-header-2026-05-12').textContent).toBe('+2d 05/12');
        expect(screen.getByTestId('timetable-day-header-2026-05-13').textContent).toBe('+3d 05/13');

        // Right dropzone width = 960 - 320 - 56 - 12 = 572, split across 5 cols = 114.4 each.
        // Today column (index 1) spans x = 376 + 114.4 = 490.4 to 604.8.
        const redLine = spy.drawEvents.find(
          (event) => event.kind === 'line' && event.strokeStyle === '#ef4444',
        );
        expect(redLine?.leftX).toBeCloseTo(490.4, 0);
        expect(redLine?.rightX).toBeCloseTo(604.8, 0);
      } finally {
        raf.restore();
      }
    });

    it('labels a non-yesterday past column as Last day while keeping yesterday protection', () => {
      const raf = installRafQueue();
      try {
        renderBoard({
          dayColumns: [
            { date: '2026-05-08', offsetDays: -3, role: 'yesterday' as const },
            { date: '2026-05-11', offsetDays: 0, role: 'today' as const },
          ],
          dailyState: {
            version: 1,
            date: '2026-05-11',
            updatedAt: 1,
            slots: {},
            slotsByDate: {
              '2026-05-08': { '20': { issueId: 20, startMinutes: 600, durationMinutes: 30 } },
            },
            dailyLogs: {},
            timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
          },
        });
        raf.flush();

        expect(screen.getByTestId('timetable-day-header-2026-05-08').textContent).toBe('Last day 05/08');
        expect(screen.getByTestId('timetable-day-header-2026-05-11').textContent).toBe('Today 05/11');
        expect(screen.getByTestId('timetable-slot-20').getAttribute('data-protected')).toBe('true');
      } finally {
        raf.restore();
      }
    });

    it('draws a fixed band across the full multi-day dropzone width', () => {
      const raf = installRafQueue();
      try {
        renderBoard({
          colorTheme: 'light',
          dayColumns: fiveDayColumns,
          fixedBands: [{ id: 'all', startMinutes: 540, endMinutes: 585, label: 'All days', tone: 'neutral' }],
        });
        raf.flush();

        const bandFills = spy.fillRectCalls.filter((call) => call.fillStyle === '#f1f5f9' && call.x >= 320);
        expect(new Set(bandFills.map((call) => Math.round(call.x)))).toEqual(new Set([376]));
        expect(new Set(bandFills.map((call) => Math.round(call.width)))).toEqual(new Set([572]));
      } finally {
        raf.restore();
      }
    });

    it('drops left card onto +1d column, moves across dates, and cancels on Escape', () => {
      const onPlaceOrMoveSlotOnDate = vi.fn();
      const raf = installRafQueue();
      try {
        renderBoard({
          dayColumns: fiveDayColumns.slice(0, 3),
          dailyState: {
            version: 1,
            date: '2026-05-10',
            updatedAt: 1,
            slots: { '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 } },
            slotsByDate: {
              '2026-05-10': { '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 } },
            },
            dailyLogs: {},
            timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
          },
          onPlaceOrMoveSlotOnDate,
        });
        const canvas = screen.getByTestId('timetable-canvas');

        // Left card #20 is the second card; drop onto +1d column (index 2: x around 850).
        // Right dropzone width = 572, 3 cols -> 190.67 each: col 0 [376, 566.67], col 1 [566.67, 757.33], col 2 [757.33, 948].
        const todaySlotCenterY = 28 + 12 + (615 - 540) * 1.5;
        fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 640, clientY: todaySlotCenterY, button: 0 });
        fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 840, clientY: todaySlotCenterY });
        raf.flush();
        fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 840, clientY: todaySlotCenterY });

        expect(onPlaceOrMoveSlotOnDate).toHaveBeenCalledWith('2026-05-11', 10, 600, 30);

        onPlaceOrMoveSlotOnDate.mockClear();
        fireEvent.pointerDown(canvas, { pointerId: 2, clientX: 640, clientY: todaySlotCenterY, button: 0 });
        fireEvent.pointerMove(canvas, { pointerId: 2, clientX: 840, clientY: todaySlotCenterY });
        fireEvent.keyDown(window, { key: 'Escape' });
        fireEvent.pointerUp(canvas, { pointerId: 2, clientX: 840, clientY: todaySlotCenterY });
        expect(onPlaceOrMoveSlotOnDate).not.toHaveBeenCalled();
      } finally {
        raf.restore();
      }
    });

    it('renders yesterday open slots as protected (no play or resize), hides closed yesterday slots, and blocks drops onto yesterday', () => {
      const onPlaceOrMoveSlotOnDate = vi.fn();
      const closedEntity = makeEntity(30, 'Closed Yesterday', { is_closed: true, status_is_closed: true });
      const dataWithClosed = makeBoardData([makeEntity(10, 'Alpha'), makeEntity(20, 'Beta'), closedEntity], [10, 20, 30]);
      const raf = installRafQueue();
      try {
        renderBoard({
          data: dataWithClosed,
          closedIssueIds: new Set([30]),
          dayColumns: fiveDayColumns.slice(0, 3),
          dailyState: {
            version: 1,
            date: '2026-05-10',
            updatedAt: 1,
            slots: {},
            slotsByDate: {
              '2026-05-09': {
                '20': { issueId: 20, startMinutes: 600, durationMinutes: 30 },
                '30': { issueId: 30, startMinutes: 660, durationMinutes: 30 },
              },
            },
            dailyLogs: {},
            timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
          },
          onStartFocus: vi.fn(),
          onPlaceOrMoveSlotOnDate,
        });
        raf.flush();

        const yesterdaySlot = screen.getByTestId('timetable-slot-20');
        expect(yesterdaySlot.getAttribute('data-protected')).toBe('true');
        expect(within(yesterdaySlot).queryByRole('button', { name: /Start focus timer/ })).toBeNull();
        expect(within(yesterdaySlot).queryByTestId('timetable-resize-20')).toBeNull();
        expect(screen.queryByTestId('timetable-slot-30')).toBeNull();

        const canvas = screen.getByTestId('timetable-canvas');
        const yesterdaySlotCenterY = 28 + 12 + (615 - 540) * 1.5;

        // Dropping left card onto yesterday column must cancel without calling onPlaceOrMoveSlotOnDate.
        fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 80, clientY: 40, button: 0 });
        fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 460, clientY: yesterdaySlotCenterY });
        raf.flush();
        fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 460, clientY: yesterdaySlotCenterY });
        expect(onPlaceOrMoveSlotOnDate).not.toHaveBeenCalled();

        // Dragging yesterday open slot to today moves it cleanly.
        fireEvent.pointerDown(canvas, { pointerId: 2, clientX: 460, clientY: yesterdaySlotCenterY, button: 0 });
        fireEvent.pointerMove(canvas, { pointerId: 2, clientX: 650, clientY: yesterdaySlotCenterY });
        raf.flush();
        fireEvent.pointerUp(canvas, { pointerId: 2, clientX: 650, clientY: yesterdaySlotCenterY });
        expect(onPlaceOrMoveSlotOnDate).toHaveBeenCalledWith('2026-05-10', 20, 600, 30);
      } finally {
        raf.restore();
      }
    });

    it('shows and hits the focus timer play button only on today slots, hiding it on yesterday and future slots', () => {
      const onStartFocus = vi.fn();
      const dataThree = makeBoardData(
        [makeEntity(10, 'Alpha'), makeEntity(20, 'Beta'), makeEntity(30, 'Gamma')],
        [10, 20, 30],
      );
      const raf = installRafQueue();
      try {
        renderBoard({
          data: dataThree,
          dayColumns: fiveDayColumns.slice(0, 3),
          dailyState: {
            version: 1,
            date: '2026-05-10',
            updatedAt: 1,
            slots: { '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 } },
            slotsByDate: {
              '2026-05-09': { '20': { issueId: 20, startMinutes: 600, durationMinutes: 30 } },
              '2026-05-10': { '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 } },
              '2026-05-11': { '30': { issueId: 30, startMinutes: 600, durationMinutes: 30 } },
            },
            dailyLogs: {},
            timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
          },
          onStartFocus,
        });
        raf.flush();

        // Accessibility mirror exposes play button only on today's slot (#10).
        expect(within(screen.getByTestId('timetable-slot-20')).queryByRole('button', { name: /Start timer/ })).toBeNull();
        expect(within(screen.getByTestId('timetable-slot-30')).queryByRole('button', { name: /Start timer/ })).toBeNull();
        const todayPlayButton = within(screen.getByTestId('timetable-slot-10')).getByRole('button', { name: /Start timer/ });
        fireEvent.click(todayPlayButton);
        expect(onStartFocus).toHaveBeenCalledTimes(1);
        expect(onStartFocus).toHaveBeenCalledWith(10);

        // Canvas renders the play icon (▶) only inside today's column [566.67, 757.33].
        const todayPlayPoints = spy.playIconPoints.filter((pt) => pt.x >= 566 && pt.x <= 758);
        expect(todayPlayPoints.length).toBeGreaterThan(0);
        expect(spy.playIconPoints.filter((pt) => pt.x < 566)).toHaveLength(0);
        expect(spy.playIconPoints.filter((pt) => pt.x > 758)).toHaveLength(0);

        const playPoint = todayPlayPoints[todayPlayPoints.length - 1];
        const colWidth = 572 / 3;

        // Pointer down at the equivalent play-button position inside +1d (#30) must not trigger onStartFocus.
        onStartFocus.mockClear();
        const canvas = screen.getByTestId('timetable-canvas');
        fireEvent.pointerDown(canvas, { clientX: playPoint.x + colWidth, clientY: playPoint.y, button: 0 });
        expect(onStartFocus).not.toHaveBeenCalled();

        // Pointer down at the future slot card body also does not trigger onStartFocus.
        fireEvent.pointerDown(canvas, { clientX: 840, clientY: 145, button: 0 });
        expect(onStartFocus).not.toHaveBeenCalled();

        // Pointer down on today's play button (#10) triggers onStartFocus(10).
        fireEvent.pointerDown(canvas, { clientX: playPoint.x, clientY: playPoint.y, button: 0 });
        expect(onStartFocus).toHaveBeenCalledWith(10);
      } finally {
        raf.restore();
      }
    });

    it('highlights a left-pane card as placed in 1-column mode when scheduled on a future day', () => {
      const raf = installRafQueue();
      try {
        renderBoard({
          dayColumns: fiveDayColumns.slice(0, 3),
          dailyState: {
            version: 1,
            date: '2026-05-10',
            updatedAt: 1,
            slots: {},
            slotsByDate: {
              '2026-05-11': { '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 } },
            },
            dailyLogs: {},
            timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
          },
        });
        raf.flush();

        // Left pane width is 320, so placed highlight rect must exist only for card #10 (top of left pane).
        const leftPlacedFills = spy.placedCardFills.filter((rect) => rect.rightX <= 320);
        expect(leftPlacedFills.length).toBeGreaterThan(0);
        const uniqueTopYs = [...new Set(leftPlacedFills.map((rect) => Math.round(rect.topY)))];
        expect(uniqueTopYs).toHaveLength(1);
        expect(uniqueTopYs[0]).toBeLessThan(60);
      } finally {
        raf.restore();
      }
    });

    it('anchors the drag period badge immediately to the left of the target day column ticket', () => {
      const raf = installRafQueue();
      try {
        renderBoard({
          snapMinutes: 15,
          dayColumns: fiveDayColumns.slice(0, 3),
          dailyState: {
            version: 1,
            date: '2026-05-10',
            updatedAt: 1,
            slots: {},
            slotsByDate: {},
            dailyLogs: {},
            timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
          },
        });
        const canvas = screen.getByTestId('timetable-canvas');
        const targetY = 28 + 12 + (600 - 540) * 1.5;

        // Drag card #10 over today column (col 1: x in [566.67, 757.33], ticketLeftX ~ 568.67).
        fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 80, clientY: 40, button: 0 });
        spy.textCalls.length = 0;
        fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 650, clientY: targetY });
        raf.flush();

        const todayBadge = spy.textCalls.find((call) => call.text.includes(' – '));
        expect(todayBadge?.text).toBe('09:45 – 10:15 (30m)');
        const todayTextX = todayBadge?.x ?? 0;
        // Timeline left edge is 320; badge sits to the right of it and immediately left of today's ticket edge (568.67).
        expect(todayTextX).toBeGreaterThan(320);
        expect(todayTextX).toBeCloseTo(415.67, 0);

        // Move drag over +1d column (col 2: x in [757.33, 948], ticketLeftX ~ 759.33).
        spy.textCalls.length = 0;
        fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 840, clientY: targetY });
        raf.flush();

        const futureBadge = spy.textCalls.find((call) => call.text.includes(' – '));
        expect(futureBadge?.text).toBe('09:45 – 10:15 (30m)');
        const futureTextX = futureBadge?.x ?? 0;
        expect(futureTextX).toBeGreaterThan(todayTextX);
        expect(futureTextX).toBeCloseTo(606.33, 0);

        // Escape clears the badge.
        fireEvent.keyDown(window, { key: 'Escape' });
        spy.textCalls.length = 0;
        raf.flush();
        expect(spy.textCalls.filter((call) => call.text.includes(' – '))).toHaveLength(0);
      } finally {
        raf.restore();
      }
    });

    it('anchors the resize period badge immediately to the left of the resized slot column', () => {
      const raf = installRafQueue();
      try {
        renderBoard({
          snapMinutes: 15,
          dayColumns: fiveDayColumns.slice(0, 3),
          dailyState: {
            version: 1,
            date: '2026-05-10',
            updatedAt: 1,
            slots: {},
            slotsByDate: {
              '2026-05-11': { '10': { issueId: 10, startMinutes: 600, durationMinutes: 60 } },
            },
            dailyLogs: {},
            timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
          },
        });
        const canvas = screen.getByTestId('timetable-canvas');
        // Multi-day rightTopInset = 28 + 12 = 40. Slot 600..660 bottom edge = 40 + 120 * 1.5 = 220.
        fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 840, clientY: 220, button: 0 });
        spy.textCalls.length = 0;
        fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 840, clientY: 265 });
        raf.flush();

        const resizeBadge = spy.textCalls.find((call) => call.text.includes(' – '));
        expect(resizeBadge?.text).toBe('10:00 – 11:30 (90m)');
        expect(resizeBadge?.x ?? 0).toBeCloseTo(606.33, 0);

        fireEvent.keyDown(window, { key: 'Escape' });
        spy.textCalls.length = 0;
        raf.flush();
        expect(spy.textCalls.filter((call) => call.text.includes(' – '))).toHaveLength(0);
      } finally {
        raf.restore();
      }
    });

    it('clamps the drag period badge within the left canvas edge when space left of the ticket is narrower than the badge', () => {
      const raf = installRafQueue();
      try {
        renderBoard({
          snapMinutes: 15,
          leftPaneWidth: 240,
          labels: {
            timetable_record_minutes_chip: '%{minutes} minutes duration label',
          },
          dailyState: makeDailyState({}),
        });
        const canvas = screen.getByTestId('timetable-canvas');

        fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 80, clientY: 80, button: 0 });
        spy.textCalls.length = 0;
        fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 460, clientY: 160 });
        raf.flush();

        const badge = spy.textCalls.find((call) => call.text.includes(' – '));
        expect(badge?.text).toBe('09:45 – 10:15 (30 minutes duration label)');
        // Clamped badgeX = 4 (INDICATOR_EDGE_MARGIN), fillText offset = badgeX + 12 + 16 + 8 = 40.
        expect(badge?.x).toBe(40);
      } finally {
        raf.restore();
      }
    });
  });

  describe('multi-slot per issue UI and DnD', () => {
    it('renders sibling slots with distinct slotIds and dispatches move, resize, remove, and play by slotId', () => {
      const onMoveSlotByIdOnDate = vi.fn();
      const onResizeSlotByIdOnDate = vi.fn();
      const onRemoveSlotByIdOnDate = vi.fn();
      const onStartFocus = vi.fn();
      const raf = installRafQueue();
      try {
        renderBoard({
          dayColumns: [{ date: '2026-05-10', offsetDays: 0, role: 'today' }],
          dailyState: {
            version: 1,
            date: '2026-05-10',
            updatedAt: 1,
            slots: {
              '10': { issueId: 10, startMinutes: 540, durationMinutes: 30 },
              '10#2': { id: '10#2', issueId: 10, startMinutes: 660, durationMinutes: 30 },
            },
            dailyLogs: {},
            timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
          },
          onMoveSlotByIdOnDate,
          onResizeSlotByIdOnDate,
          onRemoveSlotByIdOnDate,
          onStartFocus,
        });
        raf.flush();

        const first = screen.getByTestId('timetable-slot-10');
        const second = screen.getByTestId('timetable-slot-10#2');
        expect(first.getAttribute('data-slot-id')).toBe('10');
        expect(second.getAttribute('data-slot-id')).toBe('10#2');

        fireEvent.click(within(second).getByRole('button', { name: /Start timer/ }));
        expect(onStartFocus).toHaveBeenCalledWith(10, '10#2');

        fireEvent.keyDown(screen.getByTestId('timetable-resize-10#2'), { key: 'ArrowDown' });
        expect(onResizeSlotByIdOnDate).toHaveBeenCalledWith('2026-05-10', '10#2', 45);

        fireEvent.click(within(second).getByRole('button', { name: /Remove slot/ }));
        expect(onRemoveSlotByIdOnDate).toHaveBeenCalledWith('2026-05-10', '10#2');
      } finally {
        raf.restore();
      }
    });

    it('dispatches onAddSlotOnDate when dropping an already-placed left-pane card onto the timeline', () => {
      const onAddSlotOnDate = vi.fn();
      const onPlaceOrMoveSlot = vi.fn();
      const raf = installRafQueue();
      try {
        renderBoard({
          snapMinutes: 15,
          defaultSlotDurationMinutes: 30,
          dayColumns: [{ date: '2026-05-10', offsetDays: 0, role: 'today' }],
          dailyState: makeDailyState({
            '10': { issueId: 10, startMinutes: 540, durationMinutes: 60 },
          }),
          onAddSlotOnDate,
          onPlaceOrMoveSlot,
        });
        const canvas = screen.getByTestId('timetable-canvas');

        fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 80, clientY: 80, button: 0 });
        fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 520, clientY: 220 });
        fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 520, clientY: 220 });

        expect(onAddSlotOnDate).toHaveBeenCalledTimes(1);
        expect(onAddSlotOnDate).toHaveBeenCalledWith('2026-05-10', 10, expect.any(Number), 30);
        expect(onPlaceOrMoveSlot).not.toHaveBeenCalled();
      } finally {
        raf.restore();
      }
    });
  });
});
