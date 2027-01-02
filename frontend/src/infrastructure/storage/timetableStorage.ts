import {
  parseTimetableDailyState,
  parseTimetableSettings,
  shouldAcceptIncomingState,
} from '../../model/timetable/domain';
import {
  parseRetryQueue,
  type TimetableRetryQueueState,
} from '../../model/timetable/retryQueue';
import type {
  TimetableDailyState,
  TimetableSettings,
  TimetableStatusOption,
} from '../../model/timetable/types';
import { buildProjectScopeFromDataUrl, makeScopedStorageKey } from './scopedStorage';

export type TimetableStorageChangeEvent = {
  kind: 'settings' | 'daily';
  key: string;
  newValue: string | null;
};

function buildScopedKey(baseKey: string, dataUrl: string, userId: number | string): string {
  const url = new URL(dataUrl, window.location.origin);
  return makeScopedStorageKey(baseKey, `${buildProjectScopeFromDataUrl(url.pathname)}:user:${String(userId)}`);
}

export function timetableSettingsStorageKey(dataUrl: string, userId: number | string): string {
  return buildScopedKey('rk_timetable_settings', dataUrl, userId);
}

export function timetableDailyStorageKey(dataUrl: string, userId: number | string): string {
  return buildScopedKey('rk_timetable_daily', dataUrl, userId);
}

export function timetableRetryQueueStorageKey(dataUrl: string, userId: number | string): string {
  return buildScopedKey('rk_timetable_retry_queue', dataUrl, userId);
}

export function readRawTimetableStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function readTimetableSettings(
  key: string,
  statuses: TimetableStatusOption[],
): TimetableSettings {
  return parseTimetableSettings(readRawTimetableStorage(key), statuses);
}

export function writeTimetableSettings(key: string, settings: TimetableSettings): boolean {
  try {
    const existingRaw = localStorage.getItem(key);
    if (existingRaw !== null) {
      const existing = parseTimetableSettings(existingRaw, []);
      if (!shouldAcceptIncomingState(existing.updatedAt, settings.updatedAt)) {
        return false;
      }
    }
    localStorage.setItem(key, JSON.stringify(settings));
    return true;
  } catch {
    return false;
  }
}

export function readTimetableDailyState(key: string, today: string): TimetableDailyState {
  return parseTimetableDailyState(readRawTimetableStorage(key), today);
}

export function writeTimetableDailyState(key: string, state: TimetableDailyState): boolean {
  try {
    const existingRaw = localStorage.getItem(key);
    if (existingRaw !== null) {
      const existing = parseTimetableDailyState(existingRaw, state.date);
      if (!shouldAcceptIncomingState(existing.updatedAt, state.updatedAt)) {
        return false;
      }
    }
    localStorage.setItem(key, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

export function readTimetableRetryQueue(key: string): TimetableRetryQueueState {
  return parseRetryQueue(readRawTimetableStorage(key));
}

export function writeTimetableRetryQueue(key: string, state: TimetableRetryQueueState): boolean {
  try {
    const existingRaw = localStorage.getItem(key);
    if (existingRaw !== null) {
      const existing = parseRetryQueue(existingRaw);
      if (!shouldAcceptIncomingState(existing.updatedAt, state.updatedAt)) {
        return false;
      }
    }
    localStorage.setItem(key, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

export function subscribeTimetableStorageKey(
  key: string,
  listener: () => void,
): () => void {
  if (typeof window === 'undefined') {
    return () => {};
  }

  const handleStorage = (event: StorageEvent) => {
    if (event.key === key || event.key === null) {
      listener();
    }
  };

  window.addEventListener('storage', handleStorage);
  return () => {
    window.removeEventListener('storage', handleStorage);
  };
}

export function subscribeTimetableStorage(
  settingsKey: string,
  dailyKey: string,
  onChange: (change: TimetableStorageChangeEvent) => void,
): () => void {
  if (typeof window === 'undefined') {
    return () => {};
  }

  const listener = (event: StorageEvent) => {
    if (event.key === settingsKey) {
      onChange({ kind: 'settings', key: settingsKey, newValue: event.newValue });
    } else if (event.key === dailyKey) {
      onChange({ kind: 'daily', key: dailyKey, newValue: event.newValue });
    }
  };

  window.addEventListener('storage', listener);
  return () => {
    window.removeEventListener('storage', listener);
  };
}
