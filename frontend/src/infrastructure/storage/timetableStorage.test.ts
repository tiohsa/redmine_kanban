// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultTimetableSettings, createEmptyTimetableDailyState } from '../../model/timetable/defaults';
import { createEmptyRetryQueue, enqueueRetryEntry } from '../../model/timetable/retryQueue';
import type { TimetableStatusOption } from '../../model/timetable/types';
import {
  readRawTimetableStorage,
  readTimetableDailyState,
  readTimetableRetryQueue,
  readTimetableSettings,
  subscribeTimetableStorage,
  subscribeTimetableStorageKey,
  timetableDailyStorageKey,
  timetableRetryQueueStorageKey,
  timetableSettingsStorageKey,
  writeTimetableDailyState,
  writeTimetableRetryQueue,
  writeTimetableSettings,
} from './timetableStorage';

const statuses: TimetableStatusOption[] = [{ id: 2, name: 'Today', isClosed: false }];

describe('timetableStorage', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('builds project- and user-scoped storage keys without query parameters', () => {
    expect(timetableSettingsStorageKey('/redmine/projects/alpha/kanban/data?x=1', 7)).toBe(
      'rk_timetable_settings:/redmine/projects/alpha/kanban:user:7',
    );
    expect(timetableDailyStorageKey('/redmine/projects/alpha/kanban/data?x=1', 7)).toBe(
      'rk_timetable_daily:/redmine/projects/alpha/kanban:user:7',
    );
  });

  it('persists settings and rejects writes with older updatedAt', () => {
    const key = timetableSettingsStorageKey('/projects/alpha/kanban/data', 7);
    const newer = { ...createDefaultTimetableSettings(statuses, 200), intakeIssueId: 42 };
    const older = { ...createDefaultTimetableSettings(statuses, 150), intakeIssueId: 99 };

    expect(writeTimetableSettings(key, newer)).toBe(true);
    expect(writeTimetableSettings(key, older)).toBe(false);
    expect(readTimetableSettings(key, statuses)).toEqual(newer);
  });

  it('persists visibleWeekdays and rejects stale writes with older updatedAt', () => {
    const key = timetableSettingsStorageKey('/projects/alpha/kanban/data', 7);
    const newer = {
      ...createDefaultTimetableSettings(statuses, 200),
      visibleWeekdays: [1, 2, 3, 4, 5] as const,
    };
    const older = {
      ...createDefaultTimetableSettings(statuses, 150),
      visibleWeekdays: [0, 6] as const,
    };

    expect(writeTimetableSettings(key, { ...newer, visibleWeekdays: [...newer.visibleWeekdays] })).toBe(true);
    expect(writeTimetableSettings(key, { ...older, visibleWeekdays: [...older.visibleWeekdays] })).toBe(false);
    expect(readTimetableSettings(key, statuses).visibleWeekdays).toEqual([1, 2, 3, 4, 5]);
  });

  it('persists daily state and rejects writes with older updatedAt', () => {
    const key = timetableDailyStorageKey('/projects/alpha/kanban/data', 7);
    const newer = {
      ...createEmptyTimetableDailyState('2026-05-01', 300),
      slots: { '10': { issueId: 10, startMinutes: 540, durationMinutes: 30 } },
    };
    const older = createEmptyTimetableDailyState('2026-05-01', 250);

    expect(writeTimetableDailyState(key, newer)).toBe(true);
    expect(writeTimetableDailyState(key, older)).toBe(false);
    expect(readTimetableDailyState(key, '2026-05-01')).toEqual(newer);
  });

  it('round-trips same-day and cross-day sibling slots through storage', () => {
    const key = timetableDailyStorageKey('/projects/alpha/kanban/data', 7);
    const state = {
      ...createEmptyTimetableDailyState('2026-05-01', 300),
      slots: {
        '10': { issueId: 10, startMinutes: 540, durationMinutes: 30 },
        '10#2': { id: '10#2', issueId: 10, startMinutes: 660, durationMinutes: 45 },
      },
      slotsByDate: {
        '2026-05-01': {
          '10': { issueId: 10, startMinutes: 540, durationMinutes: 30 },
          '10#2': { id: '10#2', issueId: 10, startMinutes: 660, durationMinutes: 45 },
        },
        '2026-05-02': {
          '10#3': { id: '10#3', issueId: 10, startMinutes: 600, durationMinutes: 60 },
        },
      },
    };

    expect(writeTimetableDailyState(key, state)).toBe(true);
    expect(readTimetableDailyState(key, '2026-05-01')).toEqual(state);
  });

  it('recovers from corrupt stored JSON and swallows storage exceptions', () => {
    const settingsKey = timetableSettingsStorageKey('/projects/alpha/kanban/data', 7);
    const dailyKey = timetableDailyStorageKey('/projects/alpha/kanban/data', 7);
    localStorage.setItem(settingsKey, '{corrupt');
    localStorage.setItem(dailyKey, JSON.stringify({ version: 999 }));

    expect(readTimetableSettings(settingsKey, statuses)).toEqual(createDefaultTimetableSettings(statuses, 0));
    expect(readTimetableDailyState(dailyKey, '2026-05-01')).toEqual(createEmptyTimetableDailyState('2026-05-01', 0));

    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    expect(writeTimetableSettings(settingsKey, createDefaultTimetableSettings(statuses, 100))).toBe(false);
    expect(writeTimetableDailyState(dailyKey, createEmptyTimetableDailyState('2026-05-01', 100))).toBe(false);
  });

  it('subscribes only to matching timetable storage events and unsubscribes cleanly', () => {
    const settingsKey = 'rk_timetable_settings:/p/kanban:user:1';
    const dailyKey = 'rk_timetable_daily:/p/kanban:user:1';
    const received: Array<{ kind: string; key: string; newValue: string | null }> = [];
    const unsubscribe = subscribeTimetableStorage(settingsKey, dailyKey, (event) => received.push(event));

    window.dispatchEvent(new StorageEvent('storage', { key: 'unrelated', newValue: 'x' }));
    window.dispatchEvent(new StorageEvent('storage', { key: settingsKey, newValue: '{"v":1}' }));
    window.dispatchEvent(new StorageEvent('storage', { key: dailyKey, newValue: '{"v":1}' }));
    unsubscribe();
    window.dispatchEvent(new StorageEvent('storage', { key: settingsKey, newValue: '{"v":2}' }));

    expect(received).toEqual([
      { kind: 'settings', key: settingsKey, newValue: '{"v":1}' },
      { kind: 'daily', key: dailyKey, newValue: '{"v":1}' },
    ]);
  });

  it('notifies subscribeTimetableStorageKey for matching key or clear event and reads raw safely', () => {
    const key = 'rk_timetable_daily:/p/kanban:user:1';
    localStorage.setItem(key, '{"version":1}');
    expect(readRawTimetableStorage(key)).toBe('{"version":1}');

    let hits = 0;
    const unsubscribe = subscribeTimetableStorageKey(key, () => {
      hits += 1;
    });

    window.dispatchEvent(new StorageEvent('storage', { key: 'other' }));
    window.dispatchEvent(new StorageEvent('storage', { key }));
    window.dispatchEvent(new StorageEvent('storage', { key: null }));
    unsubscribe();
    window.dispatchEvent(new StorageEvent('storage', { key }));

    expect(hits).toBe(2);

    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    expect(readRawTimetableStorage(key)).toBeNull();
  });

  it('persists retry queue under an independent key with updatedAt guard and corrupt JSON recovery', () => {
    const key = timetableRetryQueueStorageKey('/redmine/projects/alpha/kanban/data?x=1', 7);
    expect(key).toBe('rk_timetable_retry_queue:/redmine/projects/alpha/kanban:user:7');

    const newer = enqueueRetryEntry(
      createEmptyRetryQueue(200),
      {
        id: 'rq-1',
        issueId: 42,
        issueLabel: '#42 Task',
        hours: 0.5,
        minutes: 30,
        comments: 'Saved offline',
        activityId: 10,
        spentOn: '2026-04-30',
        createdAt: 200,
        lastError: 'HTTP 500',
      },
      200,
    );
    const older = createEmptyRetryQueue(150);

    expect(writeTimetableRetryQueue(key, newer)).toBe(true);
    expect(writeTimetableRetryQueue(key, older)).toBe(false);
    expect(readTimetableRetryQueue(key)).toEqual(newer);

    localStorage.setItem(key, '{bad json');
    expect(readTimetableRetryQueue(key)).toEqual(createEmptyRetryQueue(0));
  });
});
