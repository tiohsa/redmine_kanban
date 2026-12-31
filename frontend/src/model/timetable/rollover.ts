import { createEmptyTimetableDailyState } from './defaults';
import { getUnrecordedIssueIds, stopActiveTimer } from './timer';
import type { TimetableDailyState } from './types';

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

export function resetStateForToday(today: string, now: number): TimetableDailyState {
  return createEmptyTimetableDailyState(today, now);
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
