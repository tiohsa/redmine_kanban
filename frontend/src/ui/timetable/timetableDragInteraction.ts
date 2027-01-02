import {
  DEFAULT_SLOT_DURATION_MINUTES,
  DEFAULT_TIMELINE_SNAP_MINUTES,
  MIN_SLOT_DURATION_MINUTES,
} from '../../model/timetable/defaults';
import { DEFAULT_TIMELINE_RANGE, resolveLeftPaneWidth, snapToSlotStep } from '../../model/timetable/domain';
import type { TimelineDayRole, TimelineRange } from '../../model/timetable/types';
import type { Rect } from '../board/canvasGeometry';
import { PIXELS_PER_MINUTE, timelineMinutesSpan, type TimetableHitTarget } from './timetableCanvasLayout';

export type TimetableCursor = 'default' | 'pointer' | 'move' | 'col-resize' | 'ns-resize';

export const DRAG_THRESHOLD_PX = 5;

export type TimetableDragSource = 'left' | 'slot';

export type TimetablePointerState =
  | { phase: 'idle' }
  | {
    phase: 'pressed' | 'dragging';
    source: TimetableDragSource;
    sourceDate?: string;
    slotId?: string;
    issueId: number;
    pointerId: number;
    start: { x: number; y: number };
    current: { x: number; y: number };
    offset: { x: number; y: number };
    durationMinutes: number;
    previewStartMinutes: number | null;
    previewDate: string | null;
    previewRemoveOnLeftPane: boolean;
  }
  | {
    phase: 'resizing';
    issueId: number;
    slotId?: string;
    date?: string;
    pointerId: number;
    startY: number;
    startMinutes: number;
    initialDurationMinutes: number;
    previewDurationMinutes: number;
  }
  | {
    phase: 'resizing_pane';
    pointerId: number;
    startX: number;
    initialWidth: number;
    previewWidth: number;
    canvasWidth: number;
  };

export type TimetablePointerAction =
  | { kind: 'none' }
  | { kind: 'cancel' }
  | { kind: 'click'; issueId: number; source: TimetableDragSource }
  | {
    kind: 'place_or_move';
    issueId: number;
    startMinutes: number;
    durationMinutes: number;
    date?: string;
    source?: TimetableDragSource;
    sourceDate?: string;
    slotId?: string;
  }
  | { kind: 'remove_slot'; issueId: number; slotId?: string; date?: string }
  | { kind: 'resize'; issueId: number; slotId?: string; durationMinutes: number; date?: string }
  | { kind: 'resize_pane'; width: number };

export function createTimetablePointerState(): TimetablePointerState {
  return { phase: 'idle' };
}

export function startTimetableCardPress(params: {
  issueId: number;
  slotId?: string;
  source: TimetableDragSource;
  sourceDate?: string;
  pointerId: number;
  point: { x: number; y: number };
  offset: { x: number; y: number };
  durationMinutes?: number;
}): TimetablePointerState {
  return {
    phase: 'pressed',
    source: params.source,
    ...(params.sourceDate ? { sourceDate: params.sourceDate } : {}),
    ...(params.slotId ? { slotId: params.slotId } : {}),
    issueId: params.issueId,
    pointerId: params.pointerId,
    start: { x: params.point.x, y: params.point.y },
    current: { x: params.point.x, y: params.point.y },
    offset: { x: params.offset.x, y: params.offset.y },
    durationMinutes: params.durationMinutes ?? DEFAULT_SLOT_DURATION_MINUTES,
    previewStartMinutes: null,
    previewDate: null,
    previewRemoveOnLeftPane: false,
  };
}

export function startTimetableResize(params: {
  issueId: number;
  slotId?: string;
  date?: string;
  pointerId: number;
  startY: number;
  startMinutes: number;
  initialDurationMinutes: number;
}): TimetablePointerState {
  return {
    phase: 'resizing',
    issueId: params.issueId,
    ...(params.slotId ? { slotId: params.slotId } : {}),
    ...(params.date ? { date: params.date } : {}),
    pointerId: params.pointerId,
    startY: params.startY,
    startMinutes: params.startMinutes,
    initialDurationMinutes: params.initialDurationMinutes,
    previewDurationMinutes: params.initialDurationMinutes,
  };
}

export function startTimetablePaneResize(params: {
  pointerId: number;
  startX: number;
  initialWidth: number;
  canvasWidth: number;
}): TimetablePointerState {
  const clampedInitial = resolveLeftPaneWidth(params.initialWidth, 1, params.canvasWidth);
  return {
    phase: 'resizing_pane',
    pointerId: params.pointerId,
    startX: params.startX,
    initialWidth: clampedInitial,
    previewWidth: clampedInitial,
    canvasWidth: params.canvasWidth,
  };
}

function computeDropPreviewStartMinutes(
  point: { x: number; y: number },
  offsetY: number,
  dropzoneRect: Rect,
  rightScroll: number,
  snapMinutes: number,
  range: TimelineRange,
): number | null {
  if (dropzoneRect.width <= 0 || dropzoneRect.height <= 0) return null;
  const insideX = point.x >= dropzoneRect.x && point.x <= dropzoneRect.x + dropzoneRect.width;
  if (!insideX) return null;
  const contentY = (point.y - offsetY) + rightScroll;
  const ratio = (contentY - dropzoneRect.y) / dropzoneRect.height;
  const rawMinutes = range.startMinutes + ratio * timelineMinutesSpan(range);
  const snapped = snapToSlotStep(rawMinutes, snapMinutes);
  const maxStart = range.endMinutes - MIN_SLOT_DURATION_MINUTES;
  return Math.max(range.startMinutes, Math.min(maxStart, snapped));
}

function clampResizeDuration(
  rawDuration: number,
  startMinutes: number,
  snapMinutes: number,
  range: TimelineRange,
): number {
  const maxDuration = Math.max(MIN_SLOT_DURATION_MINUTES, range.endMinutes - startMinutes);
  const snapped = snapToSlotStep(rawDuration, snapMinutes);
  return Math.max(MIN_SLOT_DURATION_MINUTES, Math.min(maxDuration, snapped));
}

function isRemoveOnLeftPaneTarget(
  source: TimetableDragSource,
  point: { x: number; y: number },
  leftPaneRect: Rect | null,
): boolean {
  if (source !== 'slot' || !leftPaneRect) return false;
  if (leftPaneRect.width <= 0 || leftPaneRect.height <= 0) return false;
  return (
    point.x >= leftPaneRect.x
    && point.x < leftPaneRect.x + leftPaneRect.width
    && point.y >= leftPaneRect.y
    && point.y <= leftPaneRect.y + leftPaneRect.height
  );
}

function findDayColumnAtX(
  x: number,
  dayColumns: ReadonlyArray<{ date: string; dropzoneRect: Rect; role?: TimelineDayRole }>,
): { date: string; dropzoneRect: Rect; role?: TimelineDayRole } | null {
  for (let index = 0; index < dayColumns.length; index += 1) {
    const col = dayColumns[index];
    const isLast = index === dayColumns.length - 1;
    const inside = isLast
      ? x >= col.dropzoneRect.x && x <= col.dropzoneRect.x + col.dropzoneRect.width
      : x >= col.dropzoneRect.x && x < col.dropzoneRect.x + col.dropzoneRect.width;
    if (inside) return col;
  }
  return null;
}

export function advanceTimetablePointer(
  state: TimetablePointerState,
  point: { x: number; y: number },
  dropzoneRect: Rect,
  rightScroll: number,
  leftPaneRect: Rect | null = null,
  snapMinutes: number = DEFAULT_TIMELINE_SNAP_MINUTES,
  range: TimelineRange = DEFAULT_TIMELINE_RANGE,
  dayColumns?: ReadonlyArray<{ date: string; dropzoneRect: Rect; role?: TimelineDayRole }>,
): TimetablePointerState {
  if (state.phase === 'idle') return state;

  if (state.phase === 'resizing_pane') {
    const rawWidth = state.initialWidth + (point.x - state.startX);
    const previewWidth = resolveLeftPaneWidth(rawWidth, 1, state.canvasWidth);
    return {
      ...state,
      previewWidth,
    };
  }

  if (state.phase === 'resizing') {
    const deltaMinutes = (point.y - state.startY) / PIXELS_PER_MINUTE;
    const previewDurationMinutes = clampResizeDuration(
      state.initialDurationMinutes + deltaMinutes,
      state.startMinutes,
      snapMinutes,
      range,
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

  const previewRemoveOnLeftPane = nextPhase === 'dragging'
    ? isRemoveOnLeftPaneTarget(state.source, point, leftPaneRect)
    : false;
  let previewStartMinutes: number | null = null;
  let previewDate: string | null = null;
  if (nextPhase === 'dragging' && !previewRemoveOnLeftPane) {
    if (dayColumns && dayColumns.length > 0) {
      const targetCol = findDayColumnAtX(point.x, dayColumns);
      if (targetCol && targetCol.role !== 'yesterday') {
        previewStartMinutes = computeDropPreviewStartMinutes(
          point,
          state.offset.y,
          targetCol.dropzoneRect,
          rightScroll,
          snapMinutes,
          range,
        );
        if (previewStartMinutes !== null) {
          previewDate = targetCol.date || null;
        }
      }
    } else {
      previewStartMinutes = computeDropPreviewStartMinutes(
        point,
        state.offset.y,
        dropzoneRect,
        rightScroll,
        snapMinutes,
        range,
      );
    }
  }

  return {
    ...state,
    phase: nextPhase,
    current: { x: point.x, y: point.y },
    previewStartMinutes,
    previewDate,
    previewRemoveOnLeftPane,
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
  if (state.phase === 'resizing_pane') {
    return {
      nextState,
      action: {
        kind: 'resize_pane',
        width: state.previewWidth,
      },
    };
  }
  if (state.phase === 'resizing') {
    return {
      nextState,
      action: {
        kind: 'resize',
        issueId: state.issueId,
        durationMinutes: state.previewDurationMinutes,
        ...(state.slotId ? { slotId: state.slotId } : {}),
        ...(state.date ? { date: state.date } : {}),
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
  if (state.previewRemoveOnLeftPane) {
    return {
      nextState,
      action: {
        kind: 'remove_slot',
        issueId: state.issueId,
        ...(state.slotId ? { slotId: state.slotId } : {}),
        ...(state.sourceDate ? { date: state.sourceDate } : {}),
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
      source: state.source,
      ...(state.sourceDate ? { sourceDate: state.sourceDate } : {}),
      ...(state.slotId ? { slotId: state.slotId } : {}),
      ...(state.previewDate ? { date: state.previewDate } : {}),
    },
  };
}

export function cancelTimetablePointer(state: TimetablePointerState): TimetablePointerState {
  if (state.phase === 'idle') return state;
  return createTimetablePointerState();
}

export function getTimetableCursor(
  phase: TimetablePointerState['phase'],
  hitKind: TimetableHitTarget['kind'] = 'none',
): TimetableCursor {
  if (phase === 'resizing_pane') return 'col-resize';
  if (phase === 'resizing') return 'ns-resize';
  if (phase === 'dragging' || phase === 'pressed') return 'move';

  switch (hitKind) {
    case 'pane_divider':
      return 'col-resize';
    case 'slot_resize':
      return 'ns-resize';
    case 'left_card':
    case 'slot_body':
      return 'move';
    case 'slot_play':
    case 'slot_remove':
    case 'left_subtask_toggle':
    case 'left_card_subject':
    case 'left_edit':
    case 'left_delete':
    case 'left_priority':
    case 'left_date':
    case 'left_progress':
    case 'left_subtask_check':
    case 'left_subtask_subject':
    case 'left_subtask_progress':
    case 'left_subtask_edit':
    case 'left_subtask_delete':
    case 'slot_subject':
    case 'slot_edit':
    case 'slot_priority':
    case 'slot_date':
    case 'slot_progress':
      return 'pointer';
    case 'none':
    default:
      return 'default';
  }
}
