import React, { useId } from 'react';
import type { RetryQueueEntry } from '../../model/timetable/retryQueue';

type Props = {
  entries: RetryQueueEntry[];
  sending: boolean;
  sendingEntryId: string | null;
  feedback?: { kind: 'warning' | 'notice'; message: string } | null;
  labels: Record<string, string>;
  onRetryOne: (id: string) => void | Promise<unknown>;
  onRetryAll: () => void | Promise<unknown>;
  onRemove: (id: string) => void;
  onClose: () => void;
};

export function TimetableRetryQueueModal({
  entries,
  sending,
  sendingEntryId,
  feedback = null,
  labels,
  onRetryOne,
  onRetryAll,
  onRemove,
  onClose,
}: Props) {
  const titleId = useId();
  const title = labels.timetable_retry_modal_title ?? 'Unsent time entries';
  const emptyText = labels.timetable_retry_empty ?? 'No unsent time entries.';
  const resendOneLabel = labels.timetable_retry_resend_one ?? 'Resend';
  const resendAllLabel = sending
    ? (labels.timetable_retry_sending ?? 'Sending...')
    : (labels.timetable_retry_resend_all ?? 'Resend all');
  const deleteLabel = labels.timetable_retry_delete ?? 'Delete';
  const closeLabel = labels.close ?? 'Close';
  const minutesTemplate = labels.timetable_record_minutes_chip ?? '%{minutes}m';

  return (
    <div
      className="rk-modal-backdrop"
      data-testid="timetable-retry-backdrop"
      onMouseDown={(event) => {
        if (!sending && event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        className="rk-modal rk-timetable-retry-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !sending) {
            event.preventDefault();
            event.stopPropagation();
            onClose();
          }
        }}
      >
        <div className="rk-modal-head">
          <h3 id={titleId}>{title}</h3>
          <button
            type="button"
            className="rk-btn"
            aria-label={closeLabel}
            disabled={sending}
            onClick={onClose}
          >
            <span className="rk-icon" aria-hidden="true">close</span>
          </button>
        </div>

        {feedback ? (
          <div
            className={`rk-timetable-feedback is-${feedback.kind}`}
            role={feedback.kind === 'warning' ? 'alert' : 'status'}
          >
            <span>{feedback.message}</span>
          </div>
        ) : null}

        {entries.length === 0 ? (
          <div className="rk-timetable-empty">{emptyText}</div>
        ) : (
          <ul className="rk-timetable-retry-list">
            {entries.map((entry) => {
              const isSendingThis = sending && sendingEntryId === entry.id;
              return (
                <li
                  key={entry.id}
                  className="rk-timetable-retry-item"
                  data-testid={`timetable-retry-item-${entry.id}`}
                >
                  <div className="rk-timetable-retry-item-head">
                    <span>{entry.issueLabel || `#${entry.issueId}`}</span>
                    <span>{entry.spentOn}</span>
                  </div>
                  <div className="rk-timetable-retry-item-meta">
                    <span>#{entry.issueId}</span>
                    <span>{minutesTemplate.replace('%{minutes}', String(entry.minutes))} / {entry.hours} h</span>
                  </div>
                  {entry.comments ? (
                    <div className="rk-timetable-retry-item-comment">{entry.comments}</div>
                  ) : null}
                  <div className="rk-timetable-retry-item-error">{entry.lastError}</div>
                  <div className="rk-timetable-retry-item-actions">
                    <button
                      type="button"
                      className="rk-timetable-control-btn"
                      disabled={sending}
                      onClick={() => onRemove(entry.id)}
                    >
                      {deleteLabel}
                    </button>
                    <button
                      type="button"
                      className="rk-timetable-control-btn is-active"
                      disabled={sending}
                      onClick={() => { void onRetryOne(entry.id); }}
                    >
                      {isSendingThis ? (labels.timetable_retry_sending ?? 'Sending...') : resendOneLabel}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        <div className="rk-modal-actions">
          <button type="button" className="rk-btn" disabled={sending} onClick={onClose}>
            {closeLabel}
          </button>
          <button
            type="button"
            className="rk-btn rk-btn-primary"
            disabled={sending || entries.length === 0}
            onClick={() => { void onRetryAll(); }}
          >
            {resendAllLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
