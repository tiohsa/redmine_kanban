import {
  DEFAULT_AUTO_SHIFT_ON_HEAVY_INTERRUPT,
  DEFAULT_DISPLAY_TIMELINE_DAYS,
  DEFAULT_LEFT_PANE_WIDTH_DOUBLE,
  DEFAULT_LEFT_PANE_WIDTH_SINGLE,
  DEFAULT_MAX_TIMELINE_DAYS,
  DEFAULT_SLOT_DURATION_MINUTES,
  DEFAULT_TIMELINE_SNAP_MINUTES,
  MAX_LEFT_PANE_WIDTH,
  MAX_TARGET_STATUSES,
  MAX_TIMELINE_DAYS,
  MINUTES_PER_DAY,
  MIN_LEFT_PANE_WIDTH,
  MIN_SLOT_DURATION_MINUTES,
  MIN_TARGET_STATUSES,
  MIN_TIMELINE_DAYS,
  MIN_TIMELINE_PANE_WIDTH,
  MIN_TIMELINE_RANGE_MINUTES,
  TIMELINE_DEFAULT_DURATION_OPTIONS,
  TIMELINE_END_MINUTES,
  TIMELINE_MAX_DAYS_OPTIONS,
  FIXED_BAND_STEP_MINUTES,
  TIMELINE_SNAP_MINUTES,
  TIMELINE_SNAP_OPTIONS,
  TIMELINE_START_MINUTES,
  createDefaultTimetableSettings,
  createEmptyTimetableDailyState,
  resolveDefaultFixedBands,
  resolveDefaultTargetStatusIds,
} from './defaults';
import {
  TIMETABLE_SCHEMA_VERSION,
  type FixedBand,
  type HeavyInterruptTemplate,
  type TimelineDayColumn,
  type TimelineDayRole,
  type TimelineRange,
  type TimetableDailyLog,
  type TimetableDailyState,
  type TimetableDefaultSlotDurationMinutes,
  type TimetableMaxDays,
  type TimetableSettings,
  type TimetableSlot,
  type TimetableSnapMinutes,
  type TimetableStatusOption,
  type TimetableTimerMode,
  type TimetableTimerState,
} from './types';

export { resolveDefaultFixedBands, resolveDefaultTargetStatusIds };

const VALID_TIMER_MODES: ReadonlySet<string> = new Set<TimetableTimerMode>([
  'idle',
  'focus',
  'light_interruption',
  'heavy_interruption',
]);

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isPositiveInt = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

const isNonNegativeFinite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

const isNonNegativeInt = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

export function toggleTargetStatusId(currentIds: number[], statusId: number): number[] {
  if (currentIds.includes(statusId)) {
    if (currentIds.length <= MIN_TARGET_STATUSES) return [...currentIds];
    return currentIds.filter((id) => id !== statusId);
  }
  if (currentIds.length >= MAX_TARGET_STATUSES) return [...currentIds];
  return [...currentIds, statusId];
}

export function roundUpToFiveMinutes(elapsedSeconds: number): number {
  if (!Number.isFinite(elapsedSeconds) || elapsedSeconds <= 0) return 5;
  return Math.max(5, Math.ceil(elapsedSeconds / 300) * 5);
}

export function minutesToRedmineHours(minutes: number): number {
  if (!Number.isFinite(minutes) || minutes <= 0) return 0;
  return Math.round((minutes / 60) * 100) / 100;
}

export function snapToQuarterHour(minutes: number): number {
  return Math.round(minutes / TIMELINE_SNAP_MINUTES) * TIMELINE_SNAP_MINUTES;
}

export function parseSnapMinutes(value: unknown): TimetableSnapMinutes | undefined {
  if (typeof value !== 'number' || !Number.isInteger(value)) return undefined;
  return (TIMELINE_SNAP_OPTIONS as readonly number[]).includes(value)
    ? (value as TimetableSnapMinutes)
    : undefined;
}

export function resolveSnapMinutes(snapMinutes: number | undefined): TimetableSnapMinutes {
  return parseSnapMinutes(snapMinutes) ?? DEFAULT_TIMELINE_SNAP_MINUTES;
}

export function parseDefaultSlotDurationMinutes(
  value: unknown,
): TimetableDefaultSlotDurationMinutes | undefined {
  if (typeof value !== 'number' || !Number.isInteger(value)) return undefined;
  return (TIMELINE_DEFAULT_DURATION_OPTIONS as readonly number[]).includes(value)
    ? (value as TimetableDefaultSlotDurationMinutes)
    : undefined;
}

export function resolveDefaultSlotDurationMinutes(
  durationMinutes: number | undefined,
): TimetableDefaultSlotDurationMinutes {
  return parseDefaultSlotDurationMinutes(durationMinutes) ?? DEFAULT_SLOT_DURATION_MINUTES;
}

export function parseAutoShiftOnHeavyInterrupt(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined;
}

export function resolveAutoShiftOnHeavyInterrupt(value: boolean | undefined): boolean {
  return parseAutoShiftOnHeavyInterrupt(value) ?? DEFAULT_AUTO_SHIFT_ON_HEAVY_INTERRUPT;
}

export function parseMaxTimelineDays(value: unknown): TimetableMaxDays | undefined {
  if (typeof value !== 'number' || !Number.isInteger(value)) return undefined;
  return (TIMELINE_MAX_DAYS_OPTIONS as readonly number[]).includes(value)
    ? (value as TimetableMaxDays)
    : undefined;
}

export function resolveMaxTimelineDays(value: number | undefined): TimetableMaxDays {
  return parseMaxTimelineDays(value) ?? DEFAULT_MAX_TIMELINE_DAYS;
}

export function resolveDisplayTimelineDays(
  displayDays: number | undefined,
  maxTimelineDays: number | undefined,
): TimetableMaxDays {
  const maxDays = resolveMaxTimelineDays(maxTimelineDays);
  const parsed = parseMaxTimelineDays(displayDays) ?? DEFAULT_DISPLAY_TIMELINE_DAYS;
  return clamp(parsed, MIN_TIMELINE_DAYS, maxDays) as TimetableMaxDays;
}

export function shiftIsoDate(isoDate: string, offsetDays: number): string {
  if (!ISO_DATE_PATTERN.test(isoDate) || !Number.isInteger(offsetDays)) return isoDate;
  const [year, month, day] = isoDate.split('-').map(Number);
  const baseUtc = new Date(Date.UTC(year, month - 1, day));
  if (
    baseUtc.getUTCFullYear() !== year
    || baseUtc.getUTCMonth() !== month - 1
    || baseUtc.getUTCDate() !== day
  ) {
    return isoDate;
  }
  const shifted = new Date(Date.UTC(year, month - 1, day + offsetDays));
  const y = String(shifted.getUTCFullYear()).padStart(4, '0');
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function buildTimelineDayColumns(
  today: string,
  requestedDays: number,
  maxTimelineDays?: number,
): TimelineDayColumn[] {
  const maxDays = resolveMaxTimelineDays(maxTimelineDays);
  const normalizedRequested = Number.isFinite(requestedDays) ? Math.floor(requestedDays) : MIN_TIMELINE_DAYS;
  const days = clamp(normalizedRequested, MIN_TIMELINE_DAYS, Math.min(maxDays, MAX_TIMELINE_DAYS));
  const offsets = days === 1
    ? [0]
    : Array.from({ length: days }, (_, index) => index - 1);

  return offsets.map((offsetDays) => {
    const role: TimelineDayRole = offsetDays < 0
      ? 'yesterday'
      : offsetDays === 0
        ? 'today'
        : 'future';
    return {
      date: shiftIsoDate(today, offsetDays),
      offsetDays,
      role,
    };
  });
}

function normalizeSlotsByDateMap(
  rawByDate: Record<string, Record<string, TimetableSlot>>,
  primaryDate: string,
): Record<string, Record<string, TimetableSlot>> {
  const seenIssueIds = new Set<number>();
  const normalized: Record<string, Record<string, TimetableSlot>> = {};

  const assignBucket = (date: string, bucket: Record<string, TimetableSlot> | undefined) => {
    if (!bucket || !ISO_DATE_PATTERN.test(date)) return;
    for (const slot of Object.values(bucket)) {
      if (seenIssueIds.has(slot.issueId)) continue;
      seenIssueIds.add(slot.issueId);
      if (!normalized[date]) {
        normalized[date] = {};
      }
      normalized[date][String(slot.issueId)] = slot;
    }
  };

  assignBucket(primaryDate, rawByDate[primaryDate]);

  const otherDates = Object.keys(rawByDate)
    .filter((date) => date !== primaryDate && ISO_DATE_PATTERN.test(date))
    .sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));

  for (const date of otherDates) {
    assignBucket(date, rawByDate[date]);
  }

  return normalized;
}

export function extractSlotsByDate(
  state: TimetableDailyState,
): Record<string, Record<string, TimetableSlot>> {
  const merged: Record<string, Record<string, TimetableSlot>> = {};
  if (state.slotsByDate) {
    for (const [date, bucket] of Object.entries(state.slotsByDate)) {
      if (ISO_DATE_PATTERN.test(date)) {
        merged[date] = { ...bucket };
      }
    }
  }
  merged[state.date] = { ...state.slots };
  return normalizeSlotsByDateMap(merged, state.date);
}

export function applySlotsByDate(
  state: TimetableDailyState,
  nextByDate: Record<string, Record<string, TimetableSlot>>,
  now: number,
): TimetableDailyState {
  const normalized = normalizeSlotsByDateMap(nextByDate, state.date);
  const todaySlots = normalized[state.date] ?? {};
  const hasOtherDates = Object.keys(normalized).some((date) => date !== state.date);
  const { slotsByDate: _ignoredSlotsByDate, ...rest } = state;

  return {
    ...rest,
    updatedAt: now,
    slots: todaySlots,
    ...(hasOtherDates ? { slotsByDate: normalized } : {}),
  };
}

export function getSlotsForDate(
  state: TimetableDailyState,
  date: string,
): Record<string, TimetableSlot> {
  if (date === state.date) return state.slots;
  const byDate = extractSlotsByDate(state);
  return byDate[date] ?? {};
}

export function getAllScheduledIssueIds(state: TimetableDailyState): Set<number> {
  const ids = new Set<number>();
  const byDate = extractSlotsByDate(state);
  for (const bucket of Object.values(byDate)) {
    for (const slot of Object.values(bucket)) {
      ids.add(slot.issueId);
    }
  }
  return ids;
}

export function getYesterdayOpenSlots(
  state: TimetableDailyState,
  today: string,
  closedIssueIds?: ReadonlySet<number>,
): TimetableSlot[] {
  const yesterday = shiftIsoDate(today, -1);
  if (yesterday === today) return [];
  const bucket = getSlotsForDate(state, yesterday);
  return Object.values(bucket).filter((slot) => !closedIssueIds?.has(slot.issueId));
}

export function rolloverYesterdayOpenSlotsToToday(
  state: TimetableDailyState,
  today: string,
  closedIssueIds: ReadonlySet<number> | undefined,
  now: number,
): TimetableDailyState {
  const yesterday = shiftIsoDate(today, -1);
  if (yesterday === today) return state;
  const openSlots = getYesterdayOpenSlots(state, today, closedIssueIds);
  if (openSlots.length === 0) return state;

  const nextByDate = extractSlotsByDate(state);
  const nextYesterday: Record<string, TimetableSlot> = { ...(nextByDate[yesterday] ?? {}) };
  const nextToday: Record<string, TimetableSlot> = { ...(nextByDate[today] ?? {}) };

  for (const slot of openSlots) {
    const key = String(slot.issueId);
    delete nextYesterday[key];
    nextToday[key] = { ...slot };
  }

  nextByDate[yesterday] = nextYesterday;
  nextByDate[today] = nextToday;

  return applySlotsByDate(state, nextByDate, now);
}

export const DEFAULT_TIMELINE_RANGE: TimelineRange = {
  startMinutes: TIMELINE_START_MINUTES,
  endMinutes: TIMELINE_END_MINUTES,
};

const isHourAligned = (value: number): boolean => value % 60 === 0;

export function parseTimelineRange(start: unknown, end: unknown): TimelineRange | undefined {
  if (typeof start !== 'number' || typeof end !== 'number') return undefined;
  if (!Number.isInteger(start) || !Number.isInteger(end)) return undefined;
  if (!isHourAligned(start) || !isHourAligned(end)) return undefined;
  if (start < 0 || end > MINUTES_PER_DAY) return undefined;
  if (end - start < MIN_TIMELINE_RANGE_MINUTES) return undefined;
  return { startMinutes: start, endMinutes: end };
}

export function resolveTimelineRange(
  settings: Pick<TimetableSettings, 'timelineStartMinutes' | 'timelineEndMinutes'>,
): TimelineRange {
  return parseTimelineRange(settings.timelineStartMinutes, settings.timelineEndMinutes) ?? DEFAULT_TIMELINE_RANGE;
}

export function isIntervalWithinRange(startMinutes: number, endMinutes: number, range: TimelineRange): boolean {
  return startMinutes >= range.startMinutes && endMinutes <= range.endMinutes;
}

export function filterSlotsWithinRange(
  slots: Record<string, TimetableSlot>,
  range: TimelineRange,
): Record<string, TimetableSlot> {
  return Object.fromEntries(
    Object.entries(slots).filter(([, slot]) =>
      isIntervalWithinRange(slot.startMinutes, slot.startMinutes + slot.durationMinutes, range)),
  );
}

export function countSlotsOutsideRange(slots: Record<string, TimetableSlot>, range: TimelineRange): number {
  return Object.keys(slots).length - Object.keys(filterSlotsWithinRange(slots, range)).length;
}

export function filterBandsWithinRange(bands: FixedBand[], range: TimelineRange): FixedBand[] {
  return bands.filter((band) => isIntervalWithinRange(band.startMinutes, band.endMinutes, range));
}

export function snapToSlotStep(
  minutes: number,
  snapMinutes: number = DEFAULT_TIMELINE_SNAP_MINUTES,
): number {
  const step = resolveSnapMinutes(snapMinutes);
  return Math.round(minutes / step) * step;
}

export function floorToSlotStep(
  minutes: number,
  snapMinutes: number = DEFAULT_TIMELINE_SNAP_MINUTES,
): number {
  const step = resolveSnapMinutes(snapMinutes);
  return Math.floor(minutes / step) * step;
}

export type PlaceHeavyInterruptSlotOptions = {
  snapMinutes?: number;
  durationMinutes?: number;
  autoShift?: boolean;
  range?: TimelineRange;
};

export type PlaceHeavyInterruptSlotResult = {
  state: TimetableDailyState;
  placed: boolean;
  reason?: 'out_of_range' | 'shift_overflow';
};

export function placeHeavyInterruptSlot(
  state: TimetableDailyState,
  issueId: number,
  localMinutes: number,
  now: number,
  options: PlaceHeavyInterruptSlotOptions = {},
): PlaceHeavyInterruptSlotResult {
  const range = options.range ?? DEFAULT_TIMELINE_RANGE;
  const startMinutes = floorToSlotStep(localMinutes, options.snapMinutes);
  const durationMinutes = resolveDefaultSlotDurationMinutes(options.durationMinutes);
  const interruptEnd = startMinutes + durationMinutes;

  if (startMinutes < range.startMinutes || interruptEnd > range.endMinutes) {
    return { state, placed: false, reason: 'out_of_range' };
  }

  const nextSlots: Record<string, TimetableSlot> = { ...state.slots };
  const autoShift = resolveAutoShiftOnHeavyInterrupt(options.autoShift);

  if (autoShift) {
    const candidates = Object.values(state.slots)
      .filter((slot) => slot.issueId !== issueId && slot.startMinutes >= startMinutes)
      .sort((a, b) => a.startMinutes - b.startMinutes || a.issueId - b.issueId);

    let cursorEnd = interruptEnd;
    for (const slot of candidates) {
      if (slot.startMinutes >= cursorEnd) break;
      const shiftedStart = cursorEnd;
      const shiftedEnd = shiftedStart + slot.durationMinutes;
      if (shiftedEnd > range.endMinutes) {
        return { state, placed: false, reason: 'shift_overflow' };
      }
      nextSlots[String(slot.issueId)] = {
        ...slot,
        startMinutes: shiftedStart,
      };
      cursorEnd = shiftedEnd;
    }
  }

  nextSlots[String(issueId)] = {
    issueId,
    startMinutes,
    durationMinutes,
  };

  const nextByDate = extractSlotsByDate(state);
  for (const [date, bucket] of Object.entries(nextByDate)) {
    if (date !== state.date && String(issueId) in bucket) {
      const updatedBucket = { ...bucket };
      delete updatedBucket[String(issueId)];
      nextByDate[date] = updatedBucket;
    }
  }
  nextByDate[state.date] = nextSlots;

  return {
    state: applySlotsByDate(state, nextByDate, now),
    placed: true,
  };
}

export function placeOrMoveSlotOnDate(
  state: TimetableDailyState,
  date: string,
  issueId: number,
  startMinutes: number,
  durationMinutes: number,
  now: number,
  snapMinutes: number = DEFAULT_TIMELINE_SNAP_MINUTES,
  range: TimelineRange = DEFAULT_TIMELINE_RANGE,
): TimetableDailyState {
  const targetDate = ISO_DATE_PATTERN.test(date) ? date : state.date;
  const maxStart = range.endMinutes - MIN_SLOT_DURATION_MINUTES;
  const clampedStart = clamp(snapToSlotStep(startMinutes, snapMinutes), range.startMinutes, maxStart);
  const rawDuration = Number.isFinite(durationMinutes) ? durationMinutes : DEFAULT_SLOT_DURATION_MINUTES;
  const maxDuration = range.endMinutes - clampedStart;
  const clampedDuration = clamp(Math.round(rawDuration), MIN_SLOT_DURATION_MINUTES, maxDuration);

  const key = String(issueId);
  const nextByDate = extractSlotsByDate(state);
  for (const [bucketDate, bucket] of Object.entries(nextByDate)) {
    if (bucketDate !== targetDate && key in bucket) {
      const updatedBucket = { ...bucket };
      delete updatedBucket[key];
      nextByDate[bucketDate] = updatedBucket;
    }
  }
  nextByDate[targetDate] = {
    ...(nextByDate[targetDate] ?? {}),
    [key]: {
      issueId,
      startMinutes: clampedStart,
      durationMinutes: clampedDuration,
    },
  };

  return applySlotsByDate(state, nextByDate, now);
}

export function placeOrMoveSlot(
  state: TimetableDailyState,
  issueId: number,
  startMinutes: number,
  durationMinutes: number,
  now: number,
  snapMinutes: number = DEFAULT_TIMELINE_SNAP_MINUTES,
  range: TimelineRange = DEFAULT_TIMELINE_RANGE,
): TimetableDailyState {
  return placeOrMoveSlotOnDate(state, state.date, issueId, startMinutes, durationMinutes, now, snapMinutes, range);
}

export function resizeSlotOnDate(
  state: TimetableDailyState,
  date: string,
  issueId: number,
  nextDurationMinutes: number,
  now: number,
  snapMinutes: number = DEFAULT_TIMELINE_SNAP_MINUTES,
  range: TimelineRange = DEFAULT_TIMELINE_RANGE,
): TimetableDailyState {
  const targetDate = ISO_DATE_PATTERN.test(date) ? date : state.date;
  const byDate = extractSlotsByDate(state);
  const bucket = byDate[targetDate];
  const key = String(issueId);
  const existing = bucket?.[key];
  if (!existing) return state;

  const maxDuration = Math.max(MIN_SLOT_DURATION_MINUTES, range.endMinutes - existing.startMinutes);
  const clampedDuration = clamp(snapToSlotStep(nextDurationMinutes, snapMinutes), MIN_SLOT_DURATION_MINUTES, maxDuration);
  if (clampedDuration === existing.durationMinutes) return state;

  byDate[targetDate] = {
    ...bucket,
    [key]: {
      ...existing,
      durationMinutes: clampedDuration,
    },
  };

  return applySlotsByDate(state, byDate, now);
}

export function resizeSlot(
  state: TimetableDailyState,
  issueId: number,
  nextDurationMinutes: number,
  now: number,
  snapMinutes: number = DEFAULT_TIMELINE_SNAP_MINUTES,
  range: TimelineRange = DEFAULT_TIMELINE_RANGE,
): TimetableDailyState {
  return resizeSlotOnDate(state, state.date, issueId, nextDurationMinutes, now, snapMinutes, range);
}

export function removeSlotOnDate(
  state: TimetableDailyState,
  date: string,
  issueId: number,
  now: number,
): TimetableDailyState {
  const targetDate = ISO_DATE_PATTERN.test(date) ? date : state.date;
  const byDate = extractSlotsByDate(state);
  const bucket = byDate[targetDate];
  const key = String(issueId);
  if (!bucket || !(key in bucket)) return state;

  const nextBucket = { ...bucket };
  delete nextBucket[key];
  byDate[targetDate] = nextBucket;

  return applySlotsByDate(state, byDate, now);
}

export function removeSlot(
  state: TimetableDailyState,
  issueId: number,
  now: number,
): TimetableDailyState {
  const key = String(issueId);
  const byDate = extractSlotsByDate(state);
  let changed = false;

  for (const [bucketDate, bucket] of Object.entries(byDate)) {
    if (key in bucket) {
      const nextBucket = { ...bucket };
      delete nextBucket[key];
      byDate[bucketDate] = nextBucket;
      changed = true;
    }
  }

  if (!changed) return state;
  return applySlotsByDate(state, byDate, now);
}

export function removeDeletedIssues(
  state: TimetableDailyState,
  issueIds: Iterable<number>,
  now: number,
): TimetableDailyState {
  const targetIds = new Set<number>();
  for (const id of issueIds) {
    if (isPositiveInt(id)) targetIds.add(id);
  }
  if (targetIds.size === 0) return state;

  let changed = false;
  const byDate = extractSlotsByDate(state);
  for (const [bucketDate, bucket] of Object.entries(byDate)) {
    let bucketChanged = false;
    const nextBucket = { ...bucket };
    for (const id of targetIds) {
      const key = String(id);
      if (key in nextBucket) {
        delete nextBucket[key];
        bucketChanged = true;
      }
    }
    if (bucketChanged) {
      byDate[bucketDate] = nextBucket;
      changed = true;
    }
  }

  let nextExtra = state.extraIssueIds;
  if (state.extraIssueIds && state.extraIssueIds.some((id) => targetIds.has(id))) {
    nextExtra = state.extraIssueIds.filter((id) => !targetIds.has(id));
    changed = true;
  }

  let nextTimer = state.timer;
  if (state.timer.mode !== 'idle' && state.timer.issueId !== null && targetIds.has(state.timer.issueId)) {
    nextTimer = { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null };
    changed = true;
  } else if (state.timer.returnIssueId !== null && targetIds.has(state.timer.returnIssueId)) {
    nextTimer = { ...state.timer, returnIssueId: null };
    changed = true;
  }

  if (!changed) return state;

  const { extraIssueIds: _ignoredExtra, ...rest } = state;
  return applySlotsByDate(
    {
      ...rest,
      timer: nextTimer,
      ...(nextExtra && nextExtra.length > 0 ? { extraIssueIds: nextExtra } : {}),
    },
    byDate,
    now,
  );
}

export function clearAllSlots(state: TimetableDailyState, now: number): TimetableDailyState {
  const byDate = extractSlotsByDate(state);
  byDate[state.date] = {};
  return applySlotsByDate(state, byDate, now);
}

export function clearUnclosedSlots(
  state: TimetableDailyState,
  closedIssueIds: ReadonlySet<number>,
  now: number,
): TimetableDailyState {
  const byDate = extractSlotsByDate(state);
  const nextSlots: Record<string, TimetableSlot> = {};
  for (const [key, slot] of Object.entries(state.slots)) {
    if (closedIssueIds.has(slot.issueId)) {
      nextSlots[key] = slot;
    }
  }
  byDate[state.date] = nextSlots;

  return applySlotsByDate(state, byDate, now);
}

export function prependExtraIssueId(
  state: TimetableDailyState,
  issueId: number,
  now: number,
): TimetableDailyState {
  if (!isPositiveInt(issueId)) return state;
  const current = state.extraIssueIds ?? [];
  if (current[0] === issueId) return state;

  return {
    ...state,
    updatedAt: now,
    extraIssueIds: [issueId, ...current.filter((id) => id !== issueId)],
  };
}

export function detectOverlappingIssueIds(slots: Record<string, TimetableSlot>): Set<number> {
  const list = Object.values(slots);
  const overlapping = new Set<number>();

  for (let i = 0; i < list.length; i += 1) {
    const a = list[i];
    const aEnd = a.startMinutes + a.durationMinutes;
    for (let j = i + 1; j < list.length; j += 1) {
      const b = list[j];
      const bEnd = b.startMinutes + b.durationMinutes;
      if (a.startMinutes < bEnd && b.startMinutes < aEnd) {
        overlapping.add(a.issueId);
        overlapping.add(b.issueId);
      }
    }
  }

  return overlapping;
}

export function needsRolloverConfirmation(state: TimetableDailyState, today: string): boolean {
  if (state.date === today) return false;
  if (state.timer.mode !== 'idle') return true;
  return Object.values(state.dailyLogs).some((log) => log.unrecordedSeconds > 0);
}

export function shouldAcceptIncomingState(currentUpdatedAt: number, incomingUpdatedAt: number): boolean {
  if (!Number.isFinite(incomingUpdatedAt)) return false;
  if (!Number.isFinite(currentUpdatedAt)) return true;
  return incomingUpdatedAt >= currentUpdatedAt;
}

function normalizeTargetStatusIds(value: unknown, statuses: TimetableStatusOption[]): number[] {
  if (!Array.isArray(value)) return resolveDefaultTargetStatusIds(statuses);
  const unique: number[] = [];
  for (const item of value) {
    if (isPositiveInt(item) && !unique.includes(item)) {
      unique.push(item);
      if (unique.length >= MAX_TARGET_STATUSES) break;
    }
  }
  return unique.length > 0 ? unique : resolveDefaultTargetStatusIds(statuses);
}

const POSITIVE_INT_KEY_PATTERN = /^[1-9]\d*$/;

function parseCustomFieldValues(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {};
  const result: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (!POSITIVE_INT_KEY_PATTERN.test(key)) continue;
    if (typeof entry === 'string') {
      result[key] = entry;
    } else if (typeof entry === 'number' && Number.isFinite(entry)) {
      result[key] = String(entry);
    }
  }
  return result;
}

function parseHeavyInterruptTemplates(value: unknown): HeavyInterruptTemplate[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const seenIds = new Set<string>();
  const templates: HeavyInterruptTemplate[] = [];

  for (const item of value) {
    if (!isRecord(item)) continue;
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    const name = typeof item.name === 'string' ? item.name.trim() : '';
    if (!id || !name || seenIds.has(id)) continue;
    seenIds.add(id);

    templates.push({
      id,
      name,
      subjectPrefix: typeof item.subjectPrefix === 'string' ? item.subjectPrefix : '',
      projectId: isPositiveInt(item.projectId) ? item.projectId : null,
      trackerId: isPositiveInt(item.trackerId) ? item.trackerId : null,
      priorityId: isPositiveInt(item.priorityId) ? item.priorityId : null,
      statusId: isPositiveInt(item.statusId) ? item.statusId : null,
      parentIssueId: isPositiveInt(item.parentIssueId) ? item.parentIssueId : null,
      customFieldValues: parseCustomFieldValues(item.customFieldValues),
    });
  }

  return templates.length > 0 ? templates : undefined;
}

export type FixedBandValidationError = {
  index: number;
  code: 'empty_label' | 'invalid_range';
};

export const FULL_DAY_RANGE: TimelineRange = { startMinutes: 0, endMinutes: MINUTES_PER_DAY };

const isValidBandMinute = (value: unknown, bounds: TimelineRange = DEFAULT_TIMELINE_RANGE): value is number =>
  typeof value === 'number'
  && Number.isInteger(value)
  && value >= bounds.startMinutes
  && value <= bounds.endMinutes
  && value % FIXED_BAND_STEP_MINUTES === 0;

export function resolveEffectiveFixedBands(
  settings: TimetableSettings,
  labels?: Record<string, string>,
): FixedBand[] {
  return settings.fixedBands !== undefined ? settings.fixedBands : resolveDefaultFixedBands(labels);
}

export function validateFixedBands(
  bands: FixedBand[],
  bounds: TimelineRange = DEFAULT_TIMELINE_RANGE,
): FixedBandValidationError[] {
  const errors: FixedBandValidationError[] = [];

  for (let index = 0; index < bands.length; index += 1) {
    const band = bands[index];
    if (band.label.trim().length === 0) {
      errors.push({ index, code: 'empty_label' });
    }
    if (
      !isValidBandMinute(band.startMinutes, bounds)
      || !isValidBandMinute(band.endMinutes, bounds)
      || band.endMinutes <= band.startMinutes
    ) {
      errors.push({ index, code: 'invalid_range' });
    }
  }

  return errors;
}

function parseFixedBands(value: unknown, bounds: TimelineRange): FixedBand[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const seenIds = new Set<string>();
  const bands: FixedBand[] = [];

  for (const item of value) {
    if (!isRecord(item)) continue;
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    const label = typeof item.label === 'string' ? item.label.trim() : '';
    const tone = item.tone;
    if (!id || !label || seenIds.has(id)) continue;
    if (tone !== 'neutral' && tone !== 'break') continue;
    if (
      !isValidBandMinute(item.startMinutes, bounds)
      || !isValidBandMinute(item.endMinutes, bounds)
      || item.endMinutes <= item.startMinutes
    ) {
      continue;
    }
    seenIds.add(id);
    bands.push({
      id,
      startMinutes: item.startMinutes,
      endMinutes: item.endMinutes,
      label,
      tone,
    });
  }

  return bands.sort((a, b) => (
    a.startMinutes !== b.startMinutes
      ? a.startMinutes - b.startMinutes
      : a.endMinutes - b.endMinutes
  ));
}

export function parseLeftPaneWidth(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return undefined;
  return Math.round(clamp(value, MIN_LEFT_PANE_WIDTH, MAX_LEFT_PANE_WIDTH));
}

export function resolveLeftPaneWidth(
  configuredWidth: number | undefined,
  columnCount: number,
  canvasWidth?: number,
): number {
  const base = configuredWidth !== undefined && Number.isFinite(configuredWidth) && configuredWidth > 0
    ? clamp(Math.round(configuredWidth), MIN_LEFT_PANE_WIDTH, MAX_LEFT_PANE_WIDTH)
    : (columnCount >= 2 ? DEFAULT_LEFT_PANE_WIDTH_DOUBLE : DEFAULT_LEFT_PANE_WIDTH_SINGLE);

  if (canvasWidth !== undefined && Number.isFinite(canvasWidth) && canvasWidth > 0) {
    if (canvasWidth >= MIN_LEFT_PANE_WIDTH + MIN_TIMELINE_PANE_WIDTH) {
      return clamp(base, MIN_LEFT_PANE_WIDTH, Math.floor(canvasWidth - MIN_TIMELINE_PANE_WIDTH));
    }
    return Math.max(1, Math.min(base, Math.floor(canvasWidth * 0.5)));
  }

  return base;
}

export function resolveOrderedTargetStatusIds(
  targetStatusIds: number[],
  boardColumns: ReadonlyArray<{ id: number }>,
): number[] {
  const orderIndex = new Map<number, number>();
  boardColumns.forEach((col, index) => {
    if (!orderIndex.has(col.id)) orderIndex.set(col.id, index);
  });

  const unique: number[] = [];
  for (const id of targetStatusIds) {
    if (!unique.includes(id)) unique.push(id);
  }

  return unique.sort((a, b) => {
    const aIdx = orderIndex.get(a);
    const bIdx = orderIndex.get(b);
    if (aIdx !== undefined && bIdx !== undefined) return aIdx - bIdx;
    if (aIdx !== undefined) return -1;
    if (bIdx !== undefined) return 1;
    return 0;
  });
}

export function assignExtraIssueColumnIndex(
  issueStatusId: number,
  orderedTargetStatusIds: number[],
  boardColumns: ReadonlyArray<{ id: number }>,
): number {
  if (orderedTargetStatusIds.length <= 1) return 0;
  if (issueStatusId === orderedTargetStatusIds[0]) return 0;
  if (issueStatusId === orderedTargetStatusIds[1]) return 1;

  const issueIdx = boardColumns.findIndex((col) => col.id === issueStatusId);
  const col1Idx = boardColumns.findIndex((col) => col.id === orderedTargetStatusIds[1]);
  if (issueIdx !== -1 && col1Idx !== -1 && issueIdx >= col1Idx) {
    return 1;
  }
  return 0;
}

export function parseTimetableSettings(
  raw: string | null,
  statuses: TimetableStatusOption[],
): TimetableSettings {
  const fallback = createDefaultTimetableSettings(statuses, 0);
  if (raw === null) return fallback;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return fallback;
  }

  if (!isRecord(parsed) || parsed.version !== TIMETABLE_SCHEMA_VERSION) {
    return fallback;
  }

  const heavyInterruptTemplates = parseHeavyInterruptTemplates(parsed.heavyInterruptTemplates);
  const timelineRange = parseTimelineRange(parsed.timelineStartMinutes, parsed.timelineEndMinutes);
  const retainedBandBounds = timelineRange ? FULL_DAY_RANGE : DEFAULT_TIMELINE_RANGE;
  const fixedBands = parseFixedBands(parsed.fixedBands, retainedBandBounds);
  const leftPaneWidth = parseLeftPaneWidth(parsed.leftPaneWidth);
  const snapMinutes = parseSnapMinutes(parsed.snapMinutes);
  const defaultSlotDurationMinutes = parseDefaultSlotDurationMinutes(parsed.defaultSlotDurationMinutes);
  const autoShiftOnHeavyInterrupt = parseAutoShiftOnHeavyInterrupt(parsed.autoShiftOnHeavyInterrupt);
  const maxTimelineDays = parseMaxTimelineDays(parsed.maxTimelineDays);
  const displayTimelineDays = parseMaxTimelineDays(parsed.displayTimelineDays);

  return {
    version: TIMETABLE_SCHEMA_VERSION,
    updatedAt: isNonNegativeFinite(parsed.updatedAt) ? parsed.updatedAt : 0,
    intakeIssueId: isPositiveInt(parsed.intakeIssueId) ? parsed.intakeIssueId : null,
    defaultActivityId: isPositiveInt(parsed.defaultActivityId) ? parsed.defaultActivityId : null,
    startStatusId: isPositiveInt(parsed.startStatusId) ? parsed.startStatusId : null,
    completeStatusId: isPositiveInt(parsed.completeStatusId) ? parsed.completeStatusId : null,
    targetStatusIds: normalizeTargetStatusIds(parsed.targetStatusIds, statuses),
    ...(leftPaneWidth !== undefined ? { leftPaneWidth } : {}),
    ...(snapMinutes !== undefined ? { snapMinutes } : {}),
    ...(defaultSlotDurationMinutes !== undefined ? { defaultSlotDurationMinutes } : {}),
    ...(autoShiftOnHeavyInterrupt !== undefined ? { autoShiftOnHeavyInterrupt } : {}),
    ...(timelineRange
      ? { timelineStartMinutes: timelineRange.startMinutes, timelineEndMinutes: timelineRange.endMinutes }
      : {}),
    ...(maxTimelineDays !== undefined ? { maxTimelineDays } : {}),
    ...(displayTimelineDays !== undefined ? { displayTimelineDays } : {}),
    ...(heavyInterruptTemplates ? { heavyInterruptTemplates } : {}),
    ...(fixedBands !== undefined ? { fixedBands } : {}),
  };
}

function parseSlots(value: unknown): Record<string, TimetableSlot> {
  if (!isRecord(value)) return {};
  const slots: Record<string, TimetableSlot> = {};

  for (const entry of Object.values(value)) {
    if (!isRecord(entry)) continue;
    if (!isPositiveInt(entry.issueId)) continue;
    if (!isNonNegativeFinite(entry.startMinutes)) continue;
    if (typeof entry.durationMinutes !== 'number' || !Number.isFinite(entry.durationMinutes) || entry.durationMinutes <= 0) {
      continue;
    }
    slots[String(entry.issueId)] = {
      issueId: entry.issueId,
      startMinutes: entry.startMinutes,
      durationMinutes: entry.durationMinutes,
    };
  }

  return slots;
}

function parseDailyLogs(value: unknown): Record<string, TimetableDailyLog> {
  if (!isRecord(value)) return {};
  const logs: Record<string, TimetableDailyLog> = {};

  for (const [key, entry] of Object.entries(value)) {
    if (!isRecord(entry)) continue;
    logs[key] = {
      unrecordedSeconds: isNonNegativeFinite(entry.unrecordedSeconds) ? entry.unrecordedSeconds : 0,
      recordedSeconds: isNonNegativeFinite(entry.recordedSeconds) ? entry.recordedSeconds : 0,
      extensionCount: isNonNegativeInt(entry.extensionCount) ? entry.extensionCount : 0,
    };
  }

  return logs;
}

function parseTimer(value: unknown): TimetableTimerState {
  const idle: TimetableTimerState = {
    mode: 'idle',
    issueId: null,
    returnIssueId: null,
    startedAt: null,
  };
  if (!isRecord(value) || typeof value.mode !== 'string' || !VALID_TIMER_MODES.has(value.mode)) {
    return idle;
  }

  const mode = value.mode as TimetableTimerMode;
  if (mode === 'idle') return idle;

  const issueId = isPositiveInt(value.issueId) ? value.issueId : null;
  const startedAt = isNonNegativeFinite(value.startedAt) ? value.startedAt : null;
  if (issueId === null || startedAt === null) return idle;

  return {
    mode,
    issueId,
    returnIssueId: isPositiveInt(value.returnIssueId) ? value.returnIssueId : null,
    startedAt,
  };
}

function parseExtraIssueIds(value: unknown): number[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const unique: number[] = [];
  for (const item of value) {
    if (isPositiveInt(item) && !unique.includes(item)) {
      unique.push(item);
    }
  }
  return unique.length > 0 ? unique : undefined;
}

export function parseTimetableDailyState(
  raw: string | null,
  fallbackDate: string,
): TimetableDailyState {
  const fallback = createEmptyTimetableDailyState(fallbackDate, 0);
  if (raw === null) return fallback;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return fallback;
  }

  if (!isRecord(parsed) || parsed.version !== TIMETABLE_SCHEMA_VERSION) {
    return fallback;
  }

  const date = typeof parsed.date === 'string' && ISO_DATE_PATTERN.test(parsed.date)
    ? parsed.date
    : fallbackDate;
  const extraIssueIds = parseExtraIssueIds(parsed.extraIssueIds);
  const parsedSlots = parseSlots(parsed.slots);
  const rawSlotsByDate: Record<string, Record<string, TimetableSlot>> = {};
  if (isRecord(parsed.slotsByDate)) {
    for (const [bucketDate, bucketValue] of Object.entries(parsed.slotsByDate)) {
      if (!ISO_DATE_PATTERN.test(bucketDate)) continue;
      rawSlotsByDate[bucketDate] = parseSlots(bucketValue);
    }
  }
  rawSlotsByDate[date] = parsedSlots;
  const normalizedByDate = normalizeSlotsByDateMap(rawSlotsByDate, date);
  const hasOtherDates = Object.keys(normalizedByDate).some((bucketDate) => bucketDate !== date);

  return {
    version: TIMETABLE_SCHEMA_VERSION,
    date,
    updatedAt: isNonNegativeFinite(parsed.updatedAt) ? parsed.updatedAt : 0,
    slots: normalizedByDate[date] ?? {},
    ...(hasOtherDates ? { slotsByDate: normalizedByDate } : {}),
    dailyLogs: parseDailyLogs(parsed.dailyLogs),
    timer: parseTimer(parsed.timer),
    ...(extraIssueIds ? { extraIssueIds } : {}),
  };
}
