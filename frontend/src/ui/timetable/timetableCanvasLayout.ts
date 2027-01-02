import type { BoardData, Issue } from '../../model/board/types';
import { DEFAULT_LEFT_PANE_WIDTH_SINGLE } from '../../model/timetable/defaults';
import { DEFAULT_TIMELINE_RANGE, resolveLeftPaneWidth } from '../../model/timetable/domain';
import { computeTimelineSlotLayout } from '../../model/timetable/layout';
import type { TimelineDayRole, TimelineRange, TimetableSlot } from '../../model/timetable/types';
import type { CardDisplayMode } from '../useKanbanPreferences';
import { measureTimetableCardHeight, type SubjectLineMeasurer } from '../board/BoardLayout';
import type { Rect } from '../board/canvasGeometry';
import { hitTest, type RectMap } from '../board/HitTestIndex';
import type { getMetrics } from '../board/metrics';

export const LEFT_PANE_WIDTH = DEFAULT_LEFT_PANE_WIDTH_SINGLE;
export const LEFT_PANE_HEADER_HEIGHT = 44;
export const DAY_HEADER_HEIGHT = 28;
export const LEFT_COLUMN_HEADER_HEIGHT = 28;
export const LEFT_COLUMN_GAP = 10;
export const PANE_DIVIDER_HIT_HALF_WIDTH = 5;
export const HOUR_RAIL_WIDTH = 56;
export const TIMELINE_PADDING_TOP = 12;
export const TIMELINE_PADDING_RIGHT = 12;
export const TIMELINE_PADDING_BOTTOM = 16;
export const PIXELS_PER_MINUTE = 1.5;
export const LEFT_CARD_PADDING = 10;
export const LEFT_CARD_GAP = 8;
export const MIN_SLOT_RENDER_HEIGHT = 22.5;

export function timelineMinutesSpan(range: TimelineRange = DEFAULT_TIMELINE_RANGE): number {
  return range.endMinutes - range.startMinutes;
}

export function timelineContentHeight(range: TimelineRange = DEFAULT_TIMELINE_RANGE): number {
  return timelineMinutesSpan(range) * PIXELS_PER_MINUTE;
}

export type TimetableLeftColumnInput = {
  statusId: number;
  title: string;
  totalCount: number;
  issues: Issue[];
};

export type TimetableLeftCardGeometry = {
  issue: Issue;
  rect: Rect;
};

export type TimetableLeftColumnGeometry = {
  statusId: number;
  title: string;
  totalCount: number;
  rect: Rect;
  headerRect: Rect | null;
  cards: TimetableLeftCardGeometry[];
};

export type TimetableDayColumnInput = {
  date: string;
  offsetDays: number;
  role: TimelineDayRole;
  label: string;
};

export type TimetableDayColumnGeometry = {
  date: string;
  offsetDays: number;
  role: TimelineDayRole;
  label: string;
  headerRect: Rect | null;
  dropzoneRect: Rect;
};

export type TimetableSlotGeometry = {
  date?: string;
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
  rightTopInset: number;
  dayColumns: TimetableDayColumnGeometry[];
  dividerRect: Rect;
  leftColumns: TimetableLeftColumnGeometry[];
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
  date?: string;
  slotId?: string;
  issueId: number;
  startMinutes: number;
  durationMinutes: number;
  body: Rect;
  playButton: Rect | null;
  removeButton: Rect | null;
  resizeHandle: Rect | null;
  subject?: Rect | null;
  editButton?: Rect | null;
  priorityBadge?: Rect | null;
  dateBadge?: Rect | null;
  progressBadge?: Rect | null;
};

export type TimetableHitSnapshot = {
  leftCards: TimetableLeftCardHitRect[];
  leftRectMap?: RectMap;
  slots: TimetableSlotHitRect[];
};

export type TimetableScrollOffsets = {
  left: number;
  right: number;
};

export type TimetableHitTarget =
  | { kind: 'pane_divider' }
  | { kind: 'left_subtask_toggle'; issueId: number }
  | { kind: 'left_card_subject'; issueId: number; body: Rect }
  | { kind: 'left_edit'; issueId: number }
  | { kind: 'left_delete'; issueId: number }
  | { kind: 'left_priority'; issueId: number }
  | { kind: 'left_date'; issueId: number }
  | { kind: 'left_progress'; issueId: number }
  | { kind: 'left_subtask_check'; issueId: number; subtaskId: number }
  | { kind: 'left_subtask_subject'; issueId: number; subtaskId: number }
  | { kind: 'left_subtask_progress'; issueId: number; subtaskId: number }
  | { kind: 'left_subtask_edit'; issueId: number; subtaskId: number }
  | { kind: 'left_subtask_delete'; issueId: number; subtaskId: number }
  | { kind: 'left_card'; issueId: number; body: Rect }
  | { kind: 'slot_play'; issueId: number; slotId?: string; date?: string }
  | { kind: 'slot_remove'; issueId: number; slotId?: string; date?: string }
  | { kind: 'slot_edit'; issueId: number; date?: string }
  | { kind: 'slot_priority'; issueId: number; date?: string }
  | { kind: 'slot_date'; issueId: number; date?: string }
  | { kind: 'slot_progress'; issueId: number; date?: string }
  | { kind: 'slot_subject'; issueId: number; slotId?: string; date?: string; startMinutes: number; durationMinutes: number; body: Rect }
  | { kind: 'slot_resize'; issueId: number; slotId?: string; date?: string; startMinutes: number; durationMinutes: number }
  | { kind: 'slot_body'; issueId: number; slotId?: string; date?: string; startMinutes: number; durationMinutes: number; body: Rect }
  | { kind: 'none' };

export function minutesToTimelineY(
  minutes: number,
  range: TimelineRange = DEFAULT_TIMELINE_RANGE,
  topOffset: number = 0,
): number {
  return topOffset + TIMELINE_PADDING_TOP + (minutes - range.startMinutes) * PIXELS_PER_MINUTE;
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
  leftColumns?: TimetableLeftColumnInput[];
  leftPaneWidth?: number;
  leftTopInset?: number;
  slots: Record<string, TimetableSlot>;
  dayColumns?: TimetableDayColumnInput[];
  slotsByDate?: Record<string, Record<string, TimetableSlot>>;
  expandedIssueIds: ReadonlySet<number>;
  unrecordedIssueIds: ReadonlySet<number>;
  metrics: ReturnType<typeof getMetrics>;
  fontSize: number;
  cardDisplayMode: CardDisplayMode;
  currentProjectId?: number;
  measureSubjectLines?: SubjectLineMeasurer;
  timelineRange?: TimelineRange;
};

export function computeTimetableCanvasGeometry(
  input: ComputeTimetableCanvasGeometryInput,
): TimetableCanvasGeometry {
  const range = input.timelineRange ?? DEFAULT_TIMELINE_RANGE;
  const contentHeight = timelineContentHeight(range);
  const safeWidth = Math.max(0, input.canvasWidth);
  const safeHeight = Math.max(0, input.canvasHeight);
  const columnInputs: TimetableLeftColumnInput[] = input.leftColumns && input.leftColumns.length > 0
    ? input.leftColumns
    : [{ statusId: 0, title: '', totalCount: input.leftIssues.length, issues: input.leftIssues }];
  const columnCount = columnInputs.length;
  const showColumnHeaders = columnCount >= 2;
  const leftWidth = resolveLeftPaneWidth(input.leftPaneWidth, columnCount, safeWidth);
  const rightWidth = Math.max(0, safeWidth - leftWidth);
  const leftTopInset = Math.max(0, input.leftTopInset ?? 0);

  const leftPaneRect: Rect = { x: 0, y: 0, width: leftWidth, height: safeHeight };
  const rightPaneRect: Rect = { x: leftWidth, y: 0, width: rightWidth, height: safeHeight };
  const dividerRect: Rect = {
    x: leftWidth - PANE_DIVIDER_HIT_HALF_WIDTH,
    y: 0,
    width: PANE_DIVIDER_HIT_HALF_WIDTH * 2,
    height: safeHeight,
  };
  const showDayHeaders = Boolean(input.dayColumns && input.dayColumns.length >= 2);
  const rightTopInset = showDayHeaders ? DAY_HEADER_HEIGHT : 0;
  const dropzoneRect: Rect = {
    x: leftWidth + HOUR_RAIL_WIDTH,
    y: rightTopInset + TIMELINE_PADDING_TOP,
    width: Math.max(0, rightWidth - HOUR_RAIL_WIDTH - TIMELINE_PADDING_RIGHT),
    height: contentHeight,
  };

  const innerWidth = Math.max(0, leftWidth - LEFT_CARD_PADDING * 2);
  const totalGap = showColumnHeaders ? LEFT_COLUMN_GAP * (columnCount - 1) : 0;
  const columnWidth = Math.max(0, (innerWidth - totalGap) / columnCount);

  const leftColumns: TimetableLeftColumnGeometry[] = [];
  const leftCards: TimetableLeftCardGeometry[] = [];
  let maxLeftBottom = leftTopInset + LEFT_CARD_PADDING;

  columnInputs.forEach((col, colIndex) => {
    const colX = LEFT_CARD_PADDING + colIndex * (columnWidth + LEFT_COLUMN_GAP);
    const headerRect: Rect | null = showColumnHeaders
      ? { x: colX, y: leftTopInset + LEFT_CARD_PADDING, width: columnWidth, height: LEFT_COLUMN_HEADER_HEIGHT }
      : null;
    let cursorY = leftTopInset + (showColumnHeaders
      ? LEFT_CARD_PADDING + LEFT_COLUMN_HEADER_HEIGHT + 6
      : LEFT_CARD_PADDING);

    const cards: TimetableLeftCardGeometry[] = col.issues.map((issue) => {
      const height = measureTimetableCardHeight(issue, input.metrics, {
        measureSubjectLines: input.measureSubjectLines,
        fontSize: input.fontSize,
        cardWidth: columnWidth,
        currentProjectId: input.currentProjectId,
        cardDisplayMode: input.cardDisplayMode,
        subtasksExpanded: input.expandedIssueIds.has(issue.id),
        hasUnrecordedBadge: input.unrecordedIssueIds.has(issue.id),
      });
      const rect: Rect = {
        x: colX,
        y: cursorY,
        width: columnWidth,
        height,
      };
      cursorY += height + LEFT_CARD_GAP;
      const cardGeom = { issue, rect };
      leftCards.push(cardGeom);
      return cardGeom;
    });

    const colBottom = col.issues.length > 0
      ? cursorY - LEFT_CARD_GAP + LEFT_CARD_PADDING
      : leftTopInset + (showColumnHeaders ? LEFT_CARD_PADDING + LEFT_COLUMN_HEADER_HEIGHT + 48 : LEFT_CARD_PADDING * 2);
    if (colBottom > maxLeftBottom) maxLeftBottom = colBottom;

    leftColumns.push({
      statusId: col.statusId,
      title: col.title,
      totalCount: col.totalCount,
      rect: {
        x: colX,
        y: leftTopInset + LEFT_CARD_PADDING,
        width: columnWidth,
        height: Math.max(0, safeHeight - leftTopInset - LEFT_CARD_PADDING * 2),
      },
      headerRect,
      cards,
    });
  });

  const leftContentHeight = maxLeftBottom;

  const dayColumns: TimetableDayColumnGeometry[] = [];
  const slots: TimetableSlotGeometry[] = [];

  if (showDayHeaders && input.dayColumns) {
    const dayColWidth = dropzoneRect.width / input.dayColumns.length;
    input.dayColumns.forEach((col, index) => {
      const colX = dropzoneRect.x + index * dayColWidth;
      const colDropzone: Rect = {
        x: colX,
        y: dropzoneRect.y,
        width: dayColWidth,
        height: contentHeight,
      };
      dayColumns.push({
        date: col.date,
        offsetDays: col.offsetDays,
        role: col.role,
        label: col.label,
        headerRect: { x: colX, y: 0, width: dayColWidth, height: DAY_HEADER_HEIGHT },
        dropzoneRect: colDropzone,
      });

      const colSlots = input.slotsByDate?.[col.date] ?? {};
      const layoutItems = computeTimelineSlotLayout(colSlots);
      for (const item of layoutItems) {
        const slotColWidth = colDropzone.width / item.columnCount;
        const x = colDropzone.x + item.columnIndex * slotColWidth;
        const y = minutesToTimelineY(item.slot.startMinutes, range, rightTopInset);
        const height = Math.max(item.slot.durationMinutes * PIXELS_PER_MINUTE, MIN_SLOT_RENDER_HEIGHT);
        slots.push({
          date: col.date,
          slot: item.slot,
          rect: { x, y, width: slotColWidth, height },
          columnIndex: item.columnIndex,
          columnCount: item.columnCount,
          isOverlapping: item.isOverlapping,
        });
      }
    });
  } else {
    const singleDay = input.dayColumns?.[0];
    dayColumns.push({
      date: singleDay?.date ?? '',
      offsetDays: singleDay?.offsetDays ?? 0,
      role: singleDay?.role ?? 'today',
      label: singleDay?.label ?? '',
      headerRect: null,
      dropzoneRect,
    });
    const layoutItems = computeTimelineSlotLayout(input.slots);
    for (const item of layoutItems) {
      const slotColWidth = dropzoneRect.width / item.columnCount;
      const x = dropzoneRect.x + item.columnIndex * slotColWidth;
      const y = minutesToTimelineY(item.slot.startMinutes, range, rightTopInset);
      const height = Math.max(item.slot.durationMinutes * PIXELS_PER_MINUTE, MIN_SLOT_RENDER_HEIGHT);
      slots.push({
        ...(singleDay?.date ? { date: singleDay.date } : {}),
        slot: item.slot,
        rect: { x, y, width: slotColWidth, height },
        columnIndex: item.columnIndex,
        columnCount: item.columnCount,
        isOverlapping: item.isOverlapping,
      });
    }
  }

  const rightContentHeight = rightTopInset + TIMELINE_PADDING_TOP + contentHeight + TIMELINE_PADDING_BOTTOM;

  return {
    leftPaneRect,
    rightPaneRect,
    dropzoneRect,
    rightTopInset,
    dayColumns,
    dividerRect,
    leftColumns,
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
  data?: BoardData,
  leftTopInset: number = 0,
  rightTopInset: number = 0,
): TimetableHitTarget {
  if (Math.abs(point.x - leftPaneWidth) <= PANE_DIVIDER_HIT_HALF_WIDTH) {
    return { kind: 'pane_divider' };
  }

  if (point.x < leftPaneWidth) {
    if (point.y < leftTopInset) {
      return { kind: 'none' };
    }
    const leftPoint = { x: point.x, y: point.y + scroll.left };
    for (let index = snapshot.leftCards.length - 1; index >= 0; index -= 1) {
      const card = snapshot.leftCards[index];
      if (pointInRect(leftPoint, card.subtaskToggle)) {
        return { kind: 'left_subtask_toggle', issueId: card.issueId };
      }
    }

    if (snapshot.leftRectMap && data) {
      const boardHit = hitTest(leftPoint, snapshot.leftRectMap, data);
      switch (boardHit.kind) {
        case 'edit':
          return { kind: 'left_edit', issueId: boardHit.issueId };
        case 'delete':
          return { kind: 'left_delete', issueId: boardHit.issueId };
        case 'priority':
          return { kind: 'left_priority', issueId: boardHit.issueId };
        case 'date':
          return { kind: 'left_date', issueId: boardHit.issueId };
        case 'progress':
          return { kind: 'left_progress', issueId: boardHit.issueId };
        case 'subtask_check':
          return { kind: 'left_subtask_check', issueId: boardHit.issueId, subtaskId: boardHit.subtaskId };
        case 'subtask_subject':
          return { kind: 'left_subtask_subject', issueId: boardHit.issueId, subtaskId: boardHit.subtaskId };
        case 'subtask_progress':
          return { kind: 'left_subtask_progress', issueId: boardHit.issueId, subtaskId: boardHit.subtaskId };
        case 'subtask_edit':
          return { kind: 'left_subtask_edit', issueId: boardHit.issueId, subtaskId: boardHit.subtaskId };
        case 'subtask_delete':
          return { kind: 'left_subtask_delete', issueId: boardHit.issueId, subtaskId: boardHit.subtaskId };
        case 'card_subject': {
          const card = snapshot.leftCards.find((item) => item.issueId === boardHit.issueId);
          if (card) {
            return { kind: 'left_card_subject', issueId: card.issueId, body: card.body };
          }
          break;
        }
        default:
          break;
      }
    }

    for (let index = snapshot.leftCards.length - 1; index >= 0; index -= 1) {
      const card = snapshot.leftCards[index];
      if (pointInRect(leftPoint, card.body)) {
        return { kind: 'left_card', issueId: card.issueId, body: card.body };
      }
    }
    return { kind: 'none' };
  }

  if (point.y < rightTopInset) {
    return { kind: 'none' };
  }
  const rightPoint = { x: point.x, y: point.y + scroll.right };
  for (let index = snapshot.slots.length - 1; index >= 0; index -= 1) {
    const slot = snapshot.slots[index];
    const dateProp = slot.date ? { date: slot.date } : {};
    const slotIdProp = slot.slotId ? { slotId: slot.slotId } : {};
    if (pointInRect(rightPoint, slot.playButton)) {
      return { kind: 'slot_play', issueId: slot.issueId, ...slotIdProp, ...dateProp };
    }
    if (pointInRect(rightPoint, slot.removeButton)) {
      return { kind: 'slot_remove', issueId: slot.issueId, ...slotIdProp, ...dateProp };
    }
    if (pointInRect(rightPoint, slot.editButton ?? null)) {
      return { kind: 'slot_edit', issueId: slot.issueId, ...dateProp };
    }
    if (pointInRect(rightPoint, slot.priorityBadge ?? null)) {
      return { kind: 'slot_priority', issueId: slot.issueId, ...dateProp };
    }
    if (pointInRect(rightPoint, slot.dateBadge ?? null)) {
      return { kind: 'slot_date', issueId: slot.issueId, ...dateProp };
    }
    if (pointInRect(rightPoint, slot.progressBadge ?? null)) {
      return { kind: 'slot_progress', issueId: slot.issueId, ...dateProp };
    }
    if (pointInRect(rightPoint, slot.subject ?? null)) {
      return {
        kind: 'slot_subject',
        issueId: slot.issueId,
        ...slotIdProp,
        ...dateProp,
        startMinutes: slot.startMinutes,
        durationMinutes: slot.durationMinutes,
        body: slot.body,
      };
    }
    if (pointInRect(rightPoint, slot.resizeHandle)) {
      return {
        kind: 'slot_resize',
        issueId: slot.issueId,
        ...slotIdProp,
        ...dateProp,
        startMinutes: slot.startMinutes,
        durationMinutes: slot.durationMinutes,
      };
    }
    if (pointInRect(rightPoint, slot.body)) {
      return {
        kind: 'slot_body',
        issueId: slot.issueId,
        ...slotIdProp,
        ...dateProp,
        startMinutes: slot.startMinutes,
        durationMinutes: slot.durationMinutes,
        body: slot.body,
      };
    }
  }
  return { kind: 'none' };
}
