import { describe, expect, it } from 'vitest';
import {
  DEFAULT_EMPTY_CALENDAR_TITLE,
  MAX_ICS_FILE_SIZE_BYTES,
} from '../../model/timetable/calendarEvents';
import { parseIcsCalendarEvents, validateIcsFileMeta } from './icsCalendarParser';

function wrapCalendar(body: string): string {
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Test//Test//EN',
    body,
    'END:VCALENDAR',
  ].join('\r\n');
}

describe('validateIcsFileMeta', () => {
  it('accepts .ics and .ICS files within the size limit', () => {
    expect(validateIcsFileMeta({ name: 'schedule.ics', size: 1024 })).toBeNull();
    expect(validateIcsFileMeta({ name: 'WEEK.ICS', size: MAX_ICS_FILE_SIZE_BYTES })).toBeNull();
  });

  it('rejects non-.ics extensions and oversized files', () => {
    expect(validateIcsFileMeta({ name: 'notes.txt', size: 128 })).toBe('invalid_extension');
    expect(validateIcsFileMeta({ name: 'schedule.ics.bak', size: 128 })).toBe('invalid_extension');
    expect(validateIcsFileMeta({ name: 'huge.ics', size: MAX_ICS_FILE_SIZE_BYTES + 1 })).toBe('file_too_large');
  });
});

describe('parseIcsCalendarEvents', () => {
  it('extracts VEVENTs normalized to JST, skips VTODO/VJOURNAL/CANCELLED, and fills empty SUMMARY', () => {
    const ics = wrapCalendar(
      [
        'BEGIN:VTIMEZONE',
        'TZID:Tokyo Standard Time',
        'BEGIN:STANDARD',
        'DTSTART:16010101T000000',
        'TZOFFSETFROM:+0900',
        'TZOFFSETTO:+0900',
        'TZNAME:JST',
        'END:STANDARD',
        'END:VTIMEZONE',
        'BEGIN:VEVENT',
        'UID:utc-mtg',
        'DTSTART:20270102T010000Z',
        'DTEND:20270102T020000Z',
        'SUMMARY:UTC Sync',
        'END:VEVENT',
        'BEGIN:VEVENT',
        'UID:tokyo-mtg',
        'DTSTART;TZID=Tokyo Standard Time:20270102T143000',
        'DTEND;TZID=Tokyo Standard Time:20270102T153000',
        'SUMMARY:   ',
        'END:VEVENT',
        'BEGIN:VEVENT',
        'UID:cancelled-mtg',
        'DTSTART:20270102T040000Z',
        'DTEND:20270102T050000Z',
        'STATUS:CANCELLED',
        'SUMMARY:Cancelled Meeting',
        'END:VEVENT',
        'BEGIN:VEVENT',
        'UID:other-day-mtg',
        'DTSTART:20270105T010000Z',
        'DTEND:20270105T020000Z',
        'SUMMARY:Other Day',
        'END:VEVENT',
        'BEGIN:VTODO',
        'UID:todo-1',
        'DTSTART:20270102T030000Z',
        'SUMMARY:Ignore Todo',
        'END:VTODO',
        'BEGIN:VJOURNAL',
        'UID:journal-1',
        'DTSTART:20270102T030000Z',
        'SUMMARY:Ignore Journal',
        'END:VJOURNAL',
      ].join('\r\n'),
    );

    const result = parseIcsCalendarEvents(ics, ['2027-01-02']);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.importedDates).toEqual(['2027-01-02']);
    expect(result.totalCount).toBe(2);
    expect(result.eventsByDate['2027-01-02']).toEqual([
      {
        id: 'utc-mtg_2027-01-02T01:00:00.000Z',
        title: 'UTC Sync',
        startMinutes: 600,
        endMinutes: 660,
        rawStart: '10:00',
        rawEnd: '11:00',
        isAllDay: false,
        source: 'outlook_ics',
      },
      {
        id: 'tokyo-mtg_2027-01-02T05:30:00.000Z',
        title: DEFAULT_EMPTY_CALENDAR_TITLE,
        startMinutes: 870,
        endMinutes: 930,
        rawStart: '14:30',
        rawEnd: '15:30',
        isAllDay: false,
        source: 'outlook_ics',
      },
    ]);
  });

  it('supports Windows timezone fallback without an embedded VTIMEZONE component', () => {
    const ics = wrapCalendar(
      [
        'BEGIN:VEVENT',
        'UID:win-fallback',
        'DTSTART;TZID=Tokyo Standard Time:20270102T090000',
        'DTEND;TZID=Tokyo Standard Time:20270102T093000',
        'SUMMARY:Fallback Tokyo',
        'END:VEVENT',
      ].join('\r\n'),
    );

    const result = parseIcsCalendarEvents(ics, ['2027-01-02']);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.eventsByDate['2027-01-02']).toHaveLength(1);
    expect(result.eventsByDate['2027-01-02'][0].rawStart).toBe('09:00');
    expect(result.eventsByDate['2027-01-02'][0].rawEnd).toBe('09:30');
    expect(result.eventsByDate['2027-01-02'][0].startMinutes).toBe(540);
    expect(result.eventsByDate['2027-01-02'][0].endMinutes).toBe(570);
  });

  it('expands RRULE, skips EXDATE, applies RECURRENCE-ID overrides and cancelled overrides', () => {
    const ics = wrapCalendar(
      [
        'BEGIN:VEVENT',
        'UID:daily-standup',
        'DTSTART:20270101T003000Z',
        'DTEND:20270101T010000Z',
        'RRULE:FREQ=DAILY;COUNT=5',
        'EXDATE:20270102T003000Z',
        'SUMMARY:Daily Standup',
        'END:VEVENT',
        'BEGIN:VEVENT',
        'UID:daily-standup',
        'RECURRENCE-ID:20270103T003000Z',
        'DTSTART:20270103T020000Z',
        'DTEND:20270103T024500Z',
        'SUMMARY:Moved Standup',
        'END:VEVENT',
        'BEGIN:VEVENT',
        'UID:daily-standup',
        'RECURRENCE-ID:20270104T003000Z',
        'DTSTART:20270104T003000Z',
        'DTEND:20270104T010000Z',
        'STATUS:CANCELLED',
        'SUMMARY:Daily Standup',
        'END:VEVENT',
      ].join('\r\n'),
    );

    const result = parseIcsCalendarEvents(ics, ['2027-01-01', '2027-01-02', '2027-01-03', '2027-01-04', '2027-01-05']);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.importedDates).toEqual(['2027-01-01', '2027-01-03', '2027-01-05']);
    expect(result.eventsByDate['2027-01-01'][0].title).toBe('Daily Standup');
    expect(result.eventsByDate['2027-01-01'][0].rawStart).toBe('09:30');
    expect(result.eventsByDate['2027-01-03'][0].title).toBe('Moved Standup');
    expect(result.eventsByDate['2027-01-03'][0].rawStart).toBe('11:00');
    expect(result.eventsByDate['2027-01-03'][0].rawEnd).toBe('11:45');
    expect(result.eventsByDate['2027-01-05'][0].title).toBe('Daily Standup');
  });

  it('terminates safely on infinite RRULE without UNTIL or COUNT', () => {
    const ics = wrapCalendar(
      [
        'BEGIN:VEVENT',
        'UID:infinite-daily',
        'DTSTART:20270101T010000Z',
        'DTEND:20270101T013000Z',
        'RRULE:FREQ=DAILY',
        'SUMMARY:Recurring Forever',
        'END:VEVENT',
      ].join('\r\n'),
    );

    const result = parseIcsCalendarEvents(ics, ['2027-01-02', '2027-01-03']);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.importedDates).toEqual(['2027-01-02', '2027-01-03']);
    expect(result.totalCount).toBe(2);
  });

  it('handles single-day and multi-day all-day VALUE=DATE events', () => {
    const ics = wrapCalendar(
      [
        'BEGIN:VEVENT',
        'UID:all-day-single',
        'DTSTART;VALUE=DATE:20270102',
        'DTEND;VALUE=DATE:20270103',
        'SUMMARY:Holiday',
        'END:VEVENT',
        'BEGIN:VEVENT',
        'UID:all-day-multi',
        'DTSTART;VALUE=DATE:20270102',
        'DTEND;VALUE=DATE:20270104',
        'SUMMARY:Conference',
        'END:VEVENT',
      ].join('\r\n'),
    );

    const result = parseIcsCalendarEvents(ics, ['2027-01-02', '2027-01-03', '2027-01-04']);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.importedDates).toEqual(['2027-01-02', '2027-01-03']);
    expect(result.eventsByDate['2027-01-02'].map((event) => [event.title, event.isAllDay])).toEqual([
      ['Conference', true],
      ['Holiday', true],
    ]);
    expect(result.eventsByDate['2027-01-03'].map((event) => [event.title, event.isAllDay])).toEqual([
      ['Conference', true],
    ]);
  });

  it('returns parse_failed for malformed ICS and empty success when no events match target dates', () => {
    expect(parseIcsCalendarEvents('NOT AN ICS FILE', ['2027-01-02'])).toEqual({
      ok: false,
      error: 'parse_failed',
    });

    const emptyResult = parseIcsCalendarEvents(
      wrapCalendar(
        [
          'BEGIN:VEVENT',
          'UID:other',
          'DTSTART:20270110T010000Z',
          'DTEND:20270110T020000Z',
          'SUMMARY:Later',
          'END:VEVENT',
        ].join('\r\n'),
      ),
      ['2027-01-02'],
    );
    expect(emptyResult).toEqual({
      ok: true,
      eventsByDate: {},
      totalCount: 0,
      importedDates: [],
    });
  });
});
