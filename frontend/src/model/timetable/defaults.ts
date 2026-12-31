import {
  TIMETABLE_SCHEMA_VERSION,
  type FixedBand,
  type TimetableDailyState,
  type TimetableSettings,
  type TimetableStatusOption,
} from './types';

export const TIMELINE_START_MINUTES = 540;
export const TIMELINE_END_MINUTES = 1080;
export const TIMELINE_SNAP_MINUTES = 15;
export const DEFAULT_SLOT_DURATION_MINUTES = 30;
export const MIN_SLOT_DURATION_MINUTES = 15;
export const RECOMMENDED_MAX_SLOT_DURATION_MINUTES = 90;
export const MIN_TARGET_STATUSES = 1;
export const MAX_TARGET_STATUSES = 2;

export const DEFAULT_FIXED_BANDS: readonly FixedBand[] = [
  { id: 'morning-triage', startMinutes: 540, endMinutes: 585, label: '朝トリアージ・連絡枠', tone: 'neutral' },
  { id: 'buffer-1', startMinutes: 675, endMinutes: 720, label: 'バッファ①（吸収・雑務）', tone: 'neutral' },
  { id: 'lunch-break', startMinutes: 720, endMinutes: 780, label: '昼休憩', tone: 'break' },
  { id: 'afternoon-triage', startMinutes: 870, endMinutes: 915, label: '運用トリアージ②', tone: 'neutral' },
  { id: 'buffer-2', startMinutes: 975, endMinutes: 1035, label: 'バッファ②（延長・障害吸収）', tone: 'neutral' },
  { id: 'wrap-up', startMinutes: 1035, endMinutes: 1065, label: '振り返り・巻き取り枠', tone: 'neutral' },
  { id: 'spare-margin', startMinutes: 1065, endMinutes: 1080, label: '予備余白', tone: 'neutral' },
];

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
