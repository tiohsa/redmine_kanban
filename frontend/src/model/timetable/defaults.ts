import {
  TIMETABLE_SCHEMA_VERSION,
  type FixedBand,
  type TimetableDailyState,
  type TimetableMaxDays,
  type TimetableSettings,
  type TimetableStatusOption,
  type TimetableWeekday,
} from './types';

export const TIMELINE_START_MINUTES = 540;
export const TIMELINE_END_MINUTES = 1080;
export const MINUTES_PER_DAY = 1440;
export const MIN_TIMELINE_RANGE_MINUTES = 60;
export const TIMELINE_SNAP_MINUTES = 15;
export const FIXED_BAND_STEP_MINUTES = 5;
export const TIMELINE_SNAP_OPTIONS = [1, 5, 10, 15] as const;
export const DEFAULT_TIMELINE_SNAP_MINUTES = 15;
export const TIMELINE_SLOT_STEP_MINUTES = 1;
export const DEFAULT_SLOT_DURATION_MINUTES = 30;
export const TIMELINE_DEFAULT_DURATION_OPTIONS = [15, 20, 30, 45, 60] as const;
export const TIMELINE_MAX_DAYS_OPTIONS = [1, 2, 3, 4, 5] as const;
export const MIN_TIMELINE_DAYS = 1;
export const MAX_TIMELINE_DAYS = 5;
export const DEFAULT_MAX_TIMELINE_DAYS: TimetableMaxDays = 5;
export const DEFAULT_DISPLAY_TIMELINE_DAYS: TimetableMaxDays = 1;
export const DEFAULT_VISIBLE_WEEKDAYS: readonly TimetableWeekday[] = [0, 1, 2, 3, 4, 5, 6];
export const TIMELINE_WEEKDAY_DISPLAY_ORDER: readonly TimetableWeekday[] = [1, 2, 3, 4, 5, 6, 0];
export const DEFAULT_AUTO_SHIFT_ON_HEAVY_INTERRUPT = true;
export const DEFAULT_SHOW_ALL_DAY_CALENDAR_EVENTS = true;
export const MIN_SLOT_DURATION_MINUTES = 15;
export const RECOMMENDED_MAX_SLOT_DURATION_MINUTES = 90;
export const MIN_TARGET_STATUSES = 1;
export const MAX_TARGET_STATUSES = 2;
export const DEFAULT_LEFT_PANE_WIDTH_SINGLE = 320;
export const DEFAULT_LEFT_PANE_WIDTH_DOUBLE = 620;
export const MIN_LEFT_PANE_WIDTH = 240;
export const MAX_LEFT_PANE_WIDTH = 1200;
export const MIN_TIMELINE_PANE_WIDTH = 220;

export const DEFAULT_FIXED_BAND_LABEL_KEYS: Readonly<Record<string, string>> = {
  'morning-triage': 'timetable_band_default_morning_triage',
  'buffer-1': 'timetable_band_default_buffer_1',
  'lunch-break': 'timetable_band_default_lunch_break',
  'afternoon-triage': 'timetable_band_default_afternoon_triage',
  'buffer-2': 'timetable_band_default_buffer_2',
  'wrap-up': 'timetable_band_default_wrap_up',
  'spare-margin': 'timetable_band_default_spare_margin',
};

export const DEFAULT_FIXED_BANDS: readonly FixedBand[] = [
  { id: 'morning-triage', startMinutes: 540, endMinutes: 585, label: 'Morning triage & comms', tone: 'neutral' },
  { id: 'buffer-1', startMinutes: 675, endMinutes: 720, label: 'Buffer 1 (overflow & admin)', tone: 'neutral' },
  { id: 'lunch-break', startMinutes: 720, endMinutes: 780, label: 'Lunch break', tone: 'break' },
  { id: 'afternoon-triage', startMinutes: 870, endMinutes: 915, label: 'Afternoon triage', tone: 'neutral' },
  { id: 'buffer-2', startMinutes: 975, endMinutes: 1035, label: 'Buffer 2 (overrun & incidents)', tone: 'neutral' },
  { id: 'wrap-up', startMinutes: 1035, endMinutes: 1065, label: 'Wrap-up & review', tone: 'neutral' },
  { id: 'spare-margin', startMinutes: 1065, endMinutes: 1080, label: 'Spare margin', tone: 'neutral' },
];

export function resolveDefaultFixedBands(labels?: Record<string, string>): FixedBand[] {
  return DEFAULT_FIXED_BANDS.map((band) => {
    const labelKey = DEFAULT_FIXED_BAND_LABEL_KEYS[band.id];
    const localized = labelKey ? labels?.[labelKey]?.trim() : undefined;
    return {
      ...band,
      label: localized ? localized : band.label,
    };
  });
}

export function resolveDefaultTargetStatusIds(statuses: TimetableStatusOption[]): number[] {
  if (statuses.length === 0) return [];
  const todayMatch = statuses.find((status) => status.name.trim().toLowerCase() === 'today');
  if (todayMatch) return [todayMatch.id];
  const firstOpen = statuses.find((status) => !status.isClosed);
  if (firstOpen) return [firstOpen.id];
  return [statuses[0].id];
}

export function createDefaultTimetableSettings(
  statuses: TimetableStatusOption[],
  now: number,
): TimetableSettings {
  return {
    version: TIMETABLE_SCHEMA_VERSION,
    updatedAt: now,
    intakeIssueId: null,
    defaultActivityId: null,
    startStatusId: null,
    completeStatusId: null,
    targetStatusIds: resolveDefaultTargetStatusIds(statuses),
  };
}

export function createEmptyTimetableDailyState(date: string, now: number): TimetableDailyState {
  return {
    version: TIMETABLE_SCHEMA_VERSION,
    date,
    updatedAt: now,
    slots: {},
    dailyLogs: {},
    timer: {
      mode: 'idle',
      issueId: null,
      returnIssueId: null,
      startedAt: null,
    },
  };
}
