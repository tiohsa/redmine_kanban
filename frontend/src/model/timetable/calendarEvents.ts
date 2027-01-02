export const CALENDAR_EVENTS_SCHEMA_VERSION = 1;
export const CALENDAR_EVENTS_RETENTION_DAYS = 7;
export const DEFAULT_EMPTY_CALENDAR_TITLE = '（予定あり）';
export const MAX_ICS_FILE_SIZE_BYTES = 5 * 1024 * 1024;
export const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

const MS_PER_MINUTE = 60 * 1000;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const MINUTES_PER_DAY = 1440;
const DATE_KEY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_LABEL_PATTERN = /^\d{2}:\d{2}$/;

export type CalendarEventSource = 'outlook_ics';

export type CalendarEvent = {
  id: string;
  title: string;
  startMinutes: number;
  endMinutes: number;
  rawStart: string;
  rawEnd: string;
  isAllDay: boolean;
  source: CalendarEventSource;
};

export type CalendarEventsByDate = Record<string, CalendarEvent[]>;

export type CalendarEventsStoragePayload = {
  version: 1;
  eventsByDate: CalendarEventsByDate;
};

export type ClippedCalendarEventLayoutItem = {
  event: CalendarEvent;
  clippedStartMinutes: number;
  clippedEndMinutes: number;
  columnIndex: number;
  columnCount: number;
  isOverlapping: boolean;
};

export type CalendarImportErrorCode = 'invalid_extension' | 'file_too_large' | 'parse_failed';

export type CalendarImportResult =
  | {
      ok: true;
      eventsByDate: CalendarEventsByDate;
      totalCount: number;
      importedDates: string[];
    }
  | {
      ok: false;
      error: CalendarImportErrorCode;
    };

export function isValidCalendarDateKey(value: string): boolean {
  const match = DATE_KEY_PATTERN.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const probe = new Date(Date.UTC(year, month - 1, day));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

function dateKeyToUtcDayNumber(dateKey: string): number | null {
  if (!isValidCalendarDateKey(dateKey)) return null;
  const [year, month, day] = dateKey.split('-').map(Number);
  return Math.floor(Date.UTC(year, month - 1, day) / MS_PER_DAY);
}

export function jstDateBoundsUtcMs(dateKey: string): { startMs: number; endMs: number } | null {
  const dayNumber = dateKeyToUtcDayNumber(dateKey);
  if (dayNumber === null) return null;
  const startMs = dayNumber * MS_PER_DAY - JST_OFFSET_MS;
  return { startMs, endMs: startMs + MS_PER_DAY };
}

export function formatUtcMsAsJstTime(utcMs: number): string {
  const jstDate = new Date(utcMs + JST_OFFSET_MS);
  const hours = String(jstDate.getUTCHours()).padStart(2, '0');
  const minutes = String(jstDate.getUTCMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

export function normalizeCalendarEventTitle(summary: string | null | undefined): string {
  if (typeof summary !== 'string') return DEFAULT_EMPTY_CALENDAR_TITLE;
  const trimmed = summary.trim();
  return trimmed.length > 0 ? trimmed : DEFAULT_EMPTY_CALENDAR_TITLE;
}

export function splitEventAcrossJstDates(params: {
  uid: string;
  title: string;
  startMs: number;
  endMs: number;
  startIso: string;
  targetDates: readonly string[];
}): Array<{ date: string; event: CalendarEvent }> {
  const { uid, title, startMs, endMs, startIso, targetDates } = params;
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return [];
  }

  const normalizedTitle = normalizeCalendarEventTitle(title);
  const rawStart = formatUtcMsAsJstTime(startMs);
  const rawEnd = formatUtcMsAsJstTime(endMs);
  const id = `${uid}_${startIso}`;
  const results: Array<{ date: string; event: CalendarEvent }> = [];

  for (const date of targetDates) {
    const bounds = jstDateBoundsUtcMs(date);
    if (!bounds) continue;

    const overlapStartMs = Math.max(startMs, bounds.startMs);
    const overlapEndMs = Math.min(endMs, bounds.endMs);
    if (overlapEndMs <= overlapStartMs) continue;

    const startMinutes = Math.floor((overlapStartMs - bounds.startMs) / MS_PER_MINUTE);
    const endMinutes = Math.floor((overlapEndMs - bounds.startMs) / MS_PER_MINUTE);
    if (endMinutes - startMinutes < 1) continue;

    results.push({
      date,
      event: {
        id,
        title: normalizedTitle,
        startMinutes: Math.max(0, Math.min(MINUTES_PER_DAY, startMinutes)),
        endMinutes: Math.max(0, Math.min(MINUTES_PER_DAY, endMinutes)),
        rawStart,
        rawEnd,
        isAllDay: false,
        source: 'outlook_ics',
      },
    });
  }

  return results;
}

export function createAllDayEventsForTargetDates(params: {
  uid: string;
  title: string;
  startDate: string;
  endDateExclusive: string;
  startIso: string;
  targetDates: readonly string[];
}): Array<{ date: string; event: CalendarEvent }> {
  const { uid, title, startDate, endDateExclusive, startIso, targetDates } = params;
  const startDay = dateKeyToUtcDayNumber(startDate);
  if (startDay === null) return [];

  const parsedEndDay = dateKeyToUtcDayNumber(endDateExclusive);
  const effectiveEndDay = parsedEndDay !== null && parsedEndDay > startDay ? parsedEndDay : startDay + 1;
  const normalizedTitle = normalizeCalendarEventTitle(title);
  const id = `${uid}_${startIso}`;
  const results: Array<{ date: string; event: CalendarEvent }> = [];

  for (const date of targetDates) {
    const targetDay = dateKeyToUtcDayNumber(date);
    if (targetDay === null) continue;
    if (targetDay < startDay || targetDay >= effectiveEndDay) continue;

    results.push({
      date,
      event: {
        id,
        title: normalizedTitle,
        startMinutes: 0,
        endMinutes: MINUTES_PER_DAY,
        rawStart: '00:00',
        rawEnd: '24:00',
        isAllDay: true,
        source: 'outlook_ics',
      },
    });
  }

  return results;
}

type ClippedEntry = {
  event: CalendarEvent;
  clippedStartMinutes: number;
  clippedEndMinutes: number;
};

function layoutCluster(cluster: ClippedEntry[]): ClippedCalendarEventLayoutItem[] {
  const columnEnds: number[] = [];
  const placed: Array<{ entry: ClippedEntry; columnIndex: number }> = [];

  for (const entry of cluster) {
    let columnIndex = columnEnds.findIndex((endMinutes) => endMinutes <= entry.clippedStartMinutes);
    if (columnIndex === -1) {
      columnIndex = columnEnds.length;
      columnEnds.push(entry.clippedEndMinutes);
    } else {
      columnEnds[columnIndex] = entry.clippedEndMinutes;
    }
    placed.push({ entry, columnIndex });
  }

  const columnCount = columnEnds.length;
  const isOverlapping = columnCount > 1;
  return placed.map(({ entry, columnIndex }) => ({
    event: entry.event,
    clippedStartMinutes: entry.clippedStartMinutes,
    clippedEndMinutes: entry.clippedEndMinutes,
    columnIndex,
    columnCount,
    isOverlapping,
  }));
}

export function partitionAndLayoutCalendarEvents(
  events: readonly CalendarEvent[],
  range: { startMinutes: number; endMinutes: number },
): { allDayEvents: CalendarEvent[]; timedLayout: ClippedCalendarEventLayoutItem[] } {
  const allDayEvents: CalendarEvent[] = [];
  const clippedTimed: ClippedEntry[] = [];

  for (const event of events) {
    if (event.isAllDay) {
      allDayEvents.push(event);
      continue;
    }
    const clippedStartMinutes = Math.max(event.startMinutes, range.startMinutes);
    const clippedEndMinutes = Math.min(event.endMinutes, range.endMinutes);
    if (clippedEndMinutes <= clippedStartMinutes) continue;
    clippedTimed.push({ event, clippedStartMinutes, clippedEndMinutes });
  }

  allDayEvents.sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id));

  clippedTimed.sort((a, b) => {
    if (a.clippedStartMinutes !== b.clippedStartMinutes) {
      return a.clippedStartMinutes - b.clippedStartMinutes;
    }
    const durationA = a.clippedEndMinutes - a.clippedStartMinutes;
    const durationB = b.clippedEndMinutes - b.clippedStartMinutes;
    if (durationA !== durationB) return durationB - durationA;
    if (a.event.title !== b.event.title) return a.event.title.localeCompare(b.event.title);
    return a.event.id.localeCompare(b.event.id);
  });

  if (clippedTimed.length === 0) {
    return { allDayEvents, timedLayout: [] };
  }

  const timedLayout: ClippedCalendarEventLayoutItem[] = [];
  let cluster: ClippedEntry[] = [];
  let clusterEnd = -Infinity;

  for (const entry of clippedTimed) {
    if (cluster.length === 0 || entry.clippedStartMinutes < clusterEnd) {
      cluster.push(entry);
      clusterEnd = Math.max(clusterEnd, entry.clippedEndMinutes);
    } else {
      timedLayout.push(...layoutCluster(cluster));
      cluster = [entry];
      clusterEnd = entry.clippedEndMinutes;
    }
  }

  timedLayout.push(...layoutCluster(cluster));
  return { allDayEvents, timedLayout };
}

export function pruneExpiredCalendarEvents(
  eventsByDate: CalendarEventsByDate,
  referenceDate: string,
  retentionDays: number = CALENDAR_EVENTS_RETENTION_DAYS,
): CalendarEventsByDate {
  const referenceDay = dateKeyToUtcDayNumber(referenceDate);
  const pruned: CalendarEventsByDate = {};

  for (const [dateKey, events] of Object.entries(eventsByDate)) {
    const entryDay = dateKeyToUtcDayNumber(dateKey);
    if (entryDay === null) continue;
    if (referenceDay !== null && referenceDay - entryDay >= retentionDays) continue;
    if (!Array.isArray(events) || events.length === 0) continue;
    pruned[dateKey] = events;
  }

  return pruned;
}

export function mergeImportedCalendarEvents(
  existing: CalendarEventsByDate,
  imported: CalendarEventsByDate,
  referenceDate: string,
): CalendarEventsByDate {
  const merged: CalendarEventsByDate = { ...pruneExpiredCalendarEvents(existing, referenceDate) };

  for (const [dateKey, events] of Object.entries(imported)) {
    if (!isValidCalendarDateKey(dateKey)) continue;
    if (!Array.isArray(events) || events.length === 0) continue;
    merged[dateKey] = [...events];
  }

  return pruneExpiredCalendarEvents(merged, referenceDate);
}

function isValidCalendarEvent(candidate: unknown): candidate is CalendarEvent {
  if (!candidate || typeof candidate !== 'object') return false;
  const item = candidate as Record<string, unknown>;
  if (typeof item.id !== 'string' || item.id.length === 0) return false;
  if (typeof item.title !== 'string') return false;
  if (
    typeof item.startMinutes !== 'number' ||
    !Number.isFinite(item.startMinutes) ||
    item.startMinutes < 0 ||
    item.startMinutes > MINUTES_PER_DAY
  ) {
    return false;
  }
  if (
    typeof item.endMinutes !== 'number' ||
    !Number.isFinite(item.endMinutes) ||
    item.endMinutes < 0 ||
    item.endMinutes > MINUTES_PER_DAY ||
    item.endMinutes <= item.startMinutes
  ) {
    return false;
  }
  if (typeof item.rawStart !== 'string' || !TIME_LABEL_PATTERN.test(item.rawStart)) return false;
  if (typeof item.rawEnd !== 'string' || !TIME_LABEL_PATTERN.test(item.rawEnd)) return false;
  if (typeof item.isAllDay !== 'boolean') return false;
  if (item.source !== 'outlook_ics') return false;
  return true;
}

export function parseCalendarEventsStorage(
  raw: string | null,
  referenceDate: string,
): CalendarEventsByDate {
  if (typeof raw !== 'string' || raw.length === 0) return {};

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }

  if (!parsed || typeof parsed !== 'object') return {};
  const payload = parsed as Record<string, unknown>;
  if (payload.version !== CALENDAR_EVENTS_SCHEMA_VERSION) return {};
  if (!payload.eventsByDate || typeof payload.eventsByDate !== 'object' || Array.isArray(payload.eventsByDate)) {
    return {};
  }

  const sanitized: CalendarEventsByDate = {};
  for (const [dateKey, rawEvents] of Object.entries(payload.eventsByDate as Record<string, unknown>)) {
    if (!isValidCalendarDateKey(dateKey) || !Array.isArray(rawEvents)) continue;
    const validEvents = rawEvents
      .filter(isValidCalendarEvent)
      .map((event) => ({
        ...event,
        title: normalizeCalendarEventTitle(event.title),
      }));
    if (validEvents.length > 0) {
      sanitized[dateKey] = validEvents;
    }
  }

  return pruneExpiredCalendarEvents(sanitized, referenceDate);
}

export function serializeCalendarEventsStorage(eventsByDate: CalendarEventsByDate): string {
  const payload: CalendarEventsStoragePayload = {
    version: CALENDAR_EVENTS_SCHEMA_VERSION,
    eventsByDate,
  };
  return JSON.stringify(payload);
}
