// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import type { CalendarEvent } from '../../model/timetable/calendarEvents';
import {
  calendarEventsStorageKey,
  clearCalendarEventsForDates,
  mergeAndWriteCalendarEvents,
  readCalendarEvents,
  writeCalendarEvents,
} from './calendarEventsStorage';

function makeEvent(id: string, title: string): CalendarEvent {
  return {
    id,
    title,
    startMinutes: 600,
    endMinutes: 660,
    rawStart: '10:00',
    rawEnd: '11:00',
    isAllDay: false,
    source: 'outlook_ics',
  };
}

describe('calendarEventsStorage', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('shares storage key across global and project boards for the same instance and user', () => {
    const globalKey = calendarEventsStorageKey('/redmine/kanban/data', 7);
    const projectKey = calendarEventsStorageKey('/redmine/projects/alpha/kanban/data', 7);
    const otherUserKey = calendarEventsStorageKey('/redmine/kanban/data', 8);
    const otherInstanceKey = calendarEventsStorageKey('/other/projects/alpha/kanban/data', 7);

    expect(globalKey).toBe('rk_timetable_calendar_events:/redmine:user:7');
    expect(projectKey).toBe(globalKey);
    expect(otherUserKey).toBe('rk_timetable_calendar_events:/redmine:user:8');
    expect(otherInstanceKey).toBe('rk_timetable_calendar_events:/other:user:7');
    expect(calendarEventsStorageKey('/kanban/data')).toBe('rk_timetable_calendar_events:/:user:anonymous');
  });

  it('persists events and prunes dates 7 or more days old on read', () => {
    const key = calendarEventsStorageKey('/kanban/data', 1);
    const wrote = writeCalendarEvents(key, {
      '2026-12-26': [makeEvent('expired', 'Old')],
      '2026-12-27': [makeEvent('kept', 'Recent')],
      '2027-01-02': [makeEvent('today', 'Today')],
    });
    expect(wrote).toBe(true);

    const loaded = readCalendarEvents(key, '2027-01-02');
    expect(Object.keys(loaded)).toEqual(['2026-12-27', '2027-01-02']);

    const rawAfterPrune = JSON.parse(localStorage.getItem(key) ?? '{}') as {
      eventsByDate?: Record<string, CalendarEvent[]>;
    };
    expect(Object.keys(rawAfterPrune.eventsByDate ?? {})).toEqual(['2026-12-27', '2027-01-02']);
  });

  it('overwrites dates with imported events and preserves untouched dates', () => {
    const key = calendarEventsStorageKey('/kanban/data', 1);
    writeCalendarEvents(key, {
      '2027-01-02': [makeEvent('old', 'Old Meeting')],
      '2027-01-03': [makeEvent('keep', 'Keep Meeting')],
    });

    const merged = mergeAndWriteCalendarEvents(
      key,
      {
        '2027-01-02': [makeEvent('new', 'New Meeting')],
      },
      '2027-01-02',
    );
    expect(merged).toEqual({
      '2027-01-02': [makeEvent('new', 'New Meeting')],
      '2027-01-03': [makeEvent('keep', 'Keep Meeting')],
    });

    const afterEmptyImport = mergeAndWriteCalendarEvents(key, {}, '2027-01-02');
    expect(afterEmptyImport).toEqual(merged);
  });

  it('clears specified dates immediately', () => {
    const key = calendarEventsStorageKey('/kanban/data', 1);
    writeCalendarEvents(key, {
      '2027-01-02': [makeEvent('a', 'Today')],
      '2027-01-03': [makeEvent('b', 'Tomorrow')],
    });

    const cleared = clearCalendarEventsForDates(key, ['2027-01-02'], '2027-01-02');
    expect(cleared).toEqual({
      '2027-01-03': [makeEvent('b', 'Tomorrow')],
    });
    expect(readCalendarEvents(key, '2027-01-02')).toEqual(cleared);
  });

  it('returns an empty map without throwing when localStorage contains corrupt JSON', () => {
    const key = calendarEventsStorageKey('/kanban/data', 1);
    localStorage.setItem(key, '{not valid json');

    expect(readCalendarEvents(key, '2027-01-02')).toEqual({});
  });
});
