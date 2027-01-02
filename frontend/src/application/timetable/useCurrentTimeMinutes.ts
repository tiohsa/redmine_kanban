import { useSyncExternalStore } from 'react';
import { subscribeMinuteClock } from '../../infrastructure/runtime/clock';
import { subscribeVisibilityReturn } from '../../infrastructure/runtime/visibility';
import { getLocalMinutesOfDay } from '../../model/timetable/notifications';

function subscribe(listener: () => void): () => void {
  const unsubscribeClock = subscribeMinuteClock(listener);
  const unsubscribeVisibility = subscribeVisibilityReturn(listener);
  return () => {
    unsubscribeClock();
    unsubscribeVisibility();
  };
}

function getSnapshot(): number {
  return getLocalMinutesOfDay(Date.now());
}

export function useCurrentTimeMinutes(): number {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
