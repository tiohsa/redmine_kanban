// @vitest-environment jsdom

import React from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startHeavyInterruption } from '../../model/timetable/timer';
import { useTimetableDailyState } from './useTimetableDailyState';

const DATA_URL = '/projects/demo/kanban/data';
const TODAY = '2026-12-31';
const DAILY_KEY = 'rk_timetable_daily:/projects/demo/kanban:user:7';

describe('useTimetableDailyState', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('applies back-to-back updates in the same tick, returns latest state synchronously, and keeps updatedAt monotonic', () => {
    const { result } = renderHook(() => useTimetableDailyState({
      dataUrl: DATA_URL,
      userId: 7,
      today: TODAY,
    }));

    let returnedState = result.current.state;
    act(() => {
      result.current.prependExtraIssue(42);
      const afterPrependUpdatedAt = Number(JSON.parse(localStorage.getItem(DAILY_KEY) || '{}').updatedAt);
      returnedState = result.current.updateState((prev, now) => startHeavyInterruption(prev, 42, now));
      expect(returnedState.updatedAt).toBeGreaterThan(afterPrependUpdatedAt);
    });

    expect(returnedState.extraIssueIds).toEqual([42]);
    expect(returnedState.timer.mode).toBe('heavy_interruption');
    expect(returnedState.timer.issueId).toBe(42);
    expect(result.current.state).toEqual(returnedState);
    expect(JSON.parse(localStorage.getItem(DAILY_KEY) || '{}')).toEqual(returnedState);
  });

  it('writes to localStorage strictly once per update under React.StrictMode', () => {
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <React.StrictMode>{children}</React.StrictMode>
    );
    const { result } = renderHook(
      () => useTimetableDailyState({ dataUrl: DATA_URL, userId: 7, today: TODAY }),
      { wrapper },
    );
    setItemSpy.mockClear();

    act(() => {
      result.current.placeOrMove(10, 600, 30);
    });

    expect(setItemSpy).toHaveBeenCalledTimes(1);
    expect(JSON.parse(localStorage.getItem(DAILY_KEY) || '{}').slots['10']).toEqual({
      issueId: 10,
      startMinutes: 600,
      durationMinutes: 30,
    });
  });

  it('skips localStorage writes when resize snaps or clamps to the same duration', () => {
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');
    const { result } = renderHook(() => useTimetableDailyState({
      dataUrl: DATA_URL,
      userId: 7,
      today: TODAY,
    }));

    act(() => {
      result.current.placeOrMove(10, 600, 30);
    });
    const updatedAtBefore = result.current.state.updatedAt;
    setItemSpy.mockClear();

    act(() => {
      result.current.resize(10, 34);
    });

    expect(setItemSpy).not.toHaveBeenCalled();
    expect(result.current.state.updatedAt).toBe(updatedAtBefore);
    expect(result.current.state.slots['10'].durationMinutes).toBe(30);
  });

  it('defers clean previous-day auto-reset writes out of render under React.StrictMode', () => {
    localStorage.setItem(DAILY_KEY, JSON.stringify({
      version: 1,
      date: '2026-12-30',
      updatedAt: 100,
      slots: { '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 } },
      dailyLogs: { '10': { unrecordedSeconds: 0, recordedSeconds: 600, extensionCount: 0 } },
      timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
    }));
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');
    const writesDuringRender: number[] = [];

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <React.StrictMode>{children}</React.StrictMode>
    );
    const { result, rerender } = renderHook(
      ({ today }) => {
        const writesBeforeRender = setItemSpy.mock.calls.length;
        const hook = useTimetableDailyState({ dataUrl: DATA_URL, userId: 7, today });
        writesDuringRender.push(setItemSpy.mock.calls.length - writesBeforeRender);
        return hook;
      },
      { initialProps: { today: TODAY }, wrapper },
    );

    expect(writesDuringRender.length).toBeGreaterThan(0);
    expect(writesDuringRender.every((count) => count === 0)).toBe(true);
    expect(result.current.state.date).toBe(TODAY);
    expect(result.current.state.slots).toEqual({});
    expect(setItemSpy).toHaveBeenCalledTimes(1);
    expect(JSON.parse(localStorage.getItem(DAILY_KEY) || '{}').date).toBe(TODAY);

    setItemSpy.mockClear();
    writesDuringRender.length = 0;
    rerender({ today: '2027-01-01' });
    expect(writesDuringRender.length).toBeGreaterThan(0);
    expect(writesDuringRender.every((count) => count === 0)).toBe(true);
    expect(result.current.state.date).toBe('2027-01-01');
    expect(setItemSpy).toHaveBeenCalledTimes(1);

    setItemSpy.mockClear();
    writesDuringRender.length = 0;
    const staleClean = JSON.stringify({
      version: 1,
      date: '2026-12-31',
      updatedAt: Date.now() + 10_000,
      slots: { '20': { issueId: 20, startMinutes: 600, durationMinutes: 30 } },
      dailyLogs: {},
      timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
    });
    act(() => {
      localStorage.setItem(DAILY_KEY, staleClean);
      setItemSpy.mockClear();
      window.dispatchEvent(new StorageEvent('storage', { key: DAILY_KEY, newValue: staleClean }));
    });
    expect(writesDuringRender.length).toBeGreaterThan(0);
    expect(writesDuringRender.every((count) => count === 0)).toBe(true);
    expect(result.current.state.date).toBe('2027-01-01');
    expect(result.current.state.slots).toEqual({});
    expect(setItemSpy).toHaveBeenCalledTimes(1);
  });

  it('requests browser notification permission on placeOrMove only when permission is default', () => {
    const originalNotification = globalThis.Notification;
    const requestPermission = vi.fn(() => Promise.reject(new Error('denied')));
    let permission: NotificationPermission = 'default';

    Object.defineProperty(globalThis, 'Notification', {
      configurable: true,
      writable: true,
      value: {
        get permission() {
          return permission;
        },
        requestPermission,
      },
    });

    try {
      const { result } = renderHook(() => useTimetableDailyState({
        dataUrl: DATA_URL,
        userId: 7,
        today: TODAY,
      }));
      act(() => {
        result.current.placeOrMove(10, 600, 30);
      });
      expect(requestPermission).toHaveBeenCalledTimes(1);

      permission = 'granted';
      act(() => {
        result.current.placeOrMove(10, 630, 30);
      });
      expect(requestPermission).toHaveBeenCalledTimes(1);

      permission = 'denied';
      act(() => {
        result.current.placeOrMove(10, 660, 30);
      });
      expect(requestPermission).toHaveBeenCalledTimes(1);
    } finally {
      if (originalNotification === undefined) {
        delete (globalThis as { Notification?: typeof Notification }).Notification;
      } else {
        Object.defineProperty(globalThis, 'Notification', {
          configurable: true,
          writable: true,
          value: originalNotification,
        });
      }
    }
  });

  it('removeDeletedIssues removes slot, extraIssueIds, and active timer while preserving dailyLogs and persisting across remount', () => {
    localStorage.setItem(DAILY_KEY, JSON.stringify({
      version: 1,
      date: TODAY,
      updatedAt: 100,
      slots: {
        '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 },
        '20': { issueId: 20, startMinutes: 660, durationMinutes: 30 },
      },
      dailyLogs: { '10': { unrecordedSeconds: 90, recordedSeconds: 0, extensionCount: 0 } },
      timer: { mode: 'focus', issueId: 10, returnIssueId: null, startedAt: 50 },
      extraIssueIds: [10, 20],
    }));
    const { result, unmount } = renderHook(() => useTimetableDailyState({
      dataUrl: DATA_URL,
      userId: 7,
      today: TODAY,
    }));

    act(() => {
      result.current.removeDeletedIssues([10]);
    });

    expect(Object.keys(result.current.state.slots)).toEqual(['20']);
    expect(result.current.state.extraIssueIds).toEqual([20]);
    expect(result.current.state.timer).toEqual({ mode: 'idle', issueId: null, returnIssueId: null, startedAt: null });
    expect(result.current.state.dailyLogs).toEqual({ '10': { unrecordedSeconds: 90, recordedSeconds: 0, extensionCount: 0 } });
    expect(result.current.state.updatedAt).toBeGreaterThan(100);

    unmount();
    const remounted = renderHook(() => useTimetableDailyState({
      dataUrl: DATA_URL,
      userId: 7,
      today: TODAY,
    }));
    expect(Object.keys(remounted.result.current.state.slots)).toEqual(['20']);
  });

  it('removeDeletedIssues skips localStorage writes when none of the deleted IDs exist', () => {
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');
    const { result } = renderHook(() => useTimetableDailyState({
      dataUrl: DATA_URL,
      userId: 7,
      today: TODAY,
    }));

    act(() => {
      result.current.placeOrMove(10, 600, 30);
    });
    const updatedAtBefore = result.current.state.updatedAt;
    setItemSpy.mockClear();

    act(() => {
      result.current.removeDeletedIssues([999]);
    });

    expect(setItemSpy).not.toHaveBeenCalled();
    expect(result.current.state.updatedAt).toBe(updatedAtBefore);
    expect(Object.keys(result.current.state.slots)).toEqual(['10']);
  });

  it('retains yesterday open slots and future slots in slotsByDate on clean rollover while resetting today logs', () => {
    localStorage.setItem(DAILY_KEY, JSON.stringify({
      version: 1,
      date: '2026-12-30',
      updatedAt: 100,
      slots: {
        '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 },
        '11': { issueId: 11, startMinutes: 660, durationMinutes: 30 },
      },
      slotsByDate: {
        '2026-12-29': { '9': { issueId: 9, startMinutes: 540, durationMinutes: 30 } },
        '2026-12-30': {
          '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 },
          '11': { issueId: 11, startMinutes: 660, durationMinutes: 30 },
        },
        '2027-01-01': { '12': { issueId: 12, startMinutes: 720, durationMinutes: 45 } },
      },
      dailyLogs: { '10': { unrecordedSeconds: 0, recordedSeconds: 600, extensionCount: 0 } },
      timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
    }));

    const closedIds = new Set([11]);
    const { result } = renderHook(() => useTimetableDailyState({
      dataUrl: DATA_URL,
      userId: 7,
      today: TODAY,
      closedIssueIds: closedIds,
    }));

    expect(result.current.state.date).toBe(TODAY);
    expect(result.current.state.slots).toEqual({});
    expect(result.current.state.dailyLogs).toEqual({});
    expect(result.current.state.slotsByDate).toEqual({
      '2026-12-30': { '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 } },
      '2027-01-01': { '12': { issueId: 12, startMinutes: 720, durationMinutes: 45 } },
    });
  });

  it('prunes closed yesterday slots after async board data arrives without dropping open slots', () => {
    localStorage.setItem(DAILY_KEY, JSON.stringify({
      version: 1,
      date: '2026-12-30',
      updatedAt: 100,
      slots: {
        '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 },
        '11': { issueId: 11, startMinutes: 660, durationMinutes: 30 },
      },
      dailyLogs: {},
      timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
    }));
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');
    const writesDuringRender: number[] = [];
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <React.StrictMode>{children}</React.StrictMode>
    );

    const { result, rerender } = renderHook(
      ({ closedIssueIds }) => {
        const before = setItemSpy.mock.calls.length;
        const hook = useTimetableDailyState({
          dataUrl: DATA_URL,
          userId: 7,
          today: TODAY,
          closedIssueIds,
        });
        writesDuringRender.push(setItemSpy.mock.calls.length - before);
        return hook;
      },
      { initialProps: { closedIssueIds: new Set<number>() }, wrapper },
    );

    // Before board data arrives, both yesterday slots are retained on clean rollover.
    expect(result.current.state.date).toBe(TODAY);
    expect(Object.keys(result.current.state.slotsByDate?.['2026-12-30'] ?? {})).toEqual(['10', '11']);

    setItemSpy.mockClear();
    writesDuringRender.length = 0;

    // Once board data arrives marking #11 closed, only #11 is pruned and persisted.
    rerender({ closedIssueIds: new Set([11]) });

    expect(writesDuringRender.every((count) => count === 0)).toBe(true);
    expect(result.current.state.slotsByDate).toEqual({
      '2026-12-30': { '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 } },
    });
    expect(JSON.parse(localStorage.getItem(DAILY_KEY) || '{}').slotsByDate).toEqual({
      '2026-12-30': { '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 } },
    });
    expect(setItemSpy).toHaveBeenCalledTimes(1);

    // Re-rendering with the same closed set does not write again.
    setItemSpy.mockClear();
    rerender({ closedIssueIds: new Set([11]) });
    expect(setItemSpy).not.toHaveBeenCalled();
  });

  it('does not reset or modify pending rollover state when closedIssueIds arrives', () => {
    localStorage.setItem(DAILY_KEY, JSON.stringify({
      version: 1,
      date: '2026-12-30',
      updatedAt: 100,
      slots: {
        '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 },
        '11': { issueId: 11, startMinutes: 660, durationMinutes: 30 },
      },
      dailyLogs: { '11': { unrecordedSeconds: 300, recordedSeconds: 0, extensionCount: 0 } },
      timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
    }));

    const { result, rerender } = renderHook(
      ({ closedIssueIds }) => useTimetableDailyState({
        dataUrl: DATA_URL,
        userId: 7,
        today: TODAY,
        closedIssueIds,
      }),
      { initialProps: { closedIssueIds: new Set<number>() } },
    );

    expect(result.current.state.date).toBe('2026-12-30');
    rerender({ closedIssueIds: new Set([11]) });

    expect(result.current.state.date).toBe('2026-12-30');
    expect(Object.keys(result.current.state.slots)).toEqual(['10', '11']);
    expect(result.current.state.dailyLogs).toEqual({
      '11': { unrecordedSeconds: 300, recordedSeconds: 0, extensionCount: 0 },
    });
  });

  it('adds, moves, resizes, and removes individual sibling slots via multi-slot callbacks', () => {
    const { result } = renderHook(() => useTimetableDailyState({
      dataUrl: DATA_URL,
      userId: 7,
      today: TODAY,
    }));

    act(() => {
      result.current.addSlotOnDate(TODAY, 10, 540, 30);
      result.current.addSlotOnDate(TODAY, 10, 660, 45);
    });
    expect(Object.keys(result.current.state.slots)).toEqual(['10', '10#2']);

    act(() => {
      result.current.moveSlotByIdOnDate(TODAY, '10#2', '2027-01-01', 720);
      result.current.resizeSlotByIdOnDate('2027-01-01', '10#2', 60);
    });
    expect(result.current.state.slotsByDate?.['2027-01-01']).toEqual({
      '10#2': { id: '10#2', issueId: 10, startMinutes: 720, durationMinutes: 60 },
    });

    act(() => {
      result.current.removeSlotByIdOnDate(TODAY, '10');
    });
    expect(result.current.state.slots).toEqual({});
    expect(result.current.state.slotsByDate?.['2027-01-01']['10#2'].durationMinutes).toBe(60);
  });
});
