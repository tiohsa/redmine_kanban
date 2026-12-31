import { describe, expect, it } from 'vitest';
import { createEmptyTimetableDailyState } from './defaults';
import { startFocusTimer } from './timer';
import {
  buildRolloverSummary,
  formatRolloverStartTime,
  isDuplicateSubmission,
  pauseRolloverTimer,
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
});
