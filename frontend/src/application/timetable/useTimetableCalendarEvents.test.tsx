// @vitest-environment jsdom

import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { MAX_ICS_FILE_SIZE_BYTES } from '../../model/timetable/calendarEvents';
import { useTimetableCalendarEvents } from './useTimetableCalendarEvents';

const SAMPLE_ICS = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'PRODID:-//Test//Test//EN',
  'BEGIN:VEVENT',
  'UID:sync-1',
  'DTSTART:20270102T010000Z',
  'DTEND:20270102T020000Z',
  'SUMMARY:Morning Sync',
  'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n');

const UPDATED_ICS = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'PRODID:-//Test//Test//EN',
  'BEGIN:VEVENT',
  'UID:sync-2',
  'DTSTART:20270102T040000Z',
  'DTEND:20270102T050000Z',
  'SUMMARY:Afternoon Sync',
  'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n');

const EMPTY_ICS = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'PRODID:-//Test//Test//EN',
  'BEGIN:VEVENT',
  'UID:other',
  'DTSTART:20270110T010000Z',
  'DTEND:20270110T020000Z',
  'SUMMARY:Future Only',
  'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n');

function makeFile(content: string, name: string): File {
  return new File([content], name, { type: 'text/calendar' });
}

describe('useTimetableCalendarEvents', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('imports, overwrites overlapping dates on re-import, persists across remount, and clears dates', async () => {
    const first = renderHook(() =>
      useTimetableCalendarEvents({ dataUrl: '/kanban/data', userId: 7, today: '2027-01-02' }),
    );

    let outcome;
    await act(async () => {
      outcome = await first.result.current.importFile(makeFile(SAMPLE_ICS, 'week.ics'), ['2027-01-02']);
    });
    expect(outcome).toEqual({
      kind: 'imported',
      count: 1,
      importedDates: ['2027-01-02'],
    });
    expect(first.result.current.eventsByDate['2027-01-02'].map((event) => event.title)).toEqual(['Morning Sync']);

    await act(async () => {
      outcome = await first.result.current.importFile(makeFile(UPDATED_ICS, 'week.ics'), ['2027-01-02']);
    });
    expect(outcome).toEqual({
      kind: 'imported',
      count: 1,
      importedDates: ['2027-01-02'],
    });
    expect(first.result.current.eventsByDate['2027-01-02'].map((event) => event.title)).toEqual(['Afternoon Sync']);

    first.unmount();

    const second = renderHook(() =>
      useTimetableCalendarEvents({ dataUrl: '/projects/alpha/kanban/data', userId: 7, today: '2027-01-02' }),
    );
    expect(second.result.current.eventsByDate['2027-01-02'].map((event) => event.title)).toEqual(['Afternoon Sync']);

    act(() => {
      second.result.current.clearDates(['2027-01-02']);
    });
    expect(second.result.current.eventsByDate).toEqual({});
  });

  it('preserves existing events on invalid extension, oversized file, broken ICS, and 0-event imports', async () => {
    const hook = renderHook(() =>
      useTimetableCalendarEvents({ dataUrl: '/kanban/data', userId: 7, today: '2027-01-02' }),
    );

    await act(async () => {
      await hook.result.current.importFile(makeFile(SAMPLE_ICS, 'valid.ics'), ['2027-01-02']);
    });

    let outcome;
    await act(async () => {
      outcome = await hook.result.current.importFile(makeFile('hello', 'notes.txt'), ['2027-01-02']);
    });
    expect(outcome).toEqual({ kind: 'error', error: 'invalid_extension' });

    const oversized = {
      name: 'huge.ics',
      size: MAX_ICS_FILE_SIZE_BYTES + 1,
      text: async () => SAMPLE_ICS,
    } as File;
    await act(async () => {
      outcome = await hook.result.current.importFile(oversized, ['2027-01-02']);
    });
    expect(outcome).toEqual({ kind: 'error', error: 'file_too_large' });

    await act(async () => {
      outcome = await hook.result.current.importFile(makeFile('BROKEN', 'broken.ics'), ['2027-01-02']);
    });
    expect(outcome).toEqual({ kind: 'error', error: 'parse_failed' });

    await act(async () => {
      outcome = await hook.result.current.importFile(makeFile(EMPTY_ICS, 'empty.ics'), ['2027-01-02']);
    });
    expect(outcome).toEqual({ kind: 'empty' });

    expect(hook.result.current.eventsByDate['2027-01-02'].map((event) => event.title)).toEqual(['Morning Sync']);
  });
});
