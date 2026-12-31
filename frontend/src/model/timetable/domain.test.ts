import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FIXED_BANDS,
  TIMELINE_END_MINUTES,
  TIMELINE_START_MINUTES,
  createDefaultTimetableSettings,
  createEmptyTimetableDailyState,
} from './defaults';
import {
  addExtraIssueId,
  clearAllSlots,
  clearUnclosedSlots,
  detectOverlappingIssueIds,
  minutesToRedmineHours,
  needsRolloverConfirmation,
  parseTimetableDailyState,
  parseTimetableSettings,
  placeOrMoveSlot,
  prependExtraIssueId,
  removeSlot,
  resizeSlot,
  resolveDefaultTargetStatusIds,
  resolveEffectiveFixedBands,
  roundUpToFiveMinutes,
  shouldAcceptIncomingState,
  snapToQuarterHour,
  toggleTargetStatusId,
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

  it('snaps minutes to 15-minute boundaries', () => {
    expect(snapToQuarterHour(547)).toBe(540);
    expect(snapToQuarterHour(548)).toBe(555);
    expect(snapToQuarterHour(555)).toBe(555);
  });
});

describe('timetable slot manipulation and overlap detection', () => {
  it('places and moves a single slot per issue without mutating input or losing dailyLogs', () => {
    const base = {
      ...createEmptyTimetableDailyState('2026-05-01', 100),
      dailyLogs: { '10': { unrecordedSeconds: 300, recordedSeconds: 600, extensionCount: 1 } },
    };
    const placed = placeOrMoveSlot(base, 10, 547, 44, 200);
    expect(base.slots).toEqual({});
    expect(placed.slots).toEqual({
      '10': { issueId: 10, startMinutes: TIMELINE_START_MINUTES, durationMinutes: 45 },
    });

    const moved = placeOrMoveSlot(placed, 10, 1075, 60, 300);
    expect(Object.keys(moved.slots)).toEqual(['10']);
    expect(moved.slots['10']).toEqual({
      issueId: 10,
      startMinutes: TIMELINE_END_MINUTES - 15,
      durationMinutes: 15,
    });
    expect(moved.dailyLogs).toEqual(base.dailyLogs);
    expect(moved.updatedAt).toBe(300);
  });

  it('resizes slots with 15-minute snap, minimum 15, and end-of-day clamp', () => {
    const state = placeOrMoveSlot(createEmptyTimetableDailyState('2026-05-01', 100), 10, 1050, 15, 110);
    expect(resizeSlot(state, 10, 5, 120)).toBe(state);
    expect(resizeSlot(state, 10, 90, 130).slots['10'].durationMinutes).toBe(30);
    expect(resizeSlot(state, 999, 60, 140)).toBe(state);

    const mid = placeOrMoveSlot(createEmptyTimetableDailyState('2026-05-01', 100), 10, 600, 30, 110);
    expect(resizeSlot(mid, 10, 34, 120)).toBe(mid);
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

  it('detects overlapping slots using half-open intervals', () => {
    const overlapping = detectOverlappingIssueIds({
      '1': { issueId: 1, startMinutes: 540, durationMinutes: 30 },
      '2': { issueId: 2, startMinutes: 570, durationMinutes: 30 },
      '3': { issueId: 3, startMinutes: 585, durationMinutes: 30 },
    });
    expect([...overlapping].sort((a, b) => a - b)).toEqual([2, 3]);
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

  it('adds extra issue IDs uniquely while ignoring non-positive IDs and preserving other state', () => {
    const logs = { '10': { unrecordedSeconds: 120, recordedSeconds: 60, extensionCount: 1 } };
    const base = placeOrMoveSlot(
      { ...createEmptyTimetableDailyState('2026-05-01', 100), dailyLogs: logs },
      10,
      540,
      30,
      110,
    );

    const added = addExtraIssueId(base, 25, 200);
    expect(added.extraIssueIds).toEqual([25]);
    expect(added.slots).toEqual(base.slots);
    expect(added.dailyLogs).toEqual(logs);
    expect(addExtraIssueId(added, 25, 210)).toBe(added);
    expect(addExtraIssueId(added, 0, 220)).toBe(added);
    expect(addExtraIssueId(added, -5, 230)).toBe(added);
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
        { id: 'non-15m', startMinutes: 545, endMinutes: 600, label: 'Bad snap', tone: 'neutral' },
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
      { id: 'bad-snap', startMinutes: 545, endMinutes: 585, label: 'Unaligned', tone: 'neutral' },
    ])).toEqual([
      { index: 1, code: 'empty_label' },
      { index: 2, code: 'invalid_range' },
      { index: 3, code: 'invalid_range' },
    ]);
  });
});
