import { describe, expect, it } from 'vitest';
import { createEmptyTimetableDailyState } from './defaults';
import { startFocusTimer } from './timer';
import {
  buildRolloverSummary,
  formatRolloverStartTime,
  isDuplicateSubmission,
  pauseRolloverTimer,
  pruneClosedYesterdaySlots,
  resetStateForToday,
} from './rollover';

describe('timetable rollover helpers', () => {
  it('pauses an active timer preserving previous date and accumulating elapsed seconds', () => {
    const previous = startFocusTimer(createEmptyTimetableDailyState('2026-04-30', 1_000), 13, 10_000);
    const paused = pauseRolloverTimer(previous, 130_000);

    expect(paused.date).toBe('2026-04-30');
    expect(paused.timer).toEqual({ mode: 'idle', issueId: null, returnIssueId: null, startedAt: null });
    expect(paused.dailyLogs['13'].unrecordedSeconds).toBe(120);
    expect(pauseRolloverTimer(paused, 200_000)).toBe(paused);
  });

  it('builds a rollover summary including paused active timer elapsed time and sorted items', () => {
    const previous = {
      ...startFocusTimer(createEmptyTimetableDailyState('2026-04-30', 0), 42, 10_000),
      dailyLogs: {
        '7': { unrecordedSeconds: 300, recordedSeconds: 0, extensionCount: 0 },
        '42': { unrecordedSeconds: 60, recordedSeconds: 0, extensionCount: 0 },
      },
    };

    const summary = buildRolloverSummary(previous, 70_000);

    expect(summary).toEqual({
      date: '2026-04-30',
      hasActiveTimer: true,
      activeTimerIssueId: 42,
      activeTimerStartedAt: 10_000,
      items: [
        { issueId: 7, unrecordedSeconds: 300 },
        { issueId: 42, unrecordedSeconds: 120 },
      ],
    });
  });

  it('resets state cleanly for today with schema version 1', () => {
    expect(resetStateForToday('2026-05-01', 9_000)).toEqual(createEmptyTimetableDailyState('2026-05-01', 9_000));
  });

  it('retains yesterday open slots and today/future slots while discarding older dates and yesterday closed slots', () => {
    const previous = {
      ...createEmptyTimetableDailyState('2026-04-30', 100),
      slots: {
        '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 },
        '11': { issueId: 11, startMinutes: 660, durationMinutes: 30 },
      },
      slotsByDate: {
        '2026-04-28': { '9': { issueId: 9, startMinutes: 540, durationMinutes: 30 } },
        '2026-04-29': { '8': { issueId: 8, startMinutes: 540, durationMinutes: 30 } },
        '2026-04-30': {
          '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 },
          '11': { issueId: 11, startMinutes: 660, durationMinutes: 30 },
        },
        '2026-05-01': { '12': { issueId: 12, startMinutes: 540, durationMinutes: 45 } },
        '2026-05-02': { '13': { issueId: 13, startMinutes: 600, durationMinutes: 60 } },
        '2026-05-04': { '14': { issueId: 14, startMinutes: 660, durationMinutes: 30 } },
      },
      dailyLogs: { '10': { unrecordedSeconds: 300, recordedSeconds: 0, extensionCount: 1 } },
      timer: { mode: 'focus' as const, issueId: 10, returnIssueId: null, startedAt: 50 },
      extraIssueIds: [10],
    };

    const next = resetStateForToday('2026-05-01', 9_000, previous, new Set([11]));

    expect(next.date).toBe('2026-05-01');
    expect(next.dailyLogs).toEqual({});
    expect(next.timer).toEqual({ mode: 'idle', issueId: null, returnIssueId: null, startedAt: null });
    expect(next.extraIssueIds).toBeUndefined();
    expect(next.slots).toEqual({ '12': { issueId: 12, startMinutes: 540, durationMinutes: 45 } });
    expect(next.slotsByDate).toEqual({
      '2026-04-30': { '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 } },
      '2026-05-01': { '12': { issueId: 12, startMinutes: 540, durationMinutes: 45 } },
      '2026-05-02': { '13': { issueId: 13, startMinutes: 600, durationMinutes: 60 } },
      '2026-05-04': { '14': { issueId: 14, startMinutes: 660, durationMinutes: 30 } },
    });
  });

  it('retains only the latest past date with open slots across a weekend gap', () => {
    const previous = {
      ...createEmptyTimetableDailyState('2026-05-08', 100),
      slots: {
        '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 },
        '11': { issueId: 11, startMinutes: 660, durationMinutes: 30 },
      },
      slotsByDate: {
        '2026-05-06': { '9': { issueId: 9, startMinutes: 540, durationMinutes: 30 } },
        '2026-05-08': {
          '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 },
          '11': { issueId: 11, startMinutes: 660, durationMinutes: 30 },
        },
        '2026-05-11': { '12': { issueId: 12, startMinutes: 540, durationMinutes: 45 } },
      },
    };

    const next = resetStateForToday('2026-05-11', 9_000, previous, new Set([11]));
    expect(next.slotsByDate).toEqual({
      '2026-05-08': { '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 } },
      '2026-05-11': { '12': { issueId: 12, startMinutes: 540, durationMinutes: 45 } },
    });
  });

  it('detects duplicate submissions on date mismatch or cleared log when timer is not active on issue', () => {
    const withUnrecorded = {
      ...createEmptyTimetableDailyState('2026-05-01', 100),
      dailyLogs: { '10': { unrecordedSeconds: 60, recordedSeconds: 0, extensionCount: 0 } },
    };
    const recorded = {
      ...createEmptyTimetableDailyState('2026-05-01', 200),
      dailyLogs: { '10': { unrecordedSeconds: 0, recordedSeconds: 60, extensionCount: 0 } },
    };
    const activeOnIssue = startFocusTimer(createEmptyTimetableDailyState('2026-05-01', 200), 10, 200);

    expect(isDuplicateSubmission(withUnrecorded, 10, '2026-05-01')).toBe(false);
    expect(isDuplicateSubmission(withUnrecorded, 10, '2026-04-30')).toBe(true);
    expect(isDuplicateSubmission(recorded, 10, '2026-05-01')).toBe(true);
    expect(isDuplicateSubmission(activeOnIssue, 10, '2026-05-01')).toBe(false);
  });

  it('formats rollover start time as zero-padded local MM/DD HH:MM', () => {
    const timestamp = new Date(2026, 3, 5, 8, 7, 0).getTime();
    expect(formatRolloverStartTime(timestamp)).toBe('04/05 08:07');
    expect(formatRolloverStartTime(Number.NaN)).toBe('--/-- --:--');
  });

  describe('pruneClosedYesterdaySlots', () => {
    it('removes only closed yesterday slots while keeping open yesterday, today/future slots, and logs', () => {
      const state = {
        ...createEmptyTimetableDailyState('2026-05-01', 100),
        slots: { '12': { issueId: 12, startMinutes: 540, durationMinutes: 45 } },
        slotsByDate: {
          '2026-04-30': {
            '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 },
            '11': { issueId: 11, startMinutes: 660, durationMinutes: 30 },
          },
          '2026-05-01': { '12': { issueId: 12, startMinutes: 540, durationMinutes: 45 } },
          '2026-05-02': { '13': { issueId: 13, startMinutes: 600, durationMinutes: 60 } },
        },
        dailyLogs: { '12': { unrecordedSeconds: 120, recordedSeconds: 0, extensionCount: 0 } },
        extraIssueIds: [12],
      };

      const next = pruneClosedYesterdaySlots(state, '2026-05-01', new Set([11]), 500);

      expect(next.updatedAt).toBe(500);
      expect(next.slots).toEqual({ '12': { issueId: 12, startMinutes: 540, durationMinutes: 45 } });
      expect(next.slotsByDate).toEqual({
        '2026-04-30': { '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 } },
        '2026-05-01': { '12': { issueId: 12, startMinutes: 540, durationMinutes: 45 } },
        '2026-05-02': { '13': { issueId: 13, startMinutes: 600, durationMinutes: 60 } },
      });
      expect(next.dailyLogs).toEqual({ '12': { unrecordedSeconds: 120, recordedSeconds: 0, extensionCount: 0 } });
      expect(next.extraIssueIds).toEqual([12]);
    });

    it('drops yesterday bucket completely when all yesterday slots are closed', () => {
      const state = {
        ...createEmptyTimetableDailyState('2026-05-01', 100),
        slots: { '12': { issueId: 12, startMinutes: 540, durationMinutes: 45 } },
        slotsByDate: {
          '2026-04-30': { '11': { issueId: 11, startMinutes: 660, durationMinutes: 30 } },
          '2026-05-01': { '12': { issueId: 12, startMinutes: 540, durationMinutes: 45 } },
        },
      };

      const next = pruneClosedYesterdaySlots(state, '2026-05-01', new Set([11]), 500);

      expect(next.slots).toEqual({ '12': { issueId: 12, startMinutes: 540, durationMinutes: 45 } });
      expect(next.slotsByDate).toBeUndefined();
    });

    it('returns the exact same reference when no yesterday slots are closed or rollover is pending', () => {
      const todayState = {
        ...createEmptyTimetableDailyState('2026-05-01', 100),
        slotsByDate: {
          '2026-04-30': { '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 } },
        },
      };
      expect(pruneClosedYesterdaySlots(todayState, '2026-05-01', new Set([99]), 500)).toBe(todayState);
      expect(pruneClosedYesterdaySlots(todayState, '2026-05-01', new Set(), 500)).toBe(todayState);
      expect(pruneClosedYesterdaySlots(todayState, '2026-05-01', undefined, 500)).toBe(todayState);

      const pendingRollover = {
        ...createEmptyTimetableDailyState('2026-04-30', 100),
        slots: { '11': { issueId: 11, startMinutes: 660, durationMinutes: 30 } },
        dailyLogs: { '11': { unrecordedSeconds: 300, recordedSeconds: 0, extensionCount: 0 } },
      };
      expect(pruneClosedYesterdaySlots(pendingRollover, '2026-05-01', new Set([11]), 500)).toBe(pendingRollover);
    });

    it('prunes closed slots from non-yesterday past dates and drops emptied past buckets', () => {
      const state = {
        ...createEmptyTimetableDailyState('2026-05-11', 100),
        slots: { '12': { issueId: 12, startMinutes: 540, durationMinutes: 45 } },
        slotsByDate: {
          '2026-05-08': { '11': { issueId: 11, startMinutes: 660, durationMinutes: 30 } },
          '2026-05-11': { '12': { issueId: 12, startMinutes: 540, durationMinutes: 45 } },
        },
      };

      const next = pruneClosedYesterdaySlots(state, '2026-05-11', new Set([11]), 500);
      expect(next.slots).toEqual({ '12': { issueId: 12, startMinutes: 540, durationMinutes: 45 } });
      expect(next.slotsByDate).toBeUndefined();
    });
  });
});
