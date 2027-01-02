import React, { useCallback, useMemo, useRef, useState } from 'react';
import { useCanvasLifecycle } from '../../application/runtime/useCanvasLifecycle';
import { useCurrentTimeMinutes } from '../../application/timetable/useCurrentTimeMinutes';
import type { BoardData, BoardIssueEntity, Issue, Subtask } from '../../model/board/types';
import { buildTrackerCatalog } from '../../model/issue/issue';
import {
  DEFAULT_SLOT_DURATION_MINUTES,
  DEFAULT_TIMELINE_SNAP_MINUTES,
  TIMELINE_START_MINUTES,
} from '../../model/timetable/defaults';
import {
  DEFAULT_TIMELINE_RANGE,
  filterBandsWithinRange,
  filterSlotsWithinRange,
  getAllScheduledIssueIds,
  getSlotKey,
  getSlotsForDate,
  resolveDefaultSlotDurationMinutes,
  resolveSnapMinutes,
} from '../../model/timetable/domain';
import {
  partitionAndLayoutCalendarEvents,
  type CalendarEventsByDate,
  type ClippedCalendarEventLayoutItem,
} from '../../model/timetable/calendarEvents';
import {
  computeTimelineSlotLayout,
  formatMinutesAsTime,
  formatDropTimeBadge,
  formatSlotTimeRange,
} from '../../model/timetable/layout';
import type { FixedBand, TimelineDayColumn, TimelineRange, TimetableDailyState, TimetableSlot } from '../../model/timetable/types';
import type { CardDisplayMode, KanbanColorTheme } from '../useKanbanPreferences';
import { roundedRect } from '../board/canvasGeometry';
import {
  canDeleteIssue,
  canEditIssue,
  subtaskPermissions,
} from '../board/canvasInteraction';
import {
  createSubjectLineMeasurer,
  drawCurrentTimeLine,
  drawTimetableCard,
  drawTimetableSlotCard,
  readTheme,
  resolveTimetableVisualPalette,
  type TimetableCardTimerMode,
} from '../board/CanvasDrawing';
import { createRectMap } from '../board/HitTestIndex';
import { getMetrics } from '../board/metrics';
import { findSubtaskInTree } from '../subtasksTree';
import {
  computeTimetableCanvasGeometry,
  hitTestTimetableCanvas,
  HOUR_RAIL_WIDTH,
  LEFT_CARD_PADDING,
  LEFT_COLUMN_GAP,
  LEFT_PANE_HEADER_HEIGHT,
  LEFT_PANE_WIDTH,
  minutesToTimelineY,
  PIXELS_PER_MINUTE,
  timelineMinutesSpan,
  type TimetableCanvasGeometry,
  type TimetableDayColumnInput,
  type TimetableHitSnapshot,
  type TimetableLeftColumnInput,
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
  type TimetableCursor,
  type TimetablePointerState,
} from './timetableDragInteraction';
import { resolveLeftPaneWidth } from '../../model/timetable/domain';

const FALLBACK_CANVAS_WIDTH = 960;
const FALLBACK_CANVAS_HEIGHT = 640;
const FONT_FAMILY = "'DM Sans Variable', 'Noto Sans JP Variable', sans-serif";

function buildHourTicks(range: TimelineRange): number[] {
  return Array.from(
    { length: Math.floor(timelineMinutesSpan(range) / 60) + 1 },
    (_, index) => range.startMinutes + index * 60,
  );
}

function buildHalfHourTicks(range: TimelineRange): number[] {
  return Array.from(
    { length: Math.floor(timelineMinutesSpan(range) / 60) },
    (_, index) => range.startMinutes + index * 60 + 30,
  );
}

const INDICATOR_TEXT_COLOR = '#ffffff';
const INDICATOR_EDGE_MARGIN = 4;

function truncateCanvasText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (maxWidth <= 0) return '';
  if (ctx.measureText(text).width <= maxWidth) return text;
  const ellipsis = '…';
  if (ctx.measureText(ellipsis).width > maxWidth) return '';
  let low = 0;
  let high = text.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (ctx.measureText(text.slice(0, mid) + ellipsis).width <= maxWidth) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  return text.slice(0, low) + ellipsis;
}

function drawDropTimeIndicator(
  ctx: CanvasRenderingContext2D,
  params: { badgeLabel: string; anchorRightX: number; y: number; canvasHeight: number; color: string },
): void {
  const { badgeLabel, anchorRightX, y, canvasHeight, color } = params;
  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.font = `600 14px ${FONT_FAMILY}`;
  const badgeHeight = 30;
  const iconSize = 16;
  const badgeWidth = ctx.measureText(badgeLabel).width + iconSize + 36;
  const badgeX = Math.max(INDICATOR_EDGE_MARGIN, anchorRightX - 4 - badgeWidth);
  const maxBadgeTop = Math.max(INDICATOR_EDGE_MARGIN, canvasHeight - INDICATOR_EDGE_MARGIN - badgeHeight);
  const badgeTop = Math.max(INDICATOR_EDGE_MARGIN, Math.min(maxBadgeTop, y - badgeHeight / 2));
  const badgeCenterY = badgeTop + badgeHeight / 2;
  ctx.fillStyle = color;
  roundedRect(ctx, badgeX, badgeTop, badgeWidth, badgeHeight, 8);
  ctx.fill();

  const iconX = badgeX + 12 + iconSize / 2;
  ctx.strokeStyle = INDICATOR_TEXT_COLOR;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(iconX, badgeCenterY, iconSize / 2, 0, Math.PI * 2);
  ctx.moveTo(iconX, badgeCenterY - 4);
  ctx.lineTo(iconX, badgeCenterY);
  ctx.lineTo(iconX + 3, badgeCenterY + 2);
  ctx.stroke();

  ctx.fillStyle = INDICATOR_TEXT_COLOR;
  ctx.textAlign = 'left';
  ctx.fillText(badgeLabel, badgeX + 12 + iconSize + 8, badgeCenterY + 0.5);
  ctx.restore();
}

function formatDayColumnLabel(column: TimelineDayColumn, labels: Record<string, string>): string {
  const parts = column.date.split('-');
  const mmdd = parts.length === 3 ? `${parts[1]}/${parts[2]}` : column.date;
  if (column.role === 'yesterday') {
    const label = column.offsetDays === -1
      ? (labels.timetable_day_yesterday ?? 'Yesterday')
      : (labels.timetable_day_last_scheduled ?? 'Last day');
    return `${label} ${mmdd}`;
  }
  if (column.role === 'today') {
    return `${labels.timetable_day_today ?? 'Today'} ${mmdd}`;
  }
  const futureLabel = (labels.timetable_day_future_offset ?? '+%{days}d')
    .replace('%{days}', String(column.offsetDays));
  return `${futureLabel} ${mmdd}`;
}

type Props = {
  data: BoardData;
  leftIssues: BoardIssueEntity[];
  leftColumns?: Array<{
    statusId: number;
    title: string;
    totalCount: number;
    issues: BoardIssueEntity[];
  }>;
  leftPaneWidth?: number;
  leftPaneHeader?: React.ReactNode;
  leftPaneHeaderAriaLabel?: string;
  dailyState: TimetableDailyState;
  dayColumns?: TimelineDayColumn[];
  fixedBands: FixedBand[];
  calendarEventsByDate?: CalendarEventsByDate;
  closedIssueIds: ReadonlySet<number>;
  expandedIssueIds: ReadonlySet<number>;
  busyIssueIds?: ReadonlySet<number>;
  labels: Record<string, string>;
  fontSize?: number;
  cardDisplayMode?: CardDisplayMode;
  colorTheme?: KanbanColorTheme;
  snapMinutes?: number;
  defaultSlotDurationMinutes?: number;
  timelineRange?: TimelineRange;
  onToggleSubtasks: (issueId: number) => void;
  onPlaceOrMoveSlot: (issueId: number, startMinutes: number, durationMinutes?: number) => void;
  onPlaceOrMoveSlotOnDate?: (date: string, issueId: number, startMinutes: number, durationMinutes?: number) => void;
  onAddSlotOnDate?: (date: string, issueId: number, startMinutes: number, durationMinutes?: number) => void;
  onMoveSlotByIdOnDate?: (sourceDate: string, slotId: string, targetDate: string, startMinutes: number) => void;
  onResizeSlot: (issueId: number, nextDurationMinutes: number) => void;
  onResizeSlotOnDate?: (date: string, issueId: number, nextDurationMinutes: number) => void;
  onResizeSlotByIdOnDate?: (date: string, slotId: string, nextDurationMinutes: number) => void;
  onRemoveSlot: (issueId: number) => void;
  onRemoveSlotOnDate?: (date: string, issueId: number) => void;
  onRemoveSlotByIdOnDate?: (date: string, slotId: string) => void;
  onStartFocus?: (issueId: number, slotId?: string) => void;
  onPreviewLeftPaneWidth?: (width: number | null) => void;
  onChangeLeftPaneWidth?: (width: number) => void;
  onView?: (issueId: number) => void;
  onEdit?: (issueId: number) => void;
  onDelete?: (issueId: number) => void;
  onPriorityClick?: (issueId: number, currentPriorityId: number, x: number, y: number, source?: HTMLElement) => void;
  onDateClick?: (issueId: number, currentDate: string | null, x: number, y: number, source?: HTMLElement) => void;
  onProgressClick?: (issueId: number, currentDoneRatio: number, x: number, y: number, source?: HTMLElement) => void;
  onSubtaskToggle?: (subtaskId: number, currentClosed: boolean) => void;
};

function toCardIssue(entity: BoardIssueEntity, children: BoardIssueEntity[], closedIds: ReadonlySet<number>): Issue {
  const subtasks: Subtask[] = children.map((child) => ({
    id: child.id,
    subject: child.subject,
    status_id: child.status_id,
    status_is_closed: child.status_is_closed,
    is_closed: Boolean(child.is_closed || closedIds.has(child.id)),
    tracker_id: child.tracker_id,
    assigned_to_id: child.assigned_to_id,
    assigned_to_name: child.assigned_to_name,
    due_date: child.due_date,
    priority_id: child.priority_id,
    priority_name: child.priority_name,
    done_ratio: child.done_ratio,
    permissions: child.permissions,
  }));
  return { ...entity, subtasks };
}

type TimetableHoverState = {
  cardIssueId: number | null;
  subtaskKey: string | null;
  subjectHover: { kind: 'card_subject' | 'subtask_subject'; id: string } | null;
  slotSubjectIssueId: number | null;
};

const EMPTY_HOVER_STATE: TimetableHoverState = {
  cardIssueId: null,
  subtaskKey: null,
  subjectHover: null,
  slotSubjectIssueId: null,
};

function sameHoverState(a: TimetableHoverState, b: TimetableHoverState): boolean {
  return (
    a.cardIssueId === b.cardIssueId
    && a.subtaskKey === b.subtaskKey
    && a.slotSubjectIssueId === b.slotSubjectIssueId
    && a.subjectHover?.kind === b.subjectHover?.kind
    && a.subjectHover?.id === b.subjectHover?.id
  );
}

function activeTimerModeFor(
  dailyState: TimetableDailyState,
  issueId: number,
  slotKey?: string,
): TimetableCardTimerMode | null {
  const { timer } = dailyState;
  if (timer.issueId !== issueId) return null;
  if (timer.slotId && slotKey && timer.slotId !== slotKey) return null;
  if (timer.mode === 'focus' || timer.mode === 'light_interruption' || timer.mode === 'heavy_interruption') {
    return timer.mode;
  }
  return null;
}

function formatUnrecordedLabel(seconds: number, labels: Record<string, string>): string {
  const minutes = Math.ceil(seconds / 60);
  const template = labels.timetable_exec_unrecorded_minutes ?? 'Unrecorded %{minutes}m';
  return template.replace('%{minutes}', String(minutes));
}

function releasePointerCaptureIfHeld(target: HTMLCanvasElement, pointerId: number): void {
  if (target.hasPointerCapture?.(pointerId)) {
    target.releasePointerCapture?.(pointerId);
  }
}

function readCanvasSize(host: HTMLDivElement | null, canvas: HTMLCanvasElement | null): { width: number; height: number } {
  const hostRect = host?.getBoundingClientRect();
  if (hostRect && hostRect.width > 0 && hostRect.height > 0) {
    return { width: hostRect.width, height: hostRect.height };
  }
  const canvasRect = canvas?.getBoundingClientRect();
  if (canvasRect && canvasRect.width > 0 && canvasRect.height > 0) {
    return { width: canvasRect.width, height: canvasRect.height };
  }
  return { width: FALLBACK_CANVAS_WIDTH, height: FALLBACK_CANVAS_HEIGHT };
}

export function TimetableCanvasBoard({
  data,
  leftIssues,
  leftColumns,
  leftPaneWidth,
  leftPaneHeader,
  leftPaneHeaderAriaLabel,
  dailyState,
  dayColumns,
  fixedBands,
  calendarEventsByDate,
  closedIssueIds,
  expandedIssueIds,
  busyIssueIds,
  labels,
  fontSize = 13,
  cardDisplayMode = 'standard',
  colorTheme = 'light',
  snapMinutes = DEFAULT_TIMELINE_SNAP_MINUTES,
  defaultSlotDurationMinutes = DEFAULT_SLOT_DURATION_MINUTES,
  timelineRange = DEFAULT_TIMELINE_RANGE,
  onToggleSubtasks,
  onPlaceOrMoveSlot,
  onPlaceOrMoveSlotOnDate,
  onAddSlotOnDate,
  onMoveSlotByIdOnDate,
  onResizeSlot,
  onResizeSlotOnDate,
  onResizeSlotByIdOnDate,
  onRemoveSlot,
  onRemoveSlotOnDate,
  onRemoveSlotByIdOnDate,
  onStartFocus,
  onPreviewLeftPaneWidth,
  onChangeLeftPaneWidth,
  onView,
  onEdit,
  onDelete,
  onPriorityClick,
  onDateClick,
  onProgressClick,
  onSubtaskToggle,
}: Props) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const scrollRef = useRef({ left: 0, right: 0 });
  const pointerRef = useRef<TimetablePointerState>(createTimetablePointerState());
  const hitSnapshotRef = useRef<TimetableHitSnapshot>({ leftCards: [], slots: [] });
  const hoverRef = useRef<TimetableHoverState>(EMPTY_HOVER_STATE);
  const calendarEventRectsRef = useRef<Array<{ x: number; y: number; width: number; height: number; tooltip: string }>>([]);
  const hoveredCalendarTooltipRef = useRef<string | null>(null);
  const [hoveredCalendarTooltip, setHoveredCalendarTooltip] = useState<string | null>(null);
  const geometryRef = useRef<TimetableCanvasGeometry | null>(null);
  const lastPointerRef = useRef<{ x: number; y: number } | null>(null);
  const cursorRef = useRef<TimetableCursor>('default');
  const [cursor, setCursor] = useState<TimetableCursor>('default');
  const [isDragging, setIsDragging] = useState(false);
  const [measuredCanvasWidth, setMeasuredCanvasWidth] = useState<number | undefined>(undefined);
  const currentTimeMinutes = useCurrentTimeMinutes();
  const leftTopInset = leftPaneHeader ? LEFT_PANE_HEADER_HEIGHT : 0;

  const applyCursor = useCallback((next: TimetableCursor) => {
    if (canvasRef.current) {
      canvasRef.current.style.cursor = next;
    }
    if (cursorRef.current !== next) {
      cursorRef.current = next;
      setCursor(next);
    }
  }, []);

  const syncMeasuredCanvasWidth = useCallback(() => {
    const rect = hostRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const rounded = Math.round(rect.width);
    setMeasuredCanvasWidth((prev) => (prev === rounded ? prev : rounded));
  }, []);

  const entityById = useMemo(() => {
    const map = new Map<number, BoardIssueEntity>();
    for (const entity of data.entities ?? []) {
      map.set(entity.id, entity);
    }
    return map;
  }, [data.entities]);

  const trackerNameById = useMemo(() => {
    const map = new Map<number, string>();
    for (const tracker of data.lists.trackers ?? []) {
      map.set(tracker.id, tracker.name);
    }
    return map;
  }, [data.lists.trackers]);

  const priorityIndexById = useMemo(() => {
    const map = new Map<number, number>();
    (data.lists.priorities ?? []).forEach((priority, index) => {
      map.set(priority.id, index);
    });
    return map;
  }, [data.lists.priorities]);

  const trackerCatalog = useMemo(() => buildTrackerCatalog(data.lists.trackers ?? []), [data.lists.trackers]);
  const metrics = useMemo(() => getMetrics(fontSize), [fontSize]);

  const toCardIssueFromEntity = useCallback((entity: BoardIssueEntity): Issue => {
    const childIds = data.tree?.children_by_parent_id?.[String(entity.id)] ?? [];
    const children = childIds
      .map((childId) => entityById.get(childId))
      .filter((child): child is BoardIssueEntity => Boolean(child));
    return toCardIssue(entity, children, closedIssueIds);
  }, [closedIssueIds, data.tree?.children_by_parent_id, entityById]);

  const leftCardIssues = useMemo(
    () => leftIssues.map(toCardIssueFromEntity),
    [leftIssues, toCardIssueFromEntity],
  );

  const leftColumnInputs = useMemo<TimetableLeftColumnInput[] | undefined>(() => {
    if (!leftColumns || leftColumns.length === 0) return undefined;
    return leftColumns.map((col) => ({
      statusId: col.statusId,
      title: col.title,
      totalCount: col.totalCount,
      issues: col.issues.map(toCardIssueFromEntity),
    }));
  }, [leftColumns, toCardIssueFromEntity]);

  const cardIssueById = useMemo(() => {
    const map = new Map<number, Issue>();
    for (const issue of leftCardIssues) {
      map.set(issue.id, issue);
    }
    if (leftColumnInputs) {
      for (const col of leftColumnInputs) {
        for (const issue of col.issues) {
          if (!map.has(issue.id)) map.set(issue.id, issue);
        }
      }
    }
    for (const entity of data.entities ?? []) {
      if (!map.has(entity.id)) {
        map.set(entity.id, toCardIssue(entity, [], closedIssueIds));
      }
    }
    return map;
  }, [closedIssueIds, data.entities, leftCardIssues, leftColumnInputs]);

  const unrecordedIssueSet = useMemo(() => {
    const set = new Set<number>();
    for (const [id, log] of Object.entries(dailyState.dailyLogs)) {
      if (log.unrecordedSeconds > 0) set.add(Number(id));
    }
    return set;
  }, [dailyState.dailyLogs]);

  const dayColumnInputs = useMemo<TimetableDayColumnInput[] | undefined>(() => {
    if (!dayColumns || dayColumns.length === 0) return undefined;
    return dayColumns.map((col) => ({
      date: col.date,
      offsetDays: col.offsetDays,
      role: col.role,
      label: formatDayColumnLabel(col, labels),
    }));
  }, [dayColumns, labels]);

  const showDayHeaders = Boolean(dayColumnInputs && dayColumnInputs.length >= 2);

  const visibleSlots = useMemo(
    () => filterSlotsWithinRange(dailyState.slots, timelineRange),
    [dailyState.slots, timelineRange],
  );
  const visibleSlotsByDate = useMemo<Record<string, Record<string, TimetableSlot>>>(() => {
    if (!dayColumns || dayColumns.length === 0) {
      return { [dailyState.date]: visibleSlots };
    }
    const result: Record<string, Record<string, TimetableSlot>> = {};
    for (const col of dayColumns) {
      const ranged = filterSlotsWithinRange(getSlotsForDate(dailyState, col.date), timelineRange);
      if (col.role === 'yesterday') {
        const openOnly: Record<string, TimetableSlot> = {};
        for (const [key, slot] of Object.entries(ranged)) {
          if (!closedIssueIds.has(slot.issueId)) {
            openOnly[key] = slot;
          }
        }
        result[col.date] = openOnly;
      } else {
        result[col.date] = ranged;
      }
    }
    return result;
  }, [closedIssueIds, dailyState, dayColumns, timelineRange, visibleSlots]);
  const allScheduledIssueIds = useMemo(() => getAllScheduledIssueIds(dailyState), [dailyState]);
  const allSlotsByIssueId = useMemo<Record<string, TimetableSlot>>(() => {
    const map: Record<string, TimetableSlot> = { ...dailyState.slots };
    if (dailyState.slotsByDate) {
      for (const bucket of Object.values(dailyState.slotsByDate)) {
        for (const [key, slot] of Object.entries(bucket)) {
          if (!(key in map)) map[key] = slot;
        }
      }
    }
    return map;
  }, [dailyState]);
  const visibleBands = useMemo(
    () => filterBandsWithinRange(fixedBands, timelineRange),
    [fixedBands, timelineRange],
  );
  const calendarLayoutByDate = useMemo<Record<string, ClippedCalendarEventLayoutItem[]>>(() => {
    if (!calendarEventsByDate) return {};
    const dates = dayColumnInputs && dayColumnInputs.length > 0
      ? dayColumnInputs.map((col) => col.date)
      : [dailyState.date];
    const result: Record<string, ClippedCalendarEventLayoutItem[]> = {};
    for (const date of dates) {
      const events = calendarEventsByDate[date];
      if (!events || events.length === 0) continue;
      const { timedLayout } = partitionAndLayoutCalendarEvents(events, timelineRange);
      if (timedLayout.length > 0) {
        result[date] = timedLayout;
      }
    }
    return result;
  }, [calendarEventsByDate, dailyState.date, dayColumnInputs, timelineRange]);
  const mirrorCalendarItems = useMemo(() => {
    const dates = showDayHeaders && dayColumnInputs && dayColumnInputs.length > 0
      ? dayColumnInputs.map((col) => col.date)
      : [dayColumnInputs?.[0]?.date ?? dailyState.date];
    const items: Array<ClippedCalendarEventLayoutItem & { date: string }> = [];
    for (const date of dates) {
      for (const item of calendarLayoutByDate[date] ?? []) {
        items.push({ ...item, date });
      }
    }
    return items;
  }, [calendarLayoutByDate, dailyState.date, dayColumnInputs, showDayHeaders]);
  const mirrorSlotItems = useMemo(() => {
    if (!showDayHeaders || !dayColumnInputs) {
      return computeTimelineSlotLayout(visibleSlots).map((item) => ({
        ...item,
        date: dayColumnInputs?.[0]?.date ?? dailyState.date,
        role: dayColumnInputs?.[0]?.role ?? ('today' as const),
        dayIndex: 0,
        dayCount: 1,
      }));
    }
    const items: Array<ReturnType<typeof computeTimelineSlotLayout>[number] & {
      date: string;
      role: TimelineDayColumn['role'];
      dayIndex: number;
      dayCount: number;
    }> = [];
    dayColumnInputs.forEach((col, dayIndex) => {
      const colSlots = visibleSlotsByDate[col.date] ?? {};
      for (const item of computeTimelineSlotLayout(colSlots)) {
        items.push({ ...item, date: col.date, role: col.role, dayIndex, dayCount: dayColumnInputs.length });
      }
    });
    return items;
  }, [dailyState.date, dayColumnInputs, showDayHeaders, visibleSlots, visibleSlotsByDate]);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const currentSize = readCanvasSize(hostRef.current, canvas);
    const dpr = typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1;
    const targetW = Math.max(1, Math.round(currentSize.width * dpr));
    const targetH = Math.max(1, Math.round(currentSize.height * dpr));
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const theme = readTheme(hostRef.current, colorTheme);
    const palette = resolveTimetableVisualPalette(theme, colorTheme);
    const pointerState = pointerRef.current;
    const effectiveSlots = pointerState.phase === 'resizing' && visibleSlots[String(pointerState.issueId)]
      ? {
        ...visibleSlots,
        [String(pointerState.issueId)]: {
          ...visibleSlots[String(pointerState.issueId)],
          durationMinutes: pointerState.previewDurationMinutes,
        },
      }
      : visibleSlots;

    const effectiveSlotsByDate: Record<string, Record<string, TimetableSlot>> = { ...visibleSlotsByDate };
    if (pointerState.phase === 'resizing') {
      const targetDate = pointerState.date ?? dailyState.date;
      const bucket = effectiveSlotsByDate[targetDate];
      const slotKey = String(pointerState.issueId);
      if (bucket && bucket[slotKey]) {
        effectiveSlotsByDate[targetDate] = {
          ...bucket,
          [slotKey]: {
            ...bucket[slotKey],
            durationMinutes: pointerState.previewDurationMinutes,
          },
        };
      }
    }

    const measureSubjectLines = createSubjectLineMeasurer(ctx);

    const effectiveLeftPaneWidth = pointerState.phase === 'resizing_pane'
      ? pointerState.previewWidth
      : leftPaneWidth;

    const geometry = computeTimetableCanvasGeometry({
      canvasWidth: currentSize.width,
      canvasHeight: currentSize.height,
      leftIssues: leftCardIssues,
      leftColumns: leftColumnInputs,
      leftPaneWidth: effectiveLeftPaneWidth,
      leftTopInset,
      slots: effectiveSlots,
      dayColumns: dayColumnInputs,
      slotsByDate: effectiveSlotsByDate,
      expandedIssueIds,
      unrecordedIssueIds: unrecordedIssueSet,
      metrics,
      fontSize,
      cardDisplayMode,
      currentProjectId: data.meta.project_id,
      measureSubjectLines,
      timelineRange,
    });
    geometryRef.current = geometry;

    const maxLeftScroll = Math.max(0, geometry.leftContentHeight - currentSize.height);
    const maxRightScroll = Math.max(0, geometry.rightContentHeight - currentSize.height);
    scrollRef.current.left = Math.max(0, Math.min(maxLeftScroll, scrollRef.current.left));
    scrollRef.current.right = Math.max(0, Math.min(maxRightScroll, scrollRef.current.right));

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.scale(dpr, dpr);

    ctx.save();
    ctx.beginPath();
    ctx.rect(
      geometry.leftPaneRect.x,
      leftTopInset,
      geometry.leftPaneRect.width,
      Math.max(0, geometry.leftPaneRect.height - leftTopInset),
    );
    ctx.clip();
    ctx.fillStyle = theme.surface;
    ctx.fillRect(
      geometry.leftPaneRect.x,
      leftTopInset,
      geometry.leftPaneRect.width,
      Math.max(0, geometry.leftPaneRect.height - leftTopInset),
    );
    ctx.translate(0, -scrollRef.current.left);

    const leftCardHits: TimetableHitSnapshot['leftCards'] = [];
    const leftRectMap = createRectMap();
    const hover = hoverRef.current;
    const showMultiColumns = geometry.leftColumns.length >= 2;
    if (showMultiColumns) {
      for (let colIndex = 0; colIndex < geometry.leftColumns.length; colIndex += 1) {
        const col = geometry.leftColumns[colIndex];
        if (colIndex > 0) {
          const splitX = col.rect.x - LEFT_COLUMN_GAP / 2;
          ctx.strokeStyle = theme.border;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(Math.round(splitX) + 0.5, leftTopInset);
          ctx.lineTo(Math.round(splitX) + 0.5, Math.max(currentSize.height, geometry.leftContentHeight));
          ctx.stroke();
        }
        if (col.headerRect) {
          ctx.save();
          ctx.fillStyle = theme.columnBgs[colIndex % theme.columnBgs.length] ?? theme.badgeBg;
          roundedRect(ctx, col.headerRect.x, col.headerRect.y, col.headerRect.width, col.headerRect.height, 6);
          ctx.fill();
          ctx.font = `700 12px ${FONT_FAMILY}`;
          ctx.fillStyle = theme.textPrimary;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(
            `${col.title} (${col.totalCount})`,
            col.headerRect.x + 8,
            col.headerRect.y + col.headerRect.height / 2 + 0.5,
            Math.max(0, col.headerRect.width - 16),
          );
          ctx.restore();
        }
        if (col.cards.length === 0) {
          ctx.font = `400 12px ${FONT_FAMILY}`;
          ctx.fillStyle = theme.textSecondary;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(
            labels.timetable_exec_left_empty ?? 'No issues in the selected target columns.',
            col.rect.x + col.rect.width / 2,
            (col.headerRect ? col.headerRect.y + col.headerRect.height : leftTopInset + LEFT_CARD_PADDING) + 28,
            Math.max(0, col.rect.width - 12),
          );
        } else {
          for (const item of col.cards) {
            const unrecordedSeconds = dailyState.dailyLogs[String(item.issue.id)]?.unrecordedSeconds ?? 0;
            const hits = drawTimetableCard(
              ctx,
              item.rect,
              item.issue,
              data,
              trackerCatalog,
              theme,
              metrics,
              fontSize,
              cardDisplayMode,
              {
                placed: allScheduledIssueIds.has(item.issue.id),
                activeTimerMode: activeTimerModeFor(dailyState, item.issue.id),
                unrecordedLabel: unrecordedSeconds > 0 ? formatUnrecordedLabel(unrecordedSeconds, labels) : null,
                showPlayButton: false,
                subtasksExpanded: expandedIssueIds.has(item.issue.id),
                labels,
                rectMap: leftRectMap,
                hover: hover.subjectHover,
                hoveredCardIssueId: hover.cardIssueId,
                hoveredSubtaskKey: hover.subtaskKey,
              },
            );
            leftCardHits.push({
              issueId: item.issue.id,
              body: item.rect,
              playButton: null,
              subtaskToggle: hits.subtaskToggle,
            });
          }
        }
      }
    } else if (geometry.leftCards.length === 0) {
      ctx.font = `400 12px ${FONT_FAMILY}`;
      ctx.fillStyle = theme.textSecondary;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        labels.timetable_exec_left_empty ?? 'No issues in the selected target columns.',
        geometry.leftPaneRect.width / 2,
        leftTopInset + 48,
      );
    } else {
      for (const item of geometry.leftCards) {
        const unrecordedSeconds = dailyState.dailyLogs[String(item.issue.id)]?.unrecordedSeconds ?? 0;
        const hits = drawTimetableCard(
          ctx,
          item.rect,
          item.issue,
          data,
          trackerCatalog,
          theme,
          metrics,
          fontSize,
          cardDisplayMode,
          {
            placed: allScheduledIssueIds.has(item.issue.id),
            activeTimerMode: activeTimerModeFor(dailyState, item.issue.id),
            unrecordedLabel: unrecordedSeconds > 0 ? formatUnrecordedLabel(unrecordedSeconds, labels) : null,
            showPlayButton: false,
            subtasksExpanded: expandedIssueIds.has(item.issue.id),
            labels,
            rectMap: leftRectMap,
            hover: hover.subjectHover,
            hoveredCardIssueId: hover.cardIssueId,
            hoveredSubtaskKey: hover.subtaskKey,
          },
        );
        leftCardHits.push({
          issueId: item.issue.id,
          body: item.rect,
          playButton: null,
          subtaskToggle: hits.subtaskToggle,
        });
      }
    }
    ctx.restore();

    if (pointerState.phase === 'dragging' && pointerState.previewRemoveOnLeftPane) {
      const { x: leftX, width: leftW, height: leftH } = geometry.leftPaneRect;
      ctx.save();
      ctx.fillStyle = theme.danger;
      ctx.globalAlpha = 0.1;
      roundedRect(ctx, leftX + 4, leftTopInset + 4, Math.max(0, leftW - 8), Math.max(0, leftH - leftTopInset - 8), 8);
      ctx.fill();
      ctx.globalAlpha = 0.85;
      ctx.strokeStyle = theme.danger;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 4]);
      roundedRect(ctx, leftX + 4, leftTopInset + 4, Math.max(0, leftW - 8), Math.max(0, leftH - leftTopInset - 8), 8);
      ctx.stroke();
      ctx.restore();
    }

    ctx.strokeStyle = pointerState.phase === 'resizing_pane' ? theme.primary : theme.border;
    ctx.lineWidth = pointerState.phase === 'resizing_pane' ? 2 : 1;
    ctx.beginPath();
    ctx.moveTo(geometry.leftPaneRect.width - 0.5, 0);
    ctx.lineTo(geometry.leftPaneRect.width - 0.5, currentSize.height);
    ctx.stroke();

    const rightTopInset = geometry.rightTopInset;
    if (showDayHeaders && rightTopInset > 0) {
      ctx.save();
      ctx.fillStyle = theme.surface;
      ctx.fillRect(geometry.rightPaneRect.x, 0, geometry.rightPaneRect.width, rightTopInset);
      ctx.strokeStyle = theme.border;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(geometry.rightPaneRect.x, rightTopInset - 0.5);
      ctx.lineTo(geometry.rightPaneRect.x + geometry.rightPaneRect.width, rightTopInset - 0.5);
      ctx.stroke();

      geometry.dayColumns.forEach((col, index) => {
        if (!col.headerRect) return;
        if (index > 0) {
          const lineX = Math.round(col.headerRect.x) + 0.5;
          ctx.strokeStyle = theme.border;
          ctx.beginPath();
          ctx.moveTo(lineX, 0);
          ctx.lineTo(lineX, rightTopInset);
          ctx.stroke();
        }
        ctx.font = col.role === 'today' ? `700 12px ${FONT_FAMILY}` : `600 12px ${FONT_FAMILY}`;
        ctx.fillStyle = col.role === 'today' ? theme.primary : theme.textSecondary;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(
          col.label,
          col.headerRect.x + col.headerRect.width / 2,
          col.headerRect.y + col.headerRect.height / 2 + 0.5,
          Math.max(0, col.headerRect.width - 8),
        );
      });
      ctx.restore();
    }

    ctx.save();
    ctx.beginPath();
    ctx.rect(
      geometry.rightPaneRect.x,
      rightTopInset,
      geometry.rightPaneRect.width,
      Math.max(0, geometry.rightPaneRect.height - rightTopInset),
    );
    ctx.clip();
    ctx.fillStyle = palette.timelineBg;
    ctx.fillRect(
      geometry.rightPaneRect.x,
      rightTopInset,
      geometry.rightPaneRect.width,
      Math.max(0, geometry.rightPaneRect.height - rightTopInset),
    );
    ctx.translate(0, -scrollRef.current.right);

    const railX = geometry.rightPaneRect.x;
    const dropX = geometry.dropzoneRect.x;
    const dropW = geometry.dropzoneRect.width;

    if (showDayHeaders) {
      geometry.dayColumns.forEach((col, index) => {
        if (index === 0) return;
        const lineX = Math.round(col.dropzoneRect.x) + 0.5;
        ctx.strokeStyle = palette.hourLine;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(lineX, rightTopInset);
        ctx.lineTo(lineX, geometry.rightContentHeight);
        ctx.stroke();
      });
    }

    for (const minutes of buildHalfHourTicks(timelineRange)) {
      const y = Math.round(minutesToTimelineY(minutes, timelineRange, rightTopInset)) + 0.5;
      ctx.save();
      ctx.strokeStyle = palette.halfHourLine;
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(dropX, y);
      ctx.lineTo(dropX + dropW, y);
      ctx.stroke();
      ctx.restore();
    }

    for (const minutes of buildHourTicks(timelineRange)) {
      const y = minutesToTimelineY(minutes, timelineRange, rightTopInset);
      ctx.font = `500 11px ${FONT_FAMILY}`;
      ctx.fillStyle = theme.textSecondary;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(formatMinutesAsTime(minutes), railX + HOUR_RAIL_WIDTH - 8, y);

      ctx.strokeStyle = palette.hourLine;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(dropX, Math.round(y) + 0.5);
      ctx.lineTo(dropX + dropW, Math.round(y) + 0.5);
      ctx.stroke();
    }

    for (const band of visibleBands) {
      const y = minutesToTimelineY(band.startMinutes, timelineRange, rightTopInset);
      const height = Math.max(0, (band.endMinutes - band.startMinutes) * PIXELS_PER_MINUTE);
      ctx.save();
      ctx.shadowColor = 'transparent';
      ctx.shadowBlur = 0;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 0;
      ctx.globalAlpha = 1;
      ctx.fillStyle = palette.fixedBandBg;
      ctx.fillRect(dropX, y, dropW, height);
      ctx.strokeStyle = palette.fixedBandBorder;
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(dropX + 0.5, y + 0.5, Math.max(0, dropW - 1), Math.max(0, height - 1));
      ctx.setLineDash([]);
      ctx.font = `500 11px ${FONT_FAMILY}`;
      ctx.fillStyle = palette.fixedBandText;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(`${formatMinutesAsTime(band.startMinutes)}–${formatMinutesAsTime(band.endMinutes)} ${band.label}`, dropX + 8, y + 4);
      ctx.restore();
    }

    const nextCalendarRects: Array<{ x: number; y: number; width: number; height: number; tooltip: string }> = [];
    const calendarColumns = showDayHeaders && geometry.dayColumns.length > 0
      ? geometry.dayColumns.map((col) => ({ date: col.date, rect: col.dropzoneRect }))
      : [{ date: dayColumnInputs?.[0]?.date ?? dailyState.date, rect: geometry.dropzoneRect }];

    for (const calendarCol of calendarColumns) {
      const items = calendarLayoutByDate[calendarCol.date];
      if (!items || items.length === 0) continue;
      for (const item of items) {
        const colWidth = calendarCol.rect.width / item.columnCount;
        const x = calendarCol.rect.x + item.columnIndex * colWidth + 1;
        const w = Math.max(0, colWidth - 2);
        const y = minutesToTimelineY(item.clippedStartMinutes, timelineRange, rightTopInset);
        const h = Math.max(0, (item.clippedEndMinutes - item.clippedStartMinutes) * PIXELS_PER_MINUTE);
        const label = `${item.event.rawStart}–${item.event.rawEnd} ${item.event.title}`;
        nextCalendarRects.push({ x, y, width: w, height: h, tooltip: label });
        if (w <= 2 || h <= 2) continue;
        ctx.save();
        ctx.shadowColor = 'transparent';
        ctx.shadowBlur = 0;
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = 0;
        ctx.fillStyle = palette.calendarEventBg;
        ctx.fillRect(x, y, w, h);
        ctx.fillStyle = palette.calendarEventAccent;
        ctx.fillRect(x, y, Math.min(3, w), h);
        ctx.strokeStyle = palette.calendarEventBorder;
        ctx.lineWidth = 1;
        ctx.strokeRect(x + 0.5, y + 0.5, Math.max(0, w - 1), Math.max(0, h - 1));
        ctx.beginPath();
        ctx.rect(x + 6, y + 2, Math.max(0, w - 10), Math.max(0, h - 4));
        ctx.clip();
        ctx.font = `500 11px ${FONT_FAMILY}`;
        ctx.fillStyle = palette.calendarEventText;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        const displayLabel = truncateCanvasText(ctx, label, Math.max(0, w - 10));
        if (displayLabel) {
          ctx.fillText(displayLabel, x + 6, y + 3);
        }
        ctx.restore();
      }
    }
    calendarEventRectsRef.current = nextCalendarRects;

    if (geometry.slots.length === 0) {
      ctx.font = `400 12px ${FONT_FAMILY}`;
      ctx.fillStyle = theme.textSecondary;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        labels.timetable_exec_timeline_empty ?? 'Drag a card from the left pane here to place a 30-minute slot.',
        dropX + dropW / 2,
        geometry.dropzoneRect.y + 42,
      );
    }

    const buildSlotCardData = (
      slot: { issueId: number; startMinutes: number; durationMinutes: number },
      isOverlapping: boolean,
      isProtected: boolean = false,
      isToday: boolean = true,
    ) => {
      const entity = entityById.get(slot.issueId);
      const slotIssue = cardIssueById.get(slot.issueId);
      const trackerName = entity && entity.tracker_id !== null ? trackerNameById.get(entity.tracker_id) ?? null : null;
      return {
        issueId: slot.issueId,
        subject: entity?.subject ?? '',
        trackerId: entity?.tracker_id ?? null,
        trackerName,
        priorityName: entity?.priority_name ?? null,
        priorityIndex: entity?.priority_id != null ? (priorityIndexById.get(entity.priority_id) ?? -1) : null,
        dueDate: entity?.due_date ?? null,
        doneRatio: entity?.done_ratio ?? null,
        canEdit: canEditIssue(slotIssue),
        canEditDoneRatio: Boolean(slotIssue?.permissions?.can_edit_done_ratio),
        subjectHovered: hover.slotSubjectIssueId === slot.issueId,
        labels,
        timeRangeLabel: formatSlotTimeRange(slot, labels.timetable_record_minutes_chip),
        isOverlapping,
        overlapLabel: labels.timetable_exec_overlap_badge ?? 'Overlap',
        activeTimerMode: isToday && !isProtected ? activeTimerModeFor(dailyState, slot.issueId, getSlotKey(slot)) : null,
        showPlayButton: isToday && !isProtected && Boolean(onStartFocus),
        muted: isProtected,
        allowResize: !isProtected,
      };
    };

    const draggingSlotKey = pointerState.phase === 'dragging' && pointerState.source === 'slot'
      ? (pointerState.slotId ?? String(pointerState.issueId))
      : null;
    const draggingSourceDate = pointerState.phase === 'dragging' && pointerState.source === 'slot'
      ? pointerState.sourceDate
      : undefined;

    const yesterdayDate = geometry.dayColumns.find((col) => col.role === 'yesterday')?.date ?? null;
    const todayDate = geometry.dayColumns.find((col) => col.role === 'today')?.date ?? null;
    const slotHits: TimetableHitSnapshot['slots'] = [];
    for (const item of geometry.slots) {
      const slotKey = getSlotKey(item.slot);
      if (draggingSlotKey === slotKey && (!draggingSourceDate || item.date === draggingSourceDate)) continue;
      const isProtected = yesterdayDate !== null && item.date === yesterdayDate;
      const isToday = todayDate === null || !item.date || item.date === todayDate;
      const hits = drawTimetableSlotCard(
        ctx,
        item.rect,
        buildSlotCardData(item.slot, item.isOverlapping, isProtected, isToday),
        theme,
        fontSize,
        colorTheme,
      );
      slotHits.push({
        ...(item.date ? { date: item.date } : {}),
        slotId: slotKey,
        issueId: item.slot.issueId,
        startMinutes: item.slot.startMinutes,
        durationMinutes: item.slot.durationMinutes,
        body: item.rect,
        playButton: hits.playButton,
        removeButton: hits.removeButton,
        resizeHandle: hits.resizeHandle,
        subject: hits.subject,
        editButton: hits.editButton,
        priorityBadge: hits.priorityBadge,
        dateBadge: hits.dateBadge,
        progressBadge: hits.progressBadge,
      });
    }

    if (currentTimeMinutes >= timelineRange.startMinutes && currentTimeMinutes <= timelineRange.endMinutes) {
      const todayColumn = geometry.dayColumns.find((col) => col.role === 'today');
      if (todayColumn) {
        drawCurrentTimeLine(ctx, {
          x: todayColumn.dropzoneRect.x,
          width: todayColumn.dropzoneRect.width,
          y: minutesToTimelineY(currentTimeMinutes, timelineRange, rightTopInset),
          color: palette.currentTimeLine,
        });
      }
    }

    if (pointerState.phase === 'dragging' && pointerState.previewStartMinutes !== null) {
      const snappedStart = pointerState.previewStartMinutes;
      const clampedDuration = Math.min(pointerState.durationMinutes, timelineRange.endMinutes - snappedStart);
      const previewColumn = pointerState.previewDate
        ? geometry.dayColumns.find((col) => col.date === pointerState.previewDate)
        : undefined;
      const previewDropRect = previewColumn?.dropzoneRect ?? geometry.dropzoneRect;
      const slideRect = {
        x: previewDropRect.x + 2,
        y: minutesToTimelineY(snappedStart, timelineRange, rightTopInset),
        width: Math.max(0, previewDropRect.width - 4),
        height: Math.max(22.5, clampedDuration * PIXELS_PER_MINUTE),
      };
      ctx.save();
      ctx.globalAlpha = 0.9;
      drawTimetableSlotCard(
        ctx,
        slideRect,
        buildSlotCardData(
          { issueId: pointerState.issueId, startMinutes: snappedStart, durationMinutes: clampedDuration },
          false,
        ),
        theme,
        fontSize,
        colorTheme,
      );
      ctx.restore();
    }
    ctx.restore();

    if (pointerState.phase === 'dragging' && pointerState.previewStartMinutes !== null) {
      const snappedStart = pointerState.previewStartMinutes;
      const clampedDuration = Math.min(pointerState.durationMinutes, timelineRange.endMinutes - snappedStart);
      const indicatorY = minutesToTimelineY(snappedStart, timelineRange, rightTopInset) - scrollRef.current.right;
      const { rightPaneRect } = geometry;
      const previewColumn = pointerState.previewDate
        ? geometry.dayColumns.find((col) => col.date === pointerState.previewDate)
        : undefined;
      const previewDropRect = previewColumn?.dropzoneRect ?? geometry.dropzoneRect;
      const ticketLeftX = previewDropRect.x + 2;
      if (indicatorY >= rightTopInset && indicatorY <= rightPaneRect.y + rightPaneRect.height) {
        drawDropTimeIndicator(ctx, {
          badgeLabel: formatDropTimeBadge(
            { startMinutes: snappedStart, durationMinutes: clampedDuration },
            labels.timetable_record_minutes_chip,
          ),
          anchorRightX: ticketLeftX,
          y: indicatorY,
          canvasHeight: currentSize.height,
          color: theme.primary,
        });
      }
    }

    const resizingKey = pointerState.phase === 'resizing' ? String(pointerState.issueId) : null;
    const resizingExists = pointerState.phase === 'resizing' && resizingKey !== null
      && Boolean((pointerState.date ? visibleSlotsByDate[pointerState.date] : visibleSlots)?.[resizingKey]);
    if (pointerState.phase === 'resizing' && resizingExists) {
      const { startMinutes } = pointerState;
      const durationMinutes = pointerState.previewDurationMinutes;
      const endMinutes = startMinutes + durationMinutes;
      const indicatorY = minutesToTimelineY(endMinutes, timelineRange, rightTopInset) - scrollRef.current.right;
      const { rightPaneRect } = geometry;
      const resizeColumn = pointerState.date
        ? geometry.dayColumns.find((col) => col.date === pointerState.date)
        : undefined;
      const resizeDropRect = resizeColumn?.dropzoneRect ?? geometry.dropzoneRect;
      const ticketLeftX = resizeDropRect.x + 2;
      if (indicatorY >= rightTopInset && indicatorY <= rightPaneRect.y + rightPaneRect.height) {
        drawDropTimeIndicator(ctx, {
          badgeLabel: formatDropTimeBadge(
            { startMinutes, durationMinutes },
            labels.timetable_record_minutes_chip,
          ),
          anchorRightX: ticketLeftX,
          y: indicatorY,
          canvasHeight: currentSize.height,
          color: theme.primary,
        });
      }
    }

    if (pointerState.phase === 'dragging' && pointerState.previewStartMinutes === null) {
      const colCardWidth = geometry.leftColumns[0]?.rect.width ?? (LEFT_PANE_WIDTH - 20);
      const overlayWidth = Math.max(180, Math.min(colCardWidth, Math.max(180, dropW - 4)));
      const overlayHeight = Math.max(22.5, pointerState.durationMinutes * PIXELS_PER_MINUTE);
      const startMinutesFallback = allSlotsByIssueId[String(pointerState.issueId)]?.startMinutes ?? timelineRange.startMinutes;
      ctx.save();
      ctx.globalAlpha = 0.9;
      drawTimetableSlotCard(
        ctx,
        {
          x: pointerState.current.x - pointerState.offset.x,
          y: pointerState.current.y - pointerState.offset.y,
          width: overlayWidth,
          height: overlayHeight,
        },
        buildSlotCardData(
          {
            issueId: pointerState.issueId,
            startMinutes: startMinutesFallback,
            durationMinutes: pointerState.durationMinutes,
          },
          false,
        ),
        theme,
        fontSize,
        colorTheme,
      );
      ctx.restore();
    }

    ctx.restore();
    hitSnapshotRef.current = { leftCards: leftCardHits, leftRectMap, slots: slotHits };
    if (lastPointerRef.current !== null && pointerRef.current.phase === 'idle') {
      const idleHit = hitTestTimetableCanvas(
        lastPointerRef.current,
        hitSnapshotRef.current,
        scrollRef.current,
        geometry.leftPaneRect.width,
        data,
        leftTopInset,
        geometry.rightTopInset,
      );
      applyCursor(getTimetableCursor('idle', idleHit.kind));
    }
  }, [
    allScheduledIssueIds,
    allSlotsByIssueId,
    applyCursor,
    cardDisplayMode,
    cardIssueById,
    colorTheme,
    currentTimeMinutes,
    dailyState,
    data,
    dayColumnInputs,
    entityById,
    expandedIssueIds,
    calendarLayoutByDate,
    visibleBands,
    visibleSlots,
    visibleSlotsByDate,
    fontSize,
    labels,
    leftCardIssues,
    leftColumnInputs,
    leftPaneWidth,
    leftTopInset,
    metrics,
    onStartFocus,
    priorityIndexById,
    showDayHeaders,
    timelineRange,
    trackerCatalog,
    trackerNameById,
    unrecordedIssueSet,
  ]);

  const scheduleDrawRef = useRef<() => void>(() => {});
  const handleWheelRef = useRef<(event: WheelEvent) => void>(() => {});
  const handleResize = useCallback(() => {
    syncMeasuredCanvasWidth();
    scheduleDrawRef.current();
  }, [syncMeasuredCanvasWidth]);

  const handleEscape = useCallback(() => {
    if (pointerRef.current.phase === 'idle') return;
    if (pointerRef.current.phase === 'resizing_pane') {
      onPreviewLeftPaneWidth?.(null);
    }
    pointerRef.current = cancelTimetablePointer(pointerRef.current);
    setIsDragging(false);
    applyCursor('default');
    scheduleDrawRef.current();
  }, [applyCursor, onPreviewLeftPaneWidth]);

  const handleWheelLifecycle = useCallback((event: WheelEvent) => {
    handleWheelRef.current(event);
  }, []);

  const scheduleDraw = useCanvasLifecycle({
    hostRef,
    draw,
    onResize: handleResize,
    onEscape: handleEscape,
    onWheel: handleWheelLifecycle,
  });
  scheduleDrawRef.current = scheduleDraw;

  const toLocalPoint = (event: { clientX: number; clientY: number }): { x: number; y: number } => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return { x: event.clientX, y: event.clientY };
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };

  const isBusy = (issueId: number): boolean => busyIssueIds?.has(issueId) ?? false;

  const computeHoverState = (hit: ReturnType<typeof hitTestTimetableCanvas>): TimetableHoverState => {
    switch (hit.kind) {
      case 'left_card_subject':
        return {
          cardIssueId: hit.issueId,
          subtaskKey: null,
          subjectHover: { kind: 'card_subject', id: String(hit.issueId) },
          slotSubjectIssueId: null,
        };
      case 'left_edit':
      case 'left_delete':
      case 'left_priority':
      case 'left_date':
      case 'left_progress':
      case 'left_card':
        return {
          cardIssueId: hit.issueId,
          subtaskKey: null,
          subjectHover: null,
          slotSubjectIssueId: null,
        };
      case 'left_subtask_subject':
        return {
          cardIssueId: hit.issueId,
          subtaskKey: `${hit.issueId}:${hit.subtaskId}`,
          subjectHover: { kind: 'subtask_subject', id: `${hit.issueId}:${hit.subtaskId}` },
          slotSubjectIssueId: null,
        };
      case 'left_subtask_check':
      case 'left_subtask_progress':
      case 'left_subtask_edit':
      case 'left_subtask_delete':
        return {
          cardIssueId: hit.issueId,
          subtaskKey: `${hit.issueId}:${hit.subtaskId}`,
          subjectHover: null,
          slotSubjectIssueId: null,
        };
      case 'slot_subject':
        return {
          cardIssueId: null,
          subtaskKey: null,
          subjectHover: null,
          slotSubjectIssueId: hit.issueId,
        };
      default:
        return EMPTY_HOVER_STATE;
    }
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0) return;
    const point = toLocalPoint(event);
    lastPointerRef.current = point;
    const leftPaneWidthValue = geometryRef.current?.leftPaneRect.width ?? resolveLeftPaneWidth(leftPaneWidth, leftColumns?.length ?? 1, measuredCanvasWidth);
    const rightTopInsetValue = geometryRef.current?.rightTopInset ?? 0;
    const hit = hitTestTimetableCanvas(point, hitSnapshotRef.current, scrollRef.current, leftPaneWidthValue, data, leftTopInset, rightTopInsetValue);

    if (hit.kind === 'pane_divider') {
      const canvasWidth = readCanvasSize(hostRef.current, canvasRef.current).width;
      pointerRef.current = startTimetablePaneResize({
        pointerId: event.pointerId,
        startX: point.x,
        initialWidth: leftPaneWidthValue,
        canvasWidth,
      });
      event.currentTarget.setPointerCapture?.(event.pointerId);
      applyCursor('col-resize');
      scheduleDraw();
      return;
    }
    if (hit.kind === 'slot_play') {
      if (hit.slotId && hit.slotId !== String(hit.issueId)) {
        onStartFocus?.(hit.issueId, hit.slotId);
      } else {
        onStartFocus?.(hit.issueId);
      }
      return;
    }
    if (hit.kind === 'left_subtask_toggle') {
      onToggleSubtasks(hit.issueId);
      return;
    }
    if (hit.kind === 'slot_remove') {
      if (hit.slotId && onRemoveSlotByIdOnDate) {
        onRemoveSlotByIdOnDate(hit.date ?? dailyState.date, hit.slotId);
      } else if (hit.date && onRemoveSlotOnDate) {
        onRemoveSlotOnDate(hit.date, hit.issueId);
      } else {
        onRemoveSlot(hit.issueId);
      }
      return;
    }
    if (hit.kind === 'left_subtask_check') {
      if (isBusy(hit.subtaskId)) return;
      const issue = cardIssueById.get(hit.issueId);
      if (!subtaskPermissions(issue, hit.subtaskId)?.can_move || !issue || !onSubtaskToggle) return;
      const subtask = findSubtaskInTree(issue.subtasks, hit.subtaskId);
      if (!subtask) return;
      onSubtaskToggle(hit.subtaskId, subtask.is_closed ?? false);
      return;
    }
    if (hit.kind === 'left_subtask_subject') {
      if (isBusy(hit.subtaskId)) return;
      onView?.(hit.subtaskId);
      return;
    }
    if (hit.kind === 'left_subtask_progress') {
      if (isBusy(hit.subtaskId)) return;
      event.preventDefault();
      const issue = cardIssueById.get(hit.issueId);
      const perms = subtaskPermissions(issue, hit.subtaskId);
      if (!perms?.can_edit || !perms?.can_edit_done_ratio || !onProgressClick) return;
      const subtask = findSubtaskInTree(issue?.subtasks, hit.subtaskId);
      if (!subtask) return;
      onProgressClick(hit.subtaskId, subtask.done_ratio ?? 0, event.clientX, event.clientY, event.currentTarget);
      return;
    }
    if (hit.kind === 'left_subtask_edit') {
      if (isBusy(hit.subtaskId)) return;
      const issue = cardIssueById.get(hit.issueId);
      if (!subtaskPermissions(issue, hit.subtaskId)?.can_edit) return;
      onEdit?.(hit.subtaskId);
      return;
    }
    if (hit.kind === 'left_subtask_delete') {
      if (isBusy(hit.subtaskId)) return;
      const issue = cardIssueById.get(hit.issueId);
      if (!subtaskPermissions(issue, hit.subtaskId)?.can_delete) return;
      onDelete?.(hit.subtaskId);
      return;
    }
    if (hit.kind === 'left_edit' || hit.kind === 'slot_edit') {
      if (isBusy(hit.issueId)) return;
      const issue = cardIssueById.get(hit.issueId);
      if (!canEditIssue(issue)) return;
      onEdit?.(hit.issueId);
      return;
    }
    if (hit.kind === 'left_delete') {
      if (isBusy(hit.issueId)) return;
      const issue = cardIssueById.get(hit.issueId);
      if (!canDeleteIssue(issue)) return;
      onDelete?.(hit.issueId);
      return;
    }
    if (hit.kind === 'left_priority' || hit.kind === 'slot_priority') {
      if (isBusy(hit.issueId)) return;
      event.preventDefault();
      const issue = cardIssueById.get(hit.issueId);
      if (!canEditIssue(issue) || !issue || !onPriorityClick) return;
      onPriorityClick(hit.issueId, issue.priority_id ?? 2, event.clientX, event.clientY, event.currentTarget);
      return;
    }
    if (hit.kind === 'left_date' || hit.kind === 'slot_date') {
      if (isBusy(hit.issueId)) return;
      event.preventDefault();
      const issue = cardIssueById.get(hit.issueId);
      if (!canEditIssue(issue) || !issue || !onDateClick) return;
      onDateClick(hit.issueId, issue.due_date ?? null, event.clientX, event.clientY, event.currentTarget);
      return;
    }
    if (hit.kind === 'left_progress' || hit.kind === 'slot_progress') {
      if (isBusy(hit.issueId)) return;
      event.preventDefault();
      const issue = cardIssueById.get(hit.issueId);
      if (!canEditIssue(issue) || !issue?.permissions?.can_edit_done_ratio || !onProgressClick) return;
      onProgressClick(hit.issueId, issue.done_ratio ?? 0, event.clientX, event.clientY, event.currentTarget);
      return;
    }
    if (hit.kind === 'slot_resize') {
      pointerRef.current = startTimetableResize({
        issueId: hit.issueId,
        ...(hit.slotId ? { slotId: hit.slotId } : {}),
        ...(hit.date ? { date: hit.date } : {}),
        pointerId: event.pointerId,
        startY: point.y,
        startMinutes: hit.startMinutes,
        initialDurationMinutes: hit.durationMinutes,
      });
      setIsDragging(true);
      event.currentTarget.setPointerCapture?.(event.pointerId);
      applyCursor('ns-resize');
      scheduleDraw();
      return;
    }
    if (hit.kind === 'left_card' || hit.kind === 'left_card_subject') {
      const existing = allSlotsByIssueId[String(hit.issueId)];
      const nextDuration = onAddSlotOnDate
        ? resolveDefaultSlotDurationMinutes(defaultSlotDurationMinutes)
        : (existing?.durationMinutes ?? resolveDefaultSlotDurationMinutes(defaultSlotDurationMinutes));
      pointerRef.current = startTimetableCardPress({
        issueId: hit.issueId,
        source: 'left',
        pointerId: event.pointerId,
        point,
        offset: {
          x: point.x - hit.body.x,
          y: point.y + scrollRef.current.left - hit.body.y,
        },
        durationMinutes: nextDuration,
      });
      event.currentTarget.setPointerCapture?.(event.pointerId);
      applyCursor('move');
      return;
    }
    if (hit.kind === 'slot_body' || hit.kind === 'slot_subject') {
      const colCardWidth = geometryRef.current?.leftColumns[0]?.rect.width ?? (LEFT_PANE_WIDTH - 20);
      const dropzoneWidth = geometryRef.current?.dropzoneRect.width ?? colCardWidth;
      const overlayWidth = Math.max(180, Math.min(colCardWidth, dropzoneWidth));
      pointerRef.current = startTimetableCardPress({
        issueId: hit.issueId,
        ...(hit.slotId ? { slotId: hit.slotId } : {}),
        source: 'slot',
        ...(hit.date ? { sourceDate: hit.date } : {}),
        pointerId: event.pointerId,
        point,
        offset: {
          x: Math.max(0, Math.min(overlayWidth, point.x - hit.body.x)),
          y: point.y + scrollRef.current.right - hit.body.y,
        },
        durationMinutes: hit.durationMinutes,
      });
      event.currentTarget.setPointerCapture?.(event.pointerId);
      applyCursor('move');
    }
  };

  const syncIdleCursorAtPoint = (point: { x: number; y: number }) => {
    const leftPaneWidthValue = geometryRef.current?.leftPaneRect.width ?? resolveLeftPaneWidth(leftPaneWidth, leftColumns?.length ?? 1, measuredCanvasWidth);
    const rightTopInsetValue = geometryRef.current?.rightTopInset ?? 0;
    const hit = hitTestTimetableCanvas(point, hitSnapshotRef.current, scrollRef.current, leftPaneWidthValue, data, leftTopInset, rightTopInsetValue);
    const nextHover = computeHoverState(hit);
    if (!sameHoverState(hoverRef.current, nextHover)) {
      hoverRef.current = nextHover;
      scheduleDraw();
    }
    applyCursor(getTimetableCursor('idle', hit.kind));
    let nextTooltip: string | null = null;
    if (hit.kind === 'none') {
      const timelineY = point.y + scrollRef.current.right;
      const rects = calendarEventRectsRef.current;
      for (let index = rects.length - 1; index >= 0; index -= 1) {
        const rect = rects[index];
        if (
          point.x >= rect.x
          && point.x <= rect.x + rect.width
          && timelineY >= rect.y
          && timelineY <= rect.y + rect.height
        ) {
          nextTooltip = rect.tooltip;
          break;
        }
      }
    }
    if (hoveredCalendarTooltipRef.current !== nextTooltip) {
      hoveredCalendarTooltipRef.current = nextTooltip;
      setHoveredCalendarTooltip(nextTooltip);
    }
    return hit;
  };

  const handlePointerEnter = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const point = toLocalPoint(event);
    lastPointerRef.current = point;
    if (pointerRef.current.phase !== 'idle') return;
    syncIdleCursorAtPoint(point);
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const point = toLocalPoint(event);
    lastPointerRef.current = point;
    const active = pointerRef.current;
    if (active.phase !== 'idle') {
      if (active.pointerId !== event.pointerId) return;
      const dropzoneRect = geometryRef.current?.dropzoneRect ?? {
        x: LEFT_PANE_WIDTH + HOUR_RAIL_WIDTH,
        y: 12,
        width: 0,
        height: 0,
      };
      const leftPaneRect = geometryRef.current?.leftPaneRect
        ? {
          x: geometryRef.current.leftPaneRect.x,
          y: leftTopInset,
          width: geometryRef.current.leftPaneRect.width,
          height: Math.max(0, geometryRef.current.leftPaneRect.height - leftTopInset),
        }
        : null;
      const resolvedSnap = resolveSnapMinutes(snapMinutes);
      const nextPointer = advanceTimetablePointer(
        active,
        point,
        dropzoneRect,
        scrollRef.current.right,
        leftPaneRect,
        resolvedSnap,
        timelineRange,
        geometryRef.current?.dayColumns,
      );
      pointerRef.current = nextPointer;
      setIsDragging(nextPointer.phase === 'dragging' || nextPointer.phase === 'resizing');
      applyCursor(getTimetableCursor(nextPointer.phase));
      if (nextPointer.phase === 'resizing_pane') {
        onPreviewLeftPaneWidth?.(nextPointer.previewWidth);
      }
      scheduleDraw();
      return;
    }

    syncIdleCursorAtPoint(point);
  };

  const handlePointerLeave = () => {
    lastPointerRef.current = null;
    if (pointerRef.current.phase !== 'idle') return;
    applyCursor('default');
    if (hoveredCalendarTooltipRef.current !== null) {
      hoveredCalendarTooltipRef.current = null;
      setHoveredCalendarTooltip(null);
    }
    if (!sameHoverState(hoverRef.current, EMPTY_HOVER_STATE)) {
      hoverRef.current = EMPTY_HOVER_STATE;
      scheduleDraw();
    }
  };

  const handlePointerUp = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const active = pointerRef.current;
    if (active.phase === 'idle' || active.pointerId !== event.pointerId) return;
    const { nextState, action } = finishTimetablePointer(active);
    pointerRef.current = nextState;
    setIsDragging(false);
    releasePointerCaptureIfHeld(event.currentTarget, event.pointerId);
    const point = toLocalPoint(event);
    lastPointerRef.current = point;
    const hit = syncIdleCursorAtPoint(point);
    scheduleDraw();

    if (action.kind === 'resize_pane') {
      onPreviewLeftPaneWidth?.(null);
      onChangeLeftPaneWidth?.(action.width);
    } else if (action.kind === 'click') {
      if ((hit.kind === 'left_card_subject' || hit.kind === 'slot_subject') && !isBusy(hit.issueId)) {
        onView?.(hit.issueId);
      }
    } else if (action.kind === 'place_or_move') {
      const clampedDuration = Math.min(action.durationMinutes, timelineRange.endMinutes - action.startMinutes);
      if (action.source === 'left' && onAddSlotOnDate) {
        onAddSlotOnDate(action.date ?? dailyState.date, action.issueId, action.startMinutes, clampedDuration);
      } else if (action.source === 'slot' && action.slotId && onMoveSlotByIdOnDate) {
        onMoveSlotByIdOnDate(
          action.sourceDate ?? dailyState.date,
          action.slotId,
          action.date ?? dailyState.date,
          action.startMinutes,
        );
      } else if (action.date && onPlaceOrMoveSlotOnDate) {
        onPlaceOrMoveSlotOnDate(action.date, action.issueId, action.startMinutes, clampedDuration);
      } else {
        onPlaceOrMoveSlot(action.issueId, action.startMinutes, clampedDuration);
      }
    } else if (action.kind === 'remove_slot') {
      if (action.slotId && onRemoveSlotByIdOnDate) {
        onRemoveSlotByIdOnDate(action.date ?? dailyState.date, action.slotId);
      } else if (action.date && onRemoveSlotOnDate) {
        onRemoveSlotOnDate(action.date, action.issueId);
      } else {
        onRemoveSlot(action.issueId);
      }
    } else if (action.kind === 'resize') {
      if (action.slotId && onResizeSlotByIdOnDate) {
        onResizeSlotByIdOnDate(action.date ?? dailyState.date, action.slotId, action.durationMinutes);
      } else if (action.date && onResizeSlotOnDate) {
        onResizeSlotOnDate(action.date, action.issueId, action.durationMinutes);
      } else {
        onResizeSlot(action.issueId, action.durationMinutes);
      }
    }
  };

  const handlePointerCancel = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const active = pointerRef.current;
    if (active.phase === 'idle' || active.pointerId !== event.pointerId) return;
    if (active.phase === 'resizing_pane') {
      onPreviewLeftPaneWidth?.(null);
    }
    pointerRef.current = cancelTimetablePointer(active);
    setIsDragging(false);
    releasePointerCaptureIfHeld(event.currentTarget, event.pointerId);
    applyCursor('default');
    scheduleDraw();
  };

  const handleWheel = (event: WheelEvent) => {
    event.preventDefault();
    const point = toLocalPoint(event);
    lastPointerRef.current = point;
    const geometry = geometryRef.current;
    if (!geometry) return;
    const viewHeight = readCanvasSize(hostRef.current, canvasRef.current).height;
    if (point.x < geometry.leftPaneRect.width) {
      const maxScroll = Math.max(0, geometry.leftContentHeight - viewHeight);
      scrollRef.current.left = Math.max(0, Math.min(maxScroll, scrollRef.current.left + event.deltaY));
    } else {
      const maxScroll = Math.max(0, geometry.rightContentHeight - viewHeight);
      scrollRef.current.right = Math.max(0, Math.min(maxScroll, scrollRef.current.right + event.deltaY));
    }
    if (pointerRef.current.phase === 'idle') {
      syncIdleCursorAtPoint(point);
    }
    scheduleDraw();
  };
  handleWheelRef.current = handleWheel;

  const resolvedHeaderLeftWidth = resolveLeftPaneWidth(
    leftPaneWidth,
    leftColumns?.length ?? 1,
    measuredCanvasWidth,
  );

  const renderLeftCardMirror = (issue: BoardIssueEntity) => {
    const unrecordedSeconds = dailyState.dailyLogs[String(issue.id)]?.unrecordedSeconds ?? 0;
    const childIds = data.tree?.children_by_parent_id?.[String(issue.id)] ?? [];
    const subtasks = childIds
      .map((childId) => entityById.get(childId))
      .filter((child): child is BoardIssueEntity => Boolean(child));
    const isExpanded = expandedIssueIds.has(issue.id);
    const cardIssue = cardIssueById.get(issue.id);
    const busy = isBusy(issue.id);
    return (
      <div
        key={issue.id}
        className="rk-timetable-card"
        data-testid={`timetable-left-card-${issue.id}`}
      >
        <span>#{issue.id} {issue.subject}</span>
        {onView ? (
          <button
            type="button"
            disabled={busy}
            aria-label={`${labels.view ?? 'View'} #${issue.id}`}
            onClick={() => onView(issue.id)}
          >
            {issue.subject}
          </button>
        ) : null}
        {onPriorityClick && canEditIssue(cardIssue) ? (
          <button
            type="button"
            disabled={busy}
            aria-label={`${labels.issue_priority ?? 'Priority'} #${issue.id}`}
            onClick={(event) => onPriorityClick(issue.id, issue.priority_id ?? 2, event.clientX, event.clientY, event.currentTarget)}
          >
            {issue.priority_name ?? labels.issue_priority ?? 'Priority'}
          </button>
        ) : null}
        {onDateClick && canEditIssue(cardIssue) ? (
          <button
            type="button"
            disabled={busy}
            aria-label={`${labels.due_date ?? 'Due date'} #${issue.id}`}
            onClick={(event) => onDateClick(issue.id, issue.due_date ?? null, event.clientX, event.clientY, event.currentTarget)}
          >
            {issue.due_date ?? labels.due_date ?? 'Due date'}
          </button>
        ) : null}
        {onProgressClick && canEditIssue(cardIssue) && cardIssue?.permissions?.can_edit_done_ratio ? (
          <button
            type="button"
            disabled={busy}
            aria-label={`${labels.issue_done_ratio ?? 'Done ratio'} #${issue.id}`}
            onClick={(event) => onProgressClick(issue.id, issue.done_ratio ?? 0, event.clientX, event.clientY, event.currentTarget)}
          >
            {issue.done_ratio ?? 0}%
          </button>
        ) : null}
        {onEdit && canEditIssue(cardIssue) ? (
          <button
            type="button"
            disabled={busy}
            aria-label={`${labels.edit ?? 'Edit'} #${issue.id}`}
            onClick={() => onEdit(issue.id)}
          >
            edit
          </button>
        ) : null}
        {onDelete && canDeleteIssue(cardIssue) ? (
          <button
            type="button"
            disabled={busy}
            aria-label={`${labels.delete ?? 'Delete'} #${issue.id}`}
            onClick={() => onDelete(issue.id)}
          >
            delete
          </button>
        ) : null}
        {unrecordedSeconds > 0 ? <span>{formatUnrecordedLabel(unrecordedSeconds, labels)}</span> : null}
        {subtasks.length > 0 ? (
          <>
            <button
              type="button"
              aria-expanded={isExpanded}
              aria-label={`${labels.timetable_exec_subtasks_toggle ?? 'Toggle subtasks'} #${issue.id}`}
              onClick={() => onToggleSubtasks(issue.id)}
            >
              {subtasks.length}
            </button>
            {isExpanded ? (
              <ul>
                {subtasks.map((subtask) => {
                  const subPerms = subtaskPermissions(cardIssue, subtask.id);
                  const subBusy = isBusy(subtask.id);
                  return (
                    <li key={subtask.id}>
                      <span>#{subtask.id} {subtask.subject}</span>
                      {onSubtaskToggle && subPerms?.can_move ? (
                        <button
                          type="button"
                          disabled={subBusy}
                          aria-label={`Toggle subtask #${subtask.id}`}
                          onClick={() => onSubtaskToggle(subtask.id, Boolean(subtask.is_closed || closedIssueIds.has(subtask.id)))}
                        >
                          ✓
                        </button>
                      ) : null}
                      {onView ? (
                        <button
                          type="button"
                          disabled={subBusy}
                          aria-label={`${labels.view ?? 'View'} #${subtask.id}`}
                          onClick={() => onView(subtask.id)}
                        >
                          {subtask.subject}
                        </button>
                      ) : null}
                      {onProgressClick && subPerms?.can_edit && subPerms?.can_edit_done_ratio ? (
                        <button
                          type="button"
                          disabled={subBusy}
                          aria-label={`${labels.issue_done_ratio ?? 'Done ratio'} #${subtask.id}`}
                          onClick={(event) => onProgressClick(subtask.id, subtask.done_ratio ?? 0, event.clientX, event.clientY, event.currentTarget)}
                        >
                          {subtask.done_ratio ?? 0}%
                        </button>
                      ) : null}
                      {onEdit && subPerms?.can_edit ? (
                        <button
                          type="button"
                          disabled={subBusy}
                          aria-label={`${labels.edit ?? 'Edit'} #${subtask.id}`}
                          onClick={() => onEdit(subtask.id)}
                        >
                          edit
                        </button>
                      ) : null}
                      {onDelete && subPerms?.can_delete ? (
                        <button
                          type="button"
                          disabled={subBusy}
                          aria-label={`${labels.delete ?? 'Delete'} #${subtask.id}`}
                          onClick={() => onDelete(subtask.id)}
                        >
                          delete
                        </button>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </>
        ) : null}
      </div>
    );
  };

  return (
    <div ref={hostRef} className="rk-timetable-canvas-host" data-testid="timetable-timeline-dropzone">
      {leftPaneHeader ? (
        <div
          className="rk-timetable-pane-bar-left"
          aria-label={leftPaneHeaderAriaLabel}
          style={{ width: `${resolvedHeaderLeftWidth}px` }}
        >
          {leftPaneHeader}
        </div>
      ) : null}
      <canvas
        ref={canvasRef}
        className={isDragging ? 'rk-timetable-canvas is-dragging' : 'rk-timetable-canvas'}
        data-testid="timetable-canvas"
        title={hoveredCalendarTooltip ?? undefined}
        style={{ cursor }}
        onPointerEnter={handlePointerEnter}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onLostPointerCapture={handlePointerCancel}
      />

      <div className="rk-timetable-a11y-mirror">
        {leftColumns && leftColumns.length >= 2 ? (
          leftColumns.map((col) => (
            <div key={col.statusId} data-testid={`timetable-left-column-${col.statusId}`}>
              <span>{col.title} ({col.totalCount})</span>
              {col.issues.map(renderLeftCardMirror)}
              {col.issues.length === 0 ? (
                <span>{labels.timetable_exec_left_empty ?? 'No issues in the selected target columns.'}</span>
              ) : null}
            </div>
          ))
        ) : leftIssues.map(renderLeftCardMirror)}

        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={labels.timetable_exec_resize_left_pane ?? 'Resize left pane width'}
          data-testid="timetable-pane-divider"
          tabIndex={0}
          onKeyDown={(event) => {
            if (!onChangeLeftPaneWidth) return;
            const currentWidth = resolveLeftPaneWidth(leftPaneWidth, leftColumns?.length ?? 1);
            if (event.key === 'ArrowLeft') {
              event.preventDefault();
              onChangeLeftPaneWidth(resolveLeftPaneWidth(currentWidth - 20, leftColumns?.length ?? 1));
            } else if (event.key === 'ArrowRight') {
              event.preventDefault();
              onChangeLeftPaneWidth(resolveLeftPaneWidth(currentWidth + 20, leftColumns?.length ?? 1));
            }
          }}
        />

        {visibleBands.map((band) => (
          <div key={band.id} className={`rk-timetable-band${band.tone === 'break' ? ' is-break' : ''}`}>
            {formatMinutesAsTime(band.startMinutes)}–{formatMinutesAsTime(band.endMinutes)} {band.label}
          </div>
        ))}

        {mirrorCalendarItems.map((item) => {
          const label = `${item.event.rawStart}–${item.event.rawEnd} ${item.event.title}`;
          return (
            <div
              key={`cal:${item.date}:${item.event.id}`}
              className="rk-timetable-calendar-event-mirror"
              data-testid={`timetable-calendar-event-${item.date}-${item.event.id}`}
              data-date={item.date}
              data-column-index={item.columnIndex}
              data-column-count={item.columnCount}
              title={label}
              style={{ left: `${(item.columnIndex / item.columnCount) * 100}%`, width: `${100 / item.columnCount}%` }}
            >
              {label}
            </div>
          );
        })}

        {showDayHeaders && dayColumnInputs ? (
          <div data-testid="timetable-day-headers">
            {dayColumnInputs.map((col) => (
              <span key={col.date} data-testid={`timetable-day-header-${col.date}`} data-role={col.role}>
                {col.label}
              </span>
            ))}
          </div>
        ) : null}

        {mirrorSlotItems.map((item) => {
          const { slot, columnIndex, columnCount, isOverlapping, date: slotDate, role: slotRole } = item;
          const slotKey = getSlotKey(slot);
          const isPrimarySlot = slotKey === String(slot.issueId);
          const slotTestId = isPrimarySlot ? `timetable-slot-${slot.issueId}` : `timetable-slot-${slotKey}`;
          const resizeTestId = isPrimarySlot ? `timetable-resize-${slot.issueId}` : `timetable-resize-${slotKey}`;
          const isProtected = slotRole === 'yesterday';
          const isToday = slotRole === 'today';
          const entity = entityById.get(slot.issueId);
          const slotIssue = cardIssueById.get(slot.issueId);
          const busy = isBusy(slot.issueId);
          return (
            <div
              key={`${slotDate}:${slotKey}`}
              data-testid={slotTestId}
              data-slot-id={slotKey}
              data-date={slotDate}
              data-protected={isProtected ? 'true' : 'false'}
              data-overlapping={isOverlapping ? 'true' : 'false'}
              style={{ left: `${(columnIndex / columnCount) * 100}%`, width: `${100 / columnCount}%` }}
            >
              <span>#{slot.issueId}{entity ? ` ${entity.subject}` : ''}</span>
              <span>{formatSlotTimeRange(slot, labels.timetable_record_minutes_chip)}</span>
              {isOverlapping ? <span>{labels.timetable_exec_overlap_badge ?? 'Overlap'}</span> : null}
              {onView && entity ? (
                <button
                  type="button"
                  disabled={busy}
                  aria-label={`${labels.view ?? 'View'} slot #${slot.issueId}`}
                  onClick={() => onView(slot.issueId)}
                >
                  {entity.subject}
                </button>
              ) : null}
              {onPriorityClick && entity && canEditIssue(slotIssue) ? (
                <button
                  type="button"
                  disabled={busy}
                  aria-label={`${labels.issue_priority ?? 'Priority'} slot #${slot.issueId}`}
                  onClick={(event) => onPriorityClick(slot.issueId, entity.priority_id ?? 2, event.clientX, event.clientY, event.currentTarget)}
                >
                  {entity.priority_name ?? labels.issue_priority ?? 'Priority'}
                </button>
              ) : null}
              {onDateClick && entity && canEditIssue(slotIssue) ? (
                <button
                  type="button"
                  disabled={busy}
                  aria-label={`${labels.due_date ?? 'Due date'} slot #${slot.issueId}`}
                  onClick={(event) => onDateClick(slot.issueId, entity.due_date ?? null, event.clientX, event.clientY, event.currentTarget)}
                >
                  {entity.due_date ?? labels.due_date ?? 'Due date'}
                </button>
              ) : null}
              {onProgressClick && entity && canEditIssue(slotIssue) && slotIssue?.permissions?.can_edit_done_ratio ? (
                <button
                  type="button"
                  disabled={busy}
                  aria-label={`${labels.issue_done_ratio ?? 'Done ratio'} slot #${slot.issueId}`}
                  onClick={(event) => onProgressClick(slot.issueId, entity.done_ratio ?? 0, event.clientX, event.clientY, event.currentTarget)}
                >
                  {entity.done_ratio ?? 0}%
                </button>
              ) : null}
              {onEdit && canEditIssue(slotIssue) ? (
                <button
                  type="button"
                  disabled={busy}
                  aria-label={`${labels.edit ?? 'Edit'} slot #${slot.issueId}`}
                  onClick={() => onEdit(slot.issueId)}
                >
                  edit
                </button>
              ) : null}
              {onStartFocus && isToday ? (
                <button
                  type="button"
                  aria-label={`${labels.timetable_timer_start ?? 'Start focus timer'} slot #${slot.issueId}`}
                  onClick={() => {
                    if (isPrimarySlot) {
                      onStartFocus(slot.issueId);
                    } else {
                      onStartFocus(slot.issueId, slotKey);
                    }
                  }}
                >
                  ▶
                </button>
              ) : null}
              <button
                type="button"
                aria-label={`${labels.timetable_exec_remove_slot ?? 'Remove slot'} #${slot.issueId}`}
                onClick={() => {
                  if (onRemoveSlotByIdOnDate) {
                    onRemoveSlotByIdOnDate(slotDate, slotKey);
                  } else if (showDayHeaders && onRemoveSlotOnDate) {
                    onRemoveSlotOnDate(slotDate, slot.issueId);
                  } else {
                    onRemoveSlot(slot.issueId);
                  }
                }}
              >
                ×
              </button>
              {!isProtected ? (
                <div
                  role="separator"
                  aria-orientation="horizontal"
                  aria-label={`${labels.timetable_exec_resize_slot ?? 'Resize slot duration'} #${slot.issueId}`}
                  data-testid={resizeTestId}
                  tabIndex={0}
                  onKeyDown={(event) => {
                    const step = resolveSnapMinutes(snapMinutes);
                    if (event.key === 'ArrowDown') {
                      event.preventDefault();
                      if (onResizeSlotByIdOnDate) {
                        onResizeSlotByIdOnDate(slotDate, slotKey, slot.durationMinutes + step);
                      } else if (showDayHeaders && onResizeSlotOnDate) {
                        onResizeSlotOnDate(slotDate, slot.issueId, slot.durationMinutes + step);
                      } else {
                        onResizeSlot(slot.issueId, slot.durationMinutes + step);
                      }
                    } else if (event.key === 'ArrowUp') {
                      event.preventDefault();
                      if (onResizeSlotByIdOnDate) {
                        onResizeSlotByIdOnDate(slotDate, slotKey, slot.durationMinutes - step);
                      } else if (showDayHeaders && onResizeSlotOnDate) {
                        onResizeSlotOnDate(slotDate, slot.issueId, slot.durationMinutes - step);
                      } else {
                        onResizeSlot(slot.issueId, slot.durationMinutes - step);
                      }
                    }
                  }}
                />
              ) : null}
            </div>
          );
        })}

        {leftIssues.length === 0 ? (
          <span>{labels.timetable_exec_left_empty ?? 'No issues in the selected target columns.'}</span>
        ) : null}
        {mirrorSlotItems.length === 0 ? (
          <span>{labels.timetable_exec_timeline_empty ?? 'Drag a card from the left pane here to place a 30-minute slot.'}</span>
        ) : null}
      </div>
    </div>
  );
}

export { TIMELINE_START_MINUTES };
