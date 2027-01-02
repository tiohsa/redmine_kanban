export const TIMETABLE_SCHEMA_VERSION = 1 as const;

export type TimetableTimerMode = 'idle' | 'focus' | 'light_interruption' | 'heavy_interruption';
export type TimetableSnapMinutes = 1 | 5 | 10 | 15;
export type TimetableDefaultSlotDurationMinutes = 15 | 20 | 30 | 45 | 60;
export type TimetableMaxDays = 1 | 2 | 3 | 4 | 5;
export type TimetableWeekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;
export type TimelineDayRole = 'yesterday' | 'today' | 'future';

export type TimelineDayColumn = {
  date: string;
  offsetDays: number;
  role: TimelineDayRole;
};

export type TimetableSlot = {
  id?: string;
  issueId: number;
  startMinutes: number;
  durationMinutes: number;
};

export type TimetableDailyLog = {
  unrecordedSeconds: number;
  recordedSeconds: number;
  extensionCount: number;
};

export type TimetableTimerState = {
  mode: TimetableTimerMode;
  issueId: number | null;
  slotId?: string | null;
  returnIssueId: number | null;
  startedAt: number | null;
};

export type HeavyInterruptTemplate = {
  id: string;
  name: string;
  subjectPrefix: string;
  projectId: number | null;
  trackerId: number | null;
  priorityId: number | null;
  statusId: number | null;
  parentIssueId: number | null;
  customFieldValues: Record<string, string>;
};

export type TimetableSettings = {
  version: typeof TIMETABLE_SCHEMA_VERSION;
  updatedAt: number;
  intakeIssueId: number | null;
  defaultActivityId: number | null;
  startStatusId: number | null;
  completeStatusId: number | null;
  targetStatusIds: number[];
  leftPaneWidth?: number;
  snapMinutes?: TimetableSnapMinutes;
  defaultSlotDurationMinutes?: TimetableDefaultSlotDurationMinutes;
  autoShiftOnHeavyInterrupt?: boolean;
  showAllDayCalendarEvents?: boolean;
  timelineStartMinutes?: number;
  timelineEndMinutes?: number;
  maxTimelineDays?: TimetableMaxDays;
  displayTimelineDays?: TimetableMaxDays;
  visibleWeekdays?: TimetableWeekday[];
  heavyInterruptTemplates?: HeavyInterruptTemplate[];
  fixedBands?: FixedBand[];
};

export type TimetableDailyState = {
  version: typeof TIMETABLE_SCHEMA_VERSION;
  date: string;
  updatedAt: number;
  slots: Record<string, TimetableSlot>;
  slotsByDate?: Record<string, Record<string, TimetableSlot>>;
  dailyLogs: Record<string, TimetableDailyLog>;
  timer: TimetableTimerState;
  extraIssueIds?: number[];
};

export type FixedBand = {
  id: string;
  startMinutes: number;
  endMinutes: number;
  label: string;
  tone: 'neutral' | 'break';
};

export type TimetableStatusOption = {
  id: number;
  name: string;
  isClosed: boolean;
};

export type TimetableActivity = {
  id: number;
  name: string;
  is_default: boolean;
};

export type IntakeIssueValidation = {
  id: number;
  subject: string;
  project_id: number;
  project_name: string;
  status_id: number;
  is_closed: boolean;
  time_tracking_enabled: boolean;
  can_log_time: boolean;
};

export type TimelineRange = {
  startMinutes: number;
  endMinutes: number;
};
