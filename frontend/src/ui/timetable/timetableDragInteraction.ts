import {
  DEFAULT_SLOT_DURATION_MINUTES,
  MIN_SLOT_DURATION_MINUTES,
  TIMELINE_END_MINUTES,
  TIMELINE_SNAP_MINUTES,
  TIMELINE_START_MINUTES,
} from '../../model/timetable/defaults';
import { snapToQuarterHour } from '../../model/timetable/domain';
import type { Rect } from '../board/canvasGeometry';
import { PIXELS_PER_MINUTE, TIMELINE_MINUTES_SPAN } from './timetableCanvasLayout';

export const DRAG_THRESHOLD_PX = 5;

export type TimetableDragSource = 'left' | 'slot';

export type TimetablePointerState =
  | { phase: 'idle' }
  | {
    phase: 'pressed' | 'dragging';
    source: TimetableDragSource;
    issueId: number;
    pointerId: number;
    start: { x: number; y: number };
    current: { x: number; y: number };
    offset: { x: number; y: number };
    durationMinutes: number;
    previewStartMinutes: number | null;
  }
  | {
    phase: 'resizing';
    issueId: number;
    pointerId: number;
    startY: number;
    startMinutes: number;
    initialDurationMinutes: number;
    previewDurationMinutes: number;
  };

export type TimetablePointerAction =
  | { kind: 'none' }
  | { kind: 'cancel' }
  | { kind: 'click'; issueId: number; source: TimetableDragSource }
  | { kind: 'place_or_move'; issueId: number; startMinutes: number; durationMinutes: number }
  | { kind: 'resize'; issueId: number; durationMinutes: number };

export function createTimetablePointerState(): TimetablePointerState {
  return { phase: 'idle' };
}

export function startTimetableCardPress(params: {
  issueId: number;
  source: TimetableDragSource;
  pointerId: number;
  point: { x: number; y: number };
  offset: { x: number; y: number };
  durationMinutes?: number;
}): TimetablePointerState {
  return {
    phase: 'pressed',
    source: params.source,
    issueId: params.issueId,
    pointerId: params.pointerId,
    start: { x: params.point.x, y: params.point.y },
    current: { x: params.point.x, y: params.point.y },
    offset: { x: params.offset.x, y: params.offset.y },
    durationMinutes: params.durationMinutes ?? DEFAULT_SLOT_DURATION_MINUTES,
    previewStartMinutes: null,
  };
}

export function startTimetableResize(params: {
  issueId: number;
  pointerId: number;
  startY: number;
  startMinutes: number;
  initialDurationMinutes: number;
}): TimetablePointerState {
  return {
    phase: 'resizing',
    issueId: params.issueId,
    pointerId: params.pointerId,
    startY: params.startY,
    startMinutes: params.startMinutes,
    initialDurationMinutes: params.initialDurationMinutes,
    previewDurationMinutes: params.initialDurationMinutes,
  };
}

function computeDropPreviewStartMinutes(
  point: { x: number; y: number },
  offsetY: number,
  dropzoneRect: Rect,
  rightScroll: number,
): number | null {
  if (dropzoneRect.width <= 0 || dropzoneRect.height <= 0) return null;
  const insideX = point.x >= dropzoneRect.x && point.x <= dropzoneRect.x + dropzoneRect.width;
  if (!insideX) return null;
  const contentY = (point.y - offsetY) + rightScroll;
  const ratio = (contentY - dropzoneRect.y) / dropzoneRect.height;
  const rawMinutes = TIMELINE_START_MINUTES + ratio * TIMELINE_MINUTES_SPAN;
  const snapped = snapToQuarterHour(rawMinutes);
  const maxStart = TIMELINE_END_MINUTES - TIMELINE_SNAP_MINUTES;
  return Math.max(TIMELINE_START_MINUTES, Math.min(maxStart, snapped));
}

function clampResizeDuration(rawDuration: number, startMinutes: number): number {
  const maxDuration = Math.max(MIN_SLOT_DURATION_MINUTES, TIMELINE_END_MINUTES - startMinutes);
  const snapped = Math.round(rawDuration / TIMELINE_SNAP_MINUTES) * TIMELINE_SNAP_MINUTES;
  return Math.max(MIN_SLOT_DURATION_MINUTES, Math.min(maxDuration, snapped));
}

export function advanceTimetablePointer(
  state: TimetablePointerState,
  point: { x: number; y: number },
  dropzoneRect: Rect,
  rightScroll: number,
): TimetablePointerState {
  if (state.phase === 'idle') return state;

  if (state.phase === 'resizing') {
    const deltaMinutes = (point.y - state.startY) / PIXELS_PER_MINUTE;
    const previewDurationMinutes = clampResizeDuration(
      state.initialDurationMinutes + deltaMinutes,
      state.startMinutes,
    );
    return {
      ...state,
      previewDurationMinutes,
    };
  }

  const dx = point.x - state.start.x;
  const dy = point.y - state.start.y;
  const nextPhase = state.phase === 'dragging' || Math.hypot(dx, dy) >= DRAG_THRESHOLD_PX
    ? 'dragging'
    : 'pressed';

  const previewStartMinutes = nextPhase === 'dragging'
    ? computeDropPreviewStartMinutes(point, state.offset.y, dropzoneRect, rightScroll)
    : null;

  return {
    ...state,
    phase: nextPhase,
    current: { x: point.x, y: point.y },
    previewStartMinutes,
  };
}

export function finishTimetablePointer(state: TimetablePointerState): {
  nextState: TimetablePointerState;
  action: TimetablePointerAction;
} {
  const nextState = createTimetablePointerState();
  if (state.phase === 'idle') {
    return { nextState, action: { kind: 'none' } };
  }
  if (state.phase === 'resizing') {
    return {
      nextState,
      action: {
        kind: 'resize',
        issueId: state.issueId,
        durationMinutes: state.previewDurationMinutes,
      },
    };
  }
  if (state.phase === 'pressed') {
    return {
      nextState,
      action: {
        kind: 'click',
        issueId: state.issueId,
        source: state.source,
      },
    };
  }
  if (state.previewStartMinutes === null) {
    return { nextState, action: { kind: 'cancel' } };
  }
  return {
    nextState,
    action: {
      kind: 'place_or_move',
      issueId: state.issueId,
      startMinutes: state.previewStartMinutes,
      durationMinutes: state.durationMinutes,
    },
  };
}

export function cancelTimetablePointer(state: TimetablePointerState): TimetablePointerState {
  if (state.phase === 'idle') return state;
  return createTimetablePointerState();
}
