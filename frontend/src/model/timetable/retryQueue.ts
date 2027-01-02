import { TIMETABLE_SCHEMA_VERSION } from './types';

export type RetryQueueEntry = {
  id: string;
  issueId: number;
  issueLabel: string;
  hours: number;
  minutes: number;
  comments: string;
  activityId: number | null;
  spentOn: string;
  createdAt: number;
  lastError: string;
};

export type TimetableRetryQueueState = {
  version: typeof TIMETABLE_SCHEMA_VERSION;
  updatedAt: number;
  entries: RetryQueueEntry[];
};

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isPositiveInt = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

const isPositiveFinite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

const isNonNegativeFinite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

export function createEmptyRetryQueue(now: number): TimetableRetryQueueState {
  return {
    version: TIMETABLE_SCHEMA_VERSION,
    updatedAt: now,
    entries: [],
  };
}

function parseEntry(value: unknown): RetryQueueEntry | null {
  if (!isRecord(value)) return null;
  const id = typeof value.id === 'string' ? value.id.trim() : '';
  if (!id) return null;
  if (!isPositiveInt(value.issueId)) return null;
  if (typeof value.issueLabel !== 'string') return null;
  if (!isPositiveFinite(value.hours)) return null;
  if (!isPositiveFinite(value.minutes)) return null;
  if (typeof value.comments !== 'string') return null;
  if (typeof value.spentOn !== 'string' || !ISO_DATE_PATTERN.test(value.spentOn)) return null;
  if (!isNonNegativeFinite(value.createdAt)) return null;
  if (typeof value.lastError !== 'string') return null;

  const activityId = isPositiveInt(value.activityId) ? value.activityId : null;

  return {
    id,
    issueId: value.issueId,
    issueLabel: value.issueLabel,
    hours: value.hours,
    minutes: value.minutes,
    comments: value.comments,
    activityId,
    spentOn: value.spentOn,
    createdAt: value.createdAt,
    lastError: value.lastError,
  };
}

export function parseRetryQueue(raw: string | null): TimetableRetryQueueState {
  const fallback = createEmptyRetryQueue(0);
  if (raw === null) return fallback;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return fallback;
  }

  if (!isRecord(parsed) || parsed.version !== TIMETABLE_SCHEMA_VERSION) {
    return fallback;
  }

  const seenIds = new Set<string>();
  const entries: RetryQueueEntry[] = [];
  if (Array.isArray(parsed.entries)) {
    for (const item of parsed.entries) {
      const entry = parseEntry(item);
      if (entry && !seenIds.has(entry.id)) {
        seenIds.add(entry.id);
        entries.push(entry);
      }
    }
  }

  return {
    version: TIMETABLE_SCHEMA_VERSION,
    updatedAt: isNonNegativeFinite(parsed.updatedAt) ? parsed.updatedAt : 0,
    entries,
  };
}

export function hasRetryEntry(state: TimetableRetryQueueState, id: string): boolean {
  return state.entries.some((entry) => entry.id === id);
}

export function enqueueRetryEntry(
  state: TimetableRetryQueueState,
  entry: RetryQueueEntry,
  now: number,
): TimetableRetryQueueState {
  if (hasRetryEntry(state, entry.id)) return state;
  return {
    ...state,
    updatedAt: now,
    entries: [...state.entries, entry],
  };
}

export function removeRetryEntry(
  state: TimetableRetryQueueState,
  id: string,
  now: number,
): TimetableRetryQueueState {
  if (!hasRetryEntry(state, id)) return state;
  return {
    ...state,
    updatedAt: now,
    entries: state.entries.filter((entry) => entry.id !== id),
  };
}

export function updateRetryEntryError(
  state: TimetableRetryQueueState,
  id: string,
  lastError: string,
  now: number,
): TimetableRetryQueueState {
  if (!hasRetryEntry(state, id)) return state;
  return {
    ...state,
    updatedAt: now,
    entries: state.entries.map((entry) => (entry.id === id ? { ...entry, lastError } : entry)),
  };
}
