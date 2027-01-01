// @vitest-environment jsdom

import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TimetableDailyState } from '../../model/timetable/types';
import { useTimetableSlotNotifications } from './useTimetableSlotNotifications';

const TODAY = '2027-01-01';
const LABELS = {
  timetable_notify_slot_start: '開始時刻 (%{time})',
  timetable_notify_slot_end: '終了時刻 (%{time})',
};

function localTime(hour: number, minute: number, second = 0): Date {
  return new Date(2027, 0, 1, hour, minute, second, 0);
}

function makeDailyState(slots: TimetableDailyState['slots'], date = TODAY): TimetableDailyState {
  return {
    version: 1,
    date,
    updatedAt: 100,
    slots,
    dailyLogs: {},
    timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
  };
}

describe('useTimetableSlotNotifications', () => {
  let originalNotification: typeof globalThis.Notification | undefined;
  let notificationCalls: Array<{ title: string; options?: NotificationOptions }>;
  let mockPermission: NotificationPermission;
  let shouldThrow = false;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(localTime(9, 59, 0));
    originalNotification = globalThis.Notification;
    notificationCalls = [];
    mockPermission = 'granted';
    shouldThrow = false;

    class MockNotification {
      static get permission(): NotificationPermission {
        return mockPermission;
      }
      constructor(title: string, options?: NotificationOptions) {
        if (shouldThrow) {
          throw new Error('Notification blocked');
        }
        notificationCalls.push({ title, options });
      }
    }

    Object.defineProperty(globalThis, 'Notification', {
      configurable: true,
      writable: true,
      value: MockNotification,
    });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    if (originalNotification === undefined) {
      delete (globalThis as { Notification?: typeof Notification }).Notification;
    } else {
      Object.defineProperty(globalThis, 'Notification', {
        configurable: true,
        writable: true,
        value: originalNotification,
      });
    }
  });

  it('fires start and end notifications with localized title, body, and tag without duplicating', () => {
    const state = makeDailyState({ '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 } });
    renderHook(() => useTimetableSlotNotifications({
      dailyState: state,
      today: TODAY,
      closedIssueIds: new Set(),
      labels: LABELS,
      resolveIssueLabel: (id) => `#${id} Focus Task`,
    }));

    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(notificationCalls).toEqual([
      {
        title: '開始時刻 (10:00)',
        options: { body: '#10 Focus Task', tag: 'rk-timetable:2027-01-01:10:start:600' },
      },
    ]);

    act(() => {
      vi.advanceTimersByTime(29 * 60_000);
    });
    expect(notificationCalls).toHaveLength(1);

    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(notificationCalls).toHaveLength(2);
    expect(notificationCalls[1]).toEqual({
      title: '終了時刻 (10:30)',
      options: { body: '#10 Focus Task', tag: 'rk-timetable:2027-01-01:10:end:630' },
    });
  });

  it('does not subscribe to the interval clock when there are no open slots for today', () => {
    const setIntervalSpy = vi.spyOn(window, 'setInterval');
    renderHook(() => useTimetableSlotNotifications({
      dailyState: makeDailyState({}),
      today: TODAY,
      closedIssueIds: new Set(),
      labels: LABELS,
      resolveIssueLabel: (id) => `#${id}`,
    }));
    expect(setIntervalSpy).not.toHaveBeenCalled();

    renderHook(() => useTimetableSlotNotifications({
      dailyState: makeDailyState({ '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 } }),
      today: TODAY,
      closedIssueIds: new Set([10]),
      labels: LABELS,
      resolveIssueLabel: (id) => `#${id}`,
    }));
    expect(setIntervalSpy).not.toHaveBeenCalled();
  });

  it('tracks slot move, resize/extend, and removal cleanly', () => {
    const initial = makeDailyState({ '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 } });
    const { rerender } = renderHook(
      ({ dailyState }) => useTimetableSlotNotifications({
        dailyState,
        today: TODAY,
        closedIssueIds: new Set(),
        labels: LABELS,
        resolveIssueLabel: (id) => `#${id} Moved`,
      }),
      { initialProps: { dailyState: initial } },
    );

    // Move to 10:15–10:45 before 10:00
    rerender({ dailyState: makeDailyState({ '10': { issueId: 10, startMinutes: 615, durationMinutes: 30 } }) });
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(notificationCalls).toEqual([]);

    // Extend to 10:15–11:00 after start fires
    act(() => {
      vi.advanceTimersByTime(15 * 60_000);
    });
    expect(notificationCalls).toHaveLength(1);
    expect(notificationCalls[0].options?.tag).toBe('rk-timetable:2027-01-01:10:start:615');

    rerender({ dailyState: makeDailyState({ '10': { issueId: 10, startMinutes: 615, durationMinutes: 45 } }) });
    act(() => {
      vi.advanceTimersByTime(30 * 60_000);
    });
    expect(notificationCalls).toHaveLength(1);

    // Remove before 11:00 -> end does not fire
    rerender({ dailyState: makeDailyState({}) });
    act(() => {
      vi.advanceTimersByTime(20 * 60_000);
    });
    expect(notificationCalls).toHaveLength(1);
  });

  it('skips past, closed, and rollover slots and applies 5-minute grace window on visibility return', () => {
    vi.setSystemTime(localTime(10, 10, 0));
    const state = makeDailyState({
      '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 },
      '20': { issueId: 20, startMinutes: 615, durationMinutes: 15 },
    });
    renderHook(() => useTimetableSlotNotifications({
      dailyState: state,
      today: TODAY,
      closedIssueIds: new Set(),
      labels: LABELS,
      resolveIssueLabel: (id) => `#${id} Task`,
    }));

    // 10:00 is already past at mount, jump to 10:18 (within 5m grace of 10:15)
    vi.setSystemTime(localTime(10, 18, 0));
    act(() => {
      window.document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(notificationCalls.map((item) => item.options?.tag)).toEqual([
      'rk-timetable:2027-01-01:20:start:615',
    ]);

    // Jump to 10:36 (6 minutes past 10:30 end) -> beyond grace window
    vi.setSystemTime(localTime(10, 36, 0));
    act(() => {
      window.document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(notificationCalls).toHaveLength(1);
  });

  it('handles missing, denied, or throwing Notification safely', () => {
    const state = makeDailyState({ '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 } });
    mockPermission = 'denied';
    const deniedHook = renderHook(() => useTimetableSlotNotifications({
      dailyState: state,
      today: TODAY,
      closedIssueIds: new Set(),
      labels: LABELS,
      resolveIssueLabel: (id) => `#${id}`,
    }));
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(notificationCalls).toEqual([]);
    deniedHook.unmount();

    vi.setSystemTime(localTime(9, 59, 0));
    mockPermission = 'granted';
    shouldThrow = true;
    const throwingHook = renderHook(() => useTimetableSlotNotifications({
      dailyState: state,
      today: TODAY,
      closedIssueIds: new Set(),
      labels: LABELS,
      resolveIssueLabel: (id) => `#${id}`,
    }));
    expect(() => {
      act(() => {
        vi.advanceTimersByTime(60_000);
      });
    }).not.toThrow();
    throwingHook.unmount();

    vi.setSystemTime(localTime(9, 59, 0));
    delete (globalThis as { Notification?: typeof Notification }).Notification;
    renderHook(() => useTimetableSlotNotifications({
      dailyState: state,
      today: TODAY,
      closedIssueIds: new Set(),
      labels: LABELS,
      resolveIssueLabel: (id) => `#${id}`,
    }));
    expect(() => {
      act(() => {
        vi.advanceTimersByTime(60_000);
      });
    }).not.toThrow();
  });
});
