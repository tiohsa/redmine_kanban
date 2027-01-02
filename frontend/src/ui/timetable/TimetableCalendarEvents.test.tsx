// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useTimetableCalendarEvents } from '../../application/timetable/useTimetableCalendarEvents';
import { useTimetableDailyState } from '../../application/timetable/useTimetableDailyState';
import type { BoardData } from '../../model/board/types';
import { createDefaultTimetableSettings } from '../../model/timetable/defaults';
import { TimetableExecutionView } from './TimetableExecutionView';

const LABELS: Record<string, string> = {
  close: '閉じる',
  timetable_exec_back: 'カンバン',
  timetable_exec_title: '今日の実行',
  timetable_exec_clear_unclosed: '未完了枠を一括解除',
  timetable_calendar_import_tooltip: 'Outlook予定(.ics)を取り込む',
  timetable_calendar_reimport: '予定を再取り込み (.ics)',
  timetable_calendar_clear_today: '今日の取り込み予定をクリア',
  timetable_calendar_drop_hint: 'ここに .ics ファイルをドロップして予定を取り込む',
  timetable_calendar_imported_notice: '%{count}件の予定を取り込みました',
  timetable_calendar_cleared_notice: '取り込み予定をクリアしました',
  timetable_calendar_empty_notice: '対象日（%{date}）の予定は見つかりませんでした',
  timetable_calendar_error_invalid_extension: '.ics 形式のファイルを選択してください',
  timetable_calendar_error_file_too_large: 'ファイルサイズが大きすぎます（上限 5MB）。期間を絞って書き出してください',
  timetable_calendar_error_parse_failed: '予定ファイルの読み込みに失敗しました',
  timetable_calendar_all_day_label: '終日',
};

const TODAY = '2027-01-02';

const SAMPLE_BOARD: BoardData = {
  ok: true,
  meta: {
    project_id: 1,
    current_user_id: 7,
    can_move: true,
    can_create: false,
    can_delete: false,
    lane_type: 'none',
    aging_warn_days: 3,
    aging_danger_days: 7,
    aging_exclude_closed: true,
    complete: true,
    entity_count: 1,
  },
  columns: [{ id: 1, name: 'To Do', is_closed: false }],
  lanes: [],
  issues: [],
  entities: [
    {
      id: 101,
      subject: 'Implement feature',
      status_id: 1,
      is_closed: false,
      tracker_id: 1,
      description: null,
      assigned_to_id: 7,
      urls: { issue: '/issues/101', issue_edit: '/issues/101/edit' },
    },
  ],
  tree: { root_ids: [101], children_by_parent_id: {} },
  lists: {
    assignees: [{ id: 7, name: 'Alice' }],
    trackers: [{ id: 1, name: 'Task' }],
    priorities: [{ id: 1, name: 'Normal' }],
    projects: [{ id: 1, name: 'Alpha', level: 0 }],
    viewable_projects: [],
    creatable_projects: [],
  },
  labels: LABELS,
};

const OVERLAPPING_ICS = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'PRODID:-//Test//Test//EN',
  'BEGIN:VEVENT',
  'UID:early',
  'DTSTART:20270101T233000Z',
  'DTEND:20270102T010000Z',
  'SUMMARY:Early Sync',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:overlap',
  'DTSTART:20270102T003000Z',
  'DTEND:20270102T013000Z',
  'SUMMARY:Design Review',
  'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n');

function Harness({ showAllDayCalendarEvents }: { showAllDayCalendarEvents?: boolean } = {}) {
  const settings = {
    ...createDefaultTimetableSettings([{ id: 1, name: 'To Do', isClosed: false }], 1000),
    targetStatusIds: [1],
    ...(showAllDayCalendarEvents !== undefined ? { showAllDayCalendarEvents } : {}),
  };
  const daily = useTimetableDailyState({
    dataUrl: '/kanban/data',
    userId: 7,
    today: TODAY,
  });
  const calendar = useTimetableCalendarEvents({
    dataUrl: '/kanban/data',
    userId: 7,
    today: TODAY,
  });

  return (
    <TimetableExecutionView
      data={SAMPLE_BOARD}
      today={TODAY}
      settings={settings}
      dailyState={daily.state}
      calendarEventsByDate={calendar.eventsByDate}
      onImportCalendarFile={calendar.importFile}
      onClearCalendarEvents={calendar.clearDates}
      onBack={vi.fn()}
      onOpenSettings={vi.fn()}
      onPlaceOrMoveSlot={daily.placeOrMove}
      onResizeSlot={daily.resize}
      onRemoveSlot={daily.remove}
      onClearUnclosed={daily.clearUnclosed}
    />
  );
}

describe('TimetableCalendarEvents UI', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
  });

  it('imports via header file input, renders clipped overlapping mirror events with tooltips, and clears with 1 click', async () => {
    render(<Harness />);

    const input = screen.getByTestId('timetable-calendar-file-input');
    const file = new File([OVERLAPPING_ICS], 'schedule.ics', { type: 'text/calendar' });
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByTestId('timetable-calendar-toast').textContent).toBe('2件の予定を取り込みました×');
    });

    expect(screen.getByTestId('timetable-calendar-import-badge').textContent).toBe('2');

    const earlyMirror = screen.getByTestId('timetable-calendar-event-2027-01-02-early_2027-01-01T23:30:00.000Z');
    const overlapMirror = screen.getByTestId('timetable-calendar-event-2027-01-02-overlap_2027-01-02T00:30:00.000Z');
    expect(earlyMirror.getAttribute('title')).toBe('08:30–10:00 Early Sync');
    expect(earlyMirror.getAttribute('data-column-count')).toBe('2');
    expect(earlyMirror.getAttribute('data-column-index')).toBe('0');
    expect(overlapMirror.getAttribute('data-column-count')).toBe('2');
    expect(overlapMirror.getAttribute('data-column-index')).toBe('1');
    expect(screen.queryByTestId('timetable-slot-early')).toBeNull();

    fireEvent.click(screen.getByTestId('timetable-calendar-import-btn'));
    fireEvent.click(screen.getByTestId('timetable-calendar-clear-btn'));

    expect(screen.queryByTestId('timetable-calendar-import-badge')).toBeNull();
    expect(screen.queryByTestId('timetable-calendar-event-2027-01-02-early_2027-01-01T23:30:00.000Z')).toBeNull();
    expect(screen.getByTestId('timetable-calendar-toast').textContent).toBe('取り込み予定をクリアしました×');
  });

  it('shows drop overlay during file drag over timeline and imports on drop', async () => {
    render(<Harness />);

    const dropzone = screen.getByTestId('timetable-timeline-dropzone').parentElement as HTMLElement;
    const file = new File([OVERLAPPING_ICS], 'dragged.ics', { type: 'text/calendar' });
    const dataTransfer = { types: ['Files'], files: [file], dropEffect: 'none' };

    fireEvent.dragEnter(dropzone, { dataTransfer });
    expect(screen.getByTestId('timetable-calendar-drop-overlay').textContent).toBe(
      'ここに .ics ファイルをドロップして予定を取り込む',
    );

    fireEvent.drop(dropzone, { dataTransfer });
    expect(screen.queryByTestId('timetable-calendar-drop-overlay')).toBeNull();

    await waitFor(() => {
      expect(screen.getByTestId('timetable-calendar-import-badge').textContent).toBe('2');
    });
  });

  it('shows error toast for invalid extension without crashing or clearing existing data', async () => {
    render(<Harness />);

    const input = screen.getByTestId('timetable-calendar-file-input');
    fireEvent.change(input, {
      target: { files: [new File([OVERLAPPING_ICS], 'ok.ics', { type: 'text/calendar' })] },
    });
    await waitFor(() => {
      expect(screen.getByTestId('timetable-calendar-import-badge').textContent).toBe('2');
    });

    fireEvent.change(input, {
      target: { files: [new File(['bad'], 'notes.txt', { type: 'text/plain' })] },
    });
    await waitFor(() => {
      expect(screen.getByTestId('timetable-calendar-toast').textContent).toBe('.ics 形式のファイルを選択してください×');
    });
    expect(screen.getByTestId('timetable-calendar-import-badge').textContent).toBe('2');
  });

  it('renders all-day events as a top chip strip by default and hides the strip when disabled', async () => {
    const allDayIcs = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Test//Test//EN',
      'BEGIN:VEVENT',
      'UID:allday-1',
      'DTSTART;VALUE=DATE:20270102',
      'DTEND;VALUE=DATE:20270103',
      'SUMMARY:Company Offsite',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:timed-1',
      'DTSTART:20270102T010000Z',
      'DTEND:20270102T020000Z',
      'SUMMARY:Timed Sync',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');

    const { unmount } = render(<Harness />);
    fireEvent.change(screen.getByTestId('timetable-calendar-file-input'), {
      target: { files: [new File([allDayIcs], 'allday.ics', { type: 'text/calendar' })] },
    });

    await waitFor(() => {
      expect(screen.getByTestId('timetable-all-day-strip').textContent).toBe('終日Company Offsite');
    });
    expect(screen.getByTestId('timetable-all-day-chip').getAttribute('title')).toBe('Company Offsite');
    expect(screen.queryByTestId('timetable-calendar-event-2027-01-02-allday-1_2027-01-02')).toBeNull();
    expect(screen.getByTestId('timetable-calendar-event-2027-01-02-timed-1_2027-01-02T01:00:00.000Z').textContent).toBe(
      '10:00–11:00 Timed Sync',
    );
    unmount();

    render(<Harness showAllDayCalendarEvents={false} />);
    expect(screen.queryByTestId('timetable-all-day-strip')).toBeNull();
    expect(screen.getByTestId('timetable-calendar-event-2027-01-02-timed-1_2027-01-02T01:00:00.000Z').textContent).toBe(
      '10:00–11:00 Timed Sync',
    );
  });
});
