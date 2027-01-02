import { describe, expect, it } from 'vitest';
import { createEmptyTimetableDailyState } from './defaults';
import { addSlotOnDate, getSlotsForDate, placeOrMoveSlot } from './domain';
import {
  buildHeavyInterruptDefaultSubject,
  canStartFocusTimer,
  completeLightInterruption,
  discardIssueTimeLog,
  extendActiveSlot,
  findNextUnexecutedSlot,
  formatElapsedClock,
  getElapsedSeconds,
  getUnrecordedIssueIds,
  isActiveSlotOverdue,
  recordIssueTimeLog,
  returnFromHeavyInterruption,
  startFocusTimer,
  startHeavyInterruption,
  startLightInterruption,
  stopActiveTimer,
} from './timer';

describe('timetable elapsed clock helpers', () => {
  it('computes elapsed seconds from startedAt and clamps idle/negative values to zero', () => {
    expect(getElapsedSeconds({ mode: 'idle', issueId: null, returnIssueId: null, startedAt: null }, 5000)).toBe(0);
    expect(getElapsedSeconds({ mode: 'focus', issueId: 1, returnIssueId: null, startedAt: 5000 }, 4000)).toBe(0);
    expect(getElapsedSeconds({ mode: 'focus', issueId: 1, returnIssueId: null, startedAt: 1000 }, 13900)).toBe(12);
  });

  it('formats elapsed seconds as MM:SS including values over 60 minutes', () => {
    expect(formatElapsedClock(0)).toBe('00:00');
    expect(formatElapsedClock(65)).toBe('01:05');
    expect(formatElapsedClock(3912)).toBe('65:12');
    expect(formatElapsedClock(-10)).toBe('00:00');
  });
});

describe('timetable focus timer transitions', () => {
  it('switches focus exclusively and accumulates previous elapsed into unrecordedSeconds', () => {
    const initial = createEmptyTimetableDailyState('2026-05-01', 1000);
    const first = startFocusTimer(initial, 10, 10_000);
    const switched = startFocusTimer(first, 20, 75_000);

    expect(switched.timer).toEqual({ mode: 'focus', issueId: 20, returnIssueId: null, startedAt: 75_000 });
    expect(switched.dailyLogs['10']).toEqual({ unrecordedSeconds: 65, recordedSeconds: 0, extensionCount: 0 });
    expect(initial.timer.mode).toBe('idle');
  });

  it('stops an active timer and adds elapsed seconds to unrecordedSeconds', () => {
    const running = startFocusTimer(createEmptyTimetableDailyState('2026-05-01', 0), 10, 1_000);
    const stopped = stopActiveTimer(running, 121_500);

    expect(stopped.timer).toEqual({ mode: 'idle', issueId: null, returnIssueId: null, startedAt: null });
    expect(stopped.dailyLogs['10'].unrecordedSeconds).toBe(120);
    expect(stopActiveTimer(stopped, 200_000)).toBe(stopped);
  });

  it('preserves returnIssueId only when transitioning from focus into light interruption', () => {
    const focus = startFocusTimer(createEmptyTimetableDailyState('2026-05-01', 0), 13, 10_000);
    const firstInterrupt = startLightInterruption(focus, 900, 70_000);
    const secondInterrupt = startLightInterruption(firstInterrupt, 901, 100_000);
    const fromIdle = startLightInterruption(createEmptyTimetableDailyState('2026-05-01', 0), 900, 10_000);

    expect(firstInterrupt.timer).toEqual({ mode: 'light_interruption', issueId: 900, returnIssueId: 13, startedAt: 70_000 });
    expect(firstInterrupt.dailyLogs['13'].unrecordedSeconds).toBe(60);
    expect(secondInterrupt.timer).toEqual({ mode: 'light_interruption', issueId: 901, returnIssueId: 13, startedAt: 100_000 });
    expect(secondInterrupt.dailyLogs['900'].unrecordedSeconds).toBe(30);
    expect(fromIdle.timer.returnIssueId).toBeNull();
  });

  it('completes light interruption by recording or discarding and optionally resuming focus', () => {
    const focus = startFocusTimer(createEmptyTimetableDailyState('2026-05-01', 0), 13, 0);
    const interrupt = startLightInterruption(focus, 900, 60_000);

    const resumed = completeLightInterruption(interrupt, 180_000, { resume: true, recordedSeconds: 300 });
    expect(resumed.timer).toEqual({ mode: 'focus', issueId: 13, returnIssueId: null, startedAt: 180_000 });
    expect(resumed.dailyLogs['900']).toEqual({ unrecordedSeconds: 0, recordedSeconds: 300, extensionCount: 0 });

    const discarded = completeLightInterruption(interrupt, 180_000, { resume: false, discard: true });
    expect(discarded.timer.mode).toBe('idle');
    expect(discarded.dailyLogs['900'].unrecordedSeconds).toBe(0);
    expect(discarded.dailyLogs['900'].recordedSeconds).toBe(0);
  });
});

describe('timetable log recording, extension, and overdue checks', () => {
  it('records or discards issue logs while preserving recordedSeconds and optional stopIfActive', () => {
    const base = {
      ...startFocusTimer(createEmptyTimetableDailyState('2026-05-01', 0), 13, 1_000),
      dailyLogs: { '13': { unrecordedSeconds: 400, recordedSeconds: 300, extensionCount: 0 } },
    };

    const recorded = recordIssueTimeLog(base, 13, 600, 50_000);
    expect(recorded.dailyLogs['13']).toEqual({ unrecordedSeconds: 0, recordedSeconds: 900, extensionCount: 0 });
    expect(recorded.timer).toEqual({ mode: 'focus', issueId: 13, returnIssueId: null, startedAt: 50_000 });

    const stopped = recordIssueTimeLog(base, 13, 600, 50_000, { stopIfActive: true });
    expect(stopped.timer.mode).toBe('idle');

    const discarded = discardIssueTimeLog(recorded, 13, 60_000);
    expect(discarded.dailyLogs['13']).toEqual({ unrecordedSeconds: 0, recordedSeconds: 900, extensionCount: 0 });
  });

  it('extends active slot by 15 minutes clamped to 18:00 and increments extensionCount', () => {
    let state = placeOrMoveSlot(createEmptyTimetableDailyState('2026-05-01', 0), 10, 1050, 15, 100);
    state = extendActiveSlot(state, 10, 200);
    expect(state.slots['10'].durationMinutes).toBe(30);
    expect(state.dailyLogs['10'].extensionCount).toBe(1);

    const clamped = extendActiveSlot(state, 10, 300);
    expect(clamped.slots['10'].durationMinutes).toBe(30);
    expect(clamped.dailyLogs['10'].extensionCount).toBe(2);
  });

  it('detects overdue status using unrecordedSeconds plus live elapsed against slot duration', () => {
    let state = placeOrMoveSlot(createEmptyTimetableDailyState('2026-05-01', 0), 10, 540, 15, 0);
    state = { ...state, dailyLogs: { '10': { unrecordedSeconds: 600, recordedSeconds: 0, extensionCount: 0 } } };
    state = startFocusTimer(state, 10, 0);

    expect(isActiveSlotOverdue(state, 299_000)).toBe(false);
    expect(isActiveSlotOverdue(state, 300_000)).toBe(true);
    expect(isActiveSlotOverdue(createEmptyTimetableDailyState('2026-05-01', 0), 999_000)).toBe(false);
  });

  it('returns sorted positive unrecorded issue IDs only', () => {
    const state = {
      ...createEmptyTimetableDailyState('2026-05-01', 0),
      dailyLogs: {
        '42': { unrecordedSeconds: 60, recordedSeconds: 0, extensionCount: 0 },
        '5': { unrecordedSeconds: 120, recordedSeconds: 30, extensionCount: 0 },
        '10': { unrecordedSeconds: 0, recordedSeconds: 300, extensionCount: 0 },
        invalid: { unrecordedSeconds: 500, recordedSeconds: 0, extensionCount: 0 },
      },
    };
    expect(getUnrecordedIssueIds(state)).toEqual([5, 42]);
  });

  it('transitions into heavy interruption preserving returnIssueId across nested interrupts and returns to focus', () => {
    const focus = startFocusTimer(createEmptyTimetableDailyState('2026-05-01', 0), 13, 10_000);
    const heavy = startHeavyInterruption(focus, 128, 70_000);
    const nested = startHeavyInterruption(heavy, 129, 100_000);
    const resumed = returnFromHeavyInterruption(nested, 145_000);

    expect(heavy.timer).toEqual({ mode: 'heavy_interruption', issueId: 128, returnIssueId: 13, startedAt: 70_000 });
    expect(heavy.dailyLogs['13'].unrecordedSeconds).toBe(60);
    expect(nested.timer).toEqual({ mode: 'heavy_interruption', issueId: 129, returnIssueId: 13, startedAt: 100_000 });
    expect(nested.dailyLogs['128'].unrecordedSeconds).toBe(30);
    expect(resumed.timer).toEqual({ mode: 'focus', issueId: 13, returnIssueId: null, startedAt: 145_000 });
    expect(resumed.dailyLogs['129'].unrecordedSeconds).toBe(45);

    const idleReturn = returnFromHeavyInterruption(
      startHeavyInterruption(createEmptyTimetableDailyState('2026-05-01', 0), 200, 1_000),
      11_000,
    );
    expect(idleReturn.timer).toEqual({ mode: 'idle', issueId: null, returnIssueId: null, startedAt: null });
    expect(idleReturn.dailyLogs['200'].unrecordedSeconds).toBe(10);
  });

  it('formats heavy interrupt default subject with optional prefix and local MM/DD HH:MM', () => {
    const ts = new Date(2026, 4, 3, 9, 5, 0).getTime();
    expect(buildHeavyInterruptDefaultSubject(' [Outage] ', ts)).toBe('[Outage] 05/03 09:05');
    expect(buildHeavyInterruptDefaultSubject('   ', ts)).toBe('05/03 09:05');
  });

  it('allows starting focus timer only when the issue is placed on the timeline', () => {
    const empty = createEmptyTimetableDailyState('2026-05-01', 0);
    expect(canStartFocusTimer(empty, 10)).toBe(false);

    const placed = placeOrMoveSlot(empty, 10, 600, 30, 100);
    expect(canStartFocusTimer(placed, 10)).toBe(true);
    expect(canStartFocusTimer(placed, 20)).toBe(false);
  });

  it('tracks focus timer, overdue check, and slot extension against a specific slotId', () => {
    let state = createEmptyTimetableDailyState('2026-05-01', 0);
    state = addSlotOnDate(state, '2026-05-01', 10, 600, 15, 100);
    state = addSlotOnDate(state, '2026-05-01', 10, 720, 45, 110);
    state = addSlotOnDate(state, '2026-05-02', 10, 600, 30, 120);

    expect(canStartFocusTimer(state, 10, '10#2')).toBe(true);
    expect(canStartFocusTimer(state, 10, '10#9')).toBe(false);

    const started = startFocusTimer(state, 10, 1_000, '10#2');
    expect(started.timer.slotId).toBe('10#2');
    expect(isActiveSlotOverdue(started, 1_000 + 20 * 60 * 1000)).toBe(false);

    const extended = extendActiveSlot(started, 10, 2_000);
    expect(extended.slots['10'].durationMinutes).toBe(15);
    expect(extended.slots['10#2'].durationMinutes).toBe(60);
    expect(getSlotsForDate(extended, '2026-05-01')['10#2'].durationMinutes).toBe(60);
  });
});

describe('findNextUnexecutedSlot', () => {
  it('picks the earliest open unexecuted today slot ordered by startMinutes, issueId, and slotKey', () => {
    let state = createEmptyTimetableDailyState('2026-05-01', 0);
    state = addSlotOnDate(state, '2026-05-01', 20, 660, 30, 10);
    state = addSlotOnDate(state, '2026-05-01', 15, 600, 30, 20);
    state = addSlotOnDate(state, '2026-05-01', 10, 600, 30, 30);

    expect(findNextUnexecutedSlot(state)).toEqual({
      slotKey: '10',
      slot: { issueId: 10, startMinutes: 600, durationMinutes: 30 },
    });
  });

  it('skips closed issues, recorded/unrecorded issues, and other dates', () => {
    const state = {
      ...createEmptyTimetableDailyState('2026-05-01', 0),
      slots: {
        '10': { issueId: 10, startMinutes: 540, durationMinutes: 30 },
        '20': { issueId: 20, startMinutes: 600, durationMinutes: 30 },
        '30': { issueId: 30, startMinutes: 660, durationMinutes: 30 },
        '40#2': { id: '40#2', issueId: 40, startMinutes: 720, durationMinutes: 30 },
      },
      slotsByDate: {
        '2026-05-02': { '50': { issueId: 50, startMinutes: 540, durationMinutes: 30 } },
      },
      dailyLogs: {
        '20': { recordedSeconds: 300, unrecordedSeconds: 0, extensionCount: 0 },
        '30': { recordedSeconds: 0, unrecordedSeconds: 60, extensionCount: 0 },
      },
    };

    expect(findNextUnexecutedSlot(state, new Set([10]))).toEqual({
      slotKey: '40#2',
      slot: { id: '40#2', issueId: 40, startMinutes: 720, durationMinutes: 30 },
    });
    expect(findNextUnexecutedSlot(state, new Set([10, 40]))).toBeNull();
  });
});
