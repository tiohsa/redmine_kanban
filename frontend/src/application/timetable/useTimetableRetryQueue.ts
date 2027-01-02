import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { isHttpError } from '../../infrastructure/api/http';
import { createTimetableTimeEntry } from '../../infrastructure/api/timetableApi';
import {
  readRawTimetableStorage,
  readTimetableRetryQueue,
  subscribeTimetableStorageKey,
  timetableRetryQueueStorageKey,
  writeTimetableRetryQueue,
} from '../../infrastructure/storage/timetableStorage';
import { shouldAcceptIncomingState } from '../../model/timetable/domain';
import {
  enqueueRetryEntry,
  hasRetryEntry,
  parseRetryQueue,
  removeRetryEntry,
  updateRetryEntryError,
  type RetryQueueEntry,
  type TimetableRetryQueueState,
} from '../../model/timetable/retryQueue';
import type { TimetableFeedback } from './useTimetableFocusTimer';

type UseTimetableRetryQueueOptions = {
  dataUrl: string;
  userId: number;
  labels: Record<string, string>;
};

function createEntryId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `retry_${Date.now()}_${Math.random().toString(36).slice(2)}`;
}

function extractRetryError(caught: unknown, fallback: string): string {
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

export function useTimetableRetryQueue({
  dataUrl,
  userId,
  labels,
}: UseTimetableRetryQueueOptions) {
  const storageKey = useMemo(() => timetableRetryQueueStorageKey(dataUrl, userId), [dataUrl, userId]);
  const subscribe = useCallback(
    (onStoreChange: () => void) => subscribeTimetableStorageKey(storageKey, onStoreChange),
    [storageKey],
  );
  const getSnapshot = useCallback(() => readRawTimetableStorage(storageKey), [storageKey]);
  const externalRaw = useSyncExternalStore(subscribe, getSnapshot, () => null);

  const [lastStorageKey, setLastStorageKey] = useState(storageKey);
  const [lastExternalRaw, setLastExternalRaw] = useState(externalRaw);
  const [state, setState] = useState<TimetableRetryQueueState>(() => readTimetableRetryQueue(storageKey));
  const [sending, setSending] = useState(false);
  const [sendingEntryId, setSendingEntryId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<TimetableFeedback | null>(null);
  const sendingRef = useRef(false);

  if (lastStorageKey !== storageKey) {
    setLastStorageKey(storageKey);
    setLastExternalRaw(externalRaw);
    setState(readTimetableRetryQueue(storageKey));
  } else if (externalRaw !== lastExternalRaw) {
    setLastExternalRaw(externalRaw);
    if (externalRaw !== null) {
      const incoming = parseRetryQueue(externalRaw);
      if (shouldAcceptIncomingState(state.updatedAt, incoming.updatedAt)) {
        setState(incoming);
      }
    }
  }

  const commit = useCallback(
    (next: TimetableRetryQueueState) => {
      if (writeTimetableRetryQueue(storageKey, next)) {
        setLastExternalRaw(JSON.stringify(next));
      }
      setState(next);
    },
    [storageKey],
  );

  const clearFeedback = useCallback(() => {
    setFeedback(null);
  }, []);

  const enqueue = useCallback(
    (input: Omit<RetryQueueEntry, 'id' | 'createdAt'>): RetryQueueEntry => {
      const latest = readTimetableRetryQueue(storageKey);
      const now = Math.max(Date.now(), latest.updatedAt + 1);
      const entry: RetryQueueEntry = {
        ...input,
        id: createEntryId(),
        createdAt: now,
      };
      commit(enqueueRetryEntry(latest, entry, now));
      return entry;
    },
    [commit, storageKey],
  );

  const removeEntry = useCallback(
    (id: string) => {
      if (sendingRef.current) return;
      const latest = readTimetableRetryQueue(storageKey);
      const now = Math.max(Date.now(), latest.updatedAt + 1);
      const next = removeRetryEntry(latest, id, now);
      if (next !== latest) {
        commit(next);
      }
    },
    [commit, storageKey],
  );

  const retryOneInternal = useCallback(
    async (id: string): Promise<'sent' | 'failed' | 'skipped'> => {
      const latest = readTimetableRetryQueue(storageKey);
      if (!hasRetryEntry(latest, id)) {
        if (shouldAcceptIncomingState(state.updatedAt, latest.updatedAt)) {
          setLastExternalRaw(readRawTimetableStorage(storageKey));
          setState(latest);
        }
        return 'skipped';
      }

      const entry = latest.entries.find((item) => item.id === id);
      if (!entry) return 'skipped';

      setSendingEntryId(id);
      const payload = {
        issue_id: entry.issueId,
        hours: entry.hours,
        ...(entry.activityId !== null ? { activity_id: entry.activityId } : {}),
        spent_on: entry.spentOn,
        comments: entry.comments,
      };

      try {
        await createTimetableTimeEntry(dataUrl, payload);
        const after = readTimetableRetryQueue(storageKey);
        const now = Math.max(Date.now(), after.updatedAt + 1);
        commit(removeRetryEntry(after, id, now));
        return 'sent';
      } catch (caught: unknown) {
        const fallback = labels.timetable_retry_send_failed || 'Failed to resend work time.';
        const message = extractRetryError(caught, fallback);
        const after = readTimetableRetryQueue(storageKey);
        const now = Math.max(Date.now(), after.updatedAt + 1);
        commit(updateRetryEntryError(after, id, message, now));
        return 'failed';
      }
    },
    [commit, dataUrl, labels.timetable_retry_send_failed, state.updatedAt, storageKey],
  );

  const retryOne = useCallback(
    async (id: string): Promise<'sent' | 'failed' | 'skipped'> => {
      if (sendingRef.current) return 'skipped';
      sendingRef.current = true;
      setSending(true);
      setFeedback(null);
      try {
        const outcome = await retryOneInternal(id);
        if (outcome === 'skipped') {
          setFeedback({
            kind: 'notice',
            message: labels.timetable_retry_already_processed || 'Already processed in another tab.',
          });
        } else if (outcome === 'failed') {
          setFeedback({
            kind: 'warning',
            message: labels.timetable_retry_send_failed || 'Failed to resend work time.',
          });
        }
        return outcome;
      } finally {
        sendingRef.current = false;
        setSending(false);
        setSendingEntryId(null);
      }
    },
    [labels.timetable_retry_already_processed, labels.timetable_retry_send_failed, retryOneInternal],
  );

  const retryAll = useCallback(async (): Promise<{ sent: number; failed: number; skipped: number }> => {
    if (sendingRef.current) return { sent: 0, failed: 0, skipped: 0 };
    sendingRef.current = true;
    setSending(true);
    setFeedback(null);

    let sent = 0;
    let failed = 0;
    let skipped = 0;

    try {
      const ids = readTimetableRetryQueue(storageKey).entries.map((entry) => entry.id);
      for (const id of ids) {
        const outcome = await retryOneInternal(id);
        if (outcome === 'sent') sent += 1;
        else if (outcome === 'failed') failed += 1;
        else skipped += 1;
      }
      if (failed > 0) {
        const template = labels.timetable_retry_partial_failure || 'Sent %{sent}, failed %{failed}.';
        setFeedback({
          kind: 'warning',
          message: template.replace('%{sent}', String(sent)).replace('%{failed}', String(failed)),
        });
      }
      return { sent, failed, skipped };
    } finally {
      sendingRef.current = false;
      setSending(false);
      setSendingEntryId(null);
    }
  }, [labels.timetable_retry_partial_failure, retryOneInternal, storageKey]);

  return {
    storageKey,
    entries: state.entries,
    sending,
    sendingEntryId,
    feedback,
    clearFeedback,
    enqueue,
    removeEntry,
    retryOne,
    retryAll,
  };
}
