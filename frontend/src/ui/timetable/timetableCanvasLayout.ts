import type { Issue } from '../../model/board/types';
import {
  TIMELINE_END_MINUTES,
  TIMELINE_START_MINUTES,
} from '../../model/timetable/defaults';
import { computeTimelineSlotLayout } from '../../model/timetable/layout';
import type { TimetableSlot } from '../../model/timetable/types';
import type { CardDisplayMode } from '../useKanbanPreferences';
import { measureTimetableCardHeight, type SubjectLineMeasurer } from '../board/BoardLayout';
import type { Rect } from '../board/canvasGeometry';
import type { getMetrics } from '../board/metrics';

export const LEFT_PANE_WIDTH = 320;
export const HOUR_RAIL_WIDTH = 56;
export const TIMELINE_PADDING_TOP = 12;
export const TIMELINE_PADDING_RIGHT = 12;
export const TIMELINE_PADDING_BOTTOM = 16;
export const PIXELS_PER_MINUTE = 1.5;
export const LEFT_CARD_PADDING = 10;
export const LEFT_CARD_GAP = 8;
export const MIN_SLOT_RENDER_HEIGHT = 22.5;
export const TIMELINE_MINUTES_SPAN = TIMELINE_END_MINUTES - TIMELINE_START_MINUTES;
export const TIMELINE_CONTENT_HEIGHT = TIMELINE_MINUTES_SPAN * PIXELS_PER_MINUTE;

export type TimetableLeftCardGeometry = {
  issue: Issue;
  rect: Rect;
};

export type TimetableSlotGeometry = {
  slot: TimetableSlot;
  rect: Rect;
  columnIndex: number;
  columnCount: number;
  isOverlapping: boolean;
};

export type TimetableCanvasGeometry = {
  leftPaneRect: Rect;
  rightPaneRect: Rect;
  dropzoneRect: Rect;
  leftCards: TimetableLeftCardGeometry[];
  slots: TimetableSlotGeometry[];
  leftContentHeight: number;
  rightContentHeight: number;
};

export type TimetableLeftCardHitRect = {
  issueId: number;
  body: Rect;
  playButton: Rect | null;
  subtaskToggle: Rect | null;
};

export type TimetableSlotHitRect = {
  issueId: number;
  startMinutes: number;
  durationMinutes: number;
  body: Rect;
  playButton: Rect | null;
  removeButton: Rect | null;
  resizeHandle: Rect | null;
};

export type TimetableHitSnapshot = {
  leftCards: TimetableLeftCardHitRect[];
  slots: TimetableSlotHitRect[];
};

export type TimetableScrollOffsets = {
  left: number;
  right: number;
};

export type TimetableHitTarget =
  | { kind: 'left_play'; issueId: number }
  | { kind: 'left_subtask_toggle'; issueId: number }
  | { kind: 'left_card'; issueId: number; body: Rect }
  | { kind: 'slot_play'; issueId: number }
  | { kind: 'slot_remove'; issueId: number }
  | { kind: 'slot_resize'; issueId: number; startMinutes: number; durationMinutes: number }
  | { kind: 'slot_body'; issueId: number; startMinutes: number; durationMinutes: number; body: Rect }
  | { kind: 'none' };

export function minutesToTimelineY(minutes: number): number {
  return TIMELINE_PADDING_TOP + (minutes - TIMELINE_START_MINUTES) * PIXELS_PER_MINUTE;
}

export function pointInRect(point: { x: number; y: number }, rect: Rect | null): boolean {
  if (!rect || rect.width <= 0 || rect.height <= 0) return false;
  return (
    point.x >= rect.x
    && point.x <= rect.x + rect.width
    && point.y >= rect.y
    && point.y <= rect.y + rect.height
  );
}

export type ComputeTimetableCanvasGeometryInput = {
  canvasWidth: number;
  canvasHeight: number;
  leftIssues: Issue[];
  slots: Record<string, TimetableSlot>;
  expandedIssueIds: ReadonlySet<number>;
  unrecordedIssueIds: ReadonlySet<number>;
  metrics: ReturnType<typeof getMetrics>;
  fontSize: number;
  cardDisplayMode: CardDisplayMode;
  currentProjectId?: number;
  measureSubjectLines?: SubjectLineMeasurer;
};

export function computeTimetableCanvasGeometry(
  input: ComputeTimetableCanvasGeometryInput,
): TimetableCanvasGeometry {
  const safeWidth = Math.max(0, input.canvasWidth);
  const safeHeight = Math.max(0, input.canvasHeight);
  const leftWidth = Math.min(LEFT_PANE_WIDTH, safeWidth);
  const rightWidth = Math.max(0, safeWidth - leftWidth);
  const cardWidth = Math.max(0, leftWidth - LEFT_CARD_PADDING * 2);

  const leftPaneRect: Rect = { x: 0, y: 0, width: leftWidth, height: safeHeight };
  const rightPaneRect: Rect = { x: leftWidth, y: 0, width: rightWidth, height: safeHeight };
  const dropzoneRect: Rect = {
    x: leftWidth + HOUR_RAIL_WIDTH,
    y: TIMELINE_PADDING_TOP,
    width: Math.max(0, rightWidth - HOUR_RAIL_WIDTH - TIMELINE_PADDING_RIGHT),
    height: TIMELINE_CONTENT_HEIGHT,
  };

  let cursorY = LEFT_CARD_PADDING;
  const leftCards: TimetableLeftCardGeometry[] = input.leftIssues.map((issue) => {
    const height = measureTimetableCardHeight(issue, input.metrics, {
      measureSubjectLines: input.measureSubjectLines,
      fontSize: input.fontSize,
      cardWidth,
      currentProjectId: input.currentProjectId,
      cardDisplayMode: input.cardDisplayMode,
      subtasksExpanded: input.expandedIssueIds.has(issue.id),
      hasUnrecordedBadge: input.unrecordedIssueIds.has(issue.id),
    });
    const rect: Rect = {
      x: LEFT_CARD_PADDING,
      y: cursorY,
      width: cardWidth,
      height,
    };
    cursorY += height + LEFT_CARD_GAP;
    return { issue, rect };
  });

  const leftContentHeight = input.leftIssues.length > 0
    ? cursorY - LEFT_CARD_GAP + LEFT_CARD_PADDING
    : LEFT_CARD_PADDING * 2;

  const layoutItems = computeTimelineSlotLayout(input.slots);
  const slots: TimetableSlotGeometry[] = layoutItems.map((item) => {
    const columnWidth = dropzoneRect.width / item.columnCount;
    const x = dropzoneRect.x + item.columnIndex * columnWidth;
    const y = minutesToTimelineY(item.slot.startMinutes);
    const height = Math.max(item.slot.durationMinutes * PIXELS_PER_MINUTE, MIN_SLOT_RENDER_HEIGHT);
    return {
      slot: item.slot,
      rect: { x, y, width: columnWidth, height },
      columnIndex: item.columnIndex,
      columnCount: item.columnCount,
      isOverlapping: item.isOverlapping,
    };
  });

  const rightContentHeight = TIMELINE_PADDING_TOP + TIMELINE_CONTENT_HEIGHT + TIMELINE_PADDING_BOTTOM;

  return {
    leftPaneRect,
    rightPaneRect,
    dropzoneRect,
    leftCards,
    slots,
    leftContentHeight,
    rightContentHeight,
  };
}

export function hitTestTimetableCanvas(
  point: { x: number; y: number },
  snapshot: TimetableHitSnapshot,
  scroll: TimetableScrollOffsets,
  leftPaneWidth: number = LEFT_PANE_WIDTH,
): TimetableHitTarget {
  if (point.x < leftPaneWidth) {
    const leftPoint = { x: point.x, y: point.y + scroll.left };
    for (let index = snapshot.leftCards.length - 1; index >= 0; index -= 1) {
      const card = snapshot.leftCards[index];
      if (pointInRect(leftPoint, card.playButton)) {
        return { kind: 'left_play', issueId: card.issueId };
      }
      if (pointInRect(leftPoint, card.subtaskToggle)) {
        return { kind: 'left_subtask_toggle', issueId: card.issueId };
      }
      if (pointInRect(leftPoint, card.body)) {
        return { kind: 'left_card', issueId: card.issueId, body: card.body };
      }
    }
    return { kind: 'none' };
  }

  const rightPoint = { x: point.x, y: point.y + scroll.right };
  for (let index = snapshot.slots.length - 1; index >= 0; index -= 1) {
    const slot = snapshot.slots[index];
    if (pointInRect(rightPoint, slot.playButton)) {
      return { kind: 'slot_play', issueId: slot.issueId };
    }
    if (pointInRect(rightPoint, slot.removeButton)) {
      return { kind: 'slot_remove', issueId: slot.issueId };
    }
    if (pointInRect(rightPoint, slot.resizeHandle)) {
      return {
        kind: 'slot_resize',
        issueId: slot.issueId,
        startMinutes: slot.startMinutes,
        durationMinutes: slot.durationMinutes,
      };
    }
    if (pointInRect(rightPoint, slot.body)) {
      return {
        kind: 'slot_body',
        issueId: slot.issueId,
        startMinutes: slot.startMinutes,
        durationMinutes: slot.durationMinutes,
        body: slot.body,
      };
    }
  }
  return { kind: 'none' };
}
