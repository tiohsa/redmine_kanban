import { describe, expect, it } from 'vitest';
import {
  DEFAULT_EMPTY_CALENDAR_TITLE,
  createAllDayEventsForTargetDates,
  mergeImportedCalendarEvents,
  normalizeCalendarEventTitle,
  parseCalendarEventsStorage,
  partitionAndLayoutCalendarEvents,
  pruneExpiredCalendarEvents,
  serializeCalendarEventsStorage,
  splitEventAcrossJstDates,
  type CalendarEvent,
} from './calendarEvents';

function makeEvent(overrides: Partial<CalendarEvent> = {}): CalendarEvent {
  return {
    id: 'evt-1_2027-01-02T09:00:00+09:00',
    title: 'Standup',
    startMinutes: 540,
    endMinutes: 600,
    rawStart: '09:00',
    rawEnd: '10:00',
    isAllDay: false,
    source: 'outlook_ics',
    ...overrides,
  };
}

describe('calendarEvents model', () => {
  it('normalizes empty or whitespace-only titles to the fallback label', () => {
    expect(normalizeCalendarEventTitle('')).toBe(DEFAULT_EMPTY_CALENDAR_TITLE);
    expect(normalizeCalendarEventTitle('   \t\n ')).toBe(DEFAULT_EMPTY_CALENDAR_TITLE);
    expect(normalizeCalendarEventTitle(null)).toBe(DEFAULT_EMPTY_CALENDAR_TITLE);
    expect(normalizeCalendarEventTitle('  Sprint Review  ')).toBe('Sprint Review');
  });

  it('splits overnight events across JST dates and preserves original raw times', () => {
    const startMs = Date.parse('2027-01-02T14:00:00Z');
    const endMs = Date.parse('2027-01-02T16:00:00Z');
    const items = splitEventAcrossJstDates({
      uid: 'overnight',
      title: 'Late Maintenance',
      startMs,
      endMs,
      startIso: '2027-01-02T14:00:00.000Z',
      targetDates: ['2027-01-02', '2027-01-03', '2027-01-04'],
    });

    expect(items).toEqual([
      {
        date: '2027-01-02',
        event: {
          id: 'overnight_2027-01-02T14:00:00.000Z',
          title: 'Late Maintenance',
          startMinutes: 1380,
          endMinutes: 1440,
          rawStart: '23:00',
          rawEnd: '01:00',
          isAllDay: false,
          source: 'outlook_ics',
        },
      },
      {
        date: '2027-01-03',
        event: {
          id: 'overnight_2027-01-02T14:00:00.000Z',
          title: 'Late Maintenance',
          startMinutes: 0,
          endMinutes: 60,
          rawStart: '23:00',
          rawEnd: '01:00',
          isAllDay: false,
          source: 'outlook_ics',
        },
      },
    ]);
  });

  it('includes events overlapping by exactly 1 minute and excludes sub-minute overlaps', () => {
    const exactMinute = splitEventAcrossJstDates({
      uid: 'exact',
      title: 'Brief',
      startMs: Date.parse('2027-01-02T00:00:00+09:00'),
      endMs: Date.parse('2027-01-02T00:01:00+09:00'),
      startIso: '2027-01-02T00:00:00+09:00',
      targetDates: ['2027-01-02'],
    });
    expect(exactMinute).toHaveLength(1);
    expect(exactMinute[0].event.startMinutes).toBe(0);
    expect(exactMinute[0].event.endMinutes).toBe(1);

    const subMinute = splitEventAcrossJstDates({
      uid: 'tiny',
      title: 'Tiny',
      startMs: Date.parse('2027-01-02T00:00:00+09:00'),
      endMs: Date.parse('2027-01-02T00:00:59+09:00'),
      startIso: '2027-01-02T00:00:00+09:00',
      targetDates: ['2027-01-02'],
    });
    expect(subMinute).toEqual([]);
  });

  it('expands all-day events across exclusive end date ranges', () => {
    const items = createAllDayEventsForTargetDates({
      uid: 'holiday',
      title: 'Company Offsite',
      startDate: '2027-01-02',
      endDateExclusive: '2027-01-04',
      startIso: '2027-01-02',
      targetDates: ['2027-01-01', '2027-01-02', '2027-01-03', '2027-01-04'],
    });

    expect(items.map((item) => item.date)).toEqual(['2027-01-02', '2027-01-03']);
    expect(items[0].event).toEqual({
      id: 'holiday_2027-01-02',
      title: 'Company Offsite',
      startMinutes: 0,
      endMinutes: 1440,
      rawStart: '00:00',
      rawEnd: '24:00',
      isAllDay: true,
      source: 'outlook_ics',
    });
  });

  it('partitions all-day events, clips timed events to range, drops out-of-range events, and computes overlap columns', () => {
    const allDay = makeEvent({ id: 'all', title: 'All Day', startMinutes: 0, endMinutes: 1440, rawStart: '00:00', rawEnd: '24:00', isAllDay: true });
    const earlyClipped = makeEvent({ id: 'early', title: 'Early Sync', startMinutes: 510, endMinutes: 600, rawStart: '08:30', rawEnd: '10:00' });
    const overlapSecond = makeEvent({ id: 'overlap', title: 'Design Review', startMinutes: 570, endMinutes: 630, rawStart: '09:30', rawEnd: '10:30' });
    const soloLater = makeEvent({ id: 'solo', title: '1:1', startMinutes: 720, endMinutes: 780, rawStart: '12:00', rawEnd: '13:00' });
    const outOfRange = makeEvent({ id: 'late', title: 'Dinner', startMinutes: 1140, endMinutes: 1200, rawStart: '19:00', rawEnd: '20:00' });

    const result = partitionAndLayoutCalendarEvents(
      [outOfRange, overlapSecond, allDay, soloLater, earlyClipped],
      { startMinutes: 540, endMinutes: 1080 },
    );

    expect(result.allDayEvents).toEqual([allDay]);
    expect(result.timedLayout).toEqual([
      {
        event: earlyClipped,
        clippedStartMinutes: 540,
        clippedEndMinutes: 600,
        columnIndex: 0,
        columnCount: 2,
        isOverlapping: true,
      },
      {
        event: overlapSecond,
        clippedStartMinutes: 570,
        clippedEndMinutes: 630,
        columnIndex: 1,
        columnCount: 2,
        isOverlapping: true,
      },
      {
        event: soloLater,
        clippedStartMinutes: 720,
        clippedEndMinutes: 780,
        columnIndex: 0,
        columnCount: 1,
        isOverlapping: false,
      },
    ]);
    expect(result.timedLayout[0].event.rawStart).toBe('08:30');
  });

  it('prunes dates 7 or more days before referenceDate and keeps dates 6 days before', () => {
    const pruned = pruneExpiredCalendarEvents(
      {
        '2026-12-25': [makeEvent({ id: 'old-8' })],
        '2026-12-26': [makeEvent({ id: 'old-7' })],
        '2026-12-27': [makeEvent({ id: 'keep-6' })],
        '2027-01-02': [makeEvent({ id: 'today' })],
      },
      '2027-01-02',
    );

    expect(Object.keys(pruned)).toEqual(['2026-12-27', '2027-01-02']);
  });

  it('overwrites only imported dates with at least one event and preserves other valid dates', () => {
    const oldEvent = makeEvent({ id: 'old', title: 'Old Meeting' });
    const replacement = makeEvent({ id: 'new', title: 'Updated Meeting' });
    const untouched = makeEvent({ id: 'keep', title: 'Untouched' });

    const merged = mergeImportedCalendarEvents(
      {
        '2026-12-26': [makeEvent({ id: 'expired' })],
        '2027-01-02': [oldEvent],
        '2027-01-03': [untouched],
      },
      {
        '2027-01-02': [replacement],
        '2027-01-03': [],
      },
      '2027-01-02',
    );

    expect(merged).toEqual({
      '2027-01-02': [replacement],
      '2027-01-03': [untouched],
    });
  });

  it('safely falls back on corrupt JSON or wrong schema version and filters invalid events', () => {
    expect(parseCalendarEventsStorage('{broken', '2027-01-02')).toEqual({});
    expect(parseCalendarEventsStorage(JSON.stringify({ version: 2, eventsByDate: {} }), '2027-01-02')).toEqual({});

    const valid = makeEvent({ id: 'ok', title: '  ' });
    const raw = JSON.stringify({
      version: 1,
      eventsByDate: {
        'not-a-date': [valid],
        '2027-01-02': [
          valid,
          { ...valid, id: 'bad-range', startMinutes: 600, endMinutes: 540 },
          { ...valid, id: 'bad-source', source: 'google' },
        ],
      },
    });

    expect(parseCalendarEventsStorage(raw, '2027-01-02')).toEqual({
      '2027-01-02': [{ ...valid, title: DEFAULT_EMPTY_CALENDAR_TITLE }],
    });

    const roundTrip = parseCalendarEventsStorage(
      serializeCalendarEventsStorage({ '2027-01-02': [makeEvent()] }),
      '2027-01-02',
    );
    expect(roundTrip['2027-01-02']).toHaveLength(1);
  });
});
