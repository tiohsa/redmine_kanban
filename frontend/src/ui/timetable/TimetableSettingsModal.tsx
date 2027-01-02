import React, { useId, useState } from 'react';
import {
  parsePositiveIssueId,
  type IntakeIssueVerification,
  type IntakeIssueVerificationReason,
  type TimetableSettingsDraft,
} from '../../application/timetable/useTimetableSettings';
import {
  DEFAULT_LEFT_PANE_WIDTH_DOUBLE,
  DEFAULT_LEFT_PANE_WIDTH_SINGLE,
  MAX_LEFT_PANE_WIDTH,
  MIN_LEFT_PANE_WIDTH,
  MINUTES_PER_DAY,
  TIMELINE_DEFAULT_DURATION_OPTIONS,
  TIMELINE_MAX_DAYS_OPTIONS,
  FIXED_BAND_STEP_MINUTES,
  TIMELINE_SNAP_OPTIONS,
  TIMELINE_WEEKDAY_DISPLAY_ORDER,
  resolveDefaultFixedBands,
} from '../../model/timetable/defaults';
import {
  DEFAULT_TIMELINE_RANGE,
  FULL_DAY_RANGE,
  parseTimelineRange,
  resolveAutoShiftOnHeavyInterrupt,
  resolveDefaultSlotDurationMinutes,
  resolveEffectiveFixedBands,
  resolveMaxTimelineDays,
  resolveShowAllDayCalendarEvents,
  resolveSnapMinutes,
  resolveTimelineRange,
  resolveVisibleWeekdays,
  toggleTargetStatusId,
  toggleVisibleWeekday,
  validateFixedBands,
} from '../../model/timetable/domain';
import { formatMinutesAsTime } from '../../model/timetable/layout';
import type {
  FixedBand,
  HeavyInterruptTemplate,
  TimelineRange,
  TimetableActivity,
  TimetableDefaultSlotDurationMinutes,
  TimetableMaxDays,
  TimetableSettings,
  TimetableSnapMinutes,
  TimetableStatusOption,
  TimetableWeekday,
} from '../../model/timetable/types';

export type TimetableTemplateMasterOptions = {
  projects: { id: number; name: string }[];
  trackers: { id: number; name: string; available_project_ids?: number[] }[];
  priorities: { id: number; name: string }[];
};

const EMPTY_TEMPLATE_OPTIONS: TimetableTemplateMasterOptions = {
  projects: [],
  trackers: [],
  priorities: [],
};

const HOURS_PER_DAY = MINUTES_PER_DAY / 60;
const TIMELINE_START_HOUR_OPTIONS: number[] = Array.from({ length: HOURS_PER_DAY }, (_, hour) => hour * 60);
const TIMELINE_END_HOUR_OPTIONS: number[] = Array.from({ length: HOURS_PER_DAY }, (_, hour) => (hour + 1) * 60);

const MINUTES_PER_HOUR = 60;
const LAST_TIME_INPUT_MINUTE = 23 * MINUTES_PER_HOUR + 59;

function formatBandTimeInput(minutes: number): string {
  return formatMinutesAsTime(Math.min(minutes, LAST_TIME_INPUT_MINUTE));
}

function parseBandTimeInput(value: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  return match ? Number(match[1]) * MINUTES_PER_HOUR + Number(match[2]) : null;
}

const formatHourOption = (minutes: number): string => `${String(minutes / 60).padStart(2, '0')}:00`;

type CustomFieldRow = { id: string; key: string; value: string };

type EditableTemplate = Omit<HeavyInterruptTemplate, 'customFieldValues'> & {
  parentInput: string;
  customFieldRows: CustomFieldRow[];
};

type Props = {
  open: boolean;
  labels: Record<string, string>;
  settings: TimetableSettings;
  statuses: TimetableStatusOption[];
  activities: TimetableActivity[];
  activitiesLoading: boolean;
  activitiesError: string | null;
  verification: IntakeIssueVerification;
  templateOptions?: TimetableTemplateMasterOptions;
  onVerifyIntakeIssue: (rawId: string) => void | Promise<unknown>;
  onResetVerification: () => void;
  onSave: (draft: TimetableSettingsDraft) => void;
  onClose: () => void;
};

function reasonLabel(reason: IntakeIssueVerificationReason, labels: Record<string, string>): string {
  switch (reason) {
    case 'closed':
      return labels.timetable_settings_intake_closed ?? 'This issue is closed.';
    case 'time_tracking_disabled':
      return labels.timetable_settings_intake_time_tracking_disabled ?? 'Time tracking module is disabled for this project.';
    case 'log_time_denied':
      return labels.timetable_settings_intake_log_time_denied ?? 'You do not have permission to log time on this issue.';
    case 'invalid_id':
      return labels.timetable_settings_intake_invalid_id ?? 'Enter a positive integer issue ID.';
    case 'not_found':
      return labels.timetable_settings_intake_not_found ?? 'Issue not found or not visible.';
    case 'error':
      return labels.timetable_settings_intake_error ?? 'Failed to verify the intake issue.';
  }
}

function parseNullableSelect(value: string): number | null {
  if (!value) return null;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function toEditableTemplates(templates: HeavyInterruptTemplate[] | undefined): EditableTemplate[] {
  return (templates ?? []).map((template) => ({
    ...template,
    parentInput: template.parentIssueId === null ? '' : String(template.parentIssueId),
    customFieldRows: Object.entries(template.customFieldValues ?? {}).map(([key, value], index) => ({
      id: `${template.id}-cf-${index}`,
      key,
      value,
    })),
  }));
}

function toPersistedTemplates(items: EditableTemplate[]): HeavyInterruptTemplate[] {
  return items.map((item) => {
    const customFieldValues: Record<string, string> = {};
    for (const row of item.customFieldRows) {
      const trimmedKey = row.key.trim();
      if (/^[1-9]\d*$/.test(trimmedKey)) {
        customFieldValues[trimmedKey] = row.value;
      }
    }
    return {
      id: item.id,
      name: item.name.trim(),
      subjectPrefix: item.subjectPrefix,
      projectId: item.projectId,
      trackerId: item.trackerId,
      priorityId: item.priorityId,
      statusId: item.statusId,
      parentIssueId: parsePositiveIssueId(item.parentInput),
      customFieldValues,
    };
  });
}

const WEEKDAY_LABEL_KEYS: Readonly<Record<TimetableWeekday, { key: string; fallback: string }>> = {
  0: { key: 'timetable_weekday_sun', fallback: 'Sun' },
  1: { key: 'timetable_weekday_mon', fallback: 'Mon' },
  2: { key: 'timetable_weekday_tue', fallback: 'Tue' },
  3: { key: 'timetable_weekday_wed', fallback: 'Wed' },
  4: { key: 'timetable_weekday_thu', fallback: 'Thu' },
  5: { key: 'timetable_weekday_fri', fallback: 'Fri' },
  6: { key: 'timetable_weekday_sat', fallback: 'Sat' },
};

function TimetableSettingsForm({
  labels,
  settings,
  statuses,
  activities,
  activitiesLoading,
  activitiesError,
  verification,
  templateOptions = EMPTY_TEMPLATE_OPTIONS,
  onVerifyIntakeIssue,
  onResetVerification,
  onSave,
  onClose,
}: Omit<Props, 'open'>) {
  const titleId = useId();
  const intakeId = useId();
  const activityId = useId();
  const startStatusId = useId();
  const completeStatusId = useId();
  const leftPaneWidthId = useId();
  const snapMinutesId = useId();
  const defaultSlotDurationId = useId();
  const autoShiftId = useId();
  const showAllDayCalendarEventsId = useId();
  const timelineStartId = useId();
  const timelineEndId = useId();
  const maxTimelineDaysId = useId();

  const [intakeInput, setIntakeInput] = useState(settings.intakeIssueId ? String(settings.intakeIssueId) : '');
  const [defaultActivityId, setDefaultActivityId] = useState<number | null>(settings.defaultActivityId);
  const [startStatus, setStartStatus] = useState<number | null>(settings.startStatusId);
  const [completeStatus, setCompleteStatus] = useState<number | null>(settings.completeStatusId);
  const [targetStatusIds, setTargetStatusIds] = useState<number[]>(settings.targetStatusIds);
  const [snapMinutes, setSnapMinutes] = useState<TimetableSnapMinutes>(() => resolveSnapMinutes(settings.snapMinutes));
  const [defaultSlotDurationMinutes, setDefaultSlotDurationMinutes] = useState<TimetableDefaultSlotDurationMinutes>(
    () => resolveDefaultSlotDurationMinutes(settings.defaultSlotDurationMinutes),
  );
  const [autoShiftOnHeavyInterrupt, setAutoShiftOnHeavyInterrupt] = useState<boolean>(
    () => resolveAutoShiftOnHeavyInterrupt(settings.autoShiftOnHeavyInterrupt),
  );
  const [showAllDayCalendarEvents, setShowAllDayCalendarEvents] = useState<boolean>(
    () => resolveShowAllDayCalendarEvents(settings.showAllDayCalendarEvents),
  );
  const initialRange = resolveTimelineRange(settings);
  const [timelineStart, setTimelineStart] = useState(initialRange.startMinutes);
  const [timelineEnd, setTimelineEnd] = useState(initialRange.endMinutes);
  const [maxTimelineDays, setMaxTimelineDays] = useState<TimetableMaxDays>(
    () => resolveMaxTimelineDays(settings.maxTimelineDays),
  );
  const [visibleWeekdays, setVisibleWeekdays] = useState<TimetableWeekday[]>(
    () => resolveVisibleWeekdays(settings.visibleWeekdays),
  );
  const [timelineError, setTimelineError] = useState<string | null>(null);
  const selectedRange = parseTimelineRange(timelineStart, timelineEnd) ?? DEFAULT_TIMELINE_RANGE;
  const [leftPaneWidthInput, setLeftPaneWidthInput] = useState(
    settings.leftPaneWidth !== undefined ? String(settings.leftPaneWidth) : '',
  );
  const [leftPaneWidthError, setLeftPaneWidthError] = useState<string | null>(null);
  const [templates, setTemplates] = useState<EditableTemplate[]>(() => toEditableTemplates(settings.heavyInterruptTemplates));
  const [templateEditorOpen, setTemplateEditorOpen] = useState(false);
  const [templateError, setTemplateError] = useState<string | null>(null);
  const [fixedBands, setFixedBands] = useState<FixedBand[]>(() => resolveEffectiveFixedBands(settings, labels).map((band) => ({ ...band })));
  const [fixedBandsDirty, setFixedBandsDirty] = useState(false);
  const [bandEditorOpen, setBandEditorOpen] = useState(false);
  const [bandError, setBandError] = useState<string | null>(null);
  const [intakeInputError, setIntakeInputError] = useState<string | null>(null);

  const title = labels.timetable_settings_title ?? "Today's Execution & Interruption Settings";
  const basicSectionLabel = labels.timetable_settings_basic_section ?? 'Basic settings';
  const groupInterruptTimeLabel = labels.timetable_settings_group_interrupt_time ?? 'Interruption & Time Entry';
  const groupStatusLabel = labels.timetable_settings_group_status ?? 'Status Transitions';
  const groupLeftPaneLabel = labels.timetable_settings_group_left_pane ?? 'Left Pane Display';
  const groupTimelineLabel = labels.timetable_settings_group_timeline ?? 'Timeline';
  const timelineRangeLabel = labels.timetable_settings_timeline_range ?? 'Timeline hours';
  const intakeLabel = labels.timetable_settings_intake_issue ?? 'Intake issue ID';
  const verifyLabel = verification.status === 'loading'
    ? (labels.timetable_settings_verifying ?? 'Verifying...')
    : (labels.timetable_settings_verify ?? 'Verify');
  const activityLabel = labels.timetable_settings_default_activity ?? 'Default activity';
  const startLabel = labels.timetable_settings_start_status ?? 'Status on start';
  const completeLabel = labels.timetable_settings_complete_status ?? 'Status on complete';
  const statusUnsetLabel = labels.timetable_settings_status_unset ?? 'Unset (skip auto-transition)';
  const activityUnsetLabel = labels.timetable_settings_activity_unset ?? 'Project default';
  const targetStatusesLabel = labels.timetable_settings_target_statuses ?? 'Left pane target columns (1–2)';
  const targetStatusesHint = labels.timetable_settings_target_statuses_hint ?? 'Select at least 1 and at most 2 columns.';
  const leftPaneWidthLabel = labels.timetable_settings_left_pane_width ?? 'Left pane width (px)';
  const leftPaneWidthHint = (
    labels.timetable_settings_left_pane_width_hint
    ?? `Enter ${MIN_LEFT_PANE_WIDTH}–${MAX_LEFT_PANE_WIDTH} px, or leave blank for default.`
  )
    .replace('%{min}', String(MIN_LEFT_PANE_WIDTH))
    .replace('%{max}', String(MAX_LEFT_PANE_WIDTH));
  const leftPaneWidthInvalid = (
    labels.timetable_settings_left_pane_width_invalid
    ?? `Enter an integer between ${MIN_LEFT_PANE_WIDTH} and ${MAX_LEFT_PANE_WIDTH}.`
  )
    .replace('%{min}', String(MIN_LEFT_PANE_WIDTH))
    .replace('%{max}', String(MAX_LEFT_PANE_WIDTH));
  const leftPaneWidthResetLabel = labels.timetable_settings_left_pane_width_reset ?? 'Reset to default';
  const timelineStartLabel = labels.timetable_settings_timeline_start ?? 'Timeline start';
  const timelineEndLabel = labels.timetable_settings_timeline_end ?? 'Timeline end';
  const timelineHint = labels.timetable_settings_timeline_hint ?? 'Visible hours of the execution timeline.';
  const timelineInvalid = labels.timetable_settings_timeline_invalid
    ?? 'End time must be at least one hour after the start time.';
  const maxTimelineDaysLabel = labels.timetable_settings_max_timeline_days ?? 'Max timeline days';
  const maxTimelineDaysHint = labels.timetable_settings_max_timeline_days_hint
    ?? 'Maximum number of days selectable on the execution timeline (1–5 days).';
  const visibleWeekdaysLabel = labels.timetable_settings_visible_weekdays ?? 'Timeline weekdays';
  const visibleWeekdaysHint = labels.timetable_settings_visible_weekdays_hint
    ?? 'Select weekdays shown in future timeline columns (at least 1).';
  const daysUnitTemplate = labels.timetable_settings_days_unit ?? '%{days}d';
  const snapMinutesLabel = labels.timetable_settings_snap_minutes ?? 'Snap step';
  const snapMinutesHint = labels.timetable_settings_snap_minutes_hint ?? 'Increment used when placing, moving, or resizing slots on the timeline.';
  const defaultSlotDurationLabel = labels.timetable_settings_default_slot_duration ?? 'Default drop duration';
  const defaultSlotDurationHint = labels.timetable_settings_default_slot_duration_hint
    ?? 'Initial slot duration when dropping an issue onto the timeline.';
  const autoShiftLabel = labels.timetable_settings_auto_shift_heavy_interrupt
    ?? 'Auto-shift subsequent slots on interruption';
  const autoShiftHint = labels.timetable_settings_auto_shift_heavy_interrupt_hint
    ?? 'Automatically push later scheduled slots forward when a heavy interruption is placed at the current time.';
  const minuteUnitTemplate = labels.timetable_record_minutes_chip ?? '%{minutes}m';
  const defaultLeftPaneWidthPlaceholder = targetStatusIds.length >= 2
    ? String(DEFAULT_LEFT_PANE_WIDTH_DOUBLE)
    : String(DEFAULT_LEFT_PANE_WIDTH_SINGLE);
  const unsetLabel = labels.timetable_heavy_unset ?? 'Default / Unset';

  const updateTemplate = (id: string, patch: Partial<EditableTemplate>) => {
    setTemplateError(null);
    setTemplates((current) => current.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  };

  const addTemplate = () => {
    setTemplateError(null);
    const nextId = `tpl-${Date.now()}-${templates.length + 1}`;
    setTemplates((current) => [
      ...current,
      {
        id: nextId,
        name: '',
        subjectPrefix: '',
        projectId: templateOptions.projects[0]?.id ?? null,
        trackerId: null,
        priorityId: null,
        statusId: null,
        parentIssueId: null,
        parentInput: '',
        customFieldRows: [],
      },
    ]);
  };

  const removeTemplate = (id: string) => {
    setTemplateError(null);
    setTemplates((current) => current.filter((item) => item.id !== id));
  };

  const addCfRow = (templateId: string) => {
    setTemplates((current) => current.map((item) => (
      item.id === templateId
        ? {
          ...item,
          customFieldRows: [
            ...item.customFieldRows,
            { id: `${templateId}-cf-${Date.now()}-${item.customFieldRows.length}`, key: '', value: '' },
          ],
        }
        : item
    )));
  };

  const updateCfRow = (templateId: string, rowId: string, patch: Partial<CustomFieldRow>) => {
    setTemplates((current) => current.map((item) => (
      item.id === templateId
        ? {
          ...item,
          customFieldRows: item.customFieldRows.map((row) => (row.id === rowId ? { ...row, ...patch } : row)),
        }
        : item
    )));
  };

  const removeCfRow = (templateId: string, rowId: string) => {
    setTemplates((current) => current.map((item) => (
      item.id === templateId
        ? { ...item, customFieldRows: item.customFieldRows.filter((row) => row.id !== rowId) }
        : item
    )));
  };

  const trackersForProject = (projectId: number | null) => {
    if (projectId === null) return templateOptions.trackers;
    return templateOptions.trackers.filter((tracker) => (
      !Array.isArray(tracker.available_project_ids)
      || tracker.available_project_ids.length === 0
      || tracker.available_project_ids.includes(projectId)
    ));
  };

  const updateBand = (id: string, patch: Partial<FixedBand>) => {
    setBandError(null);
    setFixedBandsDirty(true);
    setFixedBands((current) => current.map((band) => (band.id === id ? { ...band, ...patch } : band)));
  };

  const updateBandTime = (id: string, field: 'startMinutes' | 'endMinutes', value: string) => {
    const minutes = parseBandTimeInput(value);
    if (minutes !== null) updateBand(id, { [field]: minutes });
  };

  const addBand = () => {
    setBandError(null);
    setFixedBandsDirty(true);
    const nextId = `band-${Date.now()}-${fixedBands.length + 1}`;
    setFixedBands((current) => [
      ...current,
      { id: nextId, startMinutes: selectedRange.startMinutes, endMinutes: selectedRange.startMinutes + 30, label: '', tone: 'neutral' },
    ]);
  };

  const removeBand = (id: string) => {
    setBandError(null);
    setFixedBandsDirty(true);
    setFixedBands((current) => current.filter((band) => band.id !== id));
  };

  const resetBands = () => {
    setBandError(null);
    setFixedBandsDirty(true);
    setFixedBands(resolveDefaultFixedBands(labels));
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = intakeInput.trim();
    let parsedIntakeId: number | null = null;
    if (trimmed) {
      parsedIntakeId = parsePositiveIssueId(trimmed);
      if (parsedIntakeId === null) {
        setIntakeInputError(labels.timetable_settings_intake_invalid_id ?? 'Enter a positive integer issue ID.');
        return;
      }
    }
    if (templates.some((item) => item.name.trim().length === 0)) {
      setTemplateEditorOpen(true);
      setTemplateError(labels.timetable_heavy_name_required ?? 'Enter a template name.');
      return;
    }
    const timelineRangeChoice = parseTimelineRange(timelineStart, timelineEnd);
    if (!timelineRangeChoice) {
      setTimelineError(timelineInvalid);
      return;
    }
    let nextFixedBands = settings.fixedBands;
    if (fixedBandsDirty || settings.fixedBands !== undefined) {
      const validationErrors = validateFixedBands(fixedBands, FULL_DAY_RANGE);
      if (validationErrors.length > 0) {
        setBandEditorOpen(true);
        const first = validationErrors[0];
        setBandError(
          first.code === 'empty_label'
            ? (labels.timetable_bands_error_empty_label ?? 'Enter a label for every fixed band.')
            : (labels.timetable_bands_error_invalid_range ?? 'Times must be in 5-minute steps, and the end time must be after the start time.'),
        );
        return;
      }
      nextFixedBands = [...fixedBands]
        .map((band) => ({ ...band, label: band.label.trim() }))
        .sort((a, b) => a.startMinutes - b.startMinutes || a.endMinutes - b.endMinutes);
    }
    const trimmedWidth = leftPaneWidthInput.trim();
    let parsedLeftPaneWidth: number | undefined;
    if (trimmedWidth) {
      if (!/^\d+$/.test(trimmedWidth)) {
        setLeftPaneWidthError(leftPaneWidthInvalid);
        return;
      }
      const numericWidth = Number(trimmedWidth);
      if (
        !Number.isSafeInteger(numericWidth)
        || numericWidth < MIN_LEFT_PANE_WIDTH
        || numericWidth > MAX_LEFT_PANE_WIDTH
      ) {
        setLeftPaneWidthError(leftPaneWidthInvalid);
        return;
      }
      parsedLeftPaneWidth = numericWidth;
    }
    setLeftPaneWidthError(null);
    setTimelineError(null);
    setIntakeInputError(null);
    setTemplateError(null);
    setBandError(null);
    onSave({
      intakeIssueId: parsedIntakeId,
      defaultActivityId,
      startStatusId: startStatus,
      completeStatusId: completeStatus,
      targetStatusIds,
      snapMinutes,
      defaultSlotDurationMinutes,
      autoShiftOnHeavyInterrupt,
      showAllDayCalendarEvents,
      ...(timelineRangeChoice
        ? { timelineStartMinutes: timelineRangeChoice.startMinutes, timelineEndMinutes: timelineRangeChoice.endMinutes }
        : {}),
      maxTimelineDays,
      visibleWeekdays,
      ...(parsedLeftPaneWidth !== undefined ? { leftPaneWidth: parsedLeftPaneWidth } : {}),
      heavyInterruptTemplates: toPersistedTemplates(templates),
      ...(nextFixedBands !== undefined ? { fixedBands: nextFixedBands } : {}),
    });
    onClose();
  };

  return (
    <div
      className="rk-modal-backdrop"
      data-testid="timetable-settings-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        className="rk-modal rk-timetable-settings-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            onClose();
          }
        }}
      >
        <div className="rk-modal-head">
          <h3 id={titleId}>{title}</h3>
          <button
            type="button"
            className="rk-btn"
            aria-label={labels.close ?? 'Close'}
            onClick={onClose}
          >
            <span className="rk-icon" aria-hidden="true">close</span>
          </button>
        </div>

        <form className="rk-timetable-settings-form" noValidate onSubmit={handleSubmit}>
          <div className="rk-timetable-settings-body">
            <div className="rk-timetable-settings-section-head">
              <span className="rk-timetable-settings-section-title">{basicSectionLabel}</span>
            </div>

            <section className="rk-timetable-settings-group" aria-labelledby={`${titleId}-group-interrupt`}>
              <h4 id={`${titleId}-group-interrupt`} className="rk-timetable-settings-group-title">
                {groupInterruptTimeLabel}
              </h4>
              <div className="rk-timetable-settings-grid">
                <label className="rk-timetable-settings-label" htmlFor={intakeId}>{intakeLabel}</label>
                <div className="rk-timetable-settings-control">
                  <div className="rk-timetable-settings-inline">
                    <input
                      id={intakeId}
                      type="text"
                      inputMode="numeric"
                      className="rk-timetable-settings-input"
                      value={intakeInput}
                      autoFocus
                      placeholder={labels.timetable_settings_intake_placeholder ?? 'e.g. 9000'}
                      onChange={(event) => {
                        setIntakeInput(event.target.value);
                        setIntakeInputError(null);
                        if (verification.status !== 'idle') {
                          onResetVerification();
                        }
                      }}
                    />
                    <button
                      type="button"
                      className="rk-timetable-settings-verify-btn"
                      disabled={verification.status === 'loading'}
                      onClick={() => {
                        setIntakeInputError(null);
                        void onVerifyIntakeIssue(intakeInput);
                      }}
                    >
                      {verifyLabel}
                    </button>
                    {verification.status === 'valid' ? (
                      <span className="rk-timetable-settings-feedback is-valid" role="status">
                        ✓ {labels.timetable_settings_intake_valid ?? 'Valid (time tracking ON)'}
                      </span>
                    ) : null}
                  </div>
                  {intakeInputError ? (
                    <div className="rk-timetable-settings-feedback is-error" role="alert">
                      {intakeInputError}
                    </div>
                  ) : null}
                  {(verification.status === 'invalid' || verification.status === 'not_found' || verification.status === 'error') ? (
                    <div className="rk-timetable-settings-feedback is-error" role="alert">
                      {verification.reasons.map((reason) => reasonLabel(reason, labels)).join(' ')}
                    </div>
                  ) : null}
                </div>

                <label className="rk-timetable-settings-label" htmlFor={activityId}>{activityLabel}</label>
                <div className="rk-timetable-settings-control">
                  <select
                    id={activityId}
                    className="rk-timetable-settings-select"
                    value={defaultActivityId === null ? '' : String(defaultActivityId)}
                    disabled={activitiesLoading}
                    onChange={(event) => setDefaultActivityId(parseNullableSelect(event.target.value))}
                  >
                    <option value="">{activityUnsetLabel}</option>
                    {activities.map((activity) => (
                      <option key={activity.id} value={String(activity.id)}>
                        {activity.name}
                      </option>
                    ))}
                  </select>
                  {activitiesLoading ? (
                    <span className="rk-timetable-settings-hint" role="status">
                      {labels.timetable_settings_activities_loading ?? 'Loading activities...'}
                    </span>
                  ) : null}
                  {activitiesError ? (
                    <span className="rk-timetable-settings-feedback is-error" role="alert">
                      {labels.timetable_settings_activities_error ?? 'Could not load activities. Other settings can still be saved.'}
                    </span>
                  ) : null}
                </div>
              </div>
            </section>

            <section className="rk-timetable-settings-group" aria-labelledby={`${titleId}-group-status`}>
              <h4 id={`${titleId}-group-status`} className="rk-timetable-settings-group-title">
                {groupStatusLabel}
              </h4>
              <div className="rk-timetable-settings-grid">
                <label className="rk-timetable-settings-label" htmlFor={startStatusId}>{startLabel}</label>
                <div className="rk-timetable-settings-control">
                  <select
                    id={startStatusId}
                    className="rk-timetable-settings-select"
                    value={startStatus === null ? '' : String(startStatus)}
                    onChange={(event) => setStartStatus(parseNullableSelect(event.target.value))}
                  >
                    <option value="">{statusUnsetLabel}</option>
                    {statuses.map((status) => (
                      <option key={status.id} value={String(status.id)}>
                        {status.name}
                      </option>
                    ))}
                  </select>
                </div>

                <label className="rk-timetable-settings-label" htmlFor={completeStatusId}>{completeLabel}</label>
                <div className="rk-timetable-settings-control">
                  <select
                    id={completeStatusId}
                    className="rk-timetable-settings-select"
                    value={completeStatus === null ? '' : String(completeStatus)}
                    onChange={(event) => setCompleteStatus(parseNullableSelect(event.target.value))}
                  >
                    <option value="">{statusUnsetLabel}</option>
                    {statuses.map((status) => (
                      <option key={status.id} value={String(status.id)}>
                        {status.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </section>

            <section className="rk-timetable-settings-group" aria-labelledby={`${titleId}-group-left`}>
              <h4 id={`${titleId}-group-left`} className="rk-timetable-settings-group-title">
                {groupLeftPaneLabel}
              </h4>
              <div className="rk-timetable-settings-grid">
                <span className="rk-timetable-settings-label" id={`${titleId}-target-cols`}>{targetStatusesLabel}</span>
                <div className="rk-timetable-settings-control">
                  <div className="rk-timetable-chip-group" role="group" aria-labelledby={`${titleId}-target-cols`}>
                    {statuses.map((status) => {
                      const selected = targetStatusIds.includes(status.id);
                      return (
                        <button
                          key={status.id}
                          type="button"
                          className={`rk-timetable-chip${selected ? ' is-selected' : ''}`}
                          aria-pressed={selected}
                          onClick={() => setTargetStatusIds((current) => toggleTargetStatusId(current, status.id))}
                        >
                          <span>{status.name}</span>
                          {selected ? <span aria-hidden="true">✓</span> : null}
                        </button>
                      );
                    })}
                  </div>
                  <span className="rk-timetable-settings-hint">{targetStatusesHint}</span>
                </div>

                <label className="rk-timetable-settings-label" htmlFor={leftPaneWidthId}>{leftPaneWidthLabel}</label>
                <div className="rk-timetable-settings-control">
                  <div className="rk-timetable-settings-inline">
                    <input
                      id={leftPaneWidthId}
                      type="text"
                      inputMode="numeric"
                      className="rk-timetable-settings-input"
                      value={leftPaneWidthInput}
                      placeholder={defaultLeftPaneWidthPlaceholder}
                      onChange={(event) => {
                        setLeftPaneWidthInput(event.target.value);
                        setLeftPaneWidthError(null);
                      }}
                    />
                    <button
                      type="button"
                      className="rk-timetable-settings-verify-btn"
                      onClick={() => {
                        setLeftPaneWidthInput('');
                        setLeftPaneWidthError(null);
                      }}
                    >
                      {leftPaneWidthResetLabel}
                    </button>
                  </div>
                  <span className="rk-timetable-settings-hint">{leftPaneWidthHint}</span>
                  {leftPaneWidthError ? (
                    <span className="rk-timetable-settings-feedback is-error" role="alert">
                      {leftPaneWidthError}
                    </span>
                  ) : null}
                </div>
              </div>
            </section>

            <section className="rk-timetable-settings-group" aria-labelledby={`${titleId}-group-timeline`}>
              <h4 id={`${titleId}-group-timeline`} className="rk-timetable-settings-group-title">
                {groupTimelineLabel}
              </h4>
              <div className="rk-timetable-settings-grid">
                <span className="rk-timetable-settings-label" id={`${titleId}-timeline-range`}>{timelineRangeLabel}</span>
                <div className="rk-timetable-settings-control">
                  <div className="rk-timetable-settings-range" role="group" aria-labelledby={`${titleId}-timeline-range`}>
                    <select
                      id={timelineStartId}
                      aria-label={timelineStartLabel}
                      className="rk-timetable-settings-select"
                      value={String(timelineStart)}
                      onChange={(event) => setTimelineStart(Number(event.target.value))}
                    >
                      {TIMELINE_START_HOUR_OPTIONS.map((minutes) => (
                        <option key={minutes} value={String(minutes)}>{formatHourOption(minutes)}</option>
                      ))}
                    </select>
                    <span className="rk-timetable-settings-range-sep" aria-hidden="true">〜</span>
                    <select
                      id={timelineEndId}
                      aria-label={timelineEndLabel}
                      className="rk-timetable-settings-select"
                      value={String(timelineEnd)}
                      onChange={(event) => setTimelineEnd(Number(event.target.value))}
                    >
                      {TIMELINE_END_HOUR_OPTIONS.map((minutes) => (
                        <option key={minutes} value={String(minutes)}>{formatHourOption(minutes)}</option>
                      ))}
                    </select>
                  </div>
                  <span className="rk-timetable-settings-hint">{timelineHint}</span>
                  {timelineError ? (
                    <span className="rk-timetable-settings-feedback is-error" role="alert">{timelineError}</span>
                  ) : null}
                </div>

                <label className="rk-timetable-settings-label" htmlFor={maxTimelineDaysId}>
                  {maxTimelineDaysLabel}
                </label>
                <div className="rk-timetable-settings-control">
                  <select
                    id={maxTimelineDaysId}
                    className="rk-timetable-settings-select"
                    value={String(maxTimelineDays)}
                    onChange={(event) => {
                      const parsed = Number(event.target.value);
                      setMaxTimelineDays(resolveMaxTimelineDays(parsed));
                    }}
                  >
                    {TIMELINE_MAX_DAYS_OPTIONS.map((option) => (
                      <option key={option} value={String(option)}>
                        {daysUnitTemplate.replace('%{days}', String(option))}
                      </option>
                    ))}
                  </select>
                  <span className="rk-timetable-settings-hint">{maxTimelineDaysHint}</span>
                </div>

                <span className="rk-timetable-settings-label" id={`${titleId}-visible-weekdays`}>
                  {visibleWeekdaysLabel}
                </span>
                <div className="rk-timetable-settings-control">
                  <div className="rk-timetable-chip-group" role="group" aria-labelledby={`${titleId}-visible-weekdays`}>
                    {TIMELINE_WEEKDAY_DISPLAY_ORDER.map((day) => {
                      const selected = visibleWeekdays.includes(day);
                      const meta = WEEKDAY_LABEL_KEYS[day];
                      return (
                        <button
                          key={day}
                          type="button"
                          className={`rk-timetable-chip${selected ? ' is-selected' : ''}`}
                          aria-pressed={selected}
                          data-testid={`timetable-weekday-chip-${day}`}
                          onClick={() => setVisibleWeekdays((current) => toggleVisibleWeekday(current, day))}
                        >
                          <span>{labels[meta.key] ?? meta.fallback}</span>
                        </button>
                      );
                    })}
                  </div>
                  <span className="rk-timetable-settings-hint">{visibleWeekdaysHint}</span>
                </div>

                <label className="rk-timetable-settings-label" htmlFor={snapMinutesId}>{snapMinutesLabel}</label>
                <div className="rk-timetable-settings-control">
                  <select
                    id={snapMinutesId}
                    className="rk-timetable-settings-select"
                    value={String(snapMinutes)}
                    onChange={(event) => {
                      const parsed = Number(event.target.value);
                      setSnapMinutes(resolveSnapMinutes(parsed));
                    }}
                  >
                    {TIMELINE_SNAP_OPTIONS.map((option) => (
                      <option key={option} value={String(option)}>
                        {minuteUnitTemplate.replace('%{minutes}', String(option))}
                      </option>
                    ))}
                  </select>
                  <span className="rk-timetable-settings-hint">{snapMinutesHint}</span>
                </div>

                <label className="rk-timetable-settings-label" htmlFor={defaultSlotDurationId}>
                  {defaultSlotDurationLabel}
                </label>
                <div className="rk-timetable-settings-control">
                  <select
                    id={defaultSlotDurationId}
                    className="rk-timetable-settings-select"
                    value={String(defaultSlotDurationMinutes)}
                    onChange={(event) => {
                      const parsed = Number(event.target.value);
                      setDefaultSlotDurationMinutes(resolveDefaultSlotDurationMinutes(parsed));
                    }}
                  >
                    {TIMELINE_DEFAULT_DURATION_OPTIONS.map((option) => (
                      <option key={option} value={String(option)}>
                        {minuteUnitTemplate.replace('%{minutes}', String(option))}
                      </option>
                    ))}
                  </select>
                  <span className="rk-timetable-settings-hint">{defaultSlotDurationHint}</span>
                </div>

                <span className="rk-timetable-settings-label" aria-hidden="true" />
                <div className="rk-timetable-settings-control">
                  <label className="rk-timetable-settings-checkbox-row" htmlFor={autoShiftId}>
                    <input
                      id={autoShiftId}
                      type="checkbox"
                      checked={autoShiftOnHeavyInterrupt}
                      onChange={(event) => setAutoShiftOnHeavyInterrupt(event.target.checked)}
                    />
                    <span>{autoShiftLabel}</span>
                  </label>
                  <span className="rk-timetable-settings-hint">{autoShiftHint}</span>
                </div>

                <span className="rk-timetable-settings-label" aria-hidden="true" />
                <div className="rk-timetable-settings-control">
                  <label className="rk-timetable-settings-checkbox-row" htmlFor={showAllDayCalendarEventsId}>
                    <input
                      id={showAllDayCalendarEventsId}
                      data-testid="timetable-settings-show-all-day-events"
                      type="checkbox"
                      checked={showAllDayCalendarEvents}
                      onChange={(event) => setShowAllDayCalendarEvents(event.target.checked)}
                    />
                    <span>
                      {labels.timetable_settings_show_all_day_events ?? 'Show all-day calendar events at top of timeline'}
                    </span>
                  </label>
                </div>
              </div>
            </section>

            <div className="rk-settings-section-divider" />

          <div className="rk-timetable-settings-section-head">
            <span className="rk-timetable-settings-section-title">
              {labels.timetable_heavy_phase2_section ?? 'Extended settings'}
            </span>
          </div>

          <div className="rk-timetable-template-summary">
            <span>
              {(labels.timetable_heavy_templates_label ?? 'Heavy interruption templates (%{count})').replace(
                '%{count}',
                String(templates.length),
              )}
            </span>
            <button
              type="button"
              className="rk-timetable-control-btn"
              aria-expanded={templateEditorOpen}
              onClick={() => setTemplateEditorOpen((value) => !value)}
            >
              {templateEditorOpen
                ? (labels.timetable_heavy_done ?? 'Done')
                : (labels.timetable_heavy_edit ?? 'Edit')}
            </button>
          </div>

          {templateEditorOpen ? (
            <div className="rk-timetable-template-editor" data-testid="heavy-template-editor">
              {templateError ? (
                <div className="rk-timetable-settings-feedback is-error" role="alert">
                  {templateError}
                </div>
              ) : null}
              {templates.map((template, index) => (
                <div key={template.id} className="rk-timetable-template-card" data-testid={`heavy-template-card-${index}`}>
                  <div className="rk-timetable-template-card-head">
                    <strong>{template.name || `#${index + 1}`}</strong>
                    <button
                      type="button"
                      className="rk-timetable-control-btn"
                      aria-label={`${labels.timetable_heavy_delete_template ?? 'Delete'} #${index + 1}`}
                      onClick={() => removeTemplate(template.id)}
                    >
                      {labels.timetable_heavy_delete_template ?? 'Delete'}
                    </button>
                  </div>
                  <div className="rk-timetable-template-fields">
                    <label className="rk-timetable-template-field">
                      <span>{labels.timetable_heavy_name ?? 'Template name'}</span>
                      <input
                        type="text"
                        value={template.name}
                        onChange={(event) => updateTemplate(template.id, { name: event.target.value })}
                      />
                    </label>
                    <label className="rk-timetable-template-field">
                      <span>{labels.timetable_heavy_subject_prefix ?? 'Subject prefix'}</span>
                      <input
                        type="text"
                        value={template.subjectPrefix}
                        onChange={(event) => updateTemplate(template.id, { subjectPrefix: event.target.value })}
                      />
                    </label>
                    <label className="rk-timetable-template-field">
                      <span>{labels.timetable_heavy_project ?? 'Project'}</span>
                      <select
                        value={template.projectId === null ? '' : String(template.projectId)}
                        onChange={(event) => updateTemplate(template.id, { projectId: parseNullableSelect(event.target.value), trackerId: null })}
                      >
                        <option value="">{unsetLabel}</option>
                        {templateOptions.projects.map((project) => (
                          <option key={project.id} value={String(project.id)}>{project.name}</option>
                        ))}
                      </select>
                    </label>
                    <label className="rk-timetable-template-field">
                      <span>{labels.timetable_heavy_tracker ?? 'Tracker'}</span>
                      <select
                        value={template.trackerId === null ? '' : String(template.trackerId)}
                        onChange={(event) => updateTemplate(template.id, { trackerId: parseNullableSelect(event.target.value) })}
                      >
                        <option value="">{unsetLabel}</option>
                        {trackersForProject(template.projectId).map((tracker) => (
                          <option key={tracker.id} value={String(tracker.id)}>{tracker.name}</option>
                        ))}
                      </select>
                    </label>
                    <label className="rk-timetable-template-field">
                      <span>{labels.timetable_heavy_priority ?? 'Priority'}</span>
                      <select
                        value={template.priorityId === null ? '' : String(template.priorityId)}
                        onChange={(event) => updateTemplate(template.id, { priorityId: parseNullableSelect(event.target.value) })}
                      >
                        <option value="">{unsetLabel}</option>
                        {templateOptions.priorities.map((priority) => (
                          <option key={priority.id} value={String(priority.id)}>{priority.name}</option>
                        ))}
                      </select>
                    </label>
                    <label className="rk-timetable-template-field">
                      <span>{labels.timetable_heavy_status ?? 'Status'}</span>
                      <select
                        value={template.statusId === null ? '' : String(template.statusId)}
                        onChange={(event) => updateTemplate(template.id, { statusId: parseNullableSelect(event.target.value) })}
                      >
                        <option value="">{unsetLabel}</option>
                        {statuses.map((status) => (
                          <option key={status.id} value={String(status.id)}>{status.name}</option>
                        ))}
                      </select>
                    </label>
                    <label className="rk-timetable-template-field">
                      <span>{labels.timetable_heavy_parent_issue ?? 'Parent issue ID (optional)'}</span>
                      <input
                        type="text"
                        inputMode="numeric"
                        value={template.parentInput}
                        onChange={(event) => updateTemplate(template.id, { parentInput: event.target.value })}
                      />
                    </label>
                  </div>

                  <div className="rk-timetable-cf-list">
                    <span className="rk-timetable-settings-hint">{labels.timetable_heavy_custom_fields ?? 'Custom field defaults'}</span>
                    {template.customFieldRows.map((row) => (
                      <div key={row.id} className="rk-timetable-cf-row">
                        <input
                          type="text"
                          inputMode="numeric"
                          className="rk-timetable-cf-id"
                          placeholder={labels.timetable_heavy_cf_id ?? 'CF ID'}
                          aria-label={labels.timetable_heavy_cf_id ?? 'CF ID'}
                          value={row.key}
                          onChange={(event) => updateCfRow(template.id, row.id, { key: event.target.value })}
                        />
                        <input
                          type="text"
                          className="rk-timetable-cf-val"
                          placeholder={labels.timetable_heavy_cf_value ?? 'Value'}
                          aria-label={labels.timetable_heavy_cf_value ?? 'Value'}
                          value={row.value}
                          onChange={(event) => updateCfRow(template.id, row.id, { value: event.target.value })}
                        />
                        <button
                          type="button"
                          className="rk-timetable-control-btn"
                          onClick={() => removeCfRow(template.id, row.id)}
                        >
                          {labels.timetable_heavy_cf_remove ?? 'Remove'}
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      className="rk-timetable-control-btn"
                      onClick={() => addCfRow(template.id)}
                    >
                      {labels.timetable_heavy_cf_add ?? '+ Add CF'}
                    </button>
                  </div>
                </div>
              ))}
              <button
                type="button"
                className="rk-timetable-control-btn"
                onClick={addTemplate}
              >
                {labels.timetable_heavy_add_template ?? '+ Add template'}
              </button>
            </div>
          ) : null}

          <div className="rk-timetable-template-summary">
            <span>
              {(labels.timetable_bands_label ?? 'Fixed bands (background) (%{count})').replace(
                '%{count}',
                String(fixedBands.length),
              )}
            </span>
            <button
              type="button"
              className="rk-timetable-control-btn"
              aria-expanded={bandEditorOpen}
              onClick={() => setBandEditorOpen((value) => !value)}
            >
              {bandEditorOpen
                ? (labels.timetable_heavy_done ?? 'Done')
                : (labels.timetable_heavy_edit ?? 'Edit')}
            </button>
          </div>

          {bandEditorOpen ? (
            <div className="rk-timetable-template-editor" data-testid="fixed-band-editor">
              {bandError ? (
                <div className="rk-timetable-settings-feedback is-error" role="alert">
                  {bandError}
                </div>
              ) : null}
              {fixedBands.map((band, index) => (
                <div key={band.id} className="rk-timetable-band-row" data-testid={`fixed-band-row-${index}`}>
                  <input
                    type="time"
                    step={FIXED_BAND_STEP_MINUTES * MINUTES_PER_HOUR}
                    aria-label={`${labels.timetable_bands_start ?? 'Start'} #${index + 1}`}
                    value={formatBandTimeInput(band.startMinutes)}
                    onChange={(event) => updateBandTime(band.id, 'startMinutes', event.target.value)}
                  />
                  <input
                    type="time"
                    step={FIXED_BAND_STEP_MINUTES * MINUTES_PER_HOUR}
                    aria-label={`${labels.timetable_bands_end ?? 'End'} #${index + 1}`}
                    value={formatBandTimeInput(band.endMinutes)}
                    onChange={(event) => updateBandTime(band.id, 'endMinutes', event.target.value)}
                  />
                  <input
                    type="text"
                    aria-label={`${labels.timetable_bands_band_label ?? 'Label'} #${index + 1}`}
                    placeholder={labels.timetable_bands_band_label ?? 'Label'}
                    value={band.label}
                    onChange={(event) => updateBand(band.id, { label: event.target.value })}
                  />
                  <select
                    aria-label={`${labels.timetable_bands_tone ?? 'Tone'} #${index + 1}`}
                    value={band.tone}
                    onChange={(event) => updateBand(band.id, { tone: event.target.value === 'break' ? 'break' : 'neutral' })}
                  >
                    <option value="neutral">{labels.timetable_bands_tone_neutral ?? 'Neutral'}</option>
                    <option value="break">{labels.timetable_bands_tone_break ?? 'Break'}</option>
                  </select>
                  <button
                    type="button"
                    className="rk-timetable-control-btn"
                    aria-label={`${labels.timetable_bands_delete ?? 'Delete'} band #${index + 1}`}
                    onClick={() => removeBand(band.id)}
                  >
                    {labels.timetable_bands_delete ?? 'Delete'}
                  </button>
                </div>
              ))}
              <div className="rk-timetable-band-actions">
                <button type="button" className="rk-timetable-control-btn" onClick={addBand}>
                  {labels.timetable_bands_add ?? '+ Add band'}
                </button>
                <button type="button" className="rk-timetable-control-btn" onClick={resetBands}>
                  {labels.timetable_bands_reset ?? 'Reset to defaults'}
                </button>
              </div>
            </div>
          ) : null}

          </div>

          <div className="rk-modal-actions rk-timetable-settings-footer">
            <button type="button" className="rk-btn" onClick={onClose}>
              {labels.cancel ?? 'Cancel'}
            </button>
            <button type="submit" className="rk-btn rk-btn-primary">
              {labels.save ?? 'Save'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function TimetableSettingsModal({ open, ...props }: Props) {
  if (!open) return null;
  const formKey = `${props.settings.updatedAt}:${props.settings.targetStatusIds.join(',')}`;
  return <TimetableSettingsForm key={formKey} {...props} />;
}
