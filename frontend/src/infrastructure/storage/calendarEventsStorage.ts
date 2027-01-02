import {
  CALENDAR_EVENTS_SCHEMA_VERSION,
  mergeImportedCalendarEvents,
  parseCalendarEventsStorage,
  pruneExpiredCalendarEvents,
  serializeCalendarEventsStorage,
  type CalendarEventsByDate,
} from '../../model/timetable/calendarEvents';
import { buildInstanceBasePathFromDataUrl, makeScopedStorageKey } from './scopedStorage';

export function calendarEventsStorageKey(dataUrl: string, userId?: number | string | null): string {
  const instanceBasePath = buildInstanceBasePathFromDataUrl(dataUrl);
  const userSegment = userId != null ? String(userId) : 'anonymous';
  return makeScopedStorageKey('rk_timetable_calendar_events', `${instanceBasePath}:user:${userSegment}`);
}

function readRawCalendarEvents(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function hasStoredKeyMismatch(raw: string, next: CalendarEventsByDate): boolean {
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return false;
    if (parsed.version !== CALENDAR_EVENTS_SCHEMA_VERSION) return false;
    if (!parsed.eventsByDate || typeof parsed.eventsByDate !== 'object' || Array.isArray(parsed.eventsByDate)) {
      return false;
    }
    const rawKeys = Object.keys(parsed.eventsByDate as Record<string, unknown>);
    const nextKeys = Object.keys(next);
    return rawKeys.length !== nextKeys.length || rawKeys.some((dateKey) => !(dateKey in next));
  } catch {
    return false;
  }
}

export function writeCalendarEvents(key: string, eventsByDate: CalendarEventsByDate): boolean {
  try {
    localStorage.setItem(key, serializeCalendarEventsStorage(eventsByDate));
    return true;
  } catch {
    return false;
  }
}

export function readCalendarEvents(key: string, referenceDate: string): CalendarEventsByDate {
  const raw = readRawCalendarEvents(key);
  const parsed = parseCalendarEventsStorage(raw, referenceDate);
  if (raw !== null && hasStoredKeyMismatch(raw, parsed)) {
    writeCalendarEvents(key, parsed);
  }
  return parsed;
}

export function mergeAndWriteCalendarEvents(
  key: string,
  imported: CalendarEventsByDate,
  referenceDate: string,
): CalendarEventsByDate {
  const existing = readCalendarEvents(key, referenceDate);
  const importedDatesWithEvents = Object.entries(imported).filter(
    ([, events]) => Array.isArray(events) && events.length > 0,
  );
  if (importedDatesWithEvents.length === 0) {
    return existing;
  }
  const merged = mergeImportedCalendarEvents(existing, imported, referenceDate);
  writeCalendarEvents(key, merged);
  return merged;
}

export function clearCalendarEventsForDates(
  key: string,
  dates: readonly string[],
  referenceDate: string,
): CalendarEventsByDate {
  const existing = readCalendarEvents(key, referenceDate);
  const next: CalendarEventsByDate = { ...existing };
  for (const date of dates) {
    delete next[date];
  }
  const pruned = pruneExpiredCalendarEvents(next, referenceDate);
  writeCalendarEvents(key, pruned);
  return pruned;
}
