import React, { useMemo, useRef, useState } from 'react';
import type { RecordingPopoverState } from '../../application/timetable/useTimetableFocusTimer';
import type { BoardData, BoardIssueEntity } from '../../model/board/types';
import { resolveEffectiveFixedBands } from '../../model/timetable/domain';
import { buildHeavyInterruptDefaultSubject, formatElapsedClock } from '../../model/timetable/timer';
import type { RolloverSummary } from '../../model/timetable/rollover';
import type {
  HeavyInterruptTemplate,
  TimetableDailyState,
  TimetableSettings,
} from '../../model/timetable/types';
import type { CardDisplayMode, KanbanColorTheme } from '../useKanbanPreferences';
import { TimetableCanvasBoard } from './TimetableCanvasBoard';
import { TimetableRecordingPopover } from './TimetableRecordingPopover';
import { TimetableRolloverModal } from './TimetableRolloverModal';

const EMPTY_IDS: number[] = [];

type Props = {
  data: BoardData;
  today: string;
  settings: TimetableSettings;
  dailyState: TimetableDailyState;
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

function isClosedEntity(entity: BoardIssueEntity): boolean {
  return Boolean(entity.is_closed || entity.status_is_closed);
}

export function TimetableExecutionView({
  data,
  today,
  settings,
  dailyState,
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
  const heavySelectedRef = useRef<string | null>(null);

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

  const fixedBands = useMemo(() => resolveEffectiveFixedBands(settings, labels), [labels, settings]);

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

      <div className="rk-timetable-pane-bar">
        <div className="rk-timetable-pane-bar-left" aria-label={targetColumnLabel}>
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
        </div>

        <div className="rk-timetable-pane-bar-right">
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
        </div>
      </div>

      <TimetableCanvasBoard
        data={data}
        leftIssues={displayedLeftIssues}
        dailyState={dailyState}
        fixedBands={fixedBands}
        closedIssueIds={closedIssueIds}
        expandedIssueIds={expandedIssueIds}
        labels={labels}
        fontSize={fontSize}
        cardDisplayMode={cardDisplayMode}
        colorTheme={colorTheme}
        onToggleSubtasks={toggleSubtasks}
        onPlaceOrMoveSlot={onPlaceOrMoveSlot}
        onResizeSlot={onResizeSlot}
        onRemoveSlot={onRemoveSlot}
        onStartFocus={onStartFocus}
      />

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
