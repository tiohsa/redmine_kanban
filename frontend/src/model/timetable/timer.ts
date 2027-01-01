import { TIMELINE_SNAP_MINUTES } from './defaults';
import { DEFAULT_TIMELINE_RANGE } from './domain';
import type {
  TimelineRange,
  TimetableDailyLog,
  TimetableDailyState,
  TimetableTimerState,
} from './types';

const IDLE_TIMER: TimetableTimerState = {
  mode: 'idle',
  issueId: null,
  returnIssueId: null,
  startedAt: null,
};

const EMPTY_LOG: TimetableDailyLog = {
  unrecordedSeconds: 0,
  recordedSeconds: 0,
  extensionCount: 0,
};

function readLog(logs: Record<string, TimetableDailyLog>, issueId: number): TimetableDailyLog {
  return logs[String(issueId)] ?? EMPTY_LOG;
}

function accumulateActiveElapsed(
  state: TimetableDailyState,
  now: number,
): Record<string, TimetableDailyLog> {
  if (state.timer.mode === 'idle' || state.timer.issueId === null) {
    return state.dailyLogs;
  }
  const elapsed = getElapsedSeconds(state.timer, now);
  if (elapsed <= 0) {
    return state.dailyLogs;
  }
  const key = String(state.timer.issueId);
  const current = readLog(state.dailyLogs, state.timer.issueId);
  return {
    ...state.dailyLogs,
    [key]: {
      ...current,
      unrecordedSeconds: current.unrecordedSeconds + elapsed,
    },
  };
}

export function getElapsedSeconds(timer: TimetableTimerState, now: number): number {
  if (timer.mode === 'idle' || timer.startedAt === null || !Number.isFinite(now)) {
    return 0;
  }
  return Math.max(0, Math.floor((now - timer.startedAt) / 1000));
}

export function formatElapsedClock(totalSeconds: number): string {
  const safe = Number.isFinite(totalSeconds) ? Math.max(0, Math.floor(totalSeconds)) : 0;
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function canStartFocusTimer(state: TimetableDailyState, issueId: number): boolean {
  return Boolean(state.slots[String(issueId)]);
}

export function startFocusTimer(
  state: TimetableDailyState,
  issueId: number,
  now: number,
): TimetableDailyState {
  const nextLogs = accumulateActiveElapsed(state, now);
  return {
    ...state,
    updatedAt: now,
    dailyLogs: nextLogs,
    timer: {
      mode: 'focus',
      issueId,
      returnIssueId: null,
      startedAt: now,
    },
  };
}

export function stopActiveTimer(
  state: TimetableDailyState,
  now: number,
): TimetableDailyState {
  if (state.timer.mode === 'idle' || state.timer.issueId === null) {
    return state;
  }
  const nextLogs = accumulateActiveElapsed(state, now);
  return {
    ...state,
    updatedAt: now,
    dailyLogs: nextLogs,
    timer: { ...IDLE_TIMER },
  };
}

export function startLightInterruption(
  state: TimetableDailyState,
  intakeIssueId: number,
  now: number,
): TimetableDailyState {
  const nextLogs = accumulateActiveElapsed(state, now);
  let returnIssueId: number | null = null;
  if (state.timer.mode === 'focus') {
    returnIssueId = state.timer.issueId;
  } else if (
    state.timer.mode === 'light_interruption' ||
    state.timer.mode === 'heavy_interruption'
  ) {
    returnIssueId = state.timer.returnIssueId;
  }

  return {
    ...state,
    updatedAt: now,
    dailyLogs: nextLogs,
    timer: {
      mode: 'light_interruption',
      issueId: intakeIssueId,
      returnIssueId,
      startedAt: now,
    },
  };
}

export function startHeavyInterruption(
  state: TimetableDailyState,
  issueId: number,
  now: number,
): TimetableDailyState {
  const nextLogs = accumulateActiveElapsed(state, now);
  let returnIssueId: number | null = null;
  if (state.timer.mode === 'focus') {
    returnIssueId = state.timer.issueId;
  } else if (
    state.timer.mode === 'light_interruption' ||
    state.timer.mode === 'heavy_interruption'
  ) {
    returnIssueId = state.timer.returnIssueId;
  }

  return {
    ...state,
    updatedAt: now,
    dailyLogs: nextLogs,
    timer: {
      mode: 'heavy_interruption',
      issueId,
      returnIssueId,
      startedAt: now,
    },
  };
}

export function returnFromHeavyInterruption(
  state: TimetableDailyState,
  now: number,
): TimetableDailyState {
  const nextLogs = accumulateActiveElapsed(state, now);
  const nextTimer: TimetableTimerState = state.timer.returnIssueId !== null
    ? { mode: 'focus', issueId: state.timer.returnIssueId, returnIssueId: null, startedAt: now }
    : { ...IDLE_TIMER };

  return {
    ...state,
    updatedAt: now,
    dailyLogs: nextLogs,
    timer: nextTimer,
  };
}

export function buildHeavyInterruptDefaultSubject(prefix: string, nowMs: number): string {
  const date = new Date(nowMs);
  const pad = (value: number) => String(value).padStart(2, '0');
  const stamp = Number.isNaN(date.getTime())
    ? '--/-- --:--'
    : `${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  const trimmedPrefix = prefix.trim();
  return trimmedPrefix ? `${trimmedPrefix} ${stamp}` : stamp;
}

export function completeLightInterruption(
  state: TimetableDailyState,
  now: number,
  options: { resume: boolean; recordedSeconds?: number; discard?: boolean },
): TimetableDailyState {
  const interruptionIssueId = state.timer.issueId;
  const returnIssueId = state.timer.returnIssueId;
  let nextLogs = state.dailyLogs;

  if (interruptionIssueId !== null) {
    const key = String(interruptionIssueId);
    const prevLog = readLog(state.dailyLogs, interruptionIssueId);
    if (options.discard) {
      nextLogs = {
        ...state.dailyLogs,
        [key]: { ...prevLog, unrecordedSeconds: 0 },
      };
    } else if (options.recordedSeconds !== undefined) {
      const added = Number.isFinite(options.recordedSeconds)
        ? Math.max(0, Math.floor(options.recordedSeconds))
        : 0;
      nextLogs = {
        ...state.dailyLogs,
        [key]: {
          ...prevLog,
          recordedSeconds: prevLog.recordedSeconds + added,
          unrecordedSeconds: 0,
        },
      };
    } else {
      nextLogs = accumulateActiveElapsed(state, now);
    }
  }

  const nextTimer: TimetableTimerState = options.resume && returnIssueId !== null
    ? { mode: 'focus', issueId: returnIssueId, returnIssueId: null, startedAt: now }
    : { ...IDLE_TIMER };

  return {
    ...state,
    updatedAt: now,
    dailyLogs: nextLogs,
    timer: nextTimer,
  };
}

export function recordIssueTimeLog(
  state: TimetableDailyState,
  issueId: number,
  loggedSeconds: number,
  now: number,
  options: { stopIfActive?: boolean } = {},
): TimetableDailyState {
  const key = String(issueId);
  const prevLog = readLog(state.dailyLogs, issueId);
  const added = Number.isFinite(loggedSeconds) ? Math.max(0, Math.floor(loggedSeconds)) : 0;
  const nextLogs: Record<string, TimetableDailyLog> = {
    ...state.dailyLogs,
    [key]: {
      ...prevLog,
      recordedSeconds: prevLog.recordedSeconds + added,
      unrecordedSeconds: 0,
    },
  };

  let nextTimer = state.timer;
  if (state.timer.mode !== 'idle' && state.timer.issueId === issueId) {
    nextTimer = options.stopIfActive
      ? { ...IDLE_TIMER }
      : { ...state.timer, startedAt: now };
  }

  return {
    ...state,
    updatedAt: now,
    dailyLogs: nextLogs,
    timer: nextTimer,
  };
}

export function discardIssueTimeLog(
  state: TimetableDailyState,
  issueId: number,
  now: number,
  options: { stopIfActive?: boolean } = {},
): TimetableDailyState {
  const key = String(issueId);
  const prevLog = readLog(state.dailyLogs, issueId);
  const nextLogs: Record<string, TimetableDailyLog> = {
    ...state.dailyLogs,
    [key]: {
      ...prevLog,
      unrecordedSeconds: 0,
    },
  };

  const nextTimer = options.stopIfActive && state.timer.mode !== 'idle' && state.timer.issueId === issueId
    ? { ...IDLE_TIMER }
    : state.timer;

  return {
    ...state,
    updatedAt: now,
    dailyLogs: nextLogs,
    timer: nextTimer,
  };
}

export function extendActiveSlot(
  state: TimetableDailyState,
  issueId: number,
  now: number,
  range: TimelineRange = DEFAULT_TIMELINE_RANGE,
): TimetableDailyState {
  const key = String(issueId);
  const slot = state.slots[key];
  const prevLog = readLog(state.dailyLogs, issueId);

  const nextSlots = slot
    ? {
      ...state.slots,
      [key]: {
        ...slot,
        durationMinutes: Math.max(
          slot.durationMinutes,
          Math.min(range.endMinutes - slot.startMinutes, slot.durationMinutes + TIMELINE_SNAP_MINUTES),
        ),
      },
    }
    : state.slots;

  return {
    ...state,
    updatedAt: now,
    slots: nextSlots,
    dailyLogs: {
      ...state.dailyLogs,
      [key]: {
        ...prevLog,
        extensionCount: prevLog.extensionCount + 1,
      },
    },
  };
}

export function isActiveSlotOverdue(state: TimetableDailyState, now: number): boolean {
  if (state.timer.mode === 'idle' || state.timer.issueId === null) {
    return false;
  }
  const slot = state.slots[String(state.timer.issueId)];
  if (!slot) {
    return false;
  }
  const totalSeconds = readLog(state.dailyLogs, state.timer.issueId).unrecordedSeconds
    + getElapsedSeconds(state.timer, now);
  return totalSeconds >= slot.durationMinutes * 60;
}

export function getUnrecordedIssueIds(state: TimetableDailyState): number[] {
  const ids: number[] = [];
  for (const [key, log] of Object.entries(state.dailyLogs)) {
    if (log.unrecordedSeconds <= 0) continue;
    if (!/^\d+$/.test(key)) continue;
    const parsed = Number(key);
    if (Number.isSafeInteger(parsed) && parsed > 0 && !ids.includes(parsed)) {
      ids.push(parsed);
    }
  }
  return ids.sort((a, b) => a - b);
}
