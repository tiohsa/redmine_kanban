import { describe, expect, it } from 'vitest';
import type { TimetableDailyState } from './types';
import {
  SLOT_NOTIFICATION_GRACE_MINUTES,
  buildSlotNotificationKey,
  collectDueSlotNotifications,
  formatLocalDate,
  formatSlotNotificationContent,
  getLocalMinutesOfDay,
  hasOpenTodaySlots,
} from './notifications';

function makeDailyState(overrides: Partial<TimetableDailyState> = {}): TimetableDailyState {
  return {
    version: 1,
    date: '2027-01-01',
    updatedAt: 100,
    slots: {
      '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 },
    },
    dailyLogs: {},
    timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
    ...overrides,
  };
}

function localTimeMs(year: number, month: number, day: number, hour: number, minute: number): number {
  return new Date(year, month - 1, day, hour, minute, 0, 0).getTime();
}

describe('timetable slot notifications domain', () => {
  it('detects start and end boundaries with deterministic tag and formatted content', () => {
    const state = makeDailyState();
    const startDue = collectDueSlotNotifications({
      dailyState: state,
      today: '2027-01-01',
      previousCheckMs: localTimeMs(2027, 1, 1, 9, 59),
      nowMs: localTimeMs(2027, 1, 1, 10, 0),
      closedIssueIds: new Set(),
      notifiedKeys: new Set(),
    });
    expect(startDue).toEqual([
      {
        key: 'rk-timetable:2027-01-01:10:start:600',
        tag: 'rk-timetable:2027-01-01:10:start:600',
        issueId: 10,
        kind: 'start',
        triggerMinutes: 600,
      },
    ]);

    const content = formatSlotNotificationContent(startDue[0], '#10 Task A', {
      timetable_notify_slot_start: '開始時刻 (%{time})',
      timetable_notify_slot_end: '終了時刻 (%{time})',
    });
    expect(content).toEqual({
      title: '開始時刻 (10:00)',
      body: '#10 Task A',
    });

    const endDue = collectDueSlotNotifications({
      dailyState: state,
      today: '2027-01-01',
      previousCheckMs: localTimeMs(2027, 1, 1, 10, 29),
      nowMs: localTimeMs(2027, 1, 1, 10, 30),
      closedIssueIds: new Set(),
      notifiedKeys: new Set([startDue[0].key]),
    });
    expect(endDue).toEqual([
      {
        key: 'rk-timetable:2027-01-01:10:end:630',
        tag: 'rk-timetable:2027-01-01:10:end:630',
        issueId: 10,
        kind: 'end',
        triggerMinutes: 630,
      },
    ]);

    const endContent = formatSlotNotificationContent(endDue[0], '#10 Task A', {});
    expect(endContent).toEqual({
      title: 'End time (10:30)',
      body: '#10 Task A',
    });
  });

  it('skips already-notified keys, closed issues, rollover dates, and past boundaries', () => {
    const state = makeDailyState({
      slots: {
        '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 },
        '20': { issueId: 20, startMinutes: 600, durationMinutes: 30 },
      },
    });
    const notifiedKey = buildSlotNotificationKey('2027-01-01', 10, 'start', 600);

    expect(collectDueSlotNotifications({
      dailyState: state,
      today: '2027-01-01',
      previousCheckMs: localTimeMs(2027, 1, 1, 9, 59),
      nowMs: localTimeMs(2027, 1, 1, 10, 0),
      closedIssueIds: new Set([20]),
      notifiedKeys: new Set([notifiedKey]),
    })).toEqual([]);

    expect(collectDueSlotNotifications({
      dailyState: makeDailyState({ date: '2026-12-31' }),
      today: '2027-01-01',
      previousCheckMs: localTimeMs(2027, 1, 1, 9, 59),
      nowMs: localTimeMs(2027, 1, 1, 10, 0),
      closedIssueIds: new Set(),
      notifiedKeys: new Set(),
    })).toEqual([]);

    expect(collectDueSlotNotifications({
      dailyState: state,
      today: '2027-01-01',
      previousCheckMs: localTimeMs(2027, 1, 1, 10, 0),
      nowMs: localTimeMs(2027, 1, 1, 10, 5),
      closedIssueIds: new Set(),
      notifiedKeys: new Set(),
    })).toEqual([]);
  });

  it('enforces the 5-minute grace window on delayed ticks and tab returns', () => {
    const state = makeDailyState();
    expect(SLOT_NOTIFICATION_GRACE_MINUTES).toBe(5);

    const withinGrace = collectDueSlotNotifications({
      dailyState: state,
      today: '2027-01-01',
      previousCheckMs: localTimeMs(2027, 1, 1, 9, 50),
      nowMs: localTimeMs(2027, 1, 1, 10, 5),
      closedIssueIds: new Set(),
      notifiedKeys: new Set(),
    });
    expect(withinGrace.map((item) => item.key)).toEqual(['rk-timetable:2027-01-01:10:start:600']);

    const beyondGrace = collectDueSlotNotifications({
      dailyState: state,
      today: '2027-01-01',
      previousCheckMs: localTimeMs(2027, 1, 1, 9, 50),
      nowMs: localTimeMs(2027, 1, 1, 10, 6),
      closedIssueIds: new Set(),
      notifiedKeys: new Set(),
    });
    expect(beyondGrace).toEqual([]);
  });

  it('evaluates hasOpenTodaySlots and local date/minute helpers deterministically', () => {
    const ms = localTimeMs(2027, 1, 5, 9, 15);
    expect(formatLocalDate(ms)).toBe('2027-01-05');
    expect(getLocalMinutesOfDay(ms)).toBe(555);

    const state = makeDailyState();
    expect(hasOpenTodaySlots(state, '2027-01-01', new Set())).toBe(true);
    expect(hasOpenTodaySlots(state, '2027-01-01', new Set([10]))).toBe(false);
    expect(hasOpenTodaySlots(state, '2027-01-02', new Set())).toBe(false);
    expect(hasOpenTodaySlots(makeDailyState({ slots: {} }), '2027-01-01', new Set())).toBe(false);
  });
});
