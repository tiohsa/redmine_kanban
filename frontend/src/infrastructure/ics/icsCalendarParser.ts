import ICAL from 'ical.js';
import {
  JST_OFFSET_MS,
  MAX_ICS_FILE_SIZE_BYTES,
  createAllDayEventsForTargetDates,
  isValidCalendarDateKey,
  jstDateBoundsUtcMs,
  normalizeCalendarEventTitle,
  splitEventAcrossJstDates,
  type CalendarEvent,
  type CalendarEventsByDate,
  type CalendarImportErrorCode,
  type CalendarImportResult,
} from '../../model/timetable/calendarEvents';

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const MS_PER_MINUTE = 60 * 1000;
const MAX_RECURRENCE_ITERATIONS = 10000;

const WINDOWS_TO_IANA_TZ: Record<string, string> = {
  'tokyo standard time': 'Asia/Tokyo',
  utc: 'UTC',
  'gmt standard time': 'Europe/London',
  'eastern standard time': 'America/New_York',
  'pacific standard time': 'America/Los_Angeles',
  'central standard time': 'America/Chicago',
  'china standard time': 'Asia/Shanghai',
  'korea standard time': 'Asia/Seoul',
  'singapore standard time': 'Asia/Singapore',
  'aus eastern standard time': 'Australia/Sydney',
  'w. europe standard time': 'Europe/Berlin',
  'central europe standard time': 'Europe/Budapest',
};

export function validateIcsFileMeta(file: { name: string; size: number }): CalendarImportErrorCode | null {
  if (!/\.ics$/i.test(file.name.trim())) {
    return 'invalid_extension';
  }
  if (!Number.isFinite(file.size) || file.size > MAX_ICS_FILE_SIZE_BYTES) {
    return 'file_too_large';
  }
  return null;
}

function formatDateParts(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function formatTimeIso(time: ICAL.Time, utcMs: number): string {
  if (time.isDate) {
    return formatDateParts(time.year, time.month, time.day);
  }
  return new Date(utcMs).toISOString();
}

function computeIanaOffsetMs(utcMs: number, timeZone: string): number | null {
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour12: false,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    const parts = formatter.formatToParts(new Date(utcMs));
    const lookup: Record<string, number> = {};
    for (const part of parts) {
      if (part.type !== 'literal') {
        lookup[part.type] = Number(part.value);
      }
    }
    const hour = lookup.hour === 24 ? 0 : lookup.hour;
    const asUtc = Date.UTC(lookup.year, lookup.month - 1, lookup.day, hour, lookup.minute, lookup.second);
    return asUtc - utcMs;
  } catch {
    return null;
  }
}

function resolveIanaTimezone(rawTzid: string): string | null {
  const trimmed = rawTzid.trim();
  if (!trimmed) return null;
  const mapped = WINDOWS_TO_IANA_TZ[trimmed.toLowerCase()];
  if (mapped) return mapped;
  return computeIanaOffsetMs(Date.UTC(2027, 0, 1), trimmed) !== null ? trimmed : null;
}

function wallClockToUtcMs(time: ICAL.Time, ianaTz: string): number | null {
  const guessUtcMs = Date.UTC(time.year, time.month - 1, time.day, time.hour, time.minute, time.second);
  const firstOffset = computeIanaOffsetMs(guessUtcMs, ianaTz);
  if (firstOffset === null) return null;
  const adjustedUtcMs = guessUtcMs - firstOffset;
  const secondOffset = computeIanaOffsetMs(adjustedUtcMs, ianaTz);
  if (secondOffset === null) return adjustedUtcMs;
  return guessUtcMs - secondOffset;
}

function buildTimezoneMap(calendar: ICAL.Component): Map<string, ICAL.Timezone> {
  const map = new Map<string, ICAL.Timezone>();
  for (const tzComp of calendar.getAllSubcomponents('vtimezone')) {
    const tzid = tzComp.getFirstPropertyValue('tzid');
    if (typeof tzid === 'string' && tzid.trim().length > 0) {
      const normalized = tzid.trim();
      map.set(normalized.toLowerCase(), new ICAL.Timezone({ component: tzComp, tzid: normalized }));
    }
  }
  return map;
}

function getRawTzid(prop: ICAL.Property | null, time: ICAL.Time): string | null {
  const param = prop?.getParameter('tzid');
  if (typeof param === 'string' && param.trim().length > 0) {
    return param.trim();
  }
  const zoneTzid = time.zone?.tzid;
  if (typeof zoneTzid === 'string' && zoneTzid.length > 0 && zoneTzid !== 'floating') {
    return zoneTzid;
  }
  return null;
}

function resolveTimeToUtcMs(
  time: ICAL.Time,
  rawTzid: string | null,
  vtimezoneMap: Map<string, ICAL.Timezone>,
): number {
  const rawUtcMs = Date.UTC(time.year, time.month - 1, time.day, time.hour, time.minute, time.second);
  if (time.isDate) {
    return rawUtcMs - JST_OFFSET_MS;
  }
  if (time.zone === ICAL.Timezone.utcTimezone || rawTzid?.toUpperCase() === 'UTC') {
    return rawUtcMs;
  }
  if (rawTzid) {
    const embedded = vtimezoneMap.get(rawTzid.toLowerCase());
    if (embedded) {
      const cloned = time.clone();
      ICAL.Timezone.convert_time(cloned, embedded, ICAL.Timezone.utcTimezone);
      return Date.UTC(
        cloned.year,
        cloned.month - 1,
        cloned.day,
        cloned.hour,
        cloned.minute,
        cloned.second,
      );
    }
    const ianaTz = resolveIanaTimezone(rawTzid);
    if (ianaTz) {
      const resolved = wallClockToUtcMs(time, ianaTz);
      if (resolved !== null) return resolved;
    }
  }
  return rawUtcMs - JST_OFFSET_MS;
}

function buildOccurrenceKey(
  time: ICAL.Time,
  rawTzid: string | null,
  vtimezoneMap: Map<string, ICAL.Timezone>,
): string {
  if (time.isDate) {
    return `date:${formatDateParts(time.year, time.month, time.day)}`;
  }
  return `ts:${String(resolveTimeToUtcMs(time, rawTzid, vtimezoneMap))}`;
}

function addEventDurationMs(startTime: ICAL.Time, startMs: number, eventComp: ICAL.Component, vtimezoneMap: Map<string, ICAL.Timezone>): number {
  const dtendProp = eventComp.getFirstProperty('dtend');
  if (dtendProp) {
    const endTime = dtendProp.getFirstValue();
    if (endTime instanceof ICAL.Time) {
      const endTzid = getRawTzid(dtendProp, endTime);
      return resolveTimeToUtcMs(endTime, endTzid, vtimezoneMap);
    }
  }
  const durationValue = eventComp.getFirstPropertyValue('duration');
  if (durationValue instanceof ICAL.Duration) {
    return startMs + durationValue.toSeconds() * 1000;
  }
  return startTime.isDate ? startMs + MS_PER_DAY : startMs;
}

function getAllDayEndDate(startTime: ICAL.Time, eventComp: ICAL.Component): string {
  const dtendValue = eventComp.getFirstPropertyValue('dtend');
  if (dtendValue instanceof ICAL.Time) {
    return formatDateParts(dtendValue.year, dtendValue.month, dtendValue.day);
  }
  const durationValue = eventComp.getFirstPropertyValue('duration');
  if (durationValue instanceof ICAL.Duration) {
    const endTime = startTime.clone();
    endTime.addDuration(durationValue);
    return formatDateParts(endTime.year, endTime.month, endTime.day);
  }
  const nextDay = startTime.clone();
  nextDay.adjust(1, 0, 0, 0);
  return formatDateParts(nextDay.year, nextDay.month, nextDay.day);
}

function collectExdateKeys(eventComp: ICAL.Component, vtimezoneMap: Map<string, ICAL.Timezone>): Set<string> {
  const keys = new Set<string>();
  for (const prop of eventComp.getAllProperties('exdate')) {
    for (const value of prop.getValues()) {
      if (value instanceof ICAL.Time) {
        const rawTzid = getRawTzid(prop, value);
        keys.add(buildOccurrenceKey(value, rawTzid, vtimezoneMap));
      }
    }
  }
  return keys;
}

function isCancelled(eventComp: ICAL.Component): boolean {
  const status = eventComp.getFirstPropertyValue('status');
  return typeof status === 'string' && status.trim().toUpperCase() === 'CANCELLED';
}

function readUid(eventComp: ICAL.Component, fallbackIndex: number): string {
  const uid = eventComp.getFirstPropertyValue('uid');
  if (typeof uid === 'string' && uid.trim().length > 0) {
    return uid.trim();
  }
  return `event-${fallbackIndex}`;
}

function readTitle(eventComp: ICAL.Component): string {
  const summary = eventComp.getFirstPropertyValue('summary');
  return normalizeCalendarEventTitle(typeof summary === 'string' ? summary : null);
}

function addDaysToDateKey(dateKey: string, days: number): string {
  const [year, month, day] = dateKey.split('-').map(Number);
  const shifted = new Date(Date.UTC(year, month - 1, day + days));
  return formatDateParts(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, shifted.getUTCDate());
}

function emitEvent(
  eventsByDate: CalendarEventsByDate,
  date: string,
  event: CalendarEvent,
  seenIdsByDate: Map<string, Set<string>>,
): void {
  let seen = seenIdsByDate.get(date);
  if (!seen) {
    seen = new Set<string>();
    seenIdsByDate.set(date, seen);
  }
  if (seen.has(event.id)) return;
  seen.add(event.id);
  const list = eventsByDate[date] ?? [];
  list.push(event);
  eventsByDate[date] = list;
}

function emitSingleOccurrence(params: {
  uid: string;
  title: string;
  startTime: ICAL.Time;
  startMs: number;
  endMs: number;
  endDateExclusive: string;
  targetDates: readonly string[];
  eventsByDate: CalendarEventsByDate;
  seenIdsByDate: Map<string, Set<string>>;
}): void {
  const {
    uid,
    title,
    startTime,
    startMs,
    endMs,
    endDateExclusive,
    targetDates,
    eventsByDate,
    seenIdsByDate,
  } = params;
  const startIso = formatTimeIso(startTime, startMs);

  if (startTime.isDate) {
    const startDate = formatDateParts(startTime.year, startTime.month, startTime.day);
    const items = createAllDayEventsForTargetDates({
      uid,
      title,
      startDate,
      endDateExclusive,
      startIso,
      targetDates,
    });
    for (const item of items) {
      emitEvent(eventsByDate, item.date, item.event, seenIdsByDate);
    }
    return;
  }

  const items = splitEventAcrossJstDates({
    uid,
    title,
    startMs,
    endMs,
    startIso,
    targetDates,
  });
  for (const item of items) {
    emitEvent(eventsByDate, item.date, item.event, seenIdsByDate);
  }
}

export function parseIcsCalendarEvents(icsText: string, targetDates: readonly string[]): CalendarImportResult {
  const validTargetDates = Array.from(new Set(targetDates.filter(isValidCalendarDateKey))).sort();
  let calendar: ICAL.Component;

  try {
    const jcal = ICAL.parse(icsText);
    const parsed = new ICAL.Component(jcal);
    if (parsed.name !== 'vcalendar') {
      return { ok: false, error: 'parse_failed' };
    }
    calendar = parsed;
  } catch {
    return { ok: false, error: 'parse_failed' };
  }

  if (validTargetDates.length === 0) {
    return { ok: true, eventsByDate: {}, totalCount: 0, importedDates: [] };
  }

  const minBounds = jstDateBoundsUtcMs(validTargetDates[0]);
  const maxBounds = jstDateBoundsUtcMs(validTargetDates[validTargetDates.length - 1]);
  if (!minBounds || !maxBounds) {
    return { ok: true, eventsByDate: {}, totalCount: 0, importedDates: [] };
  }

  const windowStartMs = minBounds.startMs - MS_PER_DAY;
  const windowEndMs = maxBounds.endMs + MS_PER_DAY;
  const vtimezoneMap = buildTimezoneMap(calendar);
  const vevents = calendar.getAllSubcomponents('vevent');

  const masters: Array<{ comp: ICAL.Component; index: number }> = [];
  const overrides: Array<{ comp: ICAL.Component; index: number }> = [];
  const overrideKeysByUid = new Map<string, Set<string>>();

  vevents.forEach((comp, index) => {
    const recurrenceIdProp = comp.getFirstProperty('recurrence-id');
    if (recurrenceIdProp) {
      const uid = readUid(comp, index);
      const recTime = recurrenceIdProp.getFirstValue();
      if (recTime instanceof ICAL.Time) {
        const recTzid = getRawTzid(recurrenceIdProp, recTime);
        const recKey = buildOccurrenceKey(recTime, recTzid, vtimezoneMap);
        let keys = overrideKeysByUid.get(uid);
        if (!keys) {
          keys = new Set<string>();
          overrideKeysByUid.set(uid, keys);
        }
        keys.add(recKey);
      }
      overrides.push({ comp, index });
      return;
    }
    masters.push({ comp, index });
  });

  const eventsByDate: CalendarEventsByDate = {};
  const seenIdsByDate = new Map<string, Set<string>>();

  for (const { comp, index } of masters) {
    if (isCancelled(comp)) continue;
    const dtstartProp = comp.getFirstProperty('dtstart');
    if (!dtstartProp) continue;
    const startTime = dtstartProp.getFirstValue();
    if (!(startTime instanceof ICAL.Time)) continue;

    const uid = readUid(comp, index);
    const title = readTitle(comp);
    const startTzid = getRawTzid(dtstartProp, startTime);
    const baseStartMs = resolveTimeToUtcMs(startTime, startTzid, vtimezoneMap);
    const baseEndMs = addEventDurationMs(startTime, baseStartMs, comp, vtimezoneMap);
    const durationMs = Math.max(0, baseEndMs - baseStartMs);
    const durationDays = Math.max(1, Math.round(durationMs / MS_PER_DAY));
    const hasRecurrence = comp.hasProperty('rrule') || comp.hasProperty('rdate');

    if (!hasRecurrence) {
      const endDateExclusive = startTime.isDate ? getAllDayEndDate(startTime, comp) : '';
      emitSingleOccurrence({
        uid,
        title,
        startTime,
        startMs: baseStartMs,
        endMs: baseEndMs,
        endDateExclusive,
        targetDates: validTargetDates,
        eventsByDate,
        seenIdsByDate,
      });
      continue;
    }

    const exdateKeys = collectExdateKeys(comp, vtimezoneMap);
    const overriddenKeys = overrideKeysByUid.get(uid);
    let iterator: ICAL.RecurExpansion;

    try {
      const icalEvent = new ICAL.Event(comp);
      iterator = icalEvent.iterator(startTime);
    } catch {
      continue;
    }

    for (let step = 0; step < MAX_RECURRENCE_ITERATIONS; step += 1) {
      let nextTime: ICAL.Time | null;
      try {
        nextTime = iterator.next();
      } catch {
        break;
      }
      if (!nextTime) break;

      const occurrenceStartMs = resolveTimeToUtcMs(nextTime, startTzid, vtimezoneMap);
      if (occurrenceStartMs > windowEndMs) break;

      const occurrenceDurationMs = startTime.isDate ? durationDays * MS_PER_DAY : durationMs;
      const occurrenceEndMs = occurrenceStartMs + occurrenceDurationMs;
      if (occurrenceEndMs < windowStartMs - MS_PER_MINUTE) continue;

      const occurrenceKey = buildOccurrenceKey(nextTime, startTzid, vtimezoneMap);
      if (exdateKeys.has(occurrenceKey)) continue;
      if (overriddenKeys?.has(occurrenceKey)) continue;

      const endDateExclusive = nextTime.isDate
        ? addDaysToDateKey(formatDateParts(nextTime.year, nextTime.month, nextTime.day), durationDays)
        : '';

      emitSingleOccurrence({
        uid,
        title,
        startTime: nextTime,
        startMs: occurrenceStartMs,
        endMs: occurrenceEndMs,
        endDateExclusive,
        targetDates: validTargetDates,
        eventsByDate,
        seenIdsByDate,
      });
    }
  }

  for (const { comp, index } of overrides) {
    if (isCancelled(comp)) continue;
    const dtstartProp = comp.getFirstProperty('dtstart');
    if (!dtstartProp) continue;
    const startTime = dtstartProp.getFirstValue();
    if (!(startTime instanceof ICAL.Time)) continue;

    const uid = readUid(comp, index);
    const title = readTitle(comp);
    const startTzid = getRawTzid(dtstartProp, startTime);
    const startMs = resolveTimeToUtcMs(startTime, startTzid, vtimezoneMap);
    const endMs = addEventDurationMs(startTime, startMs, comp, vtimezoneMap);
    const endDateExclusive = startTime.isDate ? getAllDayEndDate(startTime, comp) : '';

    emitSingleOccurrence({
      uid,
      title,
      startTime,
      startMs,
      endMs,
      endDateExclusive,
      targetDates: validTargetDates,
      eventsByDate,
      seenIdsByDate,
    });
  }

  const importedDates = Object.keys(eventsByDate).sort();
  let totalCount = 0;
  const sortedEventsByDate: CalendarEventsByDate = {};
  for (const date of importedDates) {
    const sorted = [...eventsByDate[date]].sort((a, b) => {
      if (a.isAllDay !== b.isAllDay) return a.isAllDay ? -1 : 1;
      if (a.startMinutes !== b.startMinutes) return a.startMinutes - b.startMinutes;
      if (a.endMinutes !== b.endMinutes) return a.endMinutes - b.endMinutes;
      if (a.title !== b.title) return a.title.localeCompare(b.title);
      return a.id.localeCompare(b.id);
    });
    sortedEventsByDate[date] = sorted;
    totalCount += sorted.length;
  }

  return {
    ok: true,
    eventsByDate: sortedEventsByDate,
    totalCount,
    importedDates,
  };
}
