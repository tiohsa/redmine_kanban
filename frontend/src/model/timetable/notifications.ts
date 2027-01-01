import { formatMinutesAsTime } from './layout';
import type { TimetableDailyState } from './types';

export const SLOT_NOTIFICATION_GRACE_MINUTES = 5;

export type SlotNotificationKind = 'start' | 'end';

export type DueSlotNotification = {
  key: string;
  tag: string;
  issueId: number;
  kind: SlotNotificationKind;
  triggerMinutes: number;
};

export type CollectDueSlotNotificationsInput = {
  dailyState: TimetableDailyState;
  today: string;
  previousCheckMs: number;
  nowMs: number;
  closedIssueIds: ReadonlySet<number>;
  notifiedKeys: ReadonlySet<string>;
  graceMinutes?: number;
};

export function formatLocalDate(nowMs: number): string {
  const date = new Date(nowMs);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getLocalMinutesOfDay(nowMs: number): number {
  const date = new Date(nowMs);
  return date.getHours() * 60 + date.getMinutes();
}

export function buildSlotNotificationKey(
  date: string,
  issueId: number,
  kind: SlotNotificationKind,
  triggerMinutes: number,
): string {
  return `rk-timetable:${date}:${issueId}:${kind}:${triggerMinutes}`;
}

export function hasOpenTodaySlots(
  dailyState: TimetableDailyState,
  today: string,
  closedIssueIds: ReadonlySet<number>,
): boolean {
  if (dailyState.date !== today) return false;
  return Object.values(dailyState.slots).some((slot) => !closedIssueIds.has(slot.issueId));
}

export function collectDueSlotNotifications({
  dailyState,
  today,
  previousCheckMs,
  nowMs,
  closedIssueIds,
  notifiedKeys,
  graceMinutes = SLOT_NOTIFICATION_GRACE_MINUTES,
}: CollectDueSlotNotificationsInput): DueSlotNotification[] {
  if (dailyState.date !== today) return [];
  if (nowMs <= previousCheckMs) return [];

  const currentMinute = getLocalMinutesOfDay(nowMs);
  const effectivePrevMinute = formatLocalDate(previousCheckMs) === today
    ? getLocalMinutesOfDay(previousCheckMs)
    : -1;
  if (currentMinute <= effectivePrevMinute) return [];

  const due: DueSlotNotification[] = [];
  for (const slot of Object.values(dailyState.slots)) {
    if (closedIssueIds.has(slot.issueId)) continue;

    const boundaries: Array<{ kind: SlotNotificationKind; triggerMinutes: number }> = [
      { kind: 'start', triggerMinutes: slot.startMinutes },
      { kind: 'end', triggerMinutes: slot.startMinutes + slot.durationMinutes },
    ];
    for (const boundary of boundaries) {
      if (boundary.triggerMinutes <= effectivePrevMinute) continue;
      if (boundary.triggerMinutes > currentMinute) continue;
      if (currentMinute - boundary.triggerMinutes > graceMinutes) continue;

      const key = buildSlotNotificationKey(dailyState.date, slot.issueId, boundary.kind, boundary.triggerMinutes);
      if (notifiedKeys.has(key)) continue;

      due.push({
        key,
        tag: key,
        issueId: slot.issueId,
        kind: boundary.kind,
        triggerMinutes: boundary.triggerMinutes,
      });
    }
  }

  return due.sort((left, right) => {
    if (left.triggerMinutes !== right.triggerMinutes) return left.triggerMinutes - right.triggerMinutes;
    if (left.issueId !== right.issueId) return left.issueId - right.issueId;
    return left.kind === right.kind ? 0 : (left.kind === 'start' ? -1 : 1);
  });
}

export function formatSlotNotificationContent(
  event: Pick<DueSlotNotification, 'kind' | 'triggerMinutes'>,
  issueLabel: string,
  labels: Record<string, string>,
): { title: string; body: string } {
  const timeText = formatMinutesAsTime(event.triggerMinutes);
  const template = event.kind === 'start'
    ? (labels.timetable_notify_slot_start || 'Start time (%{time})')
    : (labels.timetable_notify_slot_end || 'End time (%{time})');
  return {
    title: template.replace('%{time}', timeText),
    body: issueLabel,
  };
}
