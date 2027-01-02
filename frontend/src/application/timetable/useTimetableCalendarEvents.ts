import { useCallback, useMemo, useState } from 'react';
import {
  parseIcsCalendarEvents,
  validateIcsFileMeta,
} from '../../infrastructure/ics/icsCalendarParser';
import {
  calendarEventsStorageKey,
  clearCalendarEventsForDates,
  mergeAndWriteCalendarEvents,
  readCalendarEvents,
} from '../../infrastructure/storage/calendarEventsStorage';
import type {
  CalendarEventsByDate,
  CalendarImportErrorCode,
} from '../../model/timetable/calendarEvents';

export type CalendarFileImportOutcome =
  | { kind: 'imported'; count: number; importedDates: string[] }
  | { kind: 'empty' }
  | { kind: 'error'; error: CalendarImportErrorCode };

type Options = {
  dataUrl: string;
  userId?: number | string | null;
  today: string;
};

type ScopedCalendarState = {
  key: string;
  today: string;
  eventsByDate: CalendarEventsByDate;
};

function readTextFromFile(file: File): Promise<string> {
  if (typeof file.text === 'function') {
    return file.text();
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(reader.error ?? new Error('read_failed'));
    reader.readAsText(file, 'UTF-8');
  });
}

export function useTimetableCalendarEvents({ dataUrl, userId, today }: Options) {
  const storageKey = useMemo(
    () => calendarEventsStorageKey(dataUrl, userId),
    [dataUrl, userId],
  );

  const [state, setState] = useState<ScopedCalendarState>(() => ({
    key: storageKey,
    today,
    eventsByDate: readCalendarEvents(storageKey, today),
  }));

  const eventsByDate = useMemo(() => {
    if (state.key === storageKey && state.today === today) {
      return state.eventsByDate;
    }
    return readCalendarEvents(storageKey, today);
  }, [state, storageKey, today]);

  const importFile = useCallback(
    async (file: File, targetDates: readonly string[]): Promise<CalendarFileImportOutcome> => {
      const validationError = validateIcsFileMeta({ name: file.name, size: file.size });
      if (validationError) {
        return { kind: 'error', error: validationError };
      }

      let icsText: string;
      try {
        icsText = await readTextFromFile(file);
      } catch {
        return { kind: 'error', error: 'parse_failed' };
      }

      const parsed = parseIcsCalendarEvents(icsText, targetDates);
      if (!parsed.ok) {
        return { kind: 'error', error: parsed.error };
      }

      if (parsed.totalCount === 0) {
        return { kind: 'empty' };
      }

      const nextEventsByDate = mergeAndWriteCalendarEvents(storageKey, parsed.eventsByDate, today);
      setState({ key: storageKey, today, eventsByDate: nextEventsByDate });
      return {
        kind: 'imported',
        count: parsed.totalCount,
        importedDates: parsed.importedDates,
      };
    },
    [storageKey, today],
  );

  const clearDates = useCallback(
    (dates: readonly string[]) => {
      const nextEventsByDate = clearCalendarEventsForDates(storageKey, dates, today);
      setState({ key: storageKey, today, eventsByDate: nextEventsByDate });
    },
    [storageKey, today],
  );

  return {
    storageKey,
    eventsByDate,
    importFile,
    clearDates,
  };
}
