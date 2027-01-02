// @vitest-environment jsdom

import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useCurrentTimeMinutes } from './useCurrentTimeMinutes';

function localTime(hour: number, minute: number, second = 0): Date {
  return new Date(2027, 0, 2, hour, minute, second, 0);
}

describe('useCurrentTimeMinutes', () => {
  const originalVisibilityState = Object.getOwnPropertyDescriptor(document, 'visibilityState');

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(localTime(10, 30, 45));
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    if (originalVisibilityState) {
      Object.defineProperty(document, 'visibilityState', originalVisibilityState);
    }
  });

  it('returns the current local time in minutes since midnight', () => {
    const { result } = renderHook(() => useCurrentTimeMinutes());

    expect(result.current).toBe(10 * 60 + 30);
  });

  it('updates automatically at minute boundaries and clears pending timers on unmount', () => {
    const { result, unmount } = renderHook(() => useCurrentTimeMinutes());

    act(() => {
      vi.advanceTimersByTime(14_999);
    });
    expect(result.current).toBe(10 * 60 + 30);

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current).toBe(10 * 60 + 31);

    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(result.current).toBe(10 * 60 + 32);

    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('updates immediately when the document visibility returns to visible', () => {
    const { result } = renderHook(() => useCurrentTimeMinutes());

    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    vi.setSystemTime(localTime(11, 15, 0));

    act(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
      document.dispatchEvent(new Event('visibilitychange'));
    });

    expect(result.current).toBe(11 * 60 + 15);
  });
});
