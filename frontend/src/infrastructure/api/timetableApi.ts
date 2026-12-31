import type { IntakeIssueValidation, TimetableActivity } from '../../model/timetable/types';
import { buildProjectScopeFromDataUrl } from '../storage/scopedStorage';
import { getJson, postJson } from './http';

export type TimetableActivitiesResponse = {
  ok: true;
  activities: TimetableActivity[];
};

export type IntakeIssueValidationResponse = {
  ok: true;
  issue: IntakeIssueValidation;
};

export type CreateTimetableTimeEntryPayload = {
  issue_id: number;
  hours: number;
  activity_id?: number;
  spent_on?: string;
  comments?: string;
};

export type TimetableTimeEntryRecord = {
  id: number;
  issue_id: number;
  project_id: number;
  hours: number;
  activity_id: number;
  spent_on: string;
  comments: string;
};

export type CreateTimetableTimeEntryResponse = {
  ok: true;
  time_entry: TimetableTimeEntryRecord;
};

export type CreateHeavyInterruptIssuePayload = {
  subject: string;
  project_id?: number;
  tracker_id?: number;
  priority_id?: number;
  status_id?: number;
  parent_issue_id?: number;
  custom_field_values?: Record<string, string>;
};

export type CreateHeavyInterruptIssueResponse = {
  ok: boolean;
  issue?: {
    id: number;
    subject: string;
    status_id: number;
    tracker_id: number | null;
    project?: { id: number; name: string };
  };
  message?: string;
  field_errors?: Record<string, string[]>;
};

function buildBoardBasePath(dataUrl: string): string {
  const url = new URL(dataUrl, window.location.origin);
  return buildProjectScopeFromDataUrl(url.pathname);
}

function buildTimetableBasePath(dataUrl: string): string {
  return `${buildBoardBasePath(dataUrl)}/timetable`;
}

function createOperationId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `heavy_${Date.now()}_${Math.random().toString(36).slice(2)}`;
}

export async function fetchTimetableActivities(
  dataUrl: string,
  signal?: AbortSignal,
): Promise<TimetableActivitiesResponse> {
  const url = `${buildTimetableBasePath(dataUrl)}/activities`;
  return getJson<TimetableActivitiesResponse>(url, signal ? { signal } : {});
}

export async function validateIntakeIssue(
  dataUrl: string,
  issueId: number | string,
  signal?: AbortSignal,
): Promise<IntakeIssueValidationResponse> {
  const url = `${buildTimetableBasePath(dataUrl)}/intake_issue/${encodeURIComponent(String(issueId))}`;
  return getJson<IntakeIssueValidationResponse>(url, signal ? { signal } : {});
}

export async function createTimetableTimeEntry(
  dataUrl: string,
  payload: CreateTimetableTimeEntryPayload,
): Promise<CreateTimetableTimeEntryResponse> {
  const url = `${buildTimetableBasePath(dataUrl)}/time_entries`;
  return postJson<CreateTimetableTimeEntryResponse>(url, payload);
}

export async function createHeavyInterruptIssue(
  dataUrl: string,
  payload: CreateHeavyInterruptIssuePayload,
): Promise<CreateHeavyInterruptIssueResponse> {
  const url = `${buildBoardBasePath(dataUrl)}/issues`;
  return postJson<CreateHeavyInterruptIssueResponse>(url, {
    issue: {
      ...payload,
      operation_id: createOperationId(),
    },
  });
}
