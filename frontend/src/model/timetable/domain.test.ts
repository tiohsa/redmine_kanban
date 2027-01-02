import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FIXED_BANDS,
  TIMELINE_END_MINUTES,
  TIMELINE_START_MINUTES,
  createDefaultTimetableSettings,
  createEmptyTimetableDailyState,
} from './defaults';
import {
  addSlotOnDate,
  assignExtraIssueColumnIndex,
  buildTimelineDayColumns,
  FULL_DAY_RANGE,
  clearAllSlots,
  clearUnclosedSlots,
  countSlotsOutsideRange,
  detectOverlappingIssueIds,
  diffIsoDates,
  extractSlotsByDate,
  filterSlotsWithinRange,
  floorToSlotStep,
  generateNextSlotId,
  getAllScheduledIssueIds,
  getSlotKey,
  getSlotsForDate,
  getYesterdayOpenSlots,
  minutesToRedmineHours,
  moveSlotByIdOnDate,
  needsRolloverConfirmation,
  parseAutoShiftOnHeavyInterrupt,
  parseMaxTimelineDays,
  parseShowAllDayCalendarEvents,
  parseTimetableDailyState,
  parseTimetableSettings,
  parseSnapMinutes,
  parseDefaultSlotDurationMinutes,
  parseTimelineRange,
  parseVisibleWeekdays,
  placeHeavyInterruptSlot,
  placeOrMoveSlot,
  placeOrMoveSlotOnDate,
  prependExtraIssueId,
  removeDeletedIssues,
  removeSlot,
  removeSlotByIdOnDate,
  removeSlotOnDate,
  resizeSlot,
  resizeSlotByIdOnDate,
  resizeSlotOnDate,
  resolveAutoShiftOnHeavyInterrupt,
  resolveDefaultSlotDurationMinutes,
  resolveShowAllDayCalendarEvents,
  resolveDefaultTargetStatusIds,
  resolveDisplayTimelineDays,
  resolveEffectiveFixedBands,
  resolveLastScheduledPastDate,
  resolveLeftPaneWidth,
  resolveMaxTimelineDays,
  resolveOrderedTargetStatusIds,
  resolvePreviousVisibleDate,
  resolveSnapMinutes,
  resolveTimelineRange,
  resolveVisibleWeekdays,
  rolloverYesterdayOpenSlotsToToday,
  roundUpToFiveMinutes,
  shiftIsoDate,
  shouldAcceptIncomingState,
  snapToQuarterHour,
  snapToSlotStep,
  toggleTargetStatusId,
  toggleVisibleWeekday,
  validateFixedBands,
} from './domain';
import type { TimetableDailyState, TimetableStatusOption } from './types';

const statuses: TimetableStatusOption[] = [
  { id: 1, name: 'New', isClosed: false },
  { id: 2, name: '  today  ', isClosed: false },
  { id: 3, name: 'In Progress', isClosed: false },
  { id: 4, name: 'Closed', isClosed: true },
];

describe('timetable defaults and target status resolution', () => {
  it('defines the 7 fixed bands spanning 09:00 to 18:00 with break tone on lunch', () => {
    expect(DEFAULT_FIXED_BANDS).toHaveLength(7);
    expect(DEFAULT_FIXED_BANDS[0]).toMatchObject({ startMinutes: 540, endMinutes: 585, tone: 'neutral' });
    expect(DEFAULT_FIXED_BANDS[2]).toMatchObject({ startMinutes: 720, endMinutes: 780, tone: 'break' });
    expect(DEFAULT_FIXED_BANDS[6]).toMatchObject({ startMinutes: 1065, endMinutes: 1080, tone: 'neutral' });
  });

  it('prefers case-insensitive trimmed Today status, then first open, then first status, then empty', () => {
    expect(resolveDefaultTargetStatusIds(statuses)).toEqual([2]);
    expect(resolveDefaultTargetStatusIds([
      { id: 4, name: 'Closed', isClosed: true },
      { id: 3, name: 'Doing', isClosed: false },
    ])).toEqual([3]);
    expect(resolveDefaultTargetStatusIds([{ id: 4, name: 'Closed', isClosed: true }])).toEqual([4]);
    expect(resolveDefaultTargetStatusIds([])).toEqual([]);
  });

  it('enforces minimum 1 and maximum 2 target statuses when toggling', () => {
    expect(toggleTargetStatusId([2], 2)).toEqual([2]);
    expect(toggleTargetStatusId([2], 3)).toEqual([2, 3]);
    expect(toggleTargetStatusId([2, 3], 1)).toEqual([2, 3]);
    expect(toggleTargetStatusId([2, 3], 2)).toEqual([3]);
  });

  it('creates default settings and empty daily state with schema version 1', () => {
    expect(createDefaultTimetableSettings(statuses, 1000)).toEqual({
      version: 1,
      updatedAt: 1000,
      intakeIssueId: null,
      defaultActivityId: null,
      startStatusId: null,
      completeStatusId: null,
      targetStatusIds: [2],
    });
    expect(createEmptyTimetableDailyState('2026-05-01', 1000)).toEqual({
      version: 1,
      date: '2026-05-01',
      updatedAt: 1000,
      slots: {},
      dailyLogs: {},
      timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
    });
  });
});

describe('timetable rounding and snapping', () => {
  it('rounds elapsed seconds up to 5-minute increments with a 5-minute minimum', () => {
    expect(roundUpToFiveMinutes(0)).toBe(5);
    expect(roundUpToFiveMinutes(-10)).toBe(5);
    expect(roundUpToFiveMinutes(1)).toBe(5);
    expect(roundUpToFiveMinutes(300)).toBe(5);
    expect(roundUpToFiveMinutes(301)).toBe(10);
    expect(roundUpToFiveMinutes(600)).toBe(10);
    expect(roundUpToFiveMinutes(Number.NaN)).toBe(5);
  });

  it('converts minutes to 2-decimal Redmine hours', () => {
    expect(minutesToRedmineHours(0)).toBe(0);
    expect(minutesToRedmineHours(5)).toBe(0.08);
    expect(minutesToRedmineHours(15)).toBe(0.25);
    expect(minutesToRedmineHours(20)).toBe(0.33);
    expect(minutesToRedmineHours(90)).toBe(1.5);
  });

  it('snaps minutes to 15-minute boundaries and configurable slot steps', () => {
    expect(snapToQuarterHour(547)).toBe(540);
    expect(snapToQuarterHour(548)).toBe(555);
    expect(snapToQuarterHour(555)).toBe(555);
    expect(snapToSlotStep(547)).toBe(540);
    expect(snapToSlotStep(547.4, 1)).toBe(547);
    expect(snapToSlotStep(547.6, 1)).toBe(548);
    expect(snapToSlotStep(547, 5)).toBe(545);
    expect(snapToSlotStep(547, 10)).toBe(550);
  });

  it('parses and resolves snapMinutes with safe fallback to 15', () => {
    expect(parseSnapMinutes(1)).toBe(1);
    expect(parseSnapMinutes(5)).toBe(5);
    expect(parseSnapMinutes(10)).toBe(10);
    expect(parseSnapMinutes(15)).toBe(15);
    expect(parseSnapMinutes(7)).toBeUndefined();
    expect(parseSnapMinutes('5')).toBeUndefined();
    expect(resolveSnapMinutes(undefined)).toBe(15);
    expect(resolveSnapMinutes(7)).toBe(15);
    expect(resolveSnapMinutes(5)).toBe(5);

    const parsedValid = parseTimetableSettings(
      JSON.stringify({ version: 1, updatedAt: 10, targetStatusIds: [1], snapMinutes: 5 }),
      statuses,
    );
    expect(parsedValid.snapMinutes).toBe(5);

    const parsedInvalid = parseTimetableSettings(
      JSON.stringify({ version: 1, updatedAt: 10, targetStatusIds: [1], snapMinutes: 99 }),
      statuses,
    );
    expect(parsedInvalid.snapMinutes).toBeUndefined();
  });

  it('parses and resolves defaultSlotDurationMinutes with safe fallback to 30', () => {
    expect(parseDefaultSlotDurationMinutes(15)).toBe(15);
    expect(parseDefaultSlotDurationMinutes(20)).toBe(20);
    expect(parseDefaultSlotDurationMinutes(30)).toBe(30);
    expect(parseDefaultSlotDurationMinutes(45)).toBe(45);
    expect(parseDefaultSlotDurationMinutes(60)).toBe(60);
    expect(parseDefaultSlotDurationMinutes(0)).toBeUndefined();
    expect(parseDefaultSlotDurationMinutes(10)).toBeUndefined();
    expect(parseDefaultSlotDurationMinutes(25)).toBeUndefined();
    expect(parseDefaultSlotDurationMinutes(90)).toBeUndefined();
    expect(parseDefaultSlotDurationMinutes('20')).toBeUndefined();
    expect(parseDefaultSlotDurationMinutes(Number.NaN)).toBeUndefined();
    expect(parseDefaultSlotDurationMinutes(undefined)).toBeUndefined();
    expect(resolveDefaultSlotDurationMinutes(undefined)).toBe(30);
    expect(resolveDefaultSlotDurationMinutes(25)).toBe(30);
    expect(resolveDefaultSlotDurationMinutes(20)).toBe(20);

    const parsedValid = parseTimetableSettings(
      JSON.stringify({ version: 1, updatedAt: 10, targetStatusIds: [1], defaultSlotDurationMinutes: 20 }),
      statuses,
    );
    expect(parsedValid.defaultSlotDurationMinutes).toBe(20);

    const parsedInvalid = parseTimetableSettings(
      JSON.stringify({ version: 1, updatedAt: 10, targetStatusIds: [1], defaultSlotDurationMinutes: 25 }),
      statuses,
    );
    expect(parsedInvalid.defaultSlotDurationMinutes).toBeUndefined();

    const parsedLegacy = parseTimetableSettings(
      JSON.stringify({ version: 1, updatedAt: 10, targetStatusIds: [1] }),
      statuses,
    );
    expect(parsedLegacy.defaultSlotDurationMinutes).toBeUndefined();
    expect(resolveDefaultSlotDurationMinutes(parsedLegacy.defaultSlotDurationMinutes)).toBe(30);
  });
});

describe('timeline range settings', () => {
  const wide = { startMinutes: 420, endMinutes: 1200 };

  it('falls back to 09:00-18:00 when range keys are missing', () => {
    expect(resolveTimelineRange({})).toEqual({ startMinutes: 540, endMinutes: 1080 });
  });

  it('accepts hour-aligned ranges of at least one hour within a day', () => {
    expect(parseTimelineRange(420, 1200)).toEqual(wide);
    expect(parseTimelineRange(0, 1440)).toEqual({ startMinutes: 0, endMinutes: 1440 });
  });

  it.each([
    [600, 600],
    [600, 540],
    [600, 630],
    [-60, 600],
    [600, 1500],
    [425, 1200],
    [420, 1205],
    ['420', 1200],
  ])('rejects invalid range %s-%s', (start, end) => {
    expect(parseTimelineRange(start, end)).toBeUndefined();
  });

  it('persists a valid range and drops an invalid one when parsing settings', () => {
    const valid = parseTimetableSettings(
      JSON.stringify({ version: 1, updatedAt: 1, targetStatusIds: [1], timelineStartMinutes: 420, timelineEndMinutes: 1200 }),
      statuses,
    );
    expect(resolveTimelineRange(valid)).toEqual(wide);

    const invalid = parseTimetableSettings(
      JSON.stringify({ version: 1, updatedAt: 1, targetStatusIds: [1], timelineStartMinutes: 700, timelineEndMinutes: 600 }),
      statuses,
    );
    expect(invalid.timelineStartMinutes).toBeUndefined();
    expect(resolveTimelineRange(invalid)).toEqual({ startMinutes: 540, endMinutes: 1080 });
  });

  it('clamps placement to the configured range', () => {
    const base = createEmptyTimetableDailyState('2027-01-01', 0);
    const early = placeOrMoveSlot(base, 1, 400, 30, 1, 15, wide);
    expect(early.slots['1']).toMatchObject({ startMinutes: 420, durationMinutes: 30 });

    const late = placeOrMoveSlot(base, 2, 1190, 60, 1, 15, wide);
    expect(late.slots['2']).toMatchObject({ startMinutes: 1185, durationMinutes: 15 });

    const tail = placeOrMoveSlot(base, 3, 1170, 60, 1, 15, wide);
    expect(tail.slots['3']).toMatchObject({ startMinutes: 1170, durationMinutes: 30 });
  });

  it('hides slots outside the range without mutating them and counts them', () => {
    const slots = {
      '1': { issueId: 1, startMinutes: 420, durationMinutes: 60 },
      '2': { issueId: 2, startMinutes: 1080, durationMinutes: 60 },
      '3': { issueId: 3, startMinutes: 540, durationMinutes: 60 },
    };
    const narrow = { startMinutes: 540, endMinutes: 1080 };

    expect(Object.keys(filterSlotsWithinRange(slots, narrow))).toEqual(['3']);
    expect(countSlotsOutsideRange(slots, narrow)).toBe(2);
    expect(Object.keys(slots)).toEqual(['1', '2', '3']);
  });

  it('clamps resize to the configured range end', () => {
    const base = placeOrMoveSlot(createEmptyTimetableDailyState('2027-01-01', 0), 1, 1140, 30, 1, 15, wide);
    const resized = resizeSlot(base, 1, 240, 2, 15, wide);
    expect(resized.slots['1']?.durationMinutes).toBe(60);
  });
});

describe('timetable slot manipulation and overlap detection', () => {
  it('places and moves a single slot per issue at configurable granularity without mutating input or losing dailyLogs', () => {
    const base = {
      ...createEmptyTimetableDailyState('2026-05-01', 100),
      dailyLogs: { '10': { unrecordedSeconds: 300, recordedSeconds: 600, extensionCount: 1 } },
    };
    const placed1m = placeOrMoveSlot(base, 10, 547.4, 31.2, 200, 1);
    expect(base.slots).toEqual({});
    expect(placed1m.slots).toEqual({
      '10': { issueId: 10, startMinutes: 547, durationMinutes: 31 },
    });

    const placedDefault = placeOrMoveSlot(base, 10, 547, 44, 200);
    expect(placedDefault.slots).toEqual({
      '10': { issueId: 10, startMinutes: TIMELINE_START_MINUTES, durationMinutes: 44 },
    });

    const moved = placeOrMoveSlot(placed1m, 10, 1075, 60, 300, 1);
    expect(Object.keys(moved.slots)).toEqual(['10']);
    expect(moved.slots['10']).toEqual({
      issueId: 10,
      startMinutes: TIMELINE_END_MINUTES - 15,
      durationMinutes: 15,
    });
    expect(moved.dailyLogs).toEqual(base.dailyLogs);
    expect(moved.updatedAt).toBe(300);
  });

  it('preserves non-multiple durationMinutes on placement and move while snapping startMinutes', () => {
    const base = createEmptyTimetableDailyState('2026-05-01', 100);

    const placed20 = placeOrMoveSlot(base, 10, 600, 20, 110, 15);
    expect(placed20.slots['10']).toEqual({ issueId: 10, startMinutes: 600, durationMinutes: 20 });

    const placed45At10 = placeOrMoveSlot(base, 11, 606, 45, 120, 10);
    expect(placed45At10.slots['11']).toEqual({ issueId: 11, startMinutes: 610, durationMinutes: 45 });

    const placed15At10 = placeOrMoveSlot(base, 12, 604, 15, 130, 10);
    expect(placed15At10.slots['12']).toEqual({ issueId: 12, startMinutes: 600, durationMinutes: 15 });

    const moved20 = placeOrMoveSlot(placed20, 10, 667, 20, 140, 15);
    expect(moved20.slots['10']).toEqual({ issueId: 10, startMinutes: 660, durationMinutes: 20 });
  });

  it('clamps and normalizes durationMinutes bounds, fractional values, and non-finite inputs on placement', () => {
    const base = createEmptyTimetableDailyState('2026-05-01', 100);
    const range = { startMinutes: 540, endMinutes: 1080 };

    const endClamped = placeOrMoveSlot(base, 1, 1065, 20, 110, 15, range);
    expect(endClamped.slots['1']).toEqual({ issueId: 1, startMinutes: 1065, durationMinutes: 15 });

    const minClamped = placeOrMoveSlot(base, 2, 600, 5, 120, 15, range);
    expect(minClamped.slots['2']).toEqual({ issueId: 2, startMinutes: 600, durationMinutes: 15 });

    const rounded = placeOrMoveSlot(base, 3, 600, 31.2, 130, 15, range);
    expect(rounded.slots['3']).toEqual({ issueId: 3, startMinutes: 600, durationMinutes: 31 });

    const nanFallback = placeOrMoveSlot(base, 4, 600, Number.NaN, 140, 15, range);
    expect(nanFallback.slots['4']).toEqual({ issueId: 4, startMinutes: 600, durationMinutes: 30 });

    const infFallback = placeOrMoveSlot(base, 5, 600, Number.POSITIVE_INFINITY, 150, 15, range);
    expect(infFallback.slots['5']).toEqual({ issueId: 5, startMinutes: 600, durationMinutes: 30 });
  });

  it('resizes slots with configurable snap step, minimum 15, and end-of-day clamp', () => {
    const state = placeOrMoveSlot(createEmptyTimetableDailyState('2026-05-01', 100), 10, 1050, 15, 110, 1);
    expect(resizeSlot(state, 10, 5, 120, 1)).toBe(state);
    expect(resizeSlot(state, 10, 90, 130, 1).slots['10'].durationMinutes).toBe(30);
    expect(resizeSlot(state, 999, 60, 140, 1)).toBe(state);

    const mid = placeOrMoveSlot(createEmptyTimetableDailyState('2026-05-01', 100), 10, 600, 30, 110, 1);
    expect(resizeSlot(mid, 10, 30.4, 120, 1)).toBe(mid);
    expect(resizeSlot(mid, 10, 31, 125, 1).slots['10'].durationMinutes).toBe(31);
    expect(resizeSlot(mid, 10, 34, 130)).toBe(mid);
  });

  it('removes a slot or clears all slots while preserving dailyLogs', () => {
    const logs = { '10': { unrecordedSeconds: 120, recordedSeconds: 0, extensionCount: 0 } };
    let state: TimetableDailyState = { ...createEmptyTimetableDailyState('2026-05-01', 100), dailyLogs: logs };
    state = placeOrMoveSlot(state, 10, 540, 30, 110);
    state = placeOrMoveSlot(state, 20, 600, 30, 120);

    const removed = removeSlot(state, 10, 130);
    expect(Object.keys(removed.slots)).toEqual(['20']);
    expect(removed.dailyLogs).toEqual(logs);

    const cleared = clearAllSlots(state, 140);
    expect(cleared.slots).toEqual({});
    expect(cleared.dailyLogs).toEqual(logs);
  });

  it('removeDeletedIssues removes matching and cascaded slots while preserving other slots and dailyLogs', () => {
    const logs = { '10': { unrecordedSeconds: 120, recordedSeconds: 60, extensionCount: 1 } };
    let state: TimetableDailyState = { ...createEmptyTimetableDailyState('2026-05-01', 100), dailyLogs: logs };
    state = placeOrMoveSlot(state, 10, 540, 30, 110);
    state = placeOrMoveSlot(state, 20, 600, 30, 120);
    state = placeOrMoveSlot(state, 30, 660, 30, 130);

    const next = removeDeletedIssues(state, [10, 20], 200);
    expect(Object.keys(next.slots)).toEqual(['30']);
    expect(next.dailyLogs).toEqual(logs);
    expect(next.updatedAt).toBe(200);
  });

  it('removeDeletedIssues removes matching extraIssueIds and omits the property when emptied', () => {
    const state: TimetableDailyState = {
      ...createEmptyTimetableDailyState('2026-05-01', 100),
      extraIssueIds: [10, 20],
    };

    const partial = removeDeletedIssues(state, [10], 110);
    expect(partial.extraIssueIds).toEqual([20]);

    const emptied = removeDeletedIssues(partial, [20], 120);
    expect('extraIssueIds' in emptied).toBe(false);
    expect(emptied.updatedAt).toBe(120);
  });

  it('removeDeletedIssues stops active timer when deleted or clears returnIssueId when only return target is deleted', () => {
    const activeState: TimetableDailyState = {
      ...createEmptyTimetableDailyState('2026-05-01', 100),
      timer: { mode: 'focus', issueId: 10, returnIssueId: null, startedAt: 50 },
    };
    expect(removeDeletedIssues(activeState, [10], 200).timer).toEqual({
      mode: 'idle',
      issueId: null,
      returnIssueId: null,
      startedAt: null,
    });

    const interruptState: TimetableDailyState = {
      ...createEmptyTimetableDailyState('2026-05-01', 100),
      timer: { mode: 'light_interruption', issueId: 99, returnIssueId: 10, startedAt: 50 },
    };
    expect(removeDeletedIssues(interruptState, [10], 210).timer).toEqual({
      mode: 'light_interruption',
      issueId: 99,
      returnIssueId: null,
      startedAt: 50,
    });
  });

  it('removeDeletedIssues returns the same state reference when no deleted IDs match or input is invalid', () => {
    let state = createEmptyTimetableDailyState('2026-05-01', 100);
    state = placeOrMoveSlot(state, 10, 540, 30, 110);
    state = {
      ...state,
      extraIssueIds: [20],
      timer: { mode: 'focus', issueId: 10, returnIssueId: 30, startedAt: 50 },
    };

    expect(removeDeletedIssues(state, [], 200)).toBe(state);
    expect(removeDeletedIssues(state, [0, -1, 1.5, Number.NaN], 200)).toBe(state);
    expect(removeDeletedIssues(state, [999], 200)).toBe(state);
  });

  it('detects overlapping slots using half-open intervals at 1-minute precision', () => {
    const overlapping = detectOverlappingIssueIds({
      '1': { issueId: 1, startMinutes: 540, durationMinutes: 20 },
      '2': { issueId: 2, startMinutes: 559, durationMinutes: 30 },
      '3': { issueId: 3, startMinutes: 589, durationMinutes: 30 },
    });
    expect([...overlapping].sort((a, b) => a - b)).toEqual([1, 2]);
  });
});

describe('timetable rollover, staleness, and tolerant parsers', () => {
  it('requests rollover confirmation only on date mismatch with active timer or unrecorded seconds', () => {
    const emptyOld = createEmptyTimetableDailyState('2026-04-30', 100);
    expect(needsRolloverConfirmation(emptyOld, '2026-05-01')).toBe(false);

    const activeOld = {
      ...emptyOld,
      timer: { mode: 'focus' as const, issueId: 1, returnIssueId: null, startedAt: 100 },
    };
    expect(needsRolloverConfirmation(activeOld, '2026-05-01')).toBe(true);
    expect(needsRolloverConfirmation(activeOld, '2026-04-30')).toBe(false);

    const unrecordedOld = {
      ...emptyOld,
      dailyLogs: { '1': { unrecordedSeconds: 60, recordedSeconds: 0, extensionCount: 0 } },
    };
    expect(needsRolloverConfirmation(unrecordedOld, '2026-05-01')).toBe(true);
  });

  it('accepts incoming state only when updatedAt is greater than or equal to current', () => {
    expect(shouldAcceptIncomingState(200, 199)).toBe(false);
    expect(shouldAcceptIncomingState(200, 200)).toBe(true);
    expect(shouldAcceptIncomingState(200, 201)).toBe(true);
    expect(shouldAcceptIncomingState(200, Number.NaN)).toBe(false);
  });

  it('falls back safely when settings JSON is corrupt, wrong version, or has invalid fields', () => {
    const fallback = createDefaultTimetableSettings(statuses, 0);
    expect(parseTimetableSettings(null, statuses)).toEqual(fallback);
    expect(parseTimetableSettings('{broken', statuses)).toEqual(fallback);
    expect(parseTimetableSettings(JSON.stringify({ version: 99, updatedAt: 50 }), statuses)).toEqual(fallback);

    const sanitized = parseTimetableSettings(JSON.stringify({
      version: 1,
      updatedAt: 500,
      intakeIssueId: -1,
      defaultActivityId: 'bad',
      startStatusId: 3,
      completeStatusId: 0,
      targetStatusIds: [3, 3, 1, 2, 'x'],
    }), statuses);
    expect(sanitized).toEqual({
      version: 1,
      updatedAt: 500,
      intakeIssueId: null,
      defaultActivityId: null,
      startStatusId: 3,
      completeStatusId: null,
      targetStatusIds: [3, 1],
    });

    const withWidth = parseTimetableSettings(JSON.stringify({
      version: 1,
      updatedAt: 500,
      targetStatusIds: [1],
      leftPaneWidth: 540.6,
    }), statuses);
    expect(withWidth.leftPaneWidth).toBe(541);

    const clampedWidth = parseTimetableSettings(JSON.stringify({
      version: 1,
      updatedAt: 500,
      targetStatusIds: [1],
      leftPaneWidth: 50,
    }), statuses);
    expect(clampedWidth.leftPaneWidth).toBe(240);

    const badWidth = parseTimetableSettings(JSON.stringify({
      version: 1,
      updatedAt: 500,
      targetStatusIds: [1],
      leftPaneWidth: 'wide',
    }), statuses);
    expect(badWidth.leftPaneWidth).toBeUndefined();
  });

  it('resolves left pane width defaults and viewport clamps safely', () => {
    expect(resolveLeftPaneWidth(undefined, 1)).toBe(320);
    expect(resolveLeftPaneWidth(undefined, 2)).toBe(620);
    expect(resolveLeftPaneWidth(500, 1, 1000)).toBe(500);
    expect(resolveLeftPaneWidth(1100, 2, 900)).toBe(680);
    expect(resolveLeftPaneWidth(100, 1, 900)).toBe(240);
    expect(resolveLeftPaneWidth(undefined, 2, 400)).toBe(200);
  });

  it('orders target statuses and assigns extra issues by Kanban column order', () => {
    const boardCols = [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }];
    expect(resolveOrderedTargetStatusIds([3, 1, 3], boardCols)).toEqual([1, 3]);
    expect(resolveOrderedTargetStatusIds([99, 2], boardCols)).toEqual([2, 99]);

    expect(assignExtraIssueColumnIndex(1, [1, 3], boardCols)).toBe(0);
    expect(assignExtraIssueColumnIndex(2, [1, 3], boardCols)).toBe(0);
    expect(assignExtraIssueColumnIndex(3, [1, 3], boardCols)).toBe(1);
    expect(assignExtraIssueColumnIndex(4, [1, 3], boardCols)).toBe(1);
    expect(assignExtraIssueColumnIndex(4, [2], boardCols)).toBe(0);
  });

  it('falls back safely when daily state JSON is corrupt, wrong version, or contains malformed entries', () => {
    const fallback = createEmptyTimetableDailyState('2026-05-01', 0);
    expect(parseTimetableDailyState(null, '2026-05-01')).toEqual(fallback);
    expect(parseTimetableDailyState('not json', '2026-05-01')).toEqual(fallback);
    expect(parseTimetableDailyState(JSON.stringify({ version: 2 }), '2026-05-01')).toEqual(fallback);

    const sanitized = parseTimetableDailyState(JSON.stringify({
      version: 1,
      date: 'invalid',
      updatedAt: 700,
      slots: {
        bad: { issueId: -1, startMinutes: 540, durationMinutes: 30 },
        ok: { issueId: 12, startMinutes: 600, durationMinutes: 45 },
      },
      dailyLogs: {
        '12': { unrecordedSeconds: -5, recordedSeconds: 120, extensionCount: 1.5 },
      },
      timer: { mode: 'focus', issueId: null, returnIssueId: 9, startedAt: 100 },
      extraIssueIds: [30, 0, -2, 30, 'bad', 45],
    }), '2026-05-01');
    expect(sanitized).toEqual({
      version: 1,
      date: '2026-05-01',
      updatedAt: 700,
      slots: { '12': { issueId: 12, startMinutes: 600, durationMinutes: 45 } },
      dailyLogs: { '12': { unrecordedSeconds: 0, recordedSeconds: 120, extensionCount: 0 } },
      timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
      extraIssueIds: [30, 45],
    });
  });

  it('omits extraIssueIds when absent or containing only invalid entries', () => {
    const parsed = parseTimetableDailyState(JSON.stringify({
      version: 1,
      date: '2026-05-01',
      updatedAt: 50,
      slots: {},
      dailyLogs: {},
      timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
      extraIssueIds: [0, -1, 'nope'],
    }), '2026-05-01');

    expect('extraIssueIds' in parsed).toBe(false);
  });

  it('clears only unclosed slots while preserving closed slots and all dailyLogs', () => {
    const logs = {
      '10': { unrecordedSeconds: 300, recordedSeconds: 0, extensionCount: 0 },
      '20': { unrecordedSeconds: 0, recordedSeconds: 900, extensionCount: 0 },
    };
    let state: TimetableDailyState = { ...createEmptyTimetableDailyState('2026-05-01', 100), dailyLogs: logs };
    state = placeOrMoveSlot(state, 10, 540, 30, 110);
    state = placeOrMoveSlot(state, 20, 600, 30, 120);

    const cleared = clearUnclosedSlots(state, new Set([20]), 200);

    expect(Object.keys(cleared.slots)).toEqual(['20']);
    expect(cleared.dailyLogs).toEqual(logs);
    expect(cleared.updatedAt).toBe(200);
  });

  it('prepends extra issue IDs uniquely to index 0 while preserving other state', () => {
    const base = {
      ...placeOrMoveSlot(createEmptyTimetableDailyState('2026-05-01', 100), 10, 540, 30, 110),
      extraIssueIds: [20, 30],
    };

    const prepended = prependExtraIssueId(base, 30, 200);
    expect(prepended.extraIssueIds).toEqual([30, 20]);
    expect(prepended.slots).toEqual(base.slots);
    expect(prependExtraIssueId(prepended, 30, 210)).toBe(prepended);
    expect(prependExtraIssueId(prepended, 0, 220)).toBe(prepended);
  });

  it('sanitizes heavyInterruptTemplates in settings while remaining backward-compatible', () => {
    const parsed = parseTimetableSettings(JSON.stringify({
      version: 1,
      updatedAt: 500,
      targetStatusIds: [2],
      heavyInterruptTemplates: [
        {
          id: ' tpl-1 ',
          name: ' Outage ',
          subjectPrefix: '[Outage]',
          projectId: 7,
          trackerId: 1,
          priorityId: -2,
          statusId: 3,
          parentIssueId: 0,
          customFieldValues: { '5': 'prod', '0': 'skip', bad: 'skip', '8': 42 },
        },
        { id: 'tpl-1', name: 'Duplicate' },
        { id: '', name: 'No ID' },
        { id: 'tpl-2', name: '   ' },
      ],
    }), statuses);

    expect(parsed.heavyInterruptTemplates).toEqual([
      {
        id: 'tpl-1',
        name: 'Outage',
        subjectPrefix: '[Outage]',
        projectId: 7,
        trackerId: 1,
        priorityId: null,
        statusId: 3,
        parentIssueId: null,
        customFieldValues: { '5': 'prod', '8': '42' },
      },
    ]);

    const withoutTemplates = parseTimetableSettings(JSON.stringify({
      version: 1,
      updatedAt: 100,
      targetStatusIds: [2],
    }), statuses);
    expect('heavyInterruptTemplates' in withoutTemplates).toBe(false);
  });

  it('resolves default fixed bands when omitted and preserves explicit empty array', () => {
    const omitted = parseTimetableSettings(JSON.stringify({
      version: 1,
      updatedAt: 100,
      targetStatusIds: [2],
    }), statuses);
    expect('fixedBands' in omitted).toBe(false);
    expect(resolveEffectiveFixedBands(omitted)).toEqual(DEFAULT_FIXED_BANDS);
    expect(resolveEffectiveFixedBands(omitted, {
      timetable_band_default_morning_triage: '朝トリアージ・連絡枠',
      timetable_band_default_lunch_break: '昼休憩',
    })[0].label).toBe('朝トリアージ・連絡枠');
    expect(resolveEffectiveFixedBands(omitted, {
      timetable_band_default_morning_triage: '朝トリアージ・連絡枠',
      timetable_band_default_lunch_break: '昼休憩',
    })[2].label).toBe('昼休憩');

    const explicitEmpty = parseTimetableSettings(JSON.stringify({
      version: 1,
      updatedAt: 200,
      targetStatusIds: [2],
      fixedBands: [],
    }), statuses);
    expect(explicitEmpty.fixedBands).toEqual([]);
    expect(resolveEffectiveFixedBands(explicitEmpty, {
      timetable_band_default_morning_triage: '朝トリアージ・連絡枠',
    })).toEqual([]);
  });

  it('sorts valid fixedBands and filters out corrupt entries', () => {
    const parsed = parseTimetableSettings(JSON.stringify({
      version: 1,
      updatedAt: 300,
      targetStatusIds: [2],
      fixedBands: [
        { id: 'late', startMinutes: 720, endMinutes: 780, label: ' Lunch ', tone: 'break' },
        { id: 'early-long', startMinutes: 540, endMinutes: 600, label: 'Morning Long', tone: 'neutral' },
        { id: 'early-short', startMinutes: 540, endMinutes: 570, label: 'Morning Short', tone: 'neutral' },
        { id: 'out-of-range', startMinutes: 480, endMinutes: 540, label: 'Too early', tone: 'neutral' },
        { id: 'non-5m', startMinutes: 547, endMinutes: 600, label: 'Bad snap', tone: 'neutral' },
        { id: 'inverted', startMinutes: 600, endMinutes: 600, label: 'Zero len', tone: 'neutral' },
        { id: 'empty-label', startMinutes: 600, endMinutes: 630, label: '   ', tone: 'neutral' },
        { id: 'bad-tone', startMinutes: 600, endMinutes: 630, label: 'Bad tone', tone: 'danger' },
      ],
    }), statuses);

    expect(parsed.fixedBands).toEqual([
      { id: 'early-short', startMinutes: 540, endMinutes: 570, label: 'Morning Short', tone: 'neutral' },
      { id: 'early-long', startMinutes: 540, endMinutes: 600, label: 'Morning Long', tone: 'neutral' },
      { id: 'late', startMinutes: 720, endMinutes: 780, label: 'Lunch', tone: 'break' },
    ]);
  });

  it('validates fixed bands reporting empty labels and invalid time ranges', () => {
    expect(validateFixedBands([
      { id: 'ok', startMinutes: 540, endMinutes: 585, label: 'Triage', tone: 'neutral' },
      { id: 'bad-label', startMinutes: 600, endMinutes: 630, label: '  ', tone: 'neutral' },
      { id: 'bad-range', startMinutes: 720, endMinutes: 705, label: 'Inverted', tone: 'break' },
      { id: 'bad-snap', startMinutes: 547, endMinutes: 585, label: 'Unaligned', tone: 'neutral' },
    ])).toEqual([
      { index: 1, code: 'empty_label' },
      { index: 2, code: 'invalid_range' },
      { index: 3, code: 'invalid_range' },
    ]);
  });
});

describe('fixed band free-time (5-minute) bands', () => {
  const base = { id: 'b', startMinutes: 545, endMinutes: 590, label: 'Triage', tone: 'neutral' as const };

  it('accepts 5-minute aligned times and rejects minutes that are not multiples of 5', () => {
    expect(validateFixedBands([
      base,
      { ...base, id: 'odd-start', startMinutes: 547 },
      { ...base, id: 'odd-end', endMinutes: 593 },
      { ...base, id: 'inverted', startMinutes: 600, endMinutes: 600 },
    ], FULL_DAY_RANGE)).toEqual([
      { index: 1, code: 'invalid_range' },
      { index: 2, code: 'invalid_range' },
      { index: 3, code: 'invalid_range' },
    ]);
  });

  it('round-trips 5-minute bands and drops only corrupt or out-of-range entries', () => {
    const parsed = parseTimetableSettings(JSON.stringify({
      version: 1,
      fixedBands: [
        base,
        { ...base, id: 'odd', startMinutes: 547 },
        { ...base, id: 'negative', startMinutes: -5 },
        { ...base, id: 'over', endMinutes: 1445 },
      ],
    }), []);
    expect(parsed.fixedBands).toEqual([base]);
  });

  it('discards legacy active period fields on load', () => {
    const parsed = parseTimetableSettings(JSON.stringify({
      version: 1,
      fixedBands: [{ ...base, activeFrom: '2027-01-05', activeTo: '2027-01-07' }],
    }), []);
    expect(parsed.fixedBands).toEqual([base]);
    expect('activeFrom' in parsed.fixedBands![0]).toBe(false);
  });
});

describe('heavy interruption auto-shift settings and placement', () => {
  it('parses and resolves autoShiftOnHeavyInterrupt with safe fallback to true', () => {
    expect(parseAutoShiftOnHeavyInterrupt(true)).toBe(true);
    expect(parseAutoShiftOnHeavyInterrupt(false)).toBe(false);
    expect(parseAutoShiftOnHeavyInterrupt('true')).toBeUndefined();
    expect(parseAutoShiftOnHeavyInterrupt(1)).toBeUndefined();
    expect(parseAutoShiftOnHeavyInterrupt(undefined)).toBeUndefined();
    expect(resolveAutoShiftOnHeavyInterrupt(undefined)).toBe(true);
    expect(resolveAutoShiftOnHeavyInterrupt(false)).toBe(false);

    const parsedFalse = parseTimetableSettings(
      JSON.stringify({ version: 1, updatedAt: 10, targetStatusIds: [1], autoShiftOnHeavyInterrupt: false }),
      statuses,
    );
    expect(parsedFalse.autoShiftOnHeavyInterrupt).toBe(false);

    const parsedInvalid = parseTimetableSettings(
      JSON.stringify({ version: 1, updatedAt: 10, targetStatusIds: [1], autoShiftOnHeavyInterrupt: 'no' }),
      statuses,
    );
    expect(parsedInvalid.autoShiftOnHeavyInterrupt).toBeUndefined();
    expect(resolveAutoShiftOnHeavyInterrupt(parsedInvalid.autoShiftOnHeavyInterrupt)).toBe(true);

    const parsedLegacy = parseTimetableSettings(
      JSON.stringify({ version: 1, updatedAt: 10, targetStatusIds: [1] }),
      statuses,
    );
    expect(parsedLegacy.autoShiftOnHeavyInterrupt).toBeUndefined();
    expect(resolveAutoShiftOnHeavyInterrupt(parsedLegacy.autoShiftOnHeavyInterrupt)).toBe(true);
  });

  it('floors local minutes to the configured snap step', () => {
    expect(floorToSlotStep(614, 15)).toBe(600);
    expect(floorToSlotStep(615, 15)).toBe(615);
    expect(floorToSlotStep(614, 5)).toBe(610);
    expect(floorToSlotStep(614, 1)).toBe(614);
  });

  it('places a heavy interruption at the floored current time on an empty timeline', () => {
    const base = createEmptyTimetableDailyState('2026-05-01', 10);
    const result = placeHeavyInterruptSlot(base, 501, 614, 20, {
      snapMinutes: 15,
      durationMinutes: 30,
      autoShift: true,
    });

    expect(result.placed).toBe(true);
    expect(result.reason).toBeUndefined();
    expect(result.state.slots['501']).toEqual({ issueId: 501, startMinutes: 600, durationMinutes: 30 });
  });

  it('cascades only overlapping slots starting at or after the interruption when autoShift is enabled', () => {
    const base: TimetableDailyState = {
      ...createEmptyTimetableDailyState('2026-05-01', 10),
      slots: {
        '1': { issueId: 1, startMinutes: 570, durationMinutes: 45 },
        '2': { issueId: 2, startMinutes: 600, durationMinutes: 30 },
        '3': { issueId: 3, startMinutes: 600, durationMinutes: 15 },
        '4': { issueId: 4, startMinutes: 630, durationMinutes: 30 },
        '5': { issueId: 5, startMinutes: 720, durationMinutes: 30 },
      },
    };

    const result = placeHeavyInterruptSlot(base, 501, 614, 20, {
      snapMinutes: 15,
      durationMinutes: 30,
      autoShift: true,
    });

    expect(result.placed).toBe(true);
    expect(result.state.slots).toEqual({
      '1': { issueId: 1, startMinutes: 570, durationMinutes: 45 },
      '501': { issueId: 501, startMinutes: 600, durationMinutes: 30 },
      '2': { issueId: 2, startMinutes: 630, durationMinutes: 30 },
      '3': { issueId: 3, startMinutes: 660, durationMinutes: 15 },
      '4': { issueId: 4, startMinutes: 675, durationMinutes: 30 },
      '5': { issueId: 5, startMinutes: 720, durationMinutes: 30 },
    });
  });

  it('places overlapping at the current time without shifting existing slots when autoShift is disabled', () => {
    const base: TimetableDailyState = {
      ...createEmptyTimetableDailyState('2026-05-01', 10),
      slots: {
        '2': { issueId: 2, startMinutes: 600, durationMinutes: 30 },
      },
    };

    const result = placeHeavyInterruptSlot(base, 501, 614, 20, {
      snapMinutes: 15,
      durationMinutes: 30,
      autoShift: false,
    });

    expect(result.placed).toBe(true);
    expect(result.state.slots).toEqual({
      '2': { issueId: 2, startMinutes: 600, durationMinutes: 30 },
      '501': { issueId: 501, startMinutes: 600, durationMinutes: 30 },
    });
  });

  it('returns shift_overflow without mutating state when cascading shift exceeds the timeline end', () => {
    const base: TimetableDailyState = {
      ...createEmptyTimetableDailyState('2026-05-01', 10),
      slots: {
        '10': { issueId: 10, startMinutes: 1050, durationMinutes: 30 },
      },
    };

    const result = placeHeavyInterruptSlot(base, 501, 1050, 20, {
      snapMinutes: 15,
      durationMinutes: 30,
      autoShift: true,
      range: { startMinutes: 540, endMinutes: 1080 },
    });

    expect(result.placed).toBe(false);
    expect(result.reason).toBe('shift_overflow');
    expect(result.state).toBe(base);
    expect(result.state.slots['501']).toBeUndefined();
  });

  it('returns out_of_range without mutating state when floored current time or its end is outside the range', () => {
    const base = createEmptyTimetableDailyState('2026-05-01', 10);
    const early = placeHeavyInterruptSlot(base, 501, 535, 20, {
      snapMinutes: 15,
      durationMinutes: 30,
      autoShift: true,
      range: { startMinutes: 540, endMinutes: 1080 },
    });
    const late = placeHeavyInterruptSlot(base, 502, 1065, 20, {
      snapMinutes: 15,
      durationMinutes: 30,
      autoShift: true,
      range: { startMinutes: 540, endMinutes: 1080 },
    });

    expect(early).toEqual({ state: base, placed: false, reason: 'out_of_range' });
    expect(late).toEqual({ state: base, placed: false, reason: 'out_of_range' });
  });
});

describe('multi-day timeline settings, columns, and slotsByDate', () => {
  it('parses maxTimelineDays 1..5 and falls back to 5 for missing or invalid values', () => {
    expect(parseMaxTimelineDays(1)).toBe(1);
    expect(parseMaxTimelineDays(3)).toBe(3);
    expect(parseMaxTimelineDays(5)).toBe(5);
    expect(parseMaxTimelineDays(0)).toBeUndefined();
    expect(parseMaxTimelineDays(6)).toBeUndefined();
    expect(parseMaxTimelineDays(2.5)).toBeUndefined();
    expect(parseMaxTimelineDays('3')).toBeUndefined();
    expect(parseMaxTimelineDays(undefined)).toBeUndefined();
    expect(resolveMaxTimelineDays(undefined)).toBe(5);
    expect(resolveMaxTimelineDays(4)).toBe(4);
    expect(resolveMaxTimelineDays(9)).toBe(5);

    const parsedValid = parseTimetableSettings(JSON.stringify({
      version: 1,
      updatedAt: 50,
      maxTimelineDays: 3,
      targetStatusIds: [2],
    }), statuses);
    expect(parsedValid.maxTimelineDays).toBe(3);

    const parsedInvalid = parseTimetableSettings(JSON.stringify({
      version: 1,
      updatedAt: 50,
      maxTimelineDays: 6,
      targetStatusIds: [2],
    }), statuses);
    expect(parsedInvalid.maxTimelineDays).toBeUndefined();
    expect(parsedInvalid.targetStatusIds).toEqual([2]);

    expect(resolveDisplayTimelineDays(undefined, 5)).toBe(1);
    expect(resolveDisplayTimelineDays(4, 5)).toBe(4);
    expect(resolveDisplayTimelineDays(5, 3)).toBe(3);
    expect(resolveDisplayTimelineDays(0, 4)).toBe(1);
    expect(resolveDisplayTimelineDays(9, 2)).toBe(1);

    const parsedDisplay = parseTimetableSettings(JSON.stringify({
      version: 1,
      updatedAt: 60,
      maxTimelineDays: 4,
      displayTimelineDays: 3,
      targetStatusIds: [2],
    }), statuses);
    expect(parsedDisplay.maxTimelineDays).toBe(4);
    expect(parsedDisplay.displayTimelineDays).toBe(3);
  });

  it('shifts ISO dates deterministically in UTC across month, year, and leap day boundaries', () => {
    expect(shiftIsoDate('2026-05-01', -1)).toBe('2026-04-30');
    expect(shiftIsoDate('2027-01-01', -1)).toBe('2026-12-31');
    expect(shiftIsoDate('2024-02-28', 1)).toBe('2024-02-29');
    expect(shiftIsoDate('2024-03-01', -1)).toBe('2024-02-29');
    expect(shiftIsoDate('invalid', 1)).toBe('invalid');
    expect(shiftIsoDate('2026-02-30', 1)).toBe('2026-02-30');
  });

  it('builds day columns for 1..5 days and clamps requestedDays to 1..maxTimelineDays', () => {
    expect(buildTimelineDayColumns('2026-05-10', 1, 5)).toEqual([
      { date: '2026-05-10', offsetDays: 0, role: 'today' },
    ]);
    expect(buildTimelineDayColumns('2026-05-10', 2, 5)).toEqual([
      { date: '2026-05-09', offsetDays: -1, role: 'yesterday' },
      { date: '2026-05-10', offsetDays: 0, role: 'today' },
    ]);
    expect(buildTimelineDayColumns('2026-05-10', 3, 5)).toEqual([
      { date: '2026-05-09', offsetDays: -1, role: 'yesterday' },
      { date: '2026-05-10', offsetDays: 0, role: 'today' },
      { date: '2026-05-11', offsetDays: 1, role: 'future' },
    ]);
    expect(buildTimelineDayColumns('2026-05-10', 4, 5)).toEqual([
      { date: '2026-05-09', offsetDays: -1, role: 'yesterday' },
      { date: '2026-05-10', offsetDays: 0, role: 'today' },
      { date: '2026-05-11', offsetDays: 1, role: 'future' },
      { date: '2026-05-12', offsetDays: 2, role: 'future' },
    ]);
    expect(buildTimelineDayColumns('2026-05-10', 5, 5)).toEqual([
      { date: '2026-05-09', offsetDays: -1, role: 'yesterday' },
      { date: '2026-05-10', offsetDays: 0, role: 'today' },
      { date: '2026-05-11', offsetDays: 1, role: 'future' },
      { date: '2026-05-12', offsetDays: 2, role: 'future' },
      { date: '2026-05-13', offsetDays: 3, role: 'future' },
    ]);

    expect(buildTimelineDayColumns('2026-05-10', 5, 3)).toHaveLength(3);
    expect(buildTimelineDayColumns('2026-05-10', 0, 5)).toEqual([
      { date: '2026-05-10', offsetDays: 0, role: 'today' },
    ]);
    expect(buildTimelineDayColumns('2026-05-10', Number.NaN, 5)).toEqual([
      { date: '2026-05-10', offsetDays: 0, role: 'today' },
    ]);
  });

  it('places, moves across dates enforcing 1 issue = 1 slot, resizes, and removes slots per date', () => {
    const base: TimetableDailyState = {
      ...createEmptyTimetableDailyState('2026-05-10', 100),
      dailyLogs: { '10': { unrecordedSeconds: 120, recordedSeconds: 60, extensionCount: 1 } },
      timer: { mode: 'focus', issueId: 10, returnIssueId: null, startedAt: 50 },
    };

    let state = placeOrMoveSlotOnDate(base, '2026-05-10', 10, 600, 30, 110);
    state = placeOrMoveSlotOnDate(state, '2026-05-09', 20, 630, 45, 120);
    state = placeOrMoveSlotOnDate(state, '2026-05-11', 30, 540, 60, 130);

    expect(getSlotsForDate(state, '2026-05-10')['10']).toEqual({ issueId: 10, startMinutes: 600, durationMinutes: 30 });
    expect(getSlotsForDate(state, '2026-05-09')['20']).toEqual({ issueId: 20, startMinutes: 630, durationMinutes: 45 });
    expect(getSlotsForDate(state, '2026-05-11')['30']).toEqual({ issueId: 30, startMinutes: 540, durationMinutes: 60 });
    expect(getAllScheduledIssueIds(state)).toEqual(new Set([10, 20, 30]));

    const moved = placeOrMoveSlotOnDate(state, '2026-05-11', 20, 667, 45, 140, 15);
    expect(getSlotsForDate(moved, '2026-05-09')['20']).toBeUndefined();
    expect(getSlotsForDate(moved, '2026-05-11')['20']).toEqual({ issueId: 20, startMinutes: 660, durationMinutes: 45 });
    expect(moved.slots).toEqual(state.slots);
    expect(moved.dailyLogs).toEqual(base.dailyLogs);
    expect(moved.timer).toEqual(base.timer);

    const resized = resizeSlotOnDate(moved, '2026-05-11', 30, 90, 150, 15);
    expect(getSlotsForDate(resized, '2026-05-11')['30'].durationMinutes).toBe(90);
    expect(resizeSlotOnDate(resized, '2026-05-11', 999, 60, 160)).toBe(resized);
    expect(resizeSlotOnDate(resized, '2026-05-11', 30, 94, 165, 15)).toBe(resized);

    const removed = removeSlotOnDate(resized, '2026-05-11', 20, 170);
    expect(getSlotsForDate(removed, '2026-05-11')['20']).toBeUndefined();
    expect(getSlotsForDate(removed, '2026-05-11')['30']).toEqual({ issueId: 30, startMinutes: 540, durationMinutes: 90 });

    const deleted = removeDeletedIssues(removed, [30], 180);
    expect(deleted.slotsByDate).toBeUndefined();
    expect(deleted.slots).toEqual({ '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 } });
  });

  it('preserves legacy single-day slots and round-trips slotsByDate while deduplicating issues across dates', () => {
    const legacy = parseTimetableDailyState(JSON.stringify({
      version: 1,
      date: '2026-05-10',
      updatedAt: 200,
      slots: { '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 } },
      dailyLogs: {},
      timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
    }), '2026-05-10');
    expect(legacy.slots).toEqual({ '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 } });
    expect(legacy.slotsByDate).toBeUndefined();
    expect(extractSlotsByDate(legacy)).toEqual({
      '2026-05-10': { '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 } },
    });

    const multi = parseTimetableDailyState(JSON.stringify({
      version: 1,
      date: '2026-05-10',
      updatedAt: 300,
      slots: { '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 } },
      slotsByDate: {
        '2026-05-09': {
          '10': { issueId: 10, startMinutes: 540, durationMinutes: 30 },
          '20': { issueId: 20, startMinutes: 630, durationMinutes: 30 },
        },
        '2026-05-11': {
          '20': { issueId: 20, startMinutes: 700, durationMinutes: 45 },
          '30': { issueId: 30, startMinutes: 780, durationMinutes: 30 },
        },
        'not-a-date': {
          '40': { issueId: 40, startMinutes: 540, durationMinutes: 30 },
        },
      },
      dailyLogs: {},
      timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
    }), '2026-05-10');

    expect(multi.slots).toEqual({ '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 } });
    expect(multi.slotsByDate).toEqual({
      '2026-05-10': { '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 } },
      '2026-05-11': {
        '20': { issueId: 20, startMinutes: 700, durationMinutes: 45 },
        '30': { issueId: 30, startMinutes: 780, durationMinutes: 30 },
      },
    });
  });

  it('keeps other dates intact when clearAllSlots or clearUnclosedSlots runs on the active day', () => {
    let state = createEmptyTimetableDailyState('2026-05-10', 100);
    state = placeOrMoveSlotOnDate(state, '2026-05-09', 1, 540, 30, 110);
    state = placeOrMoveSlotOnDate(state, '2026-05-10', 2, 600, 30, 120);
    state = placeOrMoveSlotOnDate(state, '2026-05-10', 3, 660, 30, 130);
    state = placeOrMoveSlotOnDate(state, '2026-05-11', 4, 720, 30, 140);

    const clearedOpen = clearUnclosedSlots(state, new Set([3]), 150);
    expect(Object.keys(clearedOpen.slots)).toEqual(['3']);
    expect(Object.keys(getSlotsForDate(clearedOpen, '2026-05-09'))).toEqual(['1']);
    expect(Object.keys(getSlotsForDate(clearedOpen, '2026-05-11'))).toEqual(['4']);

    const clearedAll = clearAllSlots(clearedOpen, 160);
    expect(clearedAll.slots).toEqual({});
    expect(Object.keys(getSlotsForDate(clearedAll, '2026-05-09'))).toEqual(['1']);
    expect(Object.keys(getSlotsForDate(clearedAll, '2026-05-11'))).toEqual(['4']);
  });

  it('rolls over yesterday open slots to today preserving times while excluding closed issues', () => {
    let state = createEmptyTimetableDailyState('2026-05-10', 100);
    state = placeOrMoveSlotOnDate(state, '2026-05-09', 10, 600, 45, 110);
    state = placeOrMoveSlotOnDate(state, '2026-05-09', 11, 660, 30, 120);
    state = placeOrMoveSlotOnDate(state, '2026-05-10', 20, 600, 30, 130);

    expect(getYesterdayOpenSlots(state, '2026-05-10', new Set([11]))).toEqual([
      { issueId: 10, startMinutes: 600, durationMinutes: 45 },
    ]);

    const rolled = rolloverYesterdayOpenSlotsToToday(state, '2026-05-10', new Set([11]), 200);
    expect(rolled.slots).toEqual({
      '10': { issueId: 10, startMinutes: 600, durationMinutes: 45 },
      '20': { issueId: 20, startMinutes: 600, durationMinutes: 30 },
    });
    expect(getSlotsForDate(rolled, '2026-05-09')).toEqual({
      '11': { issueId: 11, startMinutes: 660, durationMinutes: 30 },
    });

    expect(rolloverYesterdayOpenSlotsToToday(rolled, '2026-05-10', new Set([11]), 300)).toBe(rolled);
  });

  describe('visibleWeekdays', () => {
    it('normalizes unsorted/duplicate weekdays and filters partial invalid entries', () => {
      expect(parseVisibleWeekdays([5, 1, 3, 1, 5])).toEqual([1, 3, 5]);
      expect(parseVisibleWeekdays([6, -1, 7, 1.5, '2', 0, 2])).toEqual([0, 2, 6]);
      expect(resolveVisibleWeekdays([5, 1])).toEqual([1, 5]);
    });

    it('falls back to all weekdays when missing, empty, invalid, or non-array', () => {
      const allDays = [0, 1, 2, 3, 4, 5, 6];
      expect(parseVisibleWeekdays(undefined)).toBeUndefined();
      expect(parseVisibleWeekdays([])).toBeUndefined();
      expect(parseVisibleWeekdays([-1, 7, 1.5, 'mon'])).toBeUndefined();
      expect(resolveVisibleWeekdays(undefined)).toEqual(allDays);
      expect(resolveVisibleWeekdays([])).toEqual(allDays);
    });

    it('toggles weekdays while preventing removal of the last remaining weekday', () => {
      expect(toggleVisibleWeekday([1, 2, 3], 2)).toEqual([1, 3]);
      expect(toggleVisibleWeekday([1, 5], 3)).toEqual([1, 3, 5]);
      expect(toggleVisibleWeekday([1], 1)).toEqual([1]);
    });

    it('persists valid visibleWeekdays in parseTimetableSettings and falls back on corrupt inputs', () => {
      const statuses: TimetableStatusOption[] = [{ id: 2, name: 'Today', isClosed: false }];
      const valid = parseTimetableSettings(JSON.stringify({
        version: 1,
        updatedAt: 100,
        targetStatusIds: [2],
        visibleWeekdays: [5, 1, 2, 3, 4, 9],
      }), statuses);
      const invalid = parseTimetableSettings(JSON.stringify({
        version: 1,
        updatedAt: 200,
        targetStatusIds: [2],
        intakeIssueId: 42,
        visibleWeekdays: [],
      }), statuses);
      expect(valid.visibleWeekdays).toEqual([1, 2, 3, 4, 5]);
      expect(invalid.visibleWeekdays).toBeUndefined();
      expect(invalid.intakeIssueId).toBe(42);
    });

    it('skips hidden weekdays in future columns starting from Friday', () => {
      expect(buildTimelineDayColumns('2026-05-08', 5, 5, [1, 2, 3, 4, 5])).toEqual([
        { date: '2026-05-07', offsetDays: -1, role: 'yesterday' },
        { date: '2026-05-08', offsetDays: 0, role: 'today' },
        { date: '2026-05-11', offsetDays: 3, role: 'future' },
        { date: '2026-05-12', offsetDays: 4, role: 'future' },
        { date: '2026-05-13', offsetDays: 5, role: 'future' },
      ]);
    });

    it('always includes today even when today weekday is hidden', () => {
      expect(buildTimelineDayColumns('2026-05-09', 1, 5, [1, 2, 3, 4, 5])).toEqual([
        { date: '2026-05-09', offsetDays: 0, role: 'today' },
      ]);
      expect(buildTimelineDayColumns('2026-05-09', 5, 5, [1, 2, 3, 4, 5])).toEqual([
        { date: '2026-05-08', offsetDays: -1, role: 'yesterday' },
        { date: '2026-05-09', offsetDays: 0, role: 'today' },
        { date: '2026-05-11', offsetDays: 2, role: 'future' },
        { date: '2026-05-12', offsetDays: 3, role: 'future' },
        { date: '2026-05-13', offsetDays: 4, role: 'future' },
      ]);
    });

    it('steps across full weeks when only one weekday is visible', () => {
      expect(buildTimelineDayColumns('2026-05-08', 4, 5, [1])).toEqual([
        { date: '2026-05-04', offsetDays: -4, role: 'yesterday' },
        { date: '2026-05-08', offsetDays: 0, role: 'today' },
        { date: '2026-05-11', offsetDays: 3, role: 'future' },
        { date: '2026-05-18', offsetDays: 10, role: 'future' },
      ]);
    });
  });

  describe('last scheduled past day', () => {
    it('computes UTC calendar day differences and returns null for invalid dates', () => {
      expect(diffIsoDates('2026-05-11', '2026-05-08')).toBe(-3);
      expect(diffIsoDates('2026-05-10', '2026-05-09')).toBe(-1);
      expect(diffIsoDates('2026-05-08', '2026-05-11')).toBe(3);
      expect(diffIsoDates('invalid', '2026-05-11')).toBeNull();
    });

    it('resolves the latest past date with at least one open slot skipping all-closed dates', () => {
      let state = createEmptyTimetableDailyState('2026-05-11', 100);
      state = placeOrMoveSlotOnDate(state, '2026-05-06', 10, 600, 30, 110);
      state = placeOrMoveSlotOnDate(state, '2026-05-08', 11, 600, 30, 120);
      state = placeOrMoveSlotOnDate(state, '2026-05-12', 12, 600, 30, 130);

      expect(resolveLastScheduledPastDate(state, '2026-05-11', new Set())).toBe('2026-05-08');
      expect(resolveLastScheduledPastDate(state, '2026-05-11', new Set([11]))).toBe('2026-05-06');
      expect(resolveLastScheduledPastDate(state, '2026-05-11', new Set([10, 11]))).toBeNull();
    });

    it('resolves the previous visible weekday when no past open slots exist', () => {
      expect(resolvePreviousVisibleDate('2026-05-11', [1, 2, 3, 4, 5])).toBe('2026-05-08');
      expect(resolvePreviousVisibleDate('2026-05-11', [0, 1, 2, 3, 4, 5, 6])).toBe('2026-05-10');
      expect(resolvePreviousVisibleDate('invalid', [1, 2, 3, 4, 5])).toBe('invalid');
    });

    it('uses pastDateOverride when valid and earlier than today, otherwise falls back to previous visible weekday', () => {
      expect(buildTimelineDayColumns('2026-05-11', 3, 5, [1, 2, 3, 4, 5], '2026-05-07')).toEqual([
        { date: '2026-05-07', offsetDays: -4, role: 'yesterday' },
        { date: '2026-05-11', offsetDays: 0, role: 'today' },
        { date: '2026-05-12', offsetDays: 1, role: 'future' },
      ]);
      expect(buildTimelineDayColumns('2026-05-11', 2, 5, [1, 2, 3, 4, 5], null)).toEqual([
        { date: '2026-05-08', offsetDays: -3, role: 'yesterday' },
        { date: '2026-05-11', offsetDays: 0, role: 'today' },
      ]);
      expect(buildTimelineDayColumns('2026-05-11', 2, 5, [1, 2, 3, 4, 5], '2026-05-12')).toEqual([
        { date: '2026-05-08', offsetDays: -3, role: 'yesterday' },
        { date: '2026-05-11', offsetDays: 0, role: 'today' },
      ]);
    });

    it('finds and rolls over open slots from the latest scheduled past date across a weekend', () => {
      let state = createEmptyTimetableDailyState('2026-05-11', 100);
      state = placeOrMoveSlotOnDate(state, '2026-05-08', 10, 600, 45, 110);
      state = placeOrMoveSlotOnDate(state, '2026-05-08', 11, 660, 30, 120);
      state = placeOrMoveSlotOnDate(state, '2026-05-11', 20, 600, 30, 130);

      expect(getYesterdayOpenSlots(state, '2026-05-11', new Set([11]))).toEqual([
        { issueId: 10, startMinutes: 600, durationMinutes: 45 },
      ]);

      const rolled = rolloverYesterdayOpenSlotsToToday(state, '2026-05-11', new Set([11]), 200);
      expect(rolled.slots).toEqual({
        '10': { issueId: 10, startMinutes: 600, durationMinutes: 45 },
        '20': { issueId: 20, startMinutes: 600, durationMinutes: 30 },
      });
      expect(getSlotsForDate(rolled, '2026-05-08')).toEqual({
        '11': { issueId: 11, startMinutes: 660, durationMinutes: 30 },
      });
    });
  });

  describe('multi-slot per issue foundation', () => {
    it('adds multiple slots for the same issue on the same day and across dates with unique IDs', () => {
      let state = createEmptyTimetableDailyState('2026-05-10', 100);
      expect(getSlotKey({ issueId: 10, startMinutes: 540, durationMinutes: 30 })).toBe('10');
      expect(generateNextSlotId(state, 10)).toBe('10');

      state = addSlotOnDate(state, '2026-05-10', 10, 540, 30, 110);
      state = addSlotOnDate(state, '2026-05-10', 10, 667, 45, 120, 15);
      state = addSlotOnDate(state, '2026-05-11', 10, 600, 60, 130);

      expect(state.slots).toEqual({
        '10': { issueId: 10, startMinutes: 540, durationMinutes: 30 },
        '10#2': { id: '10#2', issueId: 10, startMinutes: 660, durationMinutes: 45 },
      });
      expect(getSlotsForDate(state, '2026-05-11')).toEqual({
        '10#3': { id: '10#3', issueId: 10, startMinutes: 600, durationMinutes: 60 },
      });
    });

    it('moves, resizes, and removes only the targeted slotId while preserving siblings', () => {
      let state = createEmptyTimetableDailyState('2026-05-10', 100);
      state = addSlotOnDate(state, '2026-05-10', 10, 540, 30, 110);
      state = addSlotOnDate(state, '2026-05-10', 10, 660, 45, 120);
      expect(moveSlotByIdOnDate(state, '2026-05-10', 'missing', '2026-05-11', 600, 125)).toBe(state);

      const moved = moveSlotByIdOnDate(state, '2026-05-10', '10#2', '2026-05-11', 725, 130, 15);
      const resized = resizeSlotByIdOnDate(moved, '2026-05-11', '10#2', 90, 140, 15);
      const removed = removeSlotByIdOnDate(resized, '2026-05-10', '10', 150);

      expect(removed.slots).toEqual({});
      expect(getSlotsForDate(removed, '2026-05-11')).toEqual({
        '10#2': { id: '10#2', issueId: 10, startMinutes: 720, durationMinutes: 90 },
      });
    });

    it('round-trips same-day and cross-day sibling slots and deduplicates identical slot keys', () => {
      const parsed = parseTimetableDailyState(JSON.stringify({
        version: 1,
        date: '2026-05-10',
        updatedAt: 300,
        slots: {
          '10': { issueId: 10, startMinutes: 540, durationMinutes: 30 },
          '10#2': { id: '10#2', issueId: 10, startMinutes: 660, durationMinutes: 30 },
        },
        slotsByDate: {
          '2026-05-11': {
            '10#2': { id: '10#2', issueId: 10, startMinutes: 700, durationMinutes: 30 },
            '10#3': { id: '10#3', issueId: 10, startMinutes: 780, durationMinutes: 45 },
          },
        },
        dailyLogs: {},
        timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
      }), '2026-05-10');

      expect(Object.keys(parsed.slots)).toEqual(['10', '10#2']);
      expect(Object.keys(getSlotsForDate(parsed, '2026-05-11'))).toEqual(['10#3']);
    });

    it('deletes all sibling slots for a deleted issue across all dates', () => {
      let state = createEmptyTimetableDailyState('2026-05-10', 100);
      state = addSlotOnDate(state, '2026-05-10', 10, 540, 30, 110);
      state = addSlotOnDate(state, '2026-05-10', 10, 660, 30, 120);
      state = addSlotOnDate(state, '2026-05-11', 10, 600, 30, 130);
      state = addSlotOnDate(state, '2026-05-10', 20, 720, 30, 140);

      const deleted = removeDeletedIssues(state, [10], 150);
      expect(deleted.slots).toEqual({ '20': { issueId: 20, startMinutes: 720, durationMinutes: 30 } });
      expect(deleted.slotsByDate).toBeUndefined();
    });

    it('rolls over sibling past slots without overwriting an existing same-issue slot on today', () => {
      let state = createEmptyTimetableDailyState('2026-05-10', 100);
      state = addSlotOnDate(state, '2026-05-10', 10, 600, 30, 110);
      state = addSlotOnDate(state, '2026-05-09', 10, 540, 30, 120);
      state = addSlotOnDate(state, '2026-05-09', 10, 720, 45, 130);

      const rolled = rolloverYesterdayOpenSlotsToToday(state, '2026-05-10', new Set(), 200);
      expect(Object.values(rolled.slots).map((s) => s.startMinutes).sort((a, b) => a - b)).toEqual([540, 600, 720]);
      expect(getSlotsForDate(rolled, '2026-05-09')).toEqual({});
    });

    it('cascades heavy interruption shifts across sibling slots without clobbering them or other dates', () => {
      let state = createEmptyTimetableDailyState('2026-05-10', 100);
      state = addSlotOnDate(state, '2026-05-10', 10, 600, 30, 110);
      state = addSlotOnDate(state, '2026-05-10', 10, 630, 30, 120);
      state = addSlotOnDate(state, '2026-05-11', 99, 600, 30, 130);

      const res = placeHeavyInterruptSlot(state, 99, 600, 200, { snapMinutes: 15, durationMinutes: 30, autoShift: true });
      expect(res.placed).toBe(true);
      expect(res.state.slots['10'].startMinutes).toBe(630);
      expect(res.state.slots['10#2'].startMinutes).toBe(660);
      expect(getSlotsForDate(res.state, '2026-05-11')['99']).toEqual({
        issueId: 99,
        startMinutes: 600,
        durationMinutes: 30,
      });
    });
  });

  describe('showAllDayCalendarEvents setting', () => {
    it('defaults to true when omitted or invalid and preserves explicit boolean values', () => {
      expect(parseShowAllDayCalendarEvents(undefined)).toBeUndefined();
      expect(parseShowAllDayCalendarEvents('false')).toBeUndefined();
      expect(parseShowAllDayCalendarEvents(false)).toBe(false);
      expect(resolveShowAllDayCalendarEvents(undefined)).toBe(true);
      expect(resolveShowAllDayCalendarEvents(false)).toBe(false);

      const parsedDefault = parseTimetableSettings(
        JSON.stringify({ version: 1, updatedAt: 1, targetStatusIds: [1], showAllDayCalendarEvents: 'invalid' }),
        statuses,
      );
      expect(parsedDefault.showAllDayCalendarEvents).toBeUndefined();
      expect(resolveShowAllDayCalendarEvents(parsedDefault.showAllDayCalendarEvents)).toBe(true);

      const parsedOff = parseTimetableSettings(
        JSON.stringify({ version: 1, updatedAt: 2, targetStatusIds: [1], showAllDayCalendarEvents: false }),
        statuses,
      );
      expect(parsedOff.showAllDayCalendarEvents).toBe(false);
    });
  });
});
