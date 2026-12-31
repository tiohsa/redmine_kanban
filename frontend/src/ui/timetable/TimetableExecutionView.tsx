import React, { useMemo, useRef, useState } from 'react';
import type { RecordingPopoverState } from '../../application/timetable/useTimetableFocusTimer';
import type { BoardData, BoardIssueEntity } from '../../model/board/types';
import {
  TIMELINE_END_MINUTES,
  TIMELINE_SNAP_MINUTES,
  TIMELINE_START_MINUTES,
} from '../../model/timetable/defaults';
import { resolveEffectiveFixedBands } from '../../model/timetable/domain';
import {
  computeTimelineSlotLayout,
  formatMinutesAsTime,
  formatSlotTimeRange,
} from '../../model/timetable/layout';
import { buildHeavyInterruptDefaultSubject, formatElapsedClock } from '../../model/timetable/timer';
import type { RolloverSummary } from '../../model/timetable/rollover';
import type {
  HeavyInterruptTemplate,
  TimetableDailyState,
  TimetableSettings,
} from '../../model/timetable/types';
import { TimetableRecordingPopover } from './TimetableRecordingPopover';
import { TimetableRolloverModal } from './TimetableRolloverModal';

const TIMELINE_MINUTES_SPAN = TIMELINE_END_MINUTES - TIMELINE_START_MINUTES;
const PIXELS_PER_MINUTE = 1.5;
const TIMELINE_HEIGHT_PX = TIMELINE_MINUTES_SPAN * PIXELS_PER_MINUTE;
const HOUR_TICKS = Array.from(
  { length: Math.floor(TIMELINE_MINUTES_SPAN / 60) + 1 },
  (_, index) => TIMELINE_START_MINUTES + index * 60,
);

const DRAG_ISSUE_MIME = 'application/x-kanban-issue-id';
const DRAG_SLOT_MOVE_MIME = 'application/x-kanban-slot-issue-id';
const EMPTY_IDS: number[] = [];

type Props = {
  data: BoardData;
  today: string;
  settings: TimetableSettings;
  dailyState: TimetableDailyState;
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
  onOpenHelp: () => void;
  onPlaceOrMoveSlot: (issueId: number, startMinutes: number, durationMinutes?: number) => void;
  onResizeSlot: (issueId: number, nextDurationMinutes: number) => void;
  onRemoveSlot: (issueId: number) => void;
  onClearUnclosed: (closedIssueIds: ReadonlySet<number>) => void;
  onAddExtraIssue: (issueId: number) => void;
  onClearFeedback?: () => void;
  onStartFocus?: (issueId: number) => void;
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

type ResizeDrag = {
  issueId: number;
  startY: number;
  startDuration: number;
  pointerId: number;
};

function isClosedEntity(entity: BoardIssueEntity): boolean {
  return Boolean(entity.is_closed || entity.status_is_closed);
}

function parseIssueId(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function minutesToTopPx(minutes: number): number {
  return (minutes - TIMELINE_START_MINUTES) * PIXELS_PER_MINUTE;
}

function computeDropMinutes(clientY: number, rect: DOMRect): number {
  if (rect.height <= 0 || !Number.isFinite(clientY)) return TIMELINE_START_MINUTES;
  const ratio = (clientY - rect.top) / rect.height;
  return TIMELINE_START_MINUTES + ratio * TIMELINE_MINUTES_SPAN;
}

function stopDragPropagation(event: React.SyntheticEvent) {
  event.stopPropagation();
}

export function TimetableExecutionView({
  data,
  today,
  settings,
  dailyState,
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
  onOpenHelp,
  onPlaceOrMoveSlot,
  onResizeSlot,
  onRemoveSlot,
  onClearUnclosed,
  onAddExtraIssue,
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
  const [pickerOpen, setPickerOpen] = useState(false);
  const [heavyMenuOpen, setHeavyMenuOpen] = useState(false);
  const [activeHeavyTemplate, setActiveHeavyTemplate] = useState<HeavyInterruptTemplate | null>(null);
  const [heavySubject, setHeavySubject] = useState('');
  const [expandedIssueIds, setExpandedIssueIds] = useState<ReadonlySet<number>>(() => new Set());
  const dropzoneRef = useRef<HTMLDivElement>(null);
  const resizeDragRef = useRef<ResizeDrag | null>(null);
  const heavySelectedRef = useRef<string | null>(null);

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

  const rootIssues = useMemo(() => {
    const rootIds = data.tree?.root_ids ?? [];
    const list: BoardIssueEntity[] = [];
    for (const id of rootIds) {
      const entity = entityById.get(id);
      if (entity) list.push(entity);
    }
    return list;
  }, [data.tree?.root_ids, entityById]);

  const targetStatusSet = useMemo(() => new Set(settings.targetStatusIds), [settings.targetStatusIds]);
  const extraIssueSet = useMemo(() => new Set(dailyState.extraIssueIds ?? []), [dailyState.extraIssueIds]);

  const targetColumnLabel = useMemo(() => {
    const names = settings.targetStatusIds
      .map((id) => columnById.get(id)?.name)
      .filter((name): name is string => Boolean(name));
    return names.length > 0 ? names.join(' / ') : (labels.timetable_exec_title ?? "Today's Execution");
  }, [columnById, labels.timetable_exec_title, settings.targetStatusIds]);

  const leftPaneIssues = useMemo(() => {
    const extraOrder = dailyState.extraIssueIds ?? [];
    const prepended: BoardIssueEntity[] = [];
    const seen = new Set<number>();
    for (const id of extraOrder) {
      const entity = entityById.get(id);
      if (entity && !seen.has(id)) {
        prepended.push(entity);
        seen.add(id);
      }
    }
    const targetIssues = rootIssues.filter((issue) => targetStatusSet.has(issue.status_id) && !seen.has(issue.id));
    return [...prepended, ...targetIssues];
  }, [dailyState.extraIssueIds, entityById, rootIssues, targetStatusSet]);

  const displayedLeftIssues = useMemo(() => (
    unplacedOnly
      ? leftPaneIssues.filter((issue) => !dailyState.slots[String(issue.id)])
      : leftPaneIssues
  ), [dailyState.slots, leftPaneIssues, unplacedOnly]);

  const addableIssues = useMemo(() => (
    rootIssues.filter((issue) => (
      !targetStatusSet.has(issue.status_id)
      && !extraIssueSet.has(issue.id)
      && !closedIssueIds.has(issue.id)
    ))
  ), [closedIssueIds, extraIssueSet, rootIssues, targetStatusSet]);

  const layoutItems = useMemo(
    () => computeTimelineSlotLayout(dailyState.slots),
    [dailyState.slots],
  );
  const fixedBands = useMemo(() => resolveEffectiveFixedBands(settings, labels), [labels, settings]);

  const toggleSubtasks = (issueId: number) => {
    setExpandedIssueIds((previous) => {
      const next = new Set(previous);
      if (next.has(issueId)) next.delete(issueId);
      else next.add(issueId);
      return next;
    });
  };

  const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    const movedSlotRaw = event.dataTransfer.getData(DRAG_SLOT_MOVE_MIME);
    const issueRaw = movedSlotRaw
      || event.dataTransfer.getData(DRAG_ISSUE_MIME)
      || event.dataTransfer.getData('text/plain');
    const issueId = parseIssueId(issueRaw);
    if (issueId === null || !dropzoneRef.current) return;

    const dropMinutes = computeDropMinutes(event.clientY, dropzoneRef.current.getBoundingClientRect());
    const existingSlot = dailyState.slots[String(issueId)];
    onPlaceOrMoveSlot(issueId, dropMinutes, existingSlot?.durationMinutes);
  };

  const handleResizePointerDown = (
    event: React.PointerEvent<HTMLDivElement>,
    issueId: number,
    durationMinutes: number,
  ) => {
    event.stopPropagation();
    resizeDragRef.current = {
      issueId,
      startY: event.clientY,
      startDuration: durationMinutes,
      pointerId: event.pointerId,
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };

  const handleResizePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const active = resizeDragRef.current;
    if (!active || active.pointerId !== event.pointerId) return;
    event.stopPropagation();
    const deltaMinutes = (event.clientY - active.startY) / PIXELS_PER_MINUTE;
    onResizeSlot(active.issueId, active.startDuration + deltaMinutes);
  };

  const handleResizePointerEnd = (event: React.PointerEvent<HTMLDivElement>) => {
    const active = resizeDragRef.current;
    if (!active || active.pointerId !== event.pointerId) return;
    event.stopPropagation();
    resizeDragRef.current = null;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
  };

  const unrecordedLabel = (seconds: number): string => {
    const minutes = Math.ceil(seconds / 60);
    const template = labels.timetable_exec_unrecorded_minutes ?? 'Unrecorded %{minutes}m';
    return template.replace('%{minutes}', String(minutes));
  };

  const activeTimer = dailyState.timer;
  const activeIssue = activeTimer.issueId !== null ? entityById.get(activeTimer.issueId) : undefined;
  const activeIssueTitle = activeTimer.issueId !== null
    ? `#${activeTimer.issueId}${activeIssue ? ` ${activeIssue.subject}` : ''}`
    : '';
  const isFocusRunning = activeTimer.mode === 'focus' && activeTimer.issueId !== null;
  const isInterruptionRunning = activeTimer.mode === 'light_interruption' && activeTimer.issueId !== null;
  const isHeavyRunning = activeTimer.mode === 'heavy_interruption' && activeTimer.issueId !== null;
  const templates = heavyInterruptTemplates ?? settings.heavyInterruptTemplates ?? [];
  const bulkRecordLabel = (labels.timetable_timer_bulk_record ?? 'Record all (%{count})').replace(
    '%{count}',
    String(unrecordedIssueIds.length),
  );

  const activeClassFor = (issueId: number): string => {
    if (activeTimer.issueId !== issueId) return '';
    if (activeTimer.mode === 'focus') return ' is-active-focus';
    if (activeTimer.mode === 'light_interruption') return ' is-active-interruption';
    if (activeTimer.mode === 'heavy_interruption') return ' is-active-heavy';
    return '';
  };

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
    <section className="rk-timetable-exec" aria-label={labels.timetable_exec_title ?? "Today's Execution"}>
      <div className="rk-timetable-exec-header-wrap">
        <header className="rk-timetable-exec-header">
          <div className="rk-timetable-exec-header-left">
            <button
              type="button"
              className="rk-btn rk-btn-labeled"
              onClick={onBack}
              aria-label={labels.timetable_exec_back ?? 'Kanban'}
            >
              <span className="rk-icon" aria-hidden="true">arrow_back</span>
              <span className="rk-btn-label">{labels.timetable_exec_back ?? 'Kanban'}</span>
            </button>
            <h2 className="rk-timetable-exec-title">{labels.timetable_exec_title ?? "Today's Execution"}</h2>
          </div>

          {isFocusRunning ? (
            <div
              className={`rk-timetable-exec-timer-bar is-focus${isOverdue ? ' is-overdue' : ''}`}
              role="status"
              data-testid="timetable-timer-bar"
              data-mode="focus"
              data-overdue={isOverdue ? 'true' : 'false'}
            >
              <span aria-hidden="true">▶</span>
              <span className="rk-timetable-timer-subject">{activeIssueTitle}</span>
              <span className="rk-timetable-timer-clock">{formatElapsedClock(elapsedSeconds)}</span>
              {isOverdue ? (
                <button
                  type="button"
                  className="rk-timetable-timer-action is-overdue"
                  onClick={onExtendActive}
                >
                  {labels.timetable_timer_extend_15 ?? '+15 min'}
                </button>
              ) : null}
              <button type="button" className="rk-timetable-timer-action" onClick={onStopTimer}>
                {labels.timetable_timer_stop ?? 'Stop'}
              </button>
              <button
                type="button"
                className="rk-timetable-timer-action"
                onClick={() => onOpenCompletePopover(activeTimer.issueId ?? undefined)}
              >
                {labels.timetable_timer_complete ?? 'Complete'}
              </button>
            </div>
          ) : isInterruptionRunning ? (
            <div
              className="rk-timetable-exec-timer-bar is-interruption"
              role="status"
              data-testid="timetable-timer-bar"
              data-mode="light_interruption"
            >
              <span aria-hidden="true">⚡</span>
              <span className="rk-timetable-timer-subject">{activeIssueTitle}</span>
              <span className="rk-timetable-timer-clock">{formatElapsedClock(elapsedSeconds)}</span>
              {activeTimer.returnIssueId !== null ? (
                <button
                  type="button"
                  className="rk-timetable-timer-action"
                  onClick={() => onOpenLightInterruptPopover('light_interruption_return')}
                >
                  ↩ {(labels.timetable_timer_return_to ?? 'Return to #%{id}').replace('%{id}', String(activeTimer.returnIssueId))}
                </button>
              ) : null}
              <button
                type="button"
                className="rk-timetable-timer-action"
                onClick={() => onOpenLightInterruptPopover('light_interruption_stop')}
              >
                {labels.timetable_timer_stop ?? 'Stop'}
              </button>
            </div>
          ) : isHeavyRunning ? (
            <div
              className="rk-timetable-exec-timer-bar is-interruption"
              role="status"
              data-testid="timetable-timer-bar"
              data-mode="heavy_interruption"
            >
              <span aria-hidden="true">🔥</span>
              <span className="rk-timetable-timer-subject">{activeIssueTitle}</span>
              <span className="rk-timetable-timer-clock">{formatElapsedClock(elapsedSeconds)}</span>
              {activeTimer.returnIssueId !== null ? (
                <button
                  type="button"
                  className="rk-timetable-timer-action"
                  onClick={onReturnFromHeavyInterrupt}
                >
                  ↩ {(labels.timetable_timer_return_to ?? 'Return to #%{id}').replace('%{id}', String(activeTimer.returnIssueId))}
                </button>
              ) : null}
              <button type="button" className="rk-timetable-timer-action" onClick={onStopTimer}>
                {labels.timetable_timer_stop ?? 'Stop'}
              </button>
              <button
                type="button"
                className="rk-timetable-timer-action"
                onClick={() => onOpenCompletePopover(activeTimer.issueId ?? undefined)}
              >
                {labels.timetable_timer_complete ?? 'Complete'}
              </button>
            </div>
          ) : (
            <div
              className="rk-timetable-exec-timer-bar"
              role="status"
              data-testid="timetable-timer-bar"
              data-mode="idle"
            >
              <span className="rk-icon" aria-hidden="true">timer_off</span>
              <span>{labels.timetable_exec_timer_idle ?? 'Timer stopped'}</span>
            </div>
          )}

          <div className="rk-timetable-exec-header-right">
            {onStartLightInterrupt ? (
              <button
                type="button"
                className="rk-btn rk-btn-labeled"
                onClick={onStartLightInterrupt}
                aria-label={labels.timetable_timer_light_interrupt ?? 'Light interruption'}
                title={labels.timetable_timer_light_interrupt ?? 'Light interruption'}
              >
                <span aria-hidden="true">⚡</span>
                <span className="rk-btn-label">{labels.timetable_timer_light_interrupt ?? 'Light interruption'}</span>
              </button>
            ) : null}
            {onSubmitHeavyInterrupt ? (
              <div className="rk-timetable-heavy-menu-wrap">
                <button
                  type="button"
                  className="rk-btn rk-btn-labeled"
                  aria-expanded={heavyMenuOpen}
                  aria-haspopup="menu"
                  onClick={() => setHeavyMenuOpen((value) => !value)}
                >
                  <span className="rk-btn-label">{labels.timetable_heavy_create_trigger ?? '+ Report interruption'} ▾</span>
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
                          <span>{template.name}</span>
                        </button>
                      ))
                    )}
                  </div>
                ) : null}
              </div>
            ) : null}
            <button
              type="button"
              className="rk-btn rk-btn-labeled"
              onClick={onOpenSettings}
              aria-label={labels.display_settings ?? 'Display settings'}
              title={labels.display_settings ?? 'Display settings'}
            >
              <span className="rk-icon" aria-hidden="true">tune</span>
              <span className="rk-btn-label">{labels.display_settings ?? 'Display settings'}</span>
            </button>
            <button
              type="button"
              className="rk-btn"
              onClick={onOpenHelp}
              aria-label={labels.help ?? 'Help'}
              title={labels.help ?? 'Help'}
            >
              <span className="rk-icon" aria-hidden="true">help_outline</span>
            </button>
          </div>
        </header>

        {activeHeavyTemplate ? (
          <div className="rk-timetable-heavy-inline" role="dialog" aria-label={activeHeavyTemplate.name}>
            <div className="rk-timetable-heavy-inline-head">
              <span>{activeHeavyTemplate.name}</span>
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
                className="rk-btn rk-btn-primary"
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

      <div className="rk-timetable-exec-body">
        <aside className="rk-timetable-left-pane" aria-label={targetColumnLabel}>
          <div className="rk-timetable-pane-header">
            <span className="rk-timetable-pane-title">
              {targetColumnLabel} ({leftPaneIssues.length})
            </span>
          </div>

          <div className="rk-timetable-left-controls">
            <button
              type="button"
              className={`rk-timetable-control-btn${unplacedOnly ? ' is-active' : ''}`}
              aria-pressed={unplacedOnly}
              onClick={() => setUnplacedOnly((value) => !value)}
            >
              {labels.timetable_exec_unplaced_only ?? 'Unplaced only'}
            </button>
            <button
              type="button"
              className={`rk-timetable-control-btn${pickerOpen ? ' is-active' : ''}`}
              aria-expanded={pickerOpen}
              onClick={() => setPickerOpen((value) => !value)}
            >
              {labels.timetable_exec_add_from_other ?? '+ Add from other columns'}
            </button>
          </div>

          {pickerOpen ? (
            <div className="rk-timetable-picker" role="region" aria-label={labels.timetable_exec_add_picker_title ?? 'Add parent issue (today only)'}>
              <div className="rk-timetable-picker-head">
                <span>{labels.timetable_exec_add_picker_title ?? 'Add parent issue (today only)'}</span>
                <button
                  type="button"
                  className="rk-timetable-slot-remove"
                  aria-label={labels.close ?? 'Close'}
                  onClick={() => setPickerOpen(false)}
                >
                  ×
                </button>
              </div>
              {addableIssues.length === 0 ? (
                <div className="rk-timetable-empty">{labels.timetable_exec_add_picker_empty ?? 'No other open parent issues available.'}</div>
              ) : (
                addableIssues.map((issue) => (
                  <button
                    key={issue.id}
                    type="button"
                    className="rk-timetable-picker-item"
                    onClick={() => {
                      onAddExtraIssue(issue.id);
                      setPickerOpen(false);
                    }}
                  >
                    <span>#{issue.id} {issue.subject}</span>
                    <span className="rk-timetable-badge">{columnById.get(issue.status_id)?.name ?? ''}</span>
                  </button>
                ))
              )}
            </div>
          ) : null}

          <div className="rk-timetable-card-list">
            {displayedLeftIssues.length === 0 ? (
              <div className="rk-timetable-empty">
                {labels.timetable_exec_left_empty ?? 'No issues in the selected target columns.'}
              </div>
            ) : (
              displayedLeftIssues.map((issue) => {
                const isPlaced = Boolean(dailyState.slots[String(issue.id)]);
                const unrecordedSeconds = dailyState.dailyLogs[String(issue.id)]?.unrecordedSeconds ?? 0;
                const childIds = data.tree?.children_by_parent_id?.[String(issue.id)] ?? [];
                const subtasks = childIds
                  .map((childId) => entityById.get(childId))
                  .filter((child): child is BoardIssueEntity => Boolean(child));
                const isExpanded = expandedIssueIds.has(issue.id);
                const trackerName = issue.tracker_id !== null ? trackerNameById.get(issue.tracker_id) : undefined;
                const isClosed = closedIssueIds.has(issue.id);

                return (
                  <article
                    key={issue.id}
                    className={`rk-timetable-card${isPlaced ? ' is-placed' : ''}${unrecordedSeconds > 0 ? ' has-unrecorded' : ''}${activeClassFor(issue.id)}`}
                    draggable
                    data-testid={`timetable-left-card-${issue.id}`}
                    onDragStart={(event) => {
                      event.dataTransfer.effectAllowed = 'copyMove';
                      event.dataTransfer.setData(DRAG_ISSUE_MIME, String(issue.id));
                      event.dataTransfer.setData('text/plain', String(issue.id));
                    }}
                  >
                    <div className="rk-timetable-card-head">
                      <div className="rk-timetable-card-title">
                        #{issue.id} {issue.subject}
                      </div>
                      {onStartFocus ? (
                        <button
                          type="button"
                          className="rk-timetable-play-btn"
                          aria-label={`${labels.timetable_timer_start ?? 'Start focus timer'} #${issue.id}`}
                          draggable={false}
                          onMouseDown={stopDragPropagation}
                          onDragStart={(event) => {
                            event.stopPropagation();
                            event.preventDefault();
                          }}
                          onClick={(event) => {
                            event.stopPropagation();
                            onStartFocus(issue.id);
                          }}
                        >
                          ▶
                        </button>
                      ) : null}
                    </div>
                    <div className="rk-timetable-card-meta">
                      {trackerName ? <span>{trackerName}</span> : null}
                      {issue.project?.name ? <span>{issue.project.name}</span> : null}
                      {issue.priority_name ? <span className="rk-timetable-badge">{issue.priority_name}</span> : null}
                      {issue.due_date ? <span>{issue.due_date}</span> : null}
                      {typeof issue.done_ratio === 'number' ? <span>{issue.done_ratio}%</span> : null}
                      {isClosed ? <span className="rk-timetable-badge is-closed">{labels.timetable_exec_closed_badge ?? 'Closed'}</span> : null}
                      {unrecordedSeconds > 0 ? (
                        <span className="rk-timetable-badge is-warn">
                          {unrecordedLabel(unrecordedSeconds)}
                        </span>
                      ) : null}
                    </div>

                    {subtasks.length > 0 ? (
                      <>
                        <button
                          type="button"
                          className="rk-timetable-subtask-toggle"
                          aria-expanded={isExpanded}
                          aria-label={`${labels.timetable_exec_subtasks_toggle ?? 'Toggle subtasks'} #${issue.id}`}
                          draggable={false}
                          onMouseDown={stopDragPropagation}
                          onDragStart={(event) => {
                            event.stopPropagation();
                            event.preventDefault();
                          }}
                          onClick={(event) => {
                            event.stopPropagation();
                            toggleSubtasks(issue.id);
                          }}
                        >
                          <span>{isExpanded ? '▾' : '▸'}</span>
                          <span>{subtasks.length}</span>
                        </button>
                        {isExpanded ? (
                          <ul className="rk-timetable-subtask-list">
                            {subtasks.map((subtask) => (
                              <li key={subtask.id} className={closedIssueIds.has(subtask.id) ? 'is-closed' : undefined}>
                                #{subtask.id} {subtask.subject}
                              </li>
                            ))}
                          </ul>
                        ) : null}
                      </>
                    ) : null}
                  </article>
                );
              })
            )}
          </div>
        </aside>

        <div className="rk-timetable-right-pane">
          <div className="rk-timetable-pane-header">
            <span className="rk-timetable-pane-title">
              {labels.timetable_exec_timeline_title ?? "Today's Timeline (09:00–18:00)"}
            </span>
            <div className="rk-timetable-timeline-meta">
              <span className="rk-timetable-date-label">{today}</span>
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
                <button
                  type="button"
                  className="rk-timetable-control-btn"
                  disabled={unrecordedIssueIds.length === 0}
                  onClick={onOpenBulkRecordingPopover}
                >
                  {bulkRecordLabel}
                </button>
              ) : null}
              <button
                type="button"
                className="rk-timetable-control-btn"
                onClick={() => onClearUnclosed(closedIssueIds)}
              >
                {labels.timetable_exec_clear_unclosed ?? 'Clear open slots'}
              </button>
            </div>
          </div>

          <div className="rk-timetable-timeline-scroll">
            <div className="rk-timetable-timeline-grid" style={{ height: `${TIMELINE_HEIGHT_PX}px` }}>
              <div className="rk-timetable-hour-rail" aria-hidden="true">
                {HOUR_TICKS.map((minutes) => (
                  <div
                    key={minutes}
                    className="rk-timetable-hour-label"
                    style={{ top: `${minutesToTopPx(minutes)}px` }}
                  >
                    {formatMinutesAsTime(minutes)}
                  </div>
                ))}
              </div>

              <div
                ref={dropzoneRef}
                className="rk-timetable-dropzone"
                data-testid="timetable-timeline-dropzone"
                style={{ height: `${TIMELINE_HEIGHT_PX}px` }}
                onDragOver={(event) => {
                  event.preventDefault();
                }}
                onDrop={handleDrop}
              >
                {HOUR_TICKS.map((minutes) => (
                  <div
                    key={minutes}
                    className="rk-timetable-hour-line"
                    style={{ top: `${minutesToTopPx(minutes)}px` }}
                  />
                ))}

                {fixedBands.map((band) => (
                  <div
                    key={band.id}
                    className={`rk-timetable-band${band.tone === 'break' ? ' is-break' : ''}`}
                    aria-hidden="true"
                    style={{
                      top: `${minutesToTopPx(band.startMinutes)}px`,
                      height: `${(band.endMinutes - band.startMinutes) * PIXELS_PER_MINUTE}px`,
                    }}
                  >
                    {formatMinutesAsTime(band.startMinutes)}–{formatMinutesAsTime(band.endMinutes)} {band.label}
                  </div>
                ))}

                {layoutItems.length === 0 ? (
                  <div className="rk-timetable-timeline-empty">
                    {labels.timetable_exec_timeline_empty ?? 'Drag a card from the left pane here to place a 30-minute slot.'}
                  </div>
                ) : null}

                {layoutItems.map((item) => {
                  const { slot, columnIndex, columnCount, isOverlapping } = item;
                  const issue = entityById.get(slot.issueId);
                  const trackerName = issue && issue.tracker_id !== null ? trackerNameById.get(issue.tracker_id) : undefined;
                  const leftPercent = (columnIndex / columnCount) * 100;
                  const widthPercent = 100 / columnCount;

                  return (
                    <div
                      key={slot.issueId}
                      className={`rk-timetable-slot${isOverlapping ? ' is-overlapping' : ''}${activeClassFor(slot.issueId)}`}
                      data-testid={`timetable-slot-${slot.issueId}`}
                      data-overlapping={isOverlapping ? 'true' : 'false'}
                      style={{
                        top: `${minutesToTopPx(slot.startMinutes)}px`,
                        height: `${Math.max(slot.durationMinutes * PIXELS_PER_MINUTE, 22)}px`,
                        left: `${leftPercent}%`,
                        width: `${widthPercent}%`,
                      }}
                    >
                      <div
                        className="rk-timetable-slot-card"
                        draggable
                        onDragStart={(event) => {
                          event.stopPropagation();
                          event.dataTransfer.effectAllowed = 'move';
                          event.dataTransfer.setData(DRAG_SLOT_MOVE_MIME, String(slot.issueId));
                          event.dataTransfer.setData(DRAG_ISSUE_MIME, String(slot.issueId));
                          event.dataTransfer.setData('text/plain', String(slot.issueId));
                        }}
                      >
                        <div className="rk-timetable-slot-head">
                          <span className="rk-timetable-slot-title">
                            #{slot.issueId}{issue ? ` ${issue.subject}` : ''}
                          </span>
                          <div className="rk-timetable-slot-actions">
                            {onStartFocus ? (
                              <button
                                type="button"
                                className="rk-timetable-play-btn"
                                aria-label={`${labels.timetable_timer_start ?? 'Start focus timer'} slot #${slot.issueId}`}
                                draggable={false}
                                onMouseDown={stopDragPropagation}
                                onDragStart={(event) => {
                                  event.stopPropagation();
                                  event.preventDefault();
                                }}
                                onClick={(event) => {
                                  event.stopPropagation();
                                  onStartFocus(slot.issueId);
                                }}
                              >
                                ▶
                              </button>
                            ) : null}
                            <span className="rk-timetable-slot-time">{formatSlotTimeRange(slot, labels.timetable_record_minutes_chip)}</span>
                            <button
                              type="button"
                              className="rk-timetable-slot-remove"
                              aria-label={`${labels.timetable_exec_remove_slot ?? 'Remove slot'} #${slot.issueId}`}
                              draggable={false}
                              onMouseDown={stopDragPropagation}
                              onDragStart={(event) => {
                                event.stopPropagation();
                                event.preventDefault();
                              }}
                              onClick={(event) => {
                                event.stopPropagation();
                                onRemoveSlot(slot.issueId);
                              }}
                            >
                              ×
                            </button>
                          </div>
                        </div>

                        <div className="rk-timetable-slot-meta">
                          <span>{trackerName ?? ''}</span>
                          {isOverlapping ? (
                            <span className="rk-timetable-badge is-warn">
                              {labels.timetable_exec_overlap_badge ?? 'Overlap'}
                            </span>
                          ) : null}
                        </div>

                        <div
                          className="rk-timetable-resize-handle"
                          role="separator"
                          aria-orientation="horizontal"
                          aria-label={`${labels.timetable_exec_resize_slot ?? 'Resize slot duration'} #${slot.issueId}`}
                          data-testid={`timetable-resize-${slot.issueId}`}
                          tabIndex={0}
                          draggable={false}
                          onDragStart={(event) => {
                            event.stopPropagation();
                            event.preventDefault();
                          }}
                          onPointerDown={(event) => handleResizePointerDown(event, slot.issueId, slot.durationMinutes)}
                          onPointerMove={handleResizePointerMove}
                          onPointerUp={handleResizePointerEnd}
                          onPointerCancel={handleResizePointerEnd}
                          onKeyDown={(event) => {
                            if (event.key === 'ArrowDown') {
                              event.preventDefault();
                              onResizeSlot(slot.issueId, slot.durationMinutes + TIMELINE_SNAP_MINUTES);
                            } else if (event.key === 'ArrowUp') {
                              event.preventDefault();
                              onResizeSlot(slot.issueId, slot.durationMinutes - TIMELINE_SNAP_MINUTES);
                            }
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>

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
