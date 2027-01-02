import { createEmptyTimetableDailyState } from './defaults';
import { applySlotsByDate, extractSlotsByDate } from './domain';
import { getUnrecordedIssueIds, stopActiveTimer } from './timer';
import type { TimetableDailyState, TimetableSlot } from './types';

export type RolloverSummaryItem = {
  issueId: number;
  unrecordedSeconds: number;
};

export type RolloverSummary = {
  date: string;
  hasActiveTimer: boolean;
  activeTimerIssueId: number | null;
  activeTimerStartedAt: number | null;
  items: RolloverSummaryItem[];
};

export function pauseRolloverTimer(
  state: TimetableDailyState,
  now: number,
): TimetableDailyState {
  if (state.timer.mode === 'idle' || state.timer.issueId === null) {
    return state;
  }
  return stopActiveTimer(state, now);
}

export function resetStateForToday(
  today: string,
  now: number,
  previousState?: TimetableDailyState,
  closedIssueIds?: ReadonlySet<number>,
): TimetableDailyState {
  const empty = createEmptyTimetableDailyState(today, now);
  if (!previousState) return empty;

  const previousByDate = extractSlotsByDate(previousState);
  const retained: Record<string, Record<string, TimetableSlot>> = {};
  let latestPastDate: string | null = null;
  let latestPastOpenSlots: Record<string, TimetableSlot> | null = null;

  for (const [date, bucket] of Object.entries(previousByDate)) {
    if (date < today) {
      const openSlots: Record<string, TimetableSlot> = {};
      for (const [key, slot] of Object.entries(bucket)) {
        if (!closedIssueIds?.has(slot.issueId)) {
          openSlots[key] = slot;
        }
      }
      if (Object.keys(openSlots).length > 0 && (latestPastDate === null || date > latestPastDate)) {
        latestPastDate = date;
        latestPastOpenSlots = openSlots;
      }
      continue;
    }
    if (Object.keys(bucket).length > 0) {
      retained[date] = { ...bucket };
    }
  }

  if (latestPastDate !== null && latestPastOpenSlots !== null) {
    retained[latestPastDate] = latestPastOpenSlots;
  }

  return applySlotsByDate(empty, retained, now);
}

export function pruneClosedYesterdaySlots(
  state: TimetableDailyState,
  today: string,
  closedIssueIds: ReadonlySet<number> | undefined,
  now: number,
): TimetableDailyState {
  if (!closedIssueIds || closedIssueIds.size === 0 || state.date !== today) {
    return state;
  }
  const byDate = extractSlotsByDate(state);
  let changed = false;
  const nextByDate: Record<string, Record<string, TimetableSlot>> = {};

  for (const [date, bucket] of Object.entries(byDate)) {
    if (date >= today) {
      nextByDate[date] = bucket;
      continue;
    }
    const openSlots: Record<string, TimetableSlot> = {};
    let bucketChanged = false;
    for (const [key, slot] of Object.entries(bucket)) {
      if (closedIssueIds.has(slot.issueId)) {
        bucketChanged = true;
        changed = true;
      } else {
        openSlots[key] = slot;
      }
    }
    if (bucketChanged) {
      if (Object.keys(openSlots).length > 0) {
        nextByDate[date] = openSlots;
      }
    } else {
      nextByDate[date] = bucket;
    }
  }

  if (!changed) {
    return state;
  }
  return applySlotsByDate(state, nextByDate, now);
}

export function buildRolloverSummary(
  state: TimetableDailyState,
  now: number,
): RolloverSummary {
  const hasActiveTimer = state.timer.mode !== 'idle' && state.timer.issueId !== null;
  const activeTimerIssueId = hasActiveTimer ? state.timer.issueId : null;
  const activeTimerStartedAt = hasActiveTimer ? state.timer.startedAt : null;
  const paused = pauseRolloverTimer(state, now);
  const items = getUnrecordedIssueIds(paused).map((issueId) => ({
    issueId,
    unrecordedSeconds: paused.dailyLogs[String(issueId)]?.unrecordedSeconds ?? 0,
  }));

  return {
    date: state.date,
    hasActiveTimer,
    activeTimerIssueId,
    activeTimerStartedAt,
    items,
  };
}

export function isDuplicateSubmission(
  latestState: TimetableDailyState,
  expectedIssueId: number,
  expectedDate: string,
): boolean {
  if (latestState.date !== expectedDate) {
    return true;
  }
  const unrecorded = latestState.dailyLogs[String(expectedIssueId)]?.unrecordedSeconds ?? 0;
  const activeOnIssue = latestState.timer.mode !== 'idle' && latestState.timer.issueId === expectedIssueId;
  return unrecorded <= 0 && !activeOnIssue;
}

export function formatRolloverStartTime(startedAtMs: number): string {
  const date = new Date(startedAtMs);
  if (Number.isNaN(date.getTime())) {
    return '--/-- --:--';
  }
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
