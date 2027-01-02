import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { requestBrowserNotificationPermission } from '../../infrastructure/runtime/browserNotification';
import { subscribeVisibilityReturn } from '../../infrastructure/runtime/visibility';
import { useDeferredCommit } from '../runtime/useDeferredCommit';
import {
  readRawTimetableStorage,
  readTimetableDailyState,
  subscribeTimetableStorageKey,
  timetableDailyStorageKey,
  writeTimetableDailyState,
} from '../../infrastructure/storage/timetableStorage';
import { DEFAULT_SLOT_DURATION_MINUTES, DEFAULT_TIMELINE_SNAP_MINUTES } from '../../model/timetable/defaults';
import {
  DEFAULT_TIMELINE_RANGE,
  addSlotOnDate as addSlotOnDateModel,
  clearUnclosedSlots,
  moveSlotByIdOnDate as moveSlotByIdOnDateModel,
  needsRolloverConfirmation,
  parseTimetableDailyState,
  placeOrMoveSlot,
  placeOrMoveSlotOnDate,
  prependExtraIssueId,
  removeDeletedIssues,
  removeSlot,
  removeSlotByIdOnDate as removeSlotByIdOnDateModel,
  removeSlotOnDate,
  resizeSlot,
  resizeSlotByIdOnDate as resizeSlotByIdOnDateModel,
  resizeSlotOnDate,
  resolveDefaultSlotDurationMinutes,
  rolloverYesterdayOpenSlotsToToday,
  shouldAcceptIncomingState,
} from '../../model/timetable/domain';
import { pruneClosedYesterdaySlots, resetStateForToday } from '../../model/timetable/rollover';
import type { TimelineRange, TimetableDailyState } from '../../model/timetable/types';

type UseTimetableDailyStateOptions = {
  dataUrl: string;
  userId: number;
  today: string;
  snapMinutes?: number;
  defaultSlotDurationMinutes?: number;
  timelineRange?: TimelineRange;
  closedIssueIds?: ReadonlySet<number>;
};

type DailyStateSlot = {
  state: TimetableDailyState;
  pendingPersist: TimetableDailyState | null;
};

function resolveLoadedDailyState(
  storageKey: string,
  today: string,
  closedIssueIds?: ReadonlySet<number>,
): { state: TimetableDailyState; needsPersist: boolean } {
  const loaded = readTimetableDailyState(storageKey, today);
  if (loaded.date !== today && !needsRolloverConfirmation(loaded, today)) {
    return {
      state: resetStateForToday(today, Math.max(Date.now(), loaded.updatedAt + 1), loaded, closedIssueIds),
      needsPersist: true,
    };
  }
  return { state: loaded, needsPersist: false };
}

export function useTimetableDailyState({
  dataUrl,
  userId,
  today,
  snapMinutes = DEFAULT_TIMELINE_SNAP_MINUTES,
  defaultSlotDurationMinutes = DEFAULT_SLOT_DURATION_MINUTES,
  timelineRange = DEFAULT_TIMELINE_RANGE,
  closedIssueIds,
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
  const [slot, setSlot] = useState<DailyStateSlot>(() => {
    const resolved = resolveLoadedDailyState(storageKey, today, closedIssueIds);
    return {
      state: resolved.state,
      pendingPersist: resolved.needsPersist ? resolved.state : null,
    };
  });
  const state = slot.state;
  const stateRef = useRef<TimetableDailyState>(state);

  if (lastSyncSignature !== syncSignature) {
    const resolved = resolveLoadedDailyState(storageKey, today, closedIssueIds);
    stateRef.current = resolved.state;
    setLastSyncSignature(syncSignature);
    setLastExternalRaw(externalRaw);
    setSlot({
      state: resolved.state,
      pendingPersist: resolved.needsPersist ? resolved.state : null,
    });
  } else if (externalRaw !== lastExternalRaw) {
    setLastExternalRaw(externalRaw);
    if (externalRaw !== null) {
      const incoming = parseTimetableDailyState(externalRaw, today);
      if (shouldAcceptIncomingState(state.updatedAt, incoming.updatedAt)) {
        if (incoming.date !== today && !needsRolloverConfirmation(incoming, today)) {
          const reset = resetStateForToday(today, Math.max(Date.now(), incoming.updatedAt + 1), incoming, closedIssueIds);
          stateRef.current = reset;
          setSlot({ state: reset, pendingPersist: reset });
        } else {
          stateRef.current = incoming;
          setSlot({ state: incoming, pendingPersist: null });
        }
      }
    }
  } else if (closedIssueIds && closedIssueIds.size > 0) {
    const pruned = pruneClosedYesterdaySlots(
      state,
      today,
      closedIssueIds,
      Math.max(Date.now(), state.updatedAt + 1),
    );
    if (pruned !== state) {
      stateRef.current = pruned;
      setSlot({ state: pruned, pendingPersist: pruned });
    }
  }

  const persistPendingReset = useCallback(
    (target: TimetableDailyState) => {
      const serialized = JSON.stringify(target);
      if (readRawTimetableStorage(storageKey) === serialized) {
        setLastExternalRaw(serialized);
      } else if (writeTimetableDailyState(storageKey, target)) {
        setLastExternalRaw(serialized);
      }
      setSlot((prev) => (prev.pendingPersist === target ? { ...prev, pendingPersist: null } : prev));
    },
    [storageKey],
  );

  useDeferredCommit(slot.pendingPersist, persistPendingReset);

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
      setSlot({ state: next, pendingPersist: null });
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
      setSlot({ state: incoming, pendingPersist: null });
      return incoming;
    }
    return current;
  }, [storageKey, today]);

  const discardRolloverAndStartToday = useCallback(() => {
    updateState((current, now) => {
      const reset = resetStateForToday(today, Math.max(now, current.updatedAt + 1), current, closedIssueIds);
      return reset;
    });
  }, [closedIssueIds, today, updateState]);

  const finishRolloverAndStartToday = useCallback(() => {
    updateState((current, now) => {
      const reset = resetStateForToday(today, Math.max(now, current.updatedAt + 1), current, closedIssueIds);
      return reset;
    });
  }, [closedIssueIds, today, updateState]);

  const placeOrMove = useCallback(
    (issueId: number, startMinutes: number, durationMinutes?: number) => {
      requestBrowserNotificationPermission();
      const resolvedDuration = durationMinutes ?? resolveDefaultSlotDurationMinutes(defaultSlotDurationMinutes);
      updateState((current, now) => placeOrMoveSlot(current, issueId, startMinutes, resolvedDuration, now, snapMinutes, timelineRange));
    },
    [defaultSlotDurationMinutes, snapMinutes, timelineRange, updateState],
  );

  const placeOrMoveOnDate = useCallback(
    (date: string, issueId: number, startMinutes: number, durationMinutes?: number) => {
      requestBrowserNotificationPermission();
      const resolvedDuration = durationMinutes ?? resolveDefaultSlotDurationMinutes(defaultSlotDurationMinutes);
      updateState((current, now) => placeOrMoveSlotOnDate(current, date, issueId, startMinutes, resolvedDuration, now, snapMinutes, timelineRange));
    },
    [defaultSlotDurationMinutes, snapMinutes, timelineRange, updateState],
  );

  const resize = useCallback(
    (issueId: number, nextDurationMinutes: number) => {
      updateState((current, now) => resizeSlot(current, issueId, nextDurationMinutes, now, snapMinutes, timelineRange));
    },
    [snapMinutes, timelineRange, updateState],
  );

  const resizeOnDate = useCallback(
    (date: string, issueId: number, nextDurationMinutes: number) => {
      updateState((current, now) => resizeSlotOnDate(current, date, issueId, nextDurationMinutes, now, snapMinutes, timelineRange));
    },
    [snapMinutes, timelineRange, updateState],
  );

  const remove = useCallback(
    (issueId: number) => {
      updateState((current, now) => removeSlot(current, issueId, now));
    },
    [updateState],
  );

  const removeOnDate = useCallback(
    (date: string, issueId: number) => {
      updateState((current, now) => removeSlotOnDate(current, date, issueId, now));
    },
    [updateState],
  );

  const addSlotOnDate = useCallback(
    (date: string, issueId: number, startMinutes: number, durationMinutes?: number) => {
      requestBrowserNotificationPermission();
      const resolvedDuration = durationMinutes ?? resolveDefaultSlotDurationMinutes(defaultSlotDurationMinutes);
      updateState((current, now) => addSlotOnDateModel(current, date, issueId, startMinutes, resolvedDuration, now, snapMinutes, timelineRange));
    },
    [defaultSlotDurationMinutes, snapMinutes, timelineRange, updateState],
  );

  const moveSlotByIdOnDate = useCallback(
    (sourceDate: string, slotId: string, targetDate: string, startMinutes: number) => {
      requestBrowserNotificationPermission();
      updateState((current, now) => moveSlotByIdOnDateModel(current, sourceDate, slotId, targetDate, startMinutes, now, snapMinutes, timelineRange));
    },
    [snapMinutes, timelineRange, updateState],
  );

  const resizeSlotByIdOnDate = useCallback(
    (date: string, slotId: string, nextDurationMinutes: number) => {
      updateState((current, now) => resizeSlotByIdOnDateModel(current, date, slotId, nextDurationMinutes, now, snapMinutes, timelineRange));
    },
    [snapMinutes, timelineRange, updateState],
  );

  const removeSlotByIdOnDate = useCallback(
    (date: string, slotId: string) => {
      updateState((current, now) => removeSlotByIdOnDateModel(current, date, slotId, now));
    },
    [updateState],
  );

  const removeDeleted = useCallback(
    (issueIds: readonly number[]) => {
      updateState((current, now) => removeDeletedIssues(current, issueIds, now));
    },
    [updateState],
  );

  const clearUnclosed = useCallback(
    (closedIssueIds: ReadonlySet<number>) => {
      updateState((current, now) => clearUnclosedSlots(current, closedIssueIds, now));
    },
    [updateState],
  );

  const prependExtraIssue = useCallback(
    (issueId: number) => {
      updateState((current, now) => prependExtraIssueId(current, issueId, now));
    },
    [updateState],
  );

  const rolloverYesterdayToToday = useCallback(
    (targetClosedIssueIds?: ReadonlySet<number>) => {
      updateState((current, now) => rolloverYesterdayOpenSlotsToToday(
        current,
        today,
        targetClosedIssueIds ?? closedIssueIds,
        now,
      ));
    },
    [closedIssueIds, today, updateState],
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
    placeOrMoveOnDate,
    addSlotOnDate,
    moveSlotByIdOnDate,
    resize,
    resizeOnDate,
    resizeSlotByIdOnDate,
    remove,
    removeOnDate,
    removeSlotByIdOnDate,
    removeDeletedIssues: removeDeleted,
    clearUnclosed,
    rolloverYesterdayToToday,
    prependExtraIssue,
  };
}
