import { useCallback, useRef, useSyncExternalStore } from 'react';
import { showBrowserNotification } from '../../infrastructure/runtime/browserNotification';
import { subscribeSecondClock } from '../../infrastructure/runtime/clock';
import { subscribeVisibilityReturn } from '../../infrastructure/runtime/visibility';
import {
  collectDueSlotNotifications,
  formatSlotNotificationContent,
  hasOpenTodaySlots,
} from '../../model/timetable/notifications';
import type { TimetableDailyState } from '../../model/timetable/types';

type UseTimetableSlotNotificationsOptions = {
  dailyState: TimetableDailyState;
  today: string;
  closedIssueIds: ReadonlySet<number>;
  labels: Record<string, string>;
  resolveIssueLabel: (issueId: number) => string;
};

const getConstantSnapshot = () => 0;

export function useTimetableSlotNotifications({
  dailyState,
  today,
  closedIssueIds,
  labels,
  resolveIssueLabel,
}: UseTimetableSlotNotificationsOptions): void {
  const notifiedKeysRef = useRef<Set<string>>(new Set());
  const lastCheckMsRef = useRef<number | null>(null);
  const active = hasOpenTodaySlots(dailyState, today, closedIssueIds);

  const subscribe = useCallback(() => {
    if (!active) {
      lastCheckMsRef.current = null;
      return () => {};
    }

    if (lastCheckMsRef.current === null) {
      lastCheckMsRef.current = Date.now();
    }

    const evaluate = () => {
      const nowMs = Date.now();
      const previousCheckMs = lastCheckMsRef.current ?? nowMs;
      if (nowMs <= previousCheckMs) return;

      const due = collectDueSlotNotifications({
        dailyState,
        today,
        previousCheckMs,
        nowMs,
        closedIssueIds,
        notifiedKeys: notifiedKeysRef.current,
      });
      lastCheckMsRef.current = nowMs;

      for (const event of due) {
        const issueLabel = resolveIssueLabel(event.issueId) || `#${event.issueId}`;
        const content = formatSlotNotificationContent(event, issueLabel, labels);
        if (showBrowserNotification(content.title, { body: content.body, tag: event.tag })) {
          notifiedKeysRef.current.add(event.key);
        }
      }
    };

    const unsubscribeClock = subscribeSecondClock(evaluate);
    const unsubscribeVisibility = subscribeVisibilityReturn(evaluate);
    return () => {
      unsubscribeClock();
      unsubscribeVisibility();
    };
  }, [active, closedIssueIds, dailyState, labels, resolveIssueLabel, today]);

  useSyncExternalStore(subscribe, getConstantSnapshot, getConstantSnapshot);
}
