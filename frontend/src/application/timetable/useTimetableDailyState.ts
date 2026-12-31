import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { subscribeVisibilityReturn } from '../../infrastructure/runtime/visibility';
import {
  readRawTimetableStorage,
  readTimetableDailyState,
  subscribeTimetableStorageKey,
  timetableDailyStorageKey,
  writeTimetableDailyState,
} from '../../infrastructure/storage/timetableStorage';
import { DEFAULT_SLOT_DURATION_MINUTES } from '../../model/timetable/defaults';
import {
  addExtraIssueId,
  clearUnclosedSlots,
  needsRolloverConfirmation,
  parseTimetableDailyState,
  placeOrMoveSlot,
  prependExtraIssueId,
  removeSlot,
  resizeSlot,
  shouldAcceptIncomingState,
} from '../../model/timetable/domain';
import { resetStateForToday } from '../../model/timetable/rollover';
import type { TimetableDailyState } from '../../model/timetable/types';

type UseTimetableDailyStateOptions = {
  dataUrl: string;
  userId: number;
  today: string;
};

function loadOrAutoReset(storageKey: string, today: string): TimetableDailyState {
  const loaded = readTimetableDailyState(storageKey, today);
  if (loaded.date !== today && !needsRolloverConfirmation(loaded, today)) {
    const reset = resetStateForToday(today, Math.max(Date.now(), loaded.updatedAt + 1));
    writeTimetableDailyState(storageKey, reset);
    return reset;
  }
  return loaded;
}

export function useTimetableDailyState({
  dataUrl,
  userId,
  today,
}: UseTimetableDailyStateOptions) {
  const storageKey = useMemo(() => timetableDailyStorageKey(dataUrl, userId), [dataUrl, userId]);
  const syncSignature = `${storageKey}:${today}`;

  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      const unsubscribeStorage = subscribeTimetableStorageKey(storageKey, onStoreChange);
      const unsubscribeVisibility = subscribeVisibilityReturn(onStoreChange);
      return () => {
        unsubscribeStorage();
        unsubscribeVisibility();
      };
    },
    [storageKey],
  );
  const getSnapshot = useCallback(() => readRawTimetableStorage(storageKey), [storageKey]);
  const externalRaw = useSyncExternalStore(subscribe, getSnapshot, () => null);

  const [lastSyncSignature, setLastSyncSignature] = useState(syncSignature);
  const [lastExternalRaw, setLastExternalRaw] = useState(externalRaw);
  const [state, setState] = useState<TimetableDailyState>(() => loadOrAutoReset(storageKey, today));
  const stateRef = useRef<TimetableDailyState>(state);

  if (lastSyncSignature !== syncSignature) {
    const next = loadOrAutoReset(storageKey, today);
    stateRef.current = next;
    setLastSyncSignature(syncSignature);
    setLastExternalRaw(externalRaw);
    setState(next);
  } else if (externalRaw !== lastExternalRaw) {
    setLastExternalRaw(externalRaw);
    if (externalRaw !== null) {
      const incoming = parseTimetableDailyState(externalRaw, today);
      if (shouldAcceptIncomingState(state.updatedAt, incoming.updatedAt)) {
        if (incoming.date !== today && !needsRolloverConfirmation(incoming, today)) {
          const reset = resetStateForToday(today, Math.max(Date.now(), incoming.updatedAt + 1));
          stateRef.current = reset;
          writeTimetableDailyState(storageKey, reset);
          setLastExternalRaw(JSON.stringify(reset));
          setState(reset);
        } else {
          stateRef.current = incoming;
          setState(incoming);
        }
      }
    }
  }

  const updateState = useCallback(
    (updater: (current: TimetableDailyState, now: number) => TimetableDailyState): TimetableDailyState => {
      const current = stateRef.current;
      const now = Math.max(Date.now(), current.updatedAt + 1);
      const next = updater(current, now);
      if (next === current) return current;
      stateRef.current = next;
      if (writeTimetableDailyState(storageKey, next)) {
        setLastExternalRaw(JSON.stringify(next));
      }
      setState(next);
      return next;
    },
    [storageKey],
  );

  const syncFromStorage = useCallback((): TimetableDailyState => {
    const current = stateRef.current;
    const raw = readRawTimetableStorage(storageKey);
    if (raw === null) return current;
    const incoming = parseTimetableDailyState(raw, today);
    if (shouldAcceptIncomingState(current.updatedAt, incoming.updatedAt)) {
      stateRef.current = incoming;
      setLastExternalRaw(raw);
      setState(incoming);
      return incoming;
    }
    return current;
  }, [storageKey, today]);

  const discardRolloverAndStartToday = useCallback(() => {
    updateState((current, now) => {
      const reset = resetStateForToday(today, Math.max(now, current.updatedAt + 1));
      return reset;
    });
  }, [today, updateState]);

  const finishRolloverAndStartToday = useCallback(() => {
    updateState((current, now) => {
      const reset = resetStateForToday(today, Math.max(now, current.updatedAt + 1));
      return reset;
    });
  }, [today, updateState]);

  const placeOrMove = useCallback(
    (issueId: number, startMinutes: number, durationMinutes: number = DEFAULT_SLOT_DURATION_MINUTES) => {
      updateState((current, now) => placeOrMoveSlot(current, issueId, startMinutes, durationMinutes, now));
    },
    [updateState],
  );

  const resize = useCallback(
    (issueId: number, nextDurationMinutes: number) => {
      updateState((current, now) => resizeSlot(current, issueId, nextDurationMinutes, now));
    },
    [updateState],
  );

  const remove = useCallback(
    (issueId: number) => {
      updateState((current, now) => removeSlot(current, issueId, now));
    },
    [updateState],
  );

  const clearUnclosed = useCallback(
    (closedIssueIds: ReadonlySet<number>) => {
      updateState((current, now) => clearUnclosedSlots(current, closedIssueIds, now));
    },
    [updateState],
  );

  const addExtraIssue = useCallback(
    (issueId: number) => {
      updateState((current, now) => addExtraIssueId(current, issueId, now));
    },
    [updateState],
  );

  const prependExtraIssue = useCallback(
    (issueId: number) => {
      updateState((current, now) => prependExtraIssueId(current, issueId, now));
    },
    [updateState],
  );

  const rolloverPending = state.date !== today && needsRolloverConfirmation(state, today);

  return {
    storageKey,
    state,
    rolloverPending,
    syncFromStorage,
    discardRolloverAndStartToday,
    finishRolloverAndStartToday,
    updateState,
    placeOrMove,
    resize,
    remove,
    clearUnclosed,
    addExtraIssue,
    prependExtraIssue,
  };
}
