import React, { useId } from 'react';
import { formatRolloverStartTime, type RolloverSummary } from '../../model/timetable/rollover';

type Props = {
  summary: RolloverSummary;
  labels: Record<string, string>;
  resolveIssueLabel: (issueId: number) => string;
  onDiscard: () => void;
  onStartRecording: () => void;
};

export function TimetableRolloverModal({
  summary,
  labels,
  resolveIssueLabel,
  onDiscard,
  onStartRecording,
}: Props) {
  const titleId = useId();
  const title = labels.timetable_rollover_title ?? 'Unprocessed data from previous day';
  const targetDateLabel = (labels.timetable_rollover_target_date ?? 'Date: %{date}').replace('%{date}', summary.date);
  const activeTimerHeading = labels.timetable_rollover_active_timer ?? 'Unstopped timer';
  const startedText = summary.activeTimerStartedAt !== null
    ? (labels.timetable_rollover_started_at ?? 'Started: %{time} (paused)').replace(
      '%{time}',
      formatRolloverStartTime(summary.activeTimerStartedAt),
    )
    : '';
  const unrecordedHeading = (labels.timetable_rollover_unrecorded_heading ?? 'Unrecorded time (%{count})').replace(
    '%{count}',
    String(summary.items.length),
  );
  const minutesTemplate = labels.timetable_rollover_minutes ?? '%{minutes}m';
  const note = labels.timetable_rollover_note ?? "Today's timeline reset is paused until you record or discard.";
  const discardLabel = labels.timetable_rollover_discard ?? 'Discard & start today';
  const recordLabel = labels.timetable_rollover_record ?? 'Record & start today';

  return (
    <div className="rk-timetable-rollover-backdrop" data-testid="timetable-rollover-backdrop">
      <div
        className="rk-modal rk-timetable-rollover-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="rk-timetable-rollover-head">
          <span className="rk-icon rk-timetable-rollover-icon" aria-hidden="true">warning</span>
          <div>
            <h3 id={titleId} className="rk-timetable-rollover-title">{title}</h3>
            <p className="rk-timetable-rollover-subtitle">{targetDateLabel}</p>
          </div>
        </div>

        {summary.hasActiveTimer && summary.activeTimerIssueId !== null ? (
          <div className="rk-timetable-rollover-timer-card" data-testid="timetable-rollover-active-timer">
            <span className="rk-timetable-rollover-timer-label">{activeTimerHeading}</span>
            <span className="rk-timetable-rollover-timer-issue">
              {resolveIssueLabel(summary.activeTimerIssueId)}
            </span>
            {startedText ? (
              <span className="rk-timetable-rollover-timer-time">{startedText}</span>
            ) : null}
          </div>
        ) : null}

        {summary.items.length > 0 ? (
          <div className="rk-timetable-rollover-section">
            <div className="rk-timetable-rollover-section-title">{unrecordedHeading}</div>
            <ul className="rk-timetable-rollover-list">
              {summary.items.map((item) => {
                const minutes = Math.max(1, Math.round(item.unrecordedSeconds / 60));
                return (
                  <li key={item.issueId} className="rk-timetable-rollover-item">
                    <span>{resolveIssueLabel(item.issueId)}</span>
                    <span className="rk-timetable-rollover-item-min">
                      {minutesTemplate.replace('%{minutes}', String(minutes))}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}

        <p className="rk-timetable-rollover-note">{note}</p>

        <div className="rk-modal-actions rk-timetable-rollover-actions">
          <button type="button" className="rk-btn" onClick={onDiscard}>
            {discardLabel}
          </button>
          <button type="button" className="rk-btn rk-btn-primary" onClick={onStartRecording}>
            {recordLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
