import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { isHttpError } from '../../infrastructure/api/http';
import {
  createHeavyInterruptIssue,
  createTimetableTimeEntry,
  type CreateHeavyInterruptIssuePayload,
  type CreateHeavyInterruptIssueResponse,
} from '../../infrastructure/api/timetableApi';
import { requestBrowserNotificationPermission } from '../../infrastructure/runtime/browserNotification';
import { subscribeSecondClock } from '../../infrastructure/runtime/clock';
import { readTimetableDailyState } from '../../infrastructure/storage/timetableStorage';
import {
  minutesToRedmineHours,
  placeHeavyInterruptSlot,
  resolveTimelineRange,
  roundUpToFiveMinutes,
  type PlaceHeavyInterruptSlotResult,
} from '../../model/timetable/domain';
import { getLocalMinutesOfDay } from '../../model/timetable/notifications';
import type { RetryQueueEntry } from '../../model/timetable/retryQueue';
import { isDuplicateSubmission, pauseRolloverTimer } from '../../model/timetable/rollover';
import {
  canStartFocusTimer,
  completeLightInterruption,
  discardIssueTimeLog,
  extendActiveSlot,
  getElapsedSeconds,
  getUnrecordedIssueIds,
  isActiveSlotOverdue,
  recordIssueTimeLog,
  returnFromHeavyInterruption,
  startFocusTimer,
  startHeavyInterruption,
  startLightInterruption,
  stopActiveTimer,
} from '../../model/timetable/timer';
import type {
  HeavyInterruptTemplate,
  TimetableDailyLog,
  TimetableDailyState,
  TimetableSettings,
} from '../../model/timetable/types';

export type RecordingPopoverMode =
  | 'light_interruption_return'
  | 'light_interruption_stop'
  | 'complete'
  | 'bulk';

export type RecordingPopoverState = {
  mode: RecordingPopoverMode;
  issueId: number;
  issueLabel: string;
  returnIssueId: number | null;
  snapshotSeconds: number;
  selectedMinutes: number;
  comments: string;
  submitting: boolean;
  error: string | null;
  openSettingsOnError?: boolean;
  spentOn?: string;
  rolloverMode?: boolean;
};

export type TimetableFeedback = {
  kind: 'warning' | 'notice';
  message: string;
  openSettings?: boolean;
};

export type CreatedHeavyInterruptIssue = {
  id: number;
  subject: string;
  status_id: number;
  tracker_id: number | null;
  project?: { id: number; name: string };
};

export type UseTimetableFocusTimerOptions = {
  dataUrl: string;
  today: string;
  dailyState: TimetableDailyState;
  updateDailyState: (
    updater: (prev: TimetableDailyState, now: number) => TimetableDailyState,
  ) => TimetableDailyState;
  settings: TimetableSettings;
  workTimerActive: boolean;
  labels: Record<string, string>;
  resolveIssueLabel: (issueId: number) => string;
  onTransitionStatus: (issueId: number, statusId: number) => Promise<boolean>;
  onRequireSettings: () => void;
  dailyStorageKey?: string;
  onSyncDailyFromStorage?: () => TimetableDailyState;
  onFinishRollover?: () => void;
  onCreateIssue?: (payload: CreateHeavyInterruptIssuePayload) => Promise<CreateHeavyInterruptIssueResponse>;
  onIssueCreated?: (issue: CreatedHeavyInterruptIssue) => void;
  onPrependExtraIssue?: (issueId: number) => void;
  onStashFailedRecording?: (entry: Omit<RetryQueueEntry, 'id' | 'createdAt'>) => void;
};

function getClockSecond(): number {
  return Math.floor(Date.now() / 1000) * 1000;
}

function extractApiErrorMessage(caught: unknown, fallback: string): string {
  if (isHttpError(caught)) {
    const payload = caught.payload;
    if (payload && typeof payload === 'object' && 'message' in payload) {
      const message = (payload as { message?: unknown }).message;
      if (typeof message === 'string' && message.trim().length > 0) {
        return message;
      }
    }
    return fallback;
  }
  if (caught instanceof Error && caught.message.trim().length > 0) {
    return caught.message;
  }
  return fallback;
}

function extractFieldErrorsSummary(fieldErrors: unknown): string {
  if (!fieldErrors || typeof fieldErrors !== 'object') return '';
  const parts: string[] = [];
  for (const values of Object.values(fieldErrors as Record<string, unknown>)) {
    if (Array.isArray(values)) {
      for (const value of values) {
        if (typeof value === 'string' && value.trim().length > 0) {
          parts.push(value.trim());
        }
      }
    }
  }
  return parts.join(', ');
}

function extractHeavyInterruptError(
  payload: unknown,
  fallback: string,
): string {
  if (payload && typeof payload === 'object') {
    const record = payload as { message?: unknown; field_errors?: unknown };
    const message = typeof record.message === 'string' ? record.message.trim() : '';
    const fieldSummary = extractFieldErrorsSummary(record.field_errors);
    if (message && fieldSummary && !message.includes(fieldSummary)) {
      return `${message} (${fieldSummary})`;
    }
    if (message) return message;
    if (fieldSummary) return fieldSummary;
  }
  return fallback;
}

export function useTimetableFocusTimer({
  dataUrl,
  today,
  dailyState,
  updateDailyState,
  settings,
  workTimerActive,
  labels,
  resolveIssueLabel,
  onTransitionStatus,
  onRequireSettings,
  dailyStorageKey,
  onSyncDailyFromStorage,
  onFinishRollover,
  onCreateIssue,
  onIssueCreated,
  onPrependExtraIssue,
  onStashFailedRecording,
}: UseTimetableFocusTimerOptions) {
  const [feedback, setFeedback] = useState<TimetableFeedback | null>(null);
  const [recordingPopover, setRecordingPopover] = useState<RecordingPopoverState | null>(null);
  const [rolloverRecordingActive, setRolloverRecordingActive] = useState(false);
  const [heavyInterruptSubmitting, setHeavyInterruptSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const heavySubmittingRef = useRef(false);
  const notifiedKeysRef = useRef<Set<string>>(new Set());
  const rolloverQueueRef = useRef<number[]>([]);
  const rolloverLogsRef = useRef<Record<string, TimetableDailyLog>>({});
  const rolloverDateRef = useRef<string>(today);

  const isTimerActive = dailyState.timer.mode !== 'idle';
  const activeIssueId = dailyState.timer.issueId;
  const activeIssueLabel = activeIssueId !== null ? resolveIssueLabel(activeIssueId) : '';

  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      if (!isTimerActive) return () => {};
      return subscribeSecondClock(() => {
        const now = Date.now();
        if (isActiveSlotOverdue(dailyState, now) && activeIssueId !== null) {
          const slot = (dailyState.timer.slotId ? dailyState.slots[dailyState.timer.slotId] : undefined)
            ?? dailyState.slots[String(activeIssueId)]
            ?? Object.values(dailyState.slots).find((candidate) => candidate.issueId === activeIssueId);
          if (slot) {
            const notifyKey = `${activeIssueId}:${slot.durationMinutes}`;
            if (
              !notifiedKeysRef.current.has(notifyKey) &&
              typeof Notification !== 'undefined' &&
              Notification.permission === 'granted'
            ) {
              notifiedKeysRef.current.add(notifyKey);
              try {
                new Notification(activeIssueLabel || `#${activeIssueId}`);
              } catch {
                notifiedKeysRef.current.delete(notifyKey);
              }
            }
          }
        }
        onStoreChange();
      });
    },
    [activeIssueId, activeIssueLabel, dailyState, isTimerActive],
  );

  const nowMs = useSyncExternalStore(subscribe, getClockSecond, getClockSecond);

  const elapsedSeconds = useMemo(
    () => getElapsedSeconds(dailyState.timer, nowMs),
    [dailyState.timer, nowMs],
  );

  const isOverdue = useMemo(
    () => isActiveSlotOverdue(dailyState, nowMs),
    [dailyState, nowMs],
  );

  const unrecordedIssueIds = useMemo(
    () => getUnrecordedIssueIds(dailyState),
    [dailyState],
  );

  const clearFeedback = useCallback(() => {
    setFeedback(null);
  }, []);

  const warnWorkTimerActive = useCallback(() => {
    setFeedback({
      kind: 'warning',
      message:
        labels.timetable_timer_work_timer_active ||
        'Another work timer is active. Stop or record it before starting a focus timer.',
    });
  }, [labels.timetable_timer_work_timer_active]);

  const startFocus = useCallback(
    (issueId: number, slotId?: string) => {
      if (!canStartFocusTimer(dailyState, issueId, slotId)) {
        return;
      }
      if (workTimerActive) {
        warnWorkTimerActive();
        return;
      }
      requestBrowserNotificationPermission();
      setFeedback(null);
      let started = false;
      updateDailyState((prev, now) => {
        if (!canStartFocusTimer(prev, issueId, slotId)) return prev;
        started = true;
        return startFocusTimer(prev, issueId, now, slotId);
      });

      if (started && settings.startStatusId !== null) {
        const failureMessage =
          labels.timetable_timer_status_transition_failed ||
          'Timer started, but the status could not be updated.';
        void onTransitionStatus(issueId, settings.startStatusId)
          .then((ok) => {
            if (!ok) {
              setFeedback({ kind: 'warning', message: failureMessage });
            }
          })
          .catch(() => {
            setFeedback({ kind: 'warning', message: failureMessage });
          });
      }
    },
    [
      dailyState,
      labels.timetable_timer_status_transition_failed,
      onTransitionStatus,
      settings.startStatusId,
      updateDailyState,
      warnWorkTimerActive,
      workTimerActive,
    ],
  );

  const stopTimer = useCallback(() => {
    updateDailyState((prev, now) => stopActiveTimer(prev, now));
  }, [updateDailyState]);

  const startLightInterrupt = useCallback(() => {
    if (workTimerActive) {
      warnWorkTimerActive();
      return;
    }
    if (settings.intakeIssueId === null) {
      onRequireSettings();
      return;
    }
    const intakeId = settings.intakeIssueId;
    setFeedback(null);
    updateDailyState((prev, now) => startLightInterruption(prev, intakeId, now));
  }, [onRequireSettings, settings.intakeIssueId, updateDailyState, warnWorkTimerActive, workTimerActive]);

  const submitHeavyInterrupt = useCallback(
    async (template: HeavyInterruptTemplate, subject: string): Promise<boolean> => {
      if (workTimerActive) {
        warnWorkTimerActive();
        return false;
      }
      const trimmedSubject = subject.trim();
      if (!trimmedSubject || heavySubmittingRef.current) {
        return false;
      }

      const payload: CreateHeavyInterruptIssuePayload = {
        subject: trimmedSubject,
        ...(template.projectId !== null ? { project_id: template.projectId } : {}),
        ...(template.trackerId !== null ? { tracker_id: template.trackerId } : {}),
        ...(template.priorityId !== null ? { priority_id: template.priorityId } : {}),
        ...(template.statusId !== null ? { status_id: template.statusId } : {}),
        ...(template.parentIssueId !== null ? { parent_issue_id: template.parentIssueId } : {}),
        ...(Object.keys(template.customFieldValues).length > 0
          ? { custom_field_values: { ...template.customFieldValues } }
          : {}),
      };

      heavySubmittingRef.current = true;
      setHeavyInterruptSubmitting(true);
      const fallbackMessage =
        labels.timetable_heavy_create_failed || 'Failed to create interruption issue.';

      try {
        const response = onCreateIssue
          ? await onCreateIssue(payload)
          : await createHeavyInterruptIssue(dataUrl, payload);
        if (!response.ok || !response.issue?.id) {
          setFeedback({
            kind: 'warning',
            message: extractHeavyInterruptError(response, fallbackMessage),
            openSettings: true,
          });
          return false;
        }
        const createdIssue = response.issue;
        onIssueCreated?.(createdIssue);
        onPrependExtraIssue?.(createdIssue.id);
        let placementReason: PlaceHeavyInterruptSlotResult['reason'];
        updateDailyState((prev, now) => {
          const withTimer = startHeavyInterruption(prev, createdIssue.id, now);
          const placement = placeHeavyInterruptSlot(
            withTimer,
            createdIssue.id,
            getLocalMinutesOfDay(now),
            now,
            {
              snapMinutes: settings.snapMinutes,
              durationMinutes: settings.defaultSlotDurationMinutes,
              autoShift: settings.autoShiftOnHeavyInterrupt,
              range: resolveTimelineRange(settings),
            },
          );
          placementReason = placement.reason;
          return placement.state;
        });
        if (placementReason === 'shift_overflow') {
          setFeedback({
            kind: 'warning',
            message: labels.timetable_heavy_place_overflow
              ?? 'Created the interruption issue and started the timer, but could not place it on the timeline because shifting subsequent slots would exceed the timeline end.',
          });
        } else if (placementReason === 'out_of_range') {
          setFeedback({
            kind: 'warning',
            message: labels.timetable_heavy_place_out_of_range
              ?? 'Created the interruption issue and started the timer, but the current time is outside the configured timeline range.',
          });
        } else {
          setFeedback(null);
        }
        return true;
      } catch (caught: unknown) {
        const message = isHttpError(caught)
          ? extractHeavyInterruptError(caught.payload, fallbackMessage)
          : extractApiErrorMessage(caught, fallbackMessage);
        setFeedback({ kind: 'warning', message, openSettings: true });
        return false;
      } finally {
        heavySubmittingRef.current = false;
        setHeavyInterruptSubmitting(false);
      }
    },
    [
      dataUrl,
      labels.timetable_heavy_create_failed,
      labels.timetable_heavy_place_out_of_range,
      labels.timetable_heavy_place_overflow,
      onCreateIssue,
      onIssueCreated,
      onPrependExtraIssue,
      settings,
      updateDailyState,
      warnWorkTimerActive,
      workTimerActive,
    ],
  );

  const returnFromHeavyInterrupt = useCallback(() => {
    updateDailyState((prev, now) => returnFromHeavyInterruption(prev, now));
  }, [updateDailyState]);

  const extendActive = useCallback(() => {
    if (dailyState.timer.mode === 'idle' || dailyState.timer.issueId === null) return;
    const issueId = dailyState.timer.issueId;
    updateDailyState((prev, now) => extendActiveSlot(prev, issueId, now, resolveTimelineRange(settings)));
  }, [dailyState.timer.issueId, dailyState.timer.mode, settings, updateDailyState]);

  const openLightInterruptPopover = useCallback(
    (mode: 'light_interruption_return' | 'light_interruption_stop') => {
      if (dailyState.timer.mode !== 'light_interruption' || dailyState.timer.issueId === null) return;
      const issueId = dailyState.timer.issueId;
      const existing = dailyState.dailyLogs[String(issueId)]?.unrecordedSeconds ?? 0;
      const snapshotSeconds = existing + getElapsedSeconds(dailyState.timer, Date.now());
      setRecordingPopover({
        mode,
        issueId,
        issueLabel: resolveIssueLabel(issueId),
        returnIssueId: mode === 'light_interruption_return' ? dailyState.timer.returnIssueId : null,
        snapshotSeconds,
        selectedMinutes: roundUpToFiveMinutes(snapshotSeconds),
        comments: '',
        submitting: false,
        error: null,
        spentOn: today,
      });
    },
    [dailyState.dailyLogs, dailyState.timer, resolveIssueLabel, today],
  );

  const openCompletePopover = useCallback(
    (issueId?: number) => {
      const defaultActiveId =
        dailyState.timer.mode === 'focus' || dailyState.timer.mode === 'heavy_interruption'
          ? dailyState.timer.issueId
          : null;
      const targetId = issueId ?? defaultActiveId;
      if (targetId === null) return;
      const existing = dailyState.dailyLogs[String(targetId)]?.unrecordedSeconds ?? 0;
      const liveElapsed = dailyState.timer.mode !== 'idle' && dailyState.timer.issueId === targetId
        ? getElapsedSeconds(dailyState.timer, Date.now())
        : 0;
      const snapshotSeconds = existing + liveElapsed;
      setRecordingPopover({
        mode: 'complete',
        issueId: targetId,
        issueLabel: resolveIssueLabel(targetId),
        returnIssueId: null,
        snapshotSeconds,
        selectedMinutes: roundUpToFiveMinutes(snapshotSeconds),
        comments: '',
        submitting: false,
        error: null,
        spentOn: today,
      });
    },
    [dailyState.dailyLogs, dailyState.timer, resolveIssueLabel, today],
  );

  const openBulkPopoverForIssue = useCallback(
    (issueId: number, spentOn: string, rolloverMode: boolean, logsSource: Record<string, TimetableDailyLog>) => {
      const snapshotSeconds = logsSource[String(issueId)]?.unrecordedSeconds ?? 0;
      setRecordingPopover({
        mode: 'bulk',
        issueId,
        issueLabel: resolveIssueLabel(issueId),
        returnIssueId: null,
        snapshotSeconds,
        selectedMinutes: roundUpToFiveMinutes(snapshotSeconds),
        comments: '',
        submitting: false,
        error: null,
        spentOn,
        ...(rolloverMode ? { rolloverMode: true } : {}),
      });
    },
    [resolveIssueLabel],
  );

  const openBulkRecordingPopover = useCallback(() => {
    const ids = getUnrecordedIssueIds(dailyState);
    if (ids.length === 0) return;
    openBulkPopoverForIssue(ids[0], today, false, dailyState.dailyLogs);
  }, [dailyState, openBulkPopoverForIssue, today]);

  const startRolloverRecording = useCallback(
    (snapshotNowMs?: number) => {
      const elapsedAt = snapshotNowMs ?? Date.now();
      const paused = pauseRolloverTimer(dailyState, elapsedAt);
      updateDailyState((prev, writeNow) => {
        const nextPaused = pauseRolloverTimer(prev, elapsedAt);
        return nextPaused === prev ? prev : { ...nextPaused, updatedAt: writeNow };
      });

      const queue = getUnrecordedIssueIds(paused);
      if (queue.length === 0) {
        rolloverQueueRef.current = [];
        rolloverLogsRef.current = {};
        setRolloverRecordingActive(false);
        onFinishRollover?.();
        return;
      }

      rolloverQueueRef.current = queue;
      rolloverLogsRef.current = paused.dailyLogs;
      rolloverDateRef.current = paused.date;
      setRolloverRecordingActive(true);
      openBulkPopoverForIssue(queue[0], paused.date, true, paused.dailyLogs);
    },
    [dailyState, onFinishRollover, openBulkPopoverForIssue, updateDailyState],
  );

  const advanceBulkOrClose = useCallback(
    (currentIssueId: number, isRollover: boolean) => {
      if (isRollover) {
        const nextId = rolloverQueueRef.current.find((id) => id > currentIssueId);
        if (nextId !== undefined) {
          openBulkPopoverForIssue(nextId, rolloverDateRef.current, true, rolloverLogsRef.current);
        } else {
          rolloverQueueRef.current = [];
          rolloverLogsRef.current = {};
          setRolloverRecordingActive(false);
          setRecordingPopover(null);
          onFinishRollover?.();
        }
        return;
      }

      const nextId = unrecordedIssueIds.find((id) => id > currentIssueId);
      if (nextId !== undefined) {
        openBulkPopoverForIssue(nextId, today, false, dailyState.dailyLogs);
      } else {
        setRecordingPopover(null);
      }
    },
    [dailyState.dailyLogs, onFinishRollover, openBulkPopoverForIssue, today, unrecordedIssueIds],
  );

  const setPopoverComments = useCallback((comments: string) => {
    setRecordingPopover((prev) => (prev ? { ...prev, comments } : null));
  }, []);

  const setPopoverMinutes = useCallback((minutes: number) => {
    const clamped = Number.isFinite(minutes) ? Math.max(1, Math.round(minutes)) : 5;
    setRecordingPopover((prev) => (prev ? { ...prev, selectedMinutes: clamped } : null));
  }, []);

  const closePopover = useCallback(() => {
    if (submittingRef.current) return;
    setRecordingPopover(null);
    if (rolloverRecordingActive) {
      rolloverQueueRef.current = [];
      rolloverLogsRef.current = {};
      setRolloverRecordingActive(false);
    }
  }, [rolloverRecordingActive]);

  const runCompleteStatusTransition = useCallback(
    (issueId: number) => {
      if (settings.completeStatusId === null) return;
      const failureMessage =
        labels.timetable_timer_complete_status_failed ||
        'Time was recorded, but the completion status could not be updated.';
      void onTransitionStatus(issueId, settings.completeStatusId)
        .then((ok) => {
          if (!ok) {
            setFeedback({ kind: 'warning', message: failureMessage });
          }
        })
        .catch(() => {
          setFeedback({ kind: 'warning', message: failureMessage });
        });
    },
    [labels.timetable_timer_complete_status_failed, onTransitionStatus, settings.completeStatusId],
  );

  const discardRecording = useCallback(() => {
    if (!recordingPopover || submittingRef.current) return;
    const { mode, issueId, rolloverMode } = recordingPopover;

    if (mode === 'light_interruption_return' || mode === 'light_interruption_stop') {
      updateDailyState((prev, now) => completeLightInterruption(prev, now, { resume: false, discard: true }));
      setRecordingPopover(null);
    } else if (mode === 'complete') {
      updateDailyState((prev, now) => discardIssueTimeLog(prev, issueId, now, { stopIfActive: true }));
      setRecordingPopover(null);
    } else {
      updateDailyState((prev, now) => discardIssueTimeLog(prev, issueId, now));
      advanceBulkOrClose(issueId, Boolean(rolloverMode));
    }
  }, [advanceBulkOrClose, recordingPopover, updateDailyState]);

  const stashFailedRecording = useCallback(() => {
    if (!recordingPopover || recordingPopover.error === null || recordingPopover.submitting || submittingRef.current) {
      return;
    }
    const current = recordingPopover;
    const effectiveSpentOn = current.spentOn ?? today;
    onStashFailedRecording?.({
      issueId: current.issueId,
      issueLabel: current.issueLabel,
      hours: minutesToRedmineHours(current.selectedMinutes),
      minutes: current.selectedMinutes,
      comments: current.comments,
      activityId: settings.defaultActivityId ?? null,
      spentOn: effectiveSpentOn,
      lastError: current.error ?? '',
    });

    setFeedback({
      kind: 'notice',
      message: labels.timetable_retry_stashed || 'Saved to local retry queue.',
    });

    if (current.mode === 'light_interruption_return' || current.mode === 'light_interruption_stop') {
      const shouldResume = current.mode === 'light_interruption_return' && current.returnIssueId !== null;
      updateDailyState((prev, now) =>
        completeLightInterruption(prev, now, { resume: shouldResume, discard: true }),
      );
      setRecordingPopover(null);
    } else if (current.mode === 'complete') {
      updateDailyState((prev, now) => discardIssueTimeLog(prev, current.issueId, now, { stopIfActive: true }));
      setRecordingPopover(null);
      runCompleteStatusTransition(current.issueId);
    } else {
      updateDailyState((prev, now) => discardIssueTimeLog(prev, current.issueId, now));
      advanceBulkOrClose(current.issueId, Boolean(current.rolloverMode));
    }
  }, [
    advanceBulkOrClose,
    labels.timetable_retry_stashed,
    onStashFailedRecording,
    recordingPopover,
    runCompleteStatusTransition,
    settings.defaultActivityId,
    today,
    updateDailyState,
  ]);

  const submitWithResume = useCallback(
    async (resumeOnInterrupt: boolean) => {
      if (!recordingPopover || submittingRef.current) return;
      submittingRef.current = true;
      const current = recordingPopover;
      setRecordingPopover({ ...current, submitting: true, error: null, openSettingsOnError: false });

      const effectiveSpentOn = current.spentOn ?? today;

      if (dailyStorageKey) {
        const latest = readTimetableDailyState(dailyStorageKey, effectiveSpentOn);
        if (isDuplicateSubmission(latest, current.issueId, effectiveSpentOn)) {
          submittingRef.current = false;
          onSyncDailyFromStorage?.();
          setFeedback({
            kind: 'notice',
            message:
              labels.timetable_record_duplicate_prevented ||
              'Already recorded in another tab.',
          });
          if (current.mode === 'bulk') {
            advanceBulkOrClose(current.issueId, Boolean(current.rolloverMode));
          } else {
            setRecordingPopover(null);
          }
          return;
        }
      }

      const payload = {
        issue_id: current.issueId,
        hours: minutesToRedmineHours(current.selectedMinutes),
        ...(settings.defaultActivityId !== null ? { activity_id: settings.defaultActivityId } : {}),
        spent_on: effectiveSpentOn,
        comments: current.comments,
      };

      try {
        await createTimetableTimeEntry(dataUrl, payload);
      } catch (caught: unknown) {
        submittingRef.current = false;
        const fallback = labels.timetable_record_submit_failed || 'Failed to record work time.';
        const message = extractApiErrorMessage(caught, fallback);
        const isDefaultActivityRequired = isHttpError<{ error?: { code?: string }; message?: string }>(caught)
          && caught.payload?.error?.code === 'DEFAULT_ACTIVITY_REQUIRED';
        setRecordingPopover((prev) =>
          prev
            ? { ...prev, submitting: false, error: message, openSettingsOnError: isDefaultActivityRequired }
            : null,
        );
        return;
      }

      submittingRef.current = false;
      const loggedSeconds = current.selectedMinutes * 60;

      if (current.mode === 'light_interruption_return' || current.mode === 'light_interruption_stop') {
        updateDailyState((prev, now) =>
          completeLightInterruption(prev, now, {
            resume: resumeOnInterrupt,
            recordedSeconds: loggedSeconds,
          }),
        );
        setRecordingPopover(null);
      } else if (current.mode === 'complete') {
        updateDailyState((prev, now) =>
          recordIssueTimeLog(prev, current.issueId, loggedSeconds, now, { stopIfActive: true }),
        );
        setRecordingPopover(null);
        runCompleteStatusTransition(current.issueId);
      } else {
        updateDailyState((prev, now) =>
          recordIssueTimeLog(prev, current.issueId, loggedSeconds, now),
        );
        advanceBulkOrClose(current.issueId, Boolean(current.rolloverMode));
      }
    },
    [
      advanceBulkOrClose,
      dailyStorageKey,
      dataUrl,
      labels.timetable_record_duplicate_prevented,
      labels.timetable_record_submit_failed,
      onSyncDailyFromStorage,
      recordingPopover,
      runCompleteStatusTransition,
      settings.defaultActivityId,
      today,
      updateDailyState,
    ],
  );

  const submitRecording = useCallback(async () => {
    if (!recordingPopover) return;
    const shouldResume =
      recordingPopover.mode === 'light_interruption_return' && recordingPopover.returnIssueId !== null;
    await submitWithResume(shouldResume);
  }, [recordingPopover, submitWithResume]);

  const secondaryAction = useCallback(async () => {
    if (!recordingPopover || submittingRef.current) return;
    const { mode, issueId, rolloverMode } = recordingPopover;

    if (mode === 'light_interruption_return' || mode === 'light_interruption_stop') {
      await submitWithResume(false);
    } else if (mode === 'complete') {
      updateDailyState((prev, now) =>
        prev.timer.mode !== 'idle' && prev.timer.issueId === issueId
          ? stopActiveTimer(prev, now)
          : prev,
      );
      setRecordingPopover(null);
      runCompleteStatusTransition(issueId);
    } else {
      advanceBulkOrClose(issueId, Boolean(rolloverMode));
    }
  }, [advanceBulkOrClose, recordingPopover, runCompleteStatusTransition, submitWithResume, updateDailyState]);

  return {
    nowMs,
    elapsedSeconds,
    isOverdue,
    unrecordedIssueIds,
    feedback,
    clearFeedback,
    recordingPopover,
    rolloverRecordingActive,
    heavyInterruptSubmitting,
    startFocus,
    stopTimer,
    startLightInterrupt,
    submitHeavyInterrupt,
    returnFromHeavyInterrupt,
    extendActive,
    openLightInterruptPopover,
    openCompletePopover,
    openBulkRecordingPopover,
    startRolloverRecording,
    setPopoverComments,
    setPopoverMinutes,
    closePopover,
    discardRecording,
    stashFailedRecording,
    secondaryAction,
    submitRecording,
  };
}
