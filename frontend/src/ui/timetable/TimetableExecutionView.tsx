import React, { useCallback, useMemo, useRef, useState } from 'react';
import type { CalendarFileImportOutcome } from '../../application/timetable/useTimetableCalendarEvents';
import { useTimetableExecShortcut } from '../../application/timetable/useTimetableExecShortcut';
import type { RecordingPopoverState } from '../../application/timetable/useTimetableFocusTimer';
import type { BoardData, BoardIssueEntity, Issue } from '../../model/board/types';
import type { CalendarEventsByDate } from '../../model/timetable/calendarEvents';
import {
  assignExtraIssueColumnIndex,
  buildTimelineDayColumns,
  countSlotsOutsideRange,
  filterBandsWithinRange,
  getAllScheduledIssueIds,
  getSlotsForDate,
  getYesterdayOpenSlots,
  resolveDefaultSlotDurationMinutes,
  resolveDisplayTimelineDays,
  resolveEffectiveFixedBands,
  resolveLastScheduledPastDate,
  resolveMaxTimelineDays,
  resolveOrderedTargetStatusIds,
  resolveShowAllDayCalendarEvents,
  resolveSnapMinutes,
  resolveTimelineRange,
  shiftIsoDate,
} from '../../model/timetable/domain';
import { DEFAULT_DISPLAY_TIMELINE_DAYS } from '../../model/timetable/defaults';
import { sortIssues, type SortConfig } from '../../model/view/sort';
import {
  buildHeavyInterruptDefaultSubject,
  findNextUnexecutedSlot,
  formatElapsedClock,
} from '../../model/timetable/timer';
import type { RolloverSummary } from '../../model/timetable/rollover';
import type {
  HeavyInterruptTemplate,
  TimetableDailyState,
  TimetableMaxDays,
  TimetableSettings,
} from '../../model/timetable/types';
import type { CardDisplayMode, KanbanColorTheme } from '../useKanbanPreferences';
import { WorkTimerIcon } from '../workTimer/WorkTimerIcon';
import { TimetableCanvasBoard } from './TimetableCanvasBoard';
import { TimetableRecordingPopover } from './TimetableRecordingPopover';
import { TimetableRolloverModal } from './TimetableRolloverModal';

const EMPTY_IDS: number[] = [];

type Props = {
  data: BoardData;
  today: string;
  settings: TimetableSettings;
  dailyState: TimetableDailyState;
  calendarEventsByDate?: CalendarEventsByDate;
  onImportCalendarFile?: (file: File, targetDates: readonly string[]) => Promise<CalendarFileImportOutcome>;
  onClearCalendarEvents?: (dates: readonly string[]) => void;
  filteredIssueIds?: ReadonlySet<number>;
  sortConfig?: SortConfig;
  fontSize?: number;
  cardDisplayMode?: CardDisplayMode;
  colorTheme?: KanbanColorTheme;
  elapsedSeconds?: number;
  isOverdue?: boolean;
  unrecordedIssueIds?: number[];
  feedback?: { kind: 'warning' | 'notice'; message: string; openSettings?: boolean } | null;
  recordingPopover?: RecordingPopoverState | null;
  rolloverSummary?: RolloverSummary | null;
  rolloverVisible?: boolean;
  resolveIssueLabel?: (issueId: number) => string;
  heavyInterruptTemplates?: HeavyInterruptTemplate[];
  heavyInterruptSubmitting?: boolean;
  onSubmitHeavyInterrupt?: (template: HeavyInterruptTemplate, subject: string) => Promise<boolean> | boolean;
  onReturnFromHeavyInterrupt?: () => void;
  retryQueueCount?: number;
  onOpenRetryQueue?: () => void;
  onStashRecording?: () => void;
  onDiscardRollover?: () => void;
  onStartRolloverRecording?: () => void;
  onBack: () => void;
  onOpenSettings: () => void;
  onChangeDisplayTimelineDays?: (days: TimetableMaxDays) => void;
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
  onClearUnclosed: (closedIssueIds: ReadonlySet<number>) => void;
  onRolloverYesterdayToToday?: (closedIssueIds: ReadonlySet<number>) => void;
  onChangeLeftPaneWidth?: (width: number | undefined) => void;
  busyIssueIds?: ReadonlySet<number>;
  onView?: (issueId: number) => void;
  onEdit?: (issueId: number) => void;
  onDelete?: (issueId: number) => void;
  onPriorityClick?: (issueId: number, currentPriorityId: number, x: number, y: number, source?: HTMLElement) => void;
  onDateClick?: (issueId: number, currentDate: string | null, x: number, y: number, source?: HTMLElement) => void;
  onProgressClick?: (issueId: number, currentDoneRatio: number, x: number, y: number, source?: HTMLElement) => void;
  onSubtaskToggle?: (subtaskId: number, currentClosed: boolean) => void;
  onClearFeedback?: () => void;
  onStartFocus?: (issueId: number, slotId?: string) => void;
  onStopTimer?: () => void;
  onStartLightInterrupt?: () => void;
  onExtendActive?: () => void;
  onOpenLightInterruptPopover?: (mode: 'light_interruption_return' | 'light_interruption_stop') => void;
  onOpenCompletePopover?: (issueId?: number) => void;
  onOpenBulkRecordingPopover?: () => void;
  onPopoverChangeComments?: (comments: string) => void;
  onPopoverChangeMinutes?: (minutes: number) => void;
  onPopoverSubmit?: () => void | Promise<unknown>;
  onPopoverSecondaryAction?: () => void | Promise<unknown>;
  onPopoverDiscard?: () => void;
  onPopoverClose?: () => void;
};

function isClosedEntity(entity: BoardIssueEntity): boolean {
  return Boolean(entity.is_closed || entity.status_is_closed);
}

export function TimetableExecutionView({
  data,
  today,
  settings,
  dailyState,
  calendarEventsByDate,
  onImportCalendarFile,
  onClearCalendarEvents,
  filteredIssueIds,
  sortConfig,
  fontSize = 13,
  cardDisplayMode = 'standard',
  colorTheme = 'light',
  elapsedSeconds = 0,
  isOverdue = false,
  unrecordedIssueIds = EMPTY_IDS,
  feedback = null,
  recordingPopover = null,
  rolloverSummary = null,
  rolloverVisible = false,
  resolveIssueLabel,
  heavyInterruptTemplates,
  heavyInterruptSubmitting = false,
  onSubmitHeavyInterrupt,
  onReturnFromHeavyInterrupt = () => {},
  retryQueueCount = 0,
  onOpenRetryQueue,
  onStashRecording,
  onDiscardRollover = () => {},
  onStartRolloverRecording = () => {},
  onBack,
  onOpenSettings,
  onChangeDisplayTimelineDays,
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
  onClearUnclosed,
  onRolloverYesterdayToToday,
  onChangeLeftPaneWidth,
  busyIssueIds,
  onView,
  onEdit,
  onDelete,
  onPriorityClick,
  onDateClick,
  onProgressClick,
  onSubtaskToggle,
  onClearFeedback = () => {},
  onStartFocus,
  onStopTimer = () => {},
  onStartLightInterrupt,
  onExtendActive = () => {},
  onOpenLightInterruptPopover = () => {},
  onOpenCompletePopover = () => {},
  onOpenBulkRecordingPopover = () => {},
  onPopoverChangeComments = () => {},
  onPopoverChangeMinutes = () => {},
  onPopoverSubmit = () => {},
  onPopoverSecondaryAction = () => {},
  onPopoverDiscard = () => {},
  onPopoverClose = () => {},
}: Props) {
  const labels = data.labels;
  const [unplacedOnly, setUnplacedOnly] = useState(false);
  const [heavyMenuOpen, setHeavyMenuOpen] = useState(false);
  const [calendarMenuOpen, setCalendarMenuOpen] = useState(false);
  const [calendarDragActive, setCalendarDragActive] = useState(false);
  const [calendarToast, setCalendarToast] = useState<{ kind: 'notice' | 'warning'; message: string } | null>(null);
  const [activeHeavyTemplate, setActiveHeavyTemplate] = useState<HeavyInterruptTemplate | null>(null);
  const [heavySubject, setHeavySubject] = useState('');
  const [expandedIssueIds, setExpandedIssueIds] = useState<ReadonlySet<number>>(() => new Set());
  const [previewLeftPaneWidth, setPreviewLeftPaneWidth] = useState<number | null>(null);
  const [localDisplayDays, setLocalDisplayDays] = useState<TimetableMaxDays>(DEFAULT_DISPLAY_TIMELINE_DAYS);
  const heavySelectedRef = useRef<string | null>(null);
  const calendarInputRef = useRef<HTMLInputElement | null>(null);
  const calendarDragDepthRef = useRef(0);

  const maxTimelineDays = resolveMaxTimelineDays(settings.maxTimelineDays);
  const effectiveDisplayDays = resolveDisplayTimelineDays(
    onChangeDisplayTimelineDays ? settings.displayTimelineDays : localDisplayDays,
    maxTimelineDays,
  );
  const dayOptions = useMemo<TimetableMaxDays[]>(
    () => Array.from({ length: maxTimelineDays }, (_, index) => (index + 1) as TimetableMaxDays),
    [maxTimelineDays],
  );
  const scheduledIssueIds = useMemo(() => getAllScheduledIssueIds(dailyState), [dailyState]);

  const entityById = useMemo(() => {
    const map = new Map<number, BoardIssueEntity>();
    for (const entity of data.entities ?? []) {
      map.set(entity.id, entity);
    }
    return map;
  }, [data.entities]);

  const columnById = useMemo(() => {
    const map = new Map<number, { name: string; isClosed: boolean }>();
    for (const column of data.columns ?? []) {
      map.set(column.id, { name: column.name, isClosed: column.is_closed });
    }
    return map;
  }, [data.columns]);

  const closedIssueIds = useMemo(() => {
    const set = new Set<number>();
    for (const entity of data.entities ?? []) {
      const columnClosed = columnById.get(entity.status_id)?.isClosed ?? false;
      if (isClosedEntity(entity) || columnClosed) {
        set.add(entity.id);
      }
    }
    return set;
  }, [columnById, data.entities]);
  const lastScheduledPastDate = useMemo(
    () => resolveLastScheduledPastDate(dailyState, today, closedIssueIds),
    [closedIssueIds, dailyState, today],
  );
  const dayColumns = useMemo(
    () => buildTimelineDayColumns(today, effectiveDisplayDays, maxTimelineDays, settings.visibleWeekdays, lastScheduledPastDate),
    [effectiveDisplayDays, lastScheduledPastDate, maxTimelineDays, settings.visibleWeekdays, today],
  );
  const visibleCalendarDates = useMemo(() => dayColumns.map((col) => col.date), [dayColumns]);
  const importedCalendarCount = useMemo(() => {
    if (!calendarEventsByDate) return 0;
    let total = 0;
    for (const date of visibleCalendarDates) {
      total += calendarEventsByDate[date]?.length ?? 0;
    }
    return total;
  }, [calendarEventsByDate, visibleCalendarDates]);
  const showAllDayCalendarEvents = resolveShowAllDayCalendarEvents(settings.showAllDayCalendarEvents);
  const allDayCalendarItems = useMemo(() => {
    if (!showAllDayCalendarEvents || !calendarEventsByDate) return [];
    const items: Array<{ date: string; id: string; title: string }> = [];
    for (const date of visibleCalendarDates) {
      const events = calendarEventsByDate[date];
      if (!events) continue;
      for (const event of events) {
        if (event.isAllDay) {
          items.push({ date, id: event.id, title: event.title });
        }
      }
    }
    return items;
  }, [calendarEventsByDate, showAllDayCalendarEvents, visibleCalendarDates]);

  const handleCalendarFileSelected = useCallback(async (file: File) => {
    if (!onImportCalendarFile) return;
    setCalendarMenuOpen(false);
    const outcome = await onImportCalendarFile(file, visibleCalendarDates);
    if (outcome.kind === 'imported') {
      const template = labels.timetable_calendar_imported_notice ?? 'Imported %{count} schedule event(s).';
      setCalendarToast({
        kind: 'notice',
        message: template.replace('%{count}', String(outcome.count)),
      });
      return;
    }
    if (outcome.kind === 'empty') {
      const template = labels.timetable_calendar_empty_notice ?? 'No schedule events found for %{date}.';
      setCalendarToast({
        kind: 'notice',
        message: template.replace('%{date}', today),
      });
      return;
    }
    if (outcome.error === 'invalid_extension') {
      setCalendarToast({
        kind: 'warning',
        message: labels.timetable_calendar_error_invalid_extension ?? 'Please select a .ics file.',
      });
      return;
    }
    if (outcome.error === 'file_too_large') {
      setCalendarToast({
        kind: 'warning',
        message: labels.timetable_calendar_error_file_too_large ?? 'File is too large (max 5MB). Export a shorter range.',
      });
      return;
    }
    setCalendarToast({
      kind: 'warning',
      message: labels.timetable_calendar_error_parse_failed ?? 'Failed to read schedule file.',
    });
  }, [labels, onImportCalendarFile, today, visibleCalendarDates]);

  const handleClearCalendarEvents = useCallback(() => {
    if (!onClearCalendarEvents) return;
    onClearCalendarEvents(visibleCalendarDates);
    setCalendarMenuOpen(false);
    setCalendarToast({
      kind: 'notice',
      message: labels.timetable_calendar_cleared_notice ?? 'Cleared imported schedule.',
    });
  }, [labels, onClearCalendarEvents, visibleCalendarDates]);

  const hasDraggedFiles = (event: React.DragEvent<HTMLElement>): boolean => {
    const types = event.dataTransfer?.types;
    if (!types) return false;
    return Array.from(types).includes('Files');
  };

  const handleTimelineDragEnter = (event: React.DragEvent<HTMLElement>) => {
    if (!onImportCalendarFile || !hasDraggedFiles(event)) return;
    event.preventDefault();
    calendarDragDepthRef.current += 1;
    setCalendarDragActive(true);
  };

  const handleTimelineDragOver = (event: React.DragEvent<HTMLElement>) => {
    if (!onImportCalendarFile || !hasDraggedFiles(event)) return;
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'copy';
    }
  };

  const handleTimelineDragLeave = (event: React.DragEvent<HTMLElement>) => {
    if (!onImportCalendarFile || !hasDraggedFiles(event)) return;
    calendarDragDepthRef.current = Math.max(0, calendarDragDepthRef.current - 1);
    if (calendarDragDepthRef.current === 0) {
      setCalendarDragActive(false);
    }
  };

  const handleTimelineDrop = (event: React.DragEvent<HTMLElement>) => {
    if (!onImportCalendarFile || !hasDraggedFiles(event)) return;
    event.preventDefault();
    calendarDragDepthRef.current = 0;
    setCalendarDragActive(false);
    const file = event.dataTransfer?.files?.[0];
    if (file) {
      void handleCalendarFileSelected(file);
    }
  };
  const yesterdayOpenCount = useMemo(
    () => getYesterdayOpenSlots(dailyState, today, closedIssueIds).length,
    [closedIssueIds, dailyState, today],
  );

  const rootIssues = useMemo(() => {
    const rootIds = data.tree?.root_ids ?? [];
    const list: BoardIssueEntity[] = [];
    for (const id of rootIds) {
      const entity = entityById.get(id);
      if (entity) list.push(entity);
    }
    return list;
  }, [data.tree?.root_ids, entityById]);

  const boardColumns = useMemo(() => data.columns ?? [], [data.columns]);
  const orderedTargetStatusIds = useMemo(
    () => resolveOrderedTargetStatusIds(settings.targetStatusIds, boardColumns),
    [boardColumns, settings.targetStatusIds],
  );

  const priorityRank = useMemo(() => {
    const rank = new Map<number, number>();
    for (const [index, priority] of (data.lists.priorities ?? []).entries()) {
      rank.set(priority.id, index);
    }
    return rank;
  }, [data.lists.priorities]);

  const targetColumnLabel = useMemo(() => {
    const names = orderedTargetStatusIds
      .map((id) => columnById.get(id)?.name)
      .filter((name): name is string => Boolean(name));
    return names.length > 0 ? names.join(' / ') : (labels.timetable_exec_title ?? "Today's Execution");
  }, [columnById, labels.timetable_exec_title, orderedTargetStatusIds]);

  const leftColumns = useMemo(() => {
    const extraOrder = dailyState.extraIssueIds ?? [];
    const columnCount = Math.max(1, orderedTargetStatusIds.length);
    const extrasByColumn: BoardIssueEntity[][] = Array.from({ length: columnCount }, () => []);
    const seenExtraIds = new Set<number>();

    for (const id of extraOrder) {
      const entity = entityById.get(id);
      if (!entity || seenExtraIds.has(id)) continue;
      seenExtraIds.add(id);
      const colIndex = assignExtraIssueColumnIndex(entity.status_id, orderedTargetStatusIds, boardColumns);
      extrasByColumn[colIndex].push(entity);
    }

    const effectiveStatusIds = orderedTargetStatusIds.length > 0 ? orderedTargetStatusIds : [0];
    return effectiveStatusIds.map((statusId, colIndex) => {
      const prepended = extrasByColumn[colIndex] ?? [];
      const columnTargetIssues = orderedTargetStatusIds.length > 0
        ? rootIssues.filter((issue) => (
          issue.status_id === statusId
          && !seenExtraIds.has(issue.id)
          && (!filteredIssueIds || filteredIssueIds.has(issue.id))
        ))
        : [];
      const sortedTargets = sortConfig
        ? sortIssues(columnTargetIssues as unknown as Issue[], sortConfig, priorityRank) as unknown as BoardIssueEntity[]
        : columnTargetIssues;
      const allIssues = [...prepended, ...sortedTargets];
      const displayedIssues = unplacedOnly
        ? allIssues.filter((issue) => !scheduledIssueIds.has(issue.id))
        : allIssues;

      return {
        statusId,
        title: columnById.get(statusId)?.name ?? (labels.timetable_exec_title ?? "Today's Execution"),
        totalCount: allIssues.length,
        issues: displayedIssues,
        allIssues,
      };
    });
  }, [
    boardColumns,
    columnById,
    dailyState.extraIssueIds,
    entityById,
    filteredIssueIds,
    labels.timetable_exec_title,
    orderedTargetStatusIds,
    priorityRank,
    rootIssues,
    scheduledIssueIds,
    sortConfig,
    unplacedOnly,
  ]);

  const leftPaneIssues = useMemo(
    () => leftColumns.flatMap((col) => col.allIssues),
    [leftColumns],
  );

  const displayedLeftIssues = useMemo(
    () => leftColumns.flatMap((col) => col.issues),
    [leftColumns],
  );

  const effectiveLeftPaneWidth = previewLeftPaneWidth ?? settings.leftPaneWidth;

  const fixedBands = useMemo(() => resolveEffectiveFixedBands(settings, labels), [labels, settings]);
  const timelineRange = useMemo(() => resolveTimelineRange(settings), [settings]);
  const outOfRangeCount = useMemo(() => {
    let slotOut = 0;
    for (const col of dayColumns) {
      const colSlots = getSlotsForDate(dailyState, col.date);
      const visibleSlots = col.role === 'yesterday'
        ? Object.fromEntries(
          Object.entries(colSlots).filter(([, slot]) => !closedIssueIds.has(slot.issueId)),
        )
        : colSlots;
      slotOut += countSlotsOutsideRange(visibleSlots, timelineRange);
    }
    return slotOut + (fixedBands.length - filterBandsWithinRange(fixedBands, timelineRange).length);
  }, [closedIssueIds, dailyState, dayColumns, fixedBands, timelineRange]);

  const toggleSubtasks = (issueId: number) => {
    setExpandedIssueIds((previous) => {
      const next = new Set(previous);
      if (next.has(issueId)) next.delete(issueId);
      else next.add(issueId);
      return next;
    });
  };

  const activeTimer = dailyState.timer;
  const activeIssue = activeTimer.issueId !== null ? entityById.get(activeTimer.issueId) : undefined;
  const activeIssueTitle = activeTimer.issueId !== null
    ? `#${activeTimer.issueId}${activeIssue ? ` ${activeIssue.subject}` : ''}`
    : '';
  const isFocusRunning = activeTimer.mode === 'focus' && activeTimer.issueId !== null;
  const isInterruptionRunning = activeTimer.mode === 'light_interruption' && activeTimer.issueId !== null;
  const isHeavyRunning = activeTimer.mode === 'heavy_interruption' && activeTimer.issueId !== null;
  const isTimerRunning = isFocusRunning || isInterruptionRunning || isHeavyRunning;
  const nextUnexecutedSlot = useMemo(
    () => findNextUnexecutedSlot(dailyState, closedIssueIds),
    [closedIssueIds, dailyState],
  );
  const execToggleLabel = isTimerRunning
    ? (labels.timetable_exec_stop_current ?? 'Stop current')
    : (labels.timetable_exec_start_next ?? 'Start next');
  const handleHeaderExecToggle = useCallback(() => {
    if (isTimerRunning) {
      onStopTimer();
      return;
    }
    if (!nextUnexecutedSlot || !onStartFocus) return;
    const { slotKey, slot } = nextUnexecutedSlot;
    if (slotKey !== String(slot.issueId)) {
      onStartFocus(slot.issueId, slotKey);
    } else {
      onStartFocus(slot.issueId);
    }
  }, [isTimerRunning, nextUnexecutedSlot, onStartFocus, onStopTimer]);

  useTimetableExecShortcut({
    enabled: Boolean(onStartFocus),
    blocked: rolloverVisible || recordingPopover !== null || activeHeavyTemplate !== null,
    canTrigger: isTimerRunning || nextUnexecutedSlot !== null,
    onTrigger: handleHeaderExecToggle,
  });

  const templates = heavyInterruptTemplates ?? settings.heavyInterruptTemplates ?? [];
  const bulkRecordLabel = (labels.timetable_timer_bulk_record ?? 'Record all (%{count})').replace(
    '%{count}',
    String(unrecordedIssueIds.length),
  );

  const openHeavyTemplateInput = (template: HeavyInterruptTemplate) => {
    setHeavyMenuOpen(false);
    heavySelectedRef.current = null;
    setActiveHeavyTemplate(template);
    setHeavySubject(buildHeavyInterruptDefaultSubject(template.subjectPrefix, Date.now()));
  };

  const cancelHeavyInput = () => {
    heavySelectedRef.current = null;
    setActiveHeavyTemplate(null);
    setHeavySubject('');
  };

  const submitHeavyInput = async () => {
    if (!activeHeavyTemplate || !onSubmitHeavyInterrupt || heavyInterruptSubmitting) return;
    const trimmed = heavySubject.trim();
    if (!trimmed) return;
    const created = await onSubmitHeavyInterrupt(activeHeavyTemplate, trimmed);
    if (created) {
      cancelHeavyInput();
    }
  };

  const heavySubjectInputRef = (node: HTMLInputElement | null) => {
    if (!node || !activeHeavyTemplate) return;
    if (heavySelectedRef.current === activeHeavyTemplate.id) return;
    heavySelectedRef.current = activeHeavyTemplate.id;
    node.focus();
    node.select();
  };

  return (
    <section
      className="rk-timetable-exec"
      aria-label={labels.timetable_exec_title ?? "Today's Execution"}
    >
      <div
        data-testid="timetable-exec-header-wrap"
        className="rk-timetable-exec-header-wrap"
      >
        <header className="rk-timetable-exec-header">
          <div className="rk-timetable-exec-header-left">
            <h2 className="rk-timetable-exec-title">
              {`${labels.timetable_exec_title ?? "Today's Execution"} (${today} 09:00–18:00)`}
            </h2>
            <div
              className="rk-timetable-days-switcher"
              role="group"
              aria-label={labels.timetable_days_switcher_label ?? 'Timeline days'}
              data-testid="timetable-days-switcher"
            >
              {dayOptions.map((days) => {
                const active = days === effectiveDisplayDays;
                const unitTemplate = labels.timetable_settings_days_unit ?? '%{days}d';
                return (
                  <button
                    key={days}
                    type="button"
                    className={`rk-timetable-days-btn${active ? ' is-active' : ''}`}
                    aria-pressed={active}
                    data-testid={`timetable-days-btn-${days}`}
                    onClick={() => {
                      if (onChangeDisplayTimelineDays) {
                        onChangeDisplayTimelineDays(days);
                      } else {
                        setLocalDisplayDays(days);
                      }
                    }}
                  >
                    {unitTemplate.replace('%{days}', String(days))}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="rk-timetable-exec-header-right">
            {yesterdayOpenCount > 0 && onRolloverYesterdayToToday ? (
              <button
                type="button"
                className="rk-timetable-control-btn is-active"
                data-testid="timetable-rollover-yesterday-btn"
                onClick={() => onRolloverYesterdayToToday(closedIssueIds)}
              >
                {(() => {
                  const isLiteralYesterday = !lastScheduledPastDate || lastScheduledPastDate === shiftIsoDate(today, -1);
                  if (isLiteralYesterday) {
                    return (labels.timetable_rollover_move_to_today ?? "Move yesterday's open (%{count}) to today")
                      .replace('%{count}', String(yesterdayOpenCount));
                  }
                  const parts = lastScheduledPastDate.split('-');
                  const mmdd = parts.length === 3 ? `${parts[1]}/${parts[2]}` : lastScheduledPastDate;
                  return (labels.timetable_rollover_move_last_day_to_today ?? "Move %{date}'s open (%{count}) to today")
                    .replace('%{date}', mmdd)
                    .replace('%{count}', String(yesterdayOpenCount));
                })()}
              </button>
            ) : null}
            {retryQueueCount > 0 && onOpenRetryQueue ? (
              <button
                type="button"
                className="rk-timetable-control-btn rk-timetable-retry-badge"
                onClick={onOpenRetryQueue}
              >
                {(labels.timetable_retry_badge ?? 'Unsent (%{count})').replace('%{count}', String(retryQueueCount))}
              </button>
            ) : null}
            {onStartFocus ? (
              <>
                <button
                  type="button"
                  className={`rk-timetable-control-btn${isTimerRunning ? ' is-active' : ''}`}
                  data-testid="timetable-header-exec-toggle-btn"
                  disabled={!isTimerRunning && nextUnexecutedSlot === null}
                  title={`${execToggleLabel} (Alt+S)`}
                  onClick={handleHeaderExecToggle}
                >
                  {execToggleLabel}
                </button>
                <button
                  type="button"
                  className="rk-timetable-control-btn"
                  disabled={unrecordedIssueIds.length === 0}
                  onClick={onOpenBulkRecordingPopover}
                >
                  {bulkRecordLabel}
                </button>
              </>
            ) : null}
            <button
              type="button"
              className="rk-timetable-control-btn"
              onClick={() => onClearUnclosed(closedIssueIds)}
            >
              {labels.timetable_exec_clear_unclosed ?? 'Clear open slots'}
            </button>
            <button
              type="button"
              className="rk-btn rk-btn-labeled"
              onClick={onBack}
              aria-label={labels.timetable_exec_back ?? 'Kanban'}
            >
              <span className="rk-icon" aria-hidden="true">view_kanban</span>
              <span className="rk-btn-label">{labels.timetable_exec_back ?? 'Kanban'}</span>
            </button>

            <span className="rk-timetable-header-divider" aria-hidden="true" />

            {onStartLightInterrupt ? (
              <button
                type="button"
                className="rk-btn rk-timetable-icon-btn is-lightning"
                onClick={onStartLightInterrupt}
                aria-label={labels.timetable_timer_light_interrupt ?? 'Light interruption'}
                title={labels.timetable_timer_light_interrupt ?? 'Light interruption'}
              >
                <span className="rk-icon" aria-hidden="true">bolt</span>
              </button>
            ) : null}
            {onSubmitHeavyInterrupt ? (
              <div className="rk-timetable-heavy-menu-wrap">
                <button
                  type="button"
                  className="rk-btn rk-timetable-icon-btn"
                  aria-label={labels.timetable_heavy_create_trigger ?? '+ Report interruption'}
                  title={labels.timetable_heavy_create_trigger ?? '+ Report interruption'}
                  aria-expanded={heavyMenuOpen}
                  aria-haspopup="menu"
                  onClick={() => setHeavyMenuOpen((value) => !value)}
                >
                  <span className="rk-icon" aria-hidden="true">add</span>
                </button>
                {heavyMenuOpen ? (
                  <div className="rk-timetable-heavy-menu" role="menu">
                    {templates.length === 0 ? (
                      <>
                        <div className="rk-timetable-heavy-empty">
                          {labels.timetable_heavy_empty_templates ?? 'No heavy interruption templates configured.'}
                        </div>
                        <button
                          type="button"
                          className="rk-timetable-control-btn"
                          onClick={() => {
                            setHeavyMenuOpen(false);
                            onOpenSettings();
                          }}
                        >
                          {labels.timetable_heavy_open_settings ?? 'Open settings'}
                        </button>
                      </>
                    ) : (
                      templates.map((template) => (
                        <button
                          key={template.id}
                          type="button"
                          role="menuitem"
                          className="rk-timetable-heavy-menu-item"
                          onClick={() => openHeavyTemplateInput(template)}
                        >
                          <span title={template.name}>{template.name}</span>
                        </button>
                      ))
                    )}
                  </div>
                ) : null}
              </div>
            ) : null}
            {onImportCalendarFile ? (
              <div className="rk-timetable-calendar-menu-wrap">
                <input
                  ref={calendarInputRef}
                  type="file"
                  accept=".ics"
                  className="rk-visually-hidden"
                  data-testid="timetable-calendar-file-input"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = '';
                    if (file) {
                      void handleCalendarFileSelected(file);
                    }
                  }}
                />
                <button
                  type="button"
                  className="rk-btn rk-timetable-icon-btn rk-timetable-calendar-import-btn"
                  data-testid="timetable-calendar-import-btn"
                  aria-label={labels.timetable_calendar_import_tooltip ?? 'Import Outlook schedule (.ics)'}
                  title={labels.timetable_calendar_import_tooltip ?? 'Import Outlook schedule (.ics)'}
                  aria-expanded={importedCalendarCount > 0 ? calendarMenuOpen : undefined}
                  aria-haspopup={importedCalendarCount > 0 ? 'menu' : undefined}
                  onClick={() => {
                    if (importedCalendarCount > 0) {
                      setCalendarMenuOpen((value) => !value);
                    } else {
                      calendarInputRef.current?.click();
                    }
                  }}
                >
                  <span className="rk-icon" aria-hidden="true">calendar_month</span>
                  {importedCalendarCount > 0 ? (
                    <span
                      className="rk-timetable-calendar-badge"
                      data-testid="timetable-calendar-import-badge"
                    >
                      {importedCalendarCount}
                    </span>
                  ) : null}
                </button>
                {calendarMenuOpen && importedCalendarCount > 0 ? (
                  <div
                    className="rk-timetable-heavy-menu rk-timetable-calendar-menu"
                    role="menu"
                    data-testid="timetable-calendar-menu"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      className="rk-timetable-heavy-menu-item"
                      data-testid="timetable-calendar-reimport-btn"
                      onClick={() => {
                        setCalendarMenuOpen(false);
                        calendarInputRef.current?.click();
                      }}
                    >
                      <span>{labels.timetable_calendar_reimport ?? 'Re-import schedule (.ics)'}</span>
                    </button>
                    {onClearCalendarEvents ? (
                      <button
                        type="button"
                        role="menuitem"
                        className="rk-timetable-heavy-menu-item"
                        data-testid="timetable-calendar-clear-btn"
                        onClick={handleClearCalendarEvents}
                      >
                        <span>{labels.timetable_calendar_clear_today ?? "Clear today's imported schedule"}</span>
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : null}
            <button
              type="button"
              className="rk-btn rk-timetable-icon-btn"
              onClick={onOpenSettings}
              aria-label={labels.display_settings ?? 'Display settings'}
              title={labels.display_settings ?? 'Display settings'}
            >
              <span className="rk-icon" aria-hidden="true">tune</span>
            </button>
          </div>
        </header>

        {outOfRangeCount > 0 ? (
          <div className="rk-timetable-out-of-range-notice" role="status" data-testid="timetable-out-of-range-notice">
            {(labels.timetable_out_of_range_notice ?? '%{count} item(s) are outside the timeline range and hidden.')
              .replace('%{count}', String(outOfRangeCount))}
          </div>
        ) : null}

        {calendarToast ? (
          <div
            className={`rk-timetable-feedback rk-timetable-calendar-toast is-${calendarToast.kind}`}
            role={calendarToast.kind === 'warning' ? 'alert' : 'status'}
            data-testid="timetable-calendar-toast"
          >
            <span>{calendarToast.message}</span>
            <div className="rk-timetable-feedback-actions">
              <button
                type="button"
                className="rk-timetable-slot-remove"
                aria-label={labels.close ?? 'Close'}
                onClick={() => setCalendarToast(null)}
              >
                ×
              </button>
            </div>
          </div>
        ) : null}

        {feedback ? (
          <div
            className={`rk-timetable-feedback is-${feedback.kind}`}
            role={feedback.kind === 'warning' ? 'alert' : 'status'}
          >
            <span>{feedback.message}</span>
            <div className="rk-timetable-feedback-actions">
              {feedback.openSettings ? (
                <button
                  type="button"
                  className="rk-timetable-control-btn"
                  onClick={onOpenSettings}
                >
                  {labels.timetable_heavy_open_settings ?? 'Open settings'}
                </button>
              ) : null}
              <button
                type="button"
                className="rk-timetable-slot-remove"
                aria-label={labels.close ?? 'Close'}
                onClick={onClearFeedback}
              >
                ×
              </button>
            </div>
          </div>
        ) : null}

        {activeHeavyTemplate ? (
          <div className="rk-timetable-heavy-inline" role="dialog" aria-label={activeHeavyTemplate.name}>
            <div className="rk-timetable-heavy-inline-head">
              <span className="rk-timetable-heavy-inline-title" title={activeHeavyTemplate.name}>
                {activeHeavyTemplate.name}
              </span>
              <button
                type="button"
                className="rk-timetable-slot-remove"
                aria-label={labels.close ?? 'Close'}
                disabled={heavyInterruptSubmitting}
                onClick={cancelHeavyInput}
              >
                ×
              </button>
            </div>
            <div className="rk-timetable-heavy-inline-row">
              <input
                ref={heavySubjectInputRef}
                type="text"
                className="rk-timetable-popover-input"
                value={heavySubject}
                placeholder={labels.timetable_heavy_subject_placeholder ?? 'Enter issue subject'}
                aria-label={labels.timetable_heavy_subject_placeholder ?? 'Enter issue subject'}
                disabled={heavyInterruptSubmitting}
                onChange={(event) => setHeavySubject(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    event.preventDefault();
                    event.stopPropagation();
                    cancelHeavyInput();
                    return;
                  }
                  if (event.key !== 'Enter') return;
                  if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                  event.preventDefault();
                  void submitHeavyInput();
                }}
              />
              <button
                type="button"
                className="rk-btn rk-btn-primary rk-timetable-heavy-submit-btn"
                disabled={heavyInterruptSubmitting || heavySubject.trim().length === 0}
                onClick={() => { void submitHeavyInput(); }}
              >
                {heavyInterruptSubmitting
                  ? (labels.timetable_heavy_creating ?? 'Creating...')
                  : (labels.timetable_heavy_submit ?? 'Create & start')}
              </button>
            </div>
          </div>
        ) : null}

        {recordingPopover ? (
          <TimetableRecordingPopover
            popover={recordingPopover}
            labels={labels}
            onChangeComments={onPopoverChangeComments}
            onChangeMinutes={onPopoverChangeMinutes}
            onSubmit={onPopoverSubmit}
            onSecondaryAction={onPopoverSecondaryAction}
            onDiscard={onPopoverDiscard}
            onClose={onPopoverClose}
            onStash={onStashRecording}
            onOpenSettings={onOpenSettings}
          />
        ) : null}
      </div>

      <div
        className="rk-timetable-drop-container"
        onDragEnter={handleTimelineDragEnter}
        onDragOver={handleTimelineDragOver}
        onDragLeave={handleTimelineDragLeave}
        onDrop={handleTimelineDrop}
      >
        {calendarDragActive ? (
          <div
            className="rk-timetable-calendar-drop-overlay"
            data-testid="timetable-calendar-drop-overlay"
          >
            <span>{labels.timetable_calendar_drop_hint ?? 'Drop a .ics file here to import schedule'}</span>
          </div>
        ) : null}
        {allDayCalendarItems.length > 0 ? (
          <div
            className="rk-timetable-all-day-strip"
            data-testid="timetable-all-day-strip"
            role="region"
            aria-label={labels.timetable_calendar_all_day_label ?? 'All-day'}
          >
            <span className="rk-timetable-all-day-label">
              {labels.timetable_calendar_all_day_label ?? 'All-day'}
            </span>
            <div className="rk-timetable-all-day-chips">
              {allDayCalendarItems.map((item) => {
                const isMultiDay = visibleCalendarDates.length > 1;
                const datePrefix = isMultiDay ? `${item.date.slice(5).replace('-', '/')} ` : '';
                return (
                  <span
                    key={`${item.date}:${item.id}`}
                    className="rk-timetable-all-day-chip"
                    data-testid="timetable-all-day-chip"
                    title={`${datePrefix}${item.title}`}
                  >
                    {`${datePrefix}${item.title}`}
                  </span>
                );
              })}
            </div>
          </div>
        ) : null}
        <TimetableCanvasBoard
        data={data}
        leftIssues={displayedLeftIssues}
        leftColumns={leftColumns}
        leftPaneWidth={effectiveLeftPaneWidth}
        leftPaneHeaderAriaLabel={targetColumnLabel}
        leftPaneHeader={(
          <>
            <span className="rk-timetable-pane-title">
              {targetColumnLabel} ({leftPaneIssues.length})
            </span>
            <button
              type="button"
              className={`rk-timetable-control-btn${unplacedOnly ? ' is-active' : ''}`}
              aria-pressed={unplacedOnly}
              onClick={() => setUnplacedOnly((value) => !value)}
            >
              {labels.timetable_exec_unplaced_only ?? 'Unplaced only'}
            </button>
          </>
        )}
        dailyState={dailyState}
        dayColumns={dayColumns}
        fixedBands={fixedBands}
        calendarEventsByDate={calendarEventsByDate}
        closedIssueIds={closedIssueIds}
        expandedIssueIds={expandedIssueIds}
        busyIssueIds={busyIssueIds}
        labels={labels}
        fontSize={fontSize}
        cardDisplayMode={cardDisplayMode}
        colorTheme={colorTheme}
        snapMinutes={resolveSnapMinutes(settings.snapMinutes)}
        defaultSlotDurationMinutes={resolveDefaultSlotDurationMinutes(settings.defaultSlotDurationMinutes)}
        timelineRange={timelineRange}
        onToggleSubtasks={toggleSubtasks}
        onPlaceOrMoveSlot={onPlaceOrMoveSlot}
        onPlaceOrMoveSlotOnDate={onPlaceOrMoveSlotOnDate}
        onAddSlotOnDate={onAddSlotOnDate}
        onMoveSlotByIdOnDate={onMoveSlotByIdOnDate}
        onResizeSlot={onResizeSlot}
        onResizeSlotOnDate={onResizeSlotOnDate}
        onResizeSlotByIdOnDate={onResizeSlotByIdOnDate}
        onRemoveSlot={onRemoveSlot}
        onRemoveSlotOnDate={onRemoveSlotOnDate}
        onRemoveSlotByIdOnDate={onRemoveSlotByIdOnDate}
        onStartFocus={onStartFocus}
        onPreviewLeftPaneWidth={setPreviewLeftPaneWidth}
        onChangeLeftPaneWidth={onChangeLeftPaneWidth}
        onView={onView}
        onEdit={onEdit}
        onDelete={onDelete}
        onPriorityClick={onPriorityClick}
        onDateClick={onDateClick}
        onProgressClick={onProgressClick}
        onSubtaskToggle={onSubtaskToggle}
      />
      </div>

      {isTimerRunning ? (
        <aside
          className={`rk-work-timer rk-work-timer-running rk-timetable-floating-timer ${
            isFocusRunning
              ? `is-focus${isOverdue ? ' is-overdue' : ''}`
              : 'is-interruption'
          }`}
          role="status"
          aria-label={labels.work_timer ?? 'Work timer'}
          data-testid="timetable-timer-bar"
          data-mode={activeTimer.mode}
          data-overdue={isFocusRunning ? (isOverdue ? 'true' : 'false') : undefined}
        >
          <div className="rk-work-timer-status-icon">
            {isFocusRunning ? (
              <WorkTimerIcon state="running" />
            ) : (
              <span aria-hidden="true">{isInterruptionRunning ? '⚡' : '🔥'}</span>
            )}
          </div>
          <div className="rk-work-timer-details">
            <strong className="rk-work-timer-subject" title={activeIssueTitle}>
              {activeIssueTitle}
            </strong>
            <div className="rk-work-timer-time">
              <span className={isFocusRunning && isOverdue ? 'rk-work-timer-overrun' : 'rk-work-timer-remaining'}>
                {formatElapsedClock(elapsedSeconds)}
              </span>
            </div>
          </div>
          <div className="rk-work-timer-actions">
            {isFocusRunning ? (
              <>
                {isOverdue ? (
                  <button
                    type="button"
                    className="rk-timer-button rk-timer-button-dark-secondary"
                    onClick={onExtendActive}
                  >
                    {labels.timetable_timer_extend_15 ?? '+15 min'}
                  </button>
                ) : null}
                <button
                  type="button"
                  className="rk-timer-button rk-timer-button-danger"
                  onClick={onStopTimer}
                >
                  {labels.timetable_timer_stop ?? 'Stop'}
                </button>
                <button
                  type="button"
                  className="rk-timer-button rk-timer-button-dark-secondary"
                  onClick={() => onOpenCompletePopover(activeTimer.issueId ?? undefined)}
                >
                  {labels.timetable_timer_complete ?? 'Complete'}
                </button>
              </>
            ) : isInterruptionRunning ? (
              <>
                {activeTimer.returnIssueId !== null ? (
                  <button
                    type="button"
                    className="rk-timer-button rk-timer-button-dark-secondary"
                    onClick={() => onOpenLightInterruptPopover('light_interruption_return')}
                  >
                    ↩ {(labels.timetable_timer_return_to ?? 'Return to #%{id}').replace('%{id}', String(activeTimer.returnIssueId))}
                  </button>
                ) : null}
                <button
                  type="button"
                  className="rk-timer-button rk-timer-button-danger"
                  onClick={() => onOpenLightInterruptPopover('light_interruption_stop')}
                >
                  {labels.timetable_timer_stop ?? 'Stop'}
                </button>
              </>
            ) : (
              <>
                {activeTimer.returnIssueId !== null ? (
                  <button
                    type="button"
                    className="rk-timer-button rk-timer-button-dark-secondary"
                    onClick={onReturnFromHeavyInterrupt}
                  >
                    ↩ {(labels.timetable_timer_return_to ?? 'Return to #%{id}').replace('%{id}', String(activeTimer.returnIssueId))}
                  </button>
                ) : null}
                <button
                  type="button"
                  className="rk-timer-button rk-timer-button-danger"
                  onClick={onStopTimer}
                >
                  {labels.timetable_timer_stop ?? 'Stop'}
                </button>
                <button
                  type="button"
                  className="rk-timer-button rk-timer-button-dark-secondary"
                  onClick={() => onOpenCompletePopover(activeTimer.issueId ?? undefined)}
                >
                  {labels.timetable_timer_complete ?? 'Complete'}
                </button>
              </>
            )}
          </div>
        </aside>
      ) : null}

      {rolloverVisible && rolloverSummary ? (
        <TimetableRolloverModal
          summary={rolloverSummary}
          labels={labels}
          resolveIssueLabel={resolveIssueLabel ?? ((issueId) => {
            const entity = entityById.get(issueId);
            return entity ? `#${entity.id} ${entity.subject}` : `#${issueId}`;
          })}
          onDiscard={onDiscardRollover}
          onStartRecording={onStartRolloverRecording}
        />
      ) : null}
    </section>
  );
}
