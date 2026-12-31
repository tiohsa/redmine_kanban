import React, { useId } from 'react';
import type { RecordingPopoverState } from '../../application/timetable/useTimetableFocusTimer';
import { formatElapsedClock } from '../../model/timetable/timer';

const PRESET_MINUTES = [5, 10, 15, 30] as const;
const LONG_DURATION_WARNING_SECONDS = 3600;

type Props = {
  popover: RecordingPopoverState;
  labels: Record<string, string>;
  onChangeComments: (comments: string) => void;
  onChangeMinutes: (minutes: number) => void;
  onSubmit: () => void | Promise<unknown>;
  onSecondaryAction: () => void | Promise<unknown>;
  onDiscard: () => void;
  onClose: () => void;
  onStash?: () => void;
  onOpenSettings?: () => void;
};

function resolvePopoverTitle(popover: RecordingPopoverState, labels: Record<string, string>): string {
  if (popover.mode === 'complete') {
    return (labels.timetable_record_title_complete ?? 'Record time: #%{id}').replace('%{id}', String(popover.issueId));
  }
  if (popover.mode === 'bulk') {
    return (labels.timetable_record_title_bulk ?? 'Bulk record: #%{id}').replace('%{id}', String(popover.issueId));
  }
  return (labels.timetable_record_title_interruption ?? 'End interruption: #%{id}').replace('%{id}', String(popover.issueId));
}

function hasReturnTransition(popover: RecordingPopoverState): boolean {
  return popover.mode === 'light_interruption_return' && popover.returnIssueId !== null;
}

function resolvePrimaryLabel(popover: RecordingPopoverState, labels: Record<string, string>): string {
  if (popover.error) {
    return labels.timetable_record_retry ?? 'Retry';
  }
  if (popover.mode === 'complete') {
    return labels.timetable_record_record_and_complete ?? 'Record & complete';
  }
  if (popover.mode === 'bulk') {
    return labels.timetable_record_record_and_next ?? 'Record & next';
  }
  if (hasReturnTransition(popover)) {
    return (labels.timetable_record_return_and_record ?? 'Record & return to #%{id}').replace('%{id}', String(popover.returnIssueId));
  }
  return labels.timetable_record_stop_and_record ?? 'Record & stop';
}

function resolveSecondaryLabel(popover: RecordingPopoverState, labels: Record<string, string>): string | null {
  if (popover.mode === 'complete') {
    return labels.timetable_record_complete_without_record ?? 'Complete without recording';
  }
  if (popover.mode === 'bulk') {
    return labels.timetable_record_skip ?? 'Skip';
  }
  if (hasReturnTransition(popover)) {
    return labels.timetable_record_record_only_stop ?? 'Record only & stop';
  }
  return null;
}

export function TimetableRecordingPopover({
  popover,
  labels,
  onChangeComments,
  onChangeMinutes,
  onSubmit,
  onSecondaryAction,
  onDiscard,
  onClose,
  onStash,
  onOpenSettings,
}: Props) {
  const titleId = useId();
  const actualMinutes = Math.max(1, Math.ceil(popover.snapshotSeconds / 60));
  const isLongWarning = popover.snapshotSeconds >= LONG_DURATION_WARNING_SECONDS;
  const formattedClock = formatElapsedClock(popover.snapshotSeconds);
  const title = resolvePopoverTitle(popover, labels);
  const primaryLabel = resolvePrimaryLabel(popover, labels);
  const secondaryLabel = resolveSecondaryLabel(popover, labels);
  const actualLabel = (labels.timetable_record_actual ?? 'Actual %{time}').replace('%{time}', formattedClock);
  const actualChipLabel = (labels.timetable_record_actual_minutes_chip ?? 'Actual %{minutes}m').replace('%{minutes}', String(actualMinutes));
  const minuteChipTemplate = labels.timetable_record_minutes_chip ?? '%{minutes}m';

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.altKey && !event.ctrlKey && !event.metaKey && !popover.submitting) {
      const index = Number(event.key) - 1;
      const preset = PRESET_MINUTES[index];
      if (index >= 0 && index < PRESET_MINUTES.length && preset !== undefined) {
        event.preventDefault();
        onChangeMinutes(preset);
      }
    }
  };

  const handleInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    if (!popover.submitting) {
      void onSubmit();
    }
  };

  return (
    <div className="rk-timetable-popover-anchor">
      <div
        className="rk-timetable-popover"
        role="dialog"
        aria-modal="false"
        aria-labelledby={titleId}
        onKeyDown={handleKeyDown}
      >
        <div className="rk-timetable-popover-head">
          <h3 id={titleId} className="rk-timetable-popover-title">{title}</h3>
          <div className="rk-timetable-popover-head-meta">
            <span
              className={`rk-timetable-popover-actual${isLongWarning ? ' is-long-warning' : ''}`}
              data-testid="timetable-popover-actual"
            >
              {actualLabel}
            </span>
            <button
              type="button"
              className="rk-timetable-slot-remove"
              aria-label={labels.close ?? 'Close'}
              disabled={popover.submitting}
              onClick={onClose}
            >
              ×
            </button>
          </div>
        </div>

        <input
          type="text"
          className="rk-timetable-popover-input"
          value={popover.comments}
          placeholder={labels.timetable_record_comment_placeholder ?? 'Memo (optional)'}
          aria-label={labels.timetable_record_comment_placeholder ?? 'Memo (optional)'}
          autoFocus
          disabled={popover.submitting}
          onChange={(event) => onChangeComments(event.target.value)}
          onKeyDown={handleInputKeyDown}
        />

        <div className="rk-timetable-popover-chips">
          {PRESET_MINUTES.map((minutes) => {
            const selected = popover.selectedMinutes === minutes;
            return (
              <button
                key={minutes}
                type="button"
                className={`rk-timetable-chip${selected ? ' is-selected' : ''}`}
                aria-pressed={selected}
                disabled={popover.submitting}
                onClick={() => onChangeMinutes(minutes)}
              >
                {minuteChipTemplate.replace('%{minutes}', String(minutes))}
              </button>
            );
          })}
          <button
            type="button"
            className={`rk-timetable-chip${popover.selectedMinutes === actualMinutes ? ' is-selected' : ''}`}
            aria-pressed={popover.selectedMinutes === actualMinutes}
            disabled={popover.submitting}
            onClick={() => onChangeMinutes(actualMinutes)}
          >
            {actualChipLabel}
          </button>
          <button
            type="button"
            className="rk-timetable-control-btn"
            disabled={popover.submitting}
            onClick={() => onChangeMinutes(Math.max(5, popover.selectedMinutes - 5))}
          >
            -5
          </button>
          <button
            type="button"
            className="rk-timetable-control-btn"
            disabled={popover.submitting}
            onClick={() => onChangeMinutes(popover.selectedMinutes + 5)}
          >
            +5
          </button>
        </div>

        {popover.error ? (
          <div className="rk-timetable-popover-error" role="alert">
            <span>{popover.error}</span>
            {popover.openSettingsOnError === true && onOpenSettings ? (
              <div style={{ marginTop: '6px' }}>
                <button
                  type="button"
                  className="rk-timetable-control-btn"
                  disabled={popover.submitting}
                  onClick={onOpenSettings}
                >
                  {labels.timetable_heavy_open_settings ?? 'Open settings'}
                </button>
              </div>
            ) : null}
          </div>
        ) : null}

        {popover.error && onStash ? (
          <button
            type="button"
            className="rk-timetable-control-btn rk-timetable-stash-btn"
            disabled={popover.submitting}
            onClick={onStash}
          >
            {labels.timetable_retry_stash_and_continue ?? 'Stash locally & return'}
          </button>
        ) : null}

        <div className="rk-timetable-popover-actions">
          <button
            type="button"
            className="rk-btn rk-btn-primary"
            disabled={popover.submitting}
            onClick={() => { void onSubmit(); }}
          >
            {primaryLabel}
          </button>
          {secondaryLabel !== null ? (
            <button
              type="button"
              className="rk-btn"
              disabled={popover.submitting}
              onClick={() => { void onSecondaryAction(); }}
            >
              {secondaryLabel}
            </button>
          ) : null}
        </div>

        <div className="rk-timetable-popover-footer">
          <button
            type="button"
            className="rk-timetable-discard-link"
            disabled={popover.submitting}
            onClick={onDiscard}
          >
            {labels.timetable_record_discard ?? 'Discard measurement'}
          </button>
        </div>
      </div>
    </div>
  );
}
