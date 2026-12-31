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
});
