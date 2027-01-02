import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import { isHttpError } from '../../infrastructure/api/http';
import { fetchTimetableActivities, validateIntakeIssue } from '../../infrastructure/api/timetableApi';
import {
  readRawTimetableStorage,
  readTimetableSettings,
  subscribeTimetableStorageKey,
  timetableSettingsStorageKey,
  writeTimetableSettings,
} from '../../infrastructure/storage/timetableStorage';
import {
  parseTimetableSettings,
  resolveDisplayTimelineDays,
  shouldAcceptIncomingState,
} from '../../model/timetable/domain';
import {
  TIMETABLE_SCHEMA_VERSION,
  type IntakeIssueValidation,
  type TimetableActivity,
  type TimetableMaxDays,
  type TimetableSettings,
  type TimetableStatusOption,
} from '../../model/timetable/types';

export type IntakeIssueVerificationStatus =
  | 'idle'
  | 'loading'
  | 'valid'
  | 'invalid'
  | 'not_found'
  | 'error';

export type IntakeIssueVerificationReason =
  | 'closed'
  | 'time_tracking_disabled'
  | 'log_time_denied'
  | 'invalid_id'
  | 'not_found'
  | 'error';

export type IntakeIssueVerification = {
  status: IntakeIssueVerificationStatus;
  issue: IntakeIssueValidation | null;
  reasons: IntakeIssueVerificationReason[];
  message: string | null;
};

export const IDLE_INTAKE_VERIFICATION: IntakeIssueVerification = {
  status: 'idle',
  issue: null,
  reasons: [],
  message: null,
};

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException
    ? error.name === 'AbortError'
    : typeof error === 'object' && error !== null && (error as { name?: string }).name === 'AbortError';
}

export function parsePositiveIssueId(rawId: string | number | null | undefined): number | null {
  if (rawId === null || rawId === undefined) return null;
  if (typeof rawId === 'number') {
    return Number.isInteger(rawId) && rawId > 0 ? rawId : null;
  }
  const trimmed = rawId.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

export function evaluateIntakeIssue(issue: IntakeIssueValidation): IntakeIssueVerification {
  const reasons: IntakeIssueVerificationReason[] = [];
  if (issue.is_closed) reasons.push('closed');
  if (!issue.time_tracking_enabled) {
    reasons.push('time_tracking_disabled');
  } else if (!issue.can_log_time) {
    reasons.push('log_time_denied');
  }
  if (reasons.length === 0) {
    return { status: 'valid', issue, reasons: [], message: null };
  }
  return { status: 'invalid', issue, reasons, message: null };
}

export type TimetableSettingsDraft = Omit<TimetableSettings, 'version' | 'updatedAt'>;

type UseTimetableSettingsOptions = {
  dataUrl: string;
  userId: number;
  statuses: TimetableStatusOption[];
  open: boolean;
};

const EMPTY_ACTIVITIES: TimetableActivity[] = [];

export function useTimetableSettings({
  dataUrl,
  userId,
  statuses,
  open,
}: UseTimetableSettingsOptions) {
  const storageKey = useMemo(() => timetableSettingsStorageKey(dataUrl, userId), [dataUrl, userId]);
  const syncSignature = `${storageKey}:${open ? 'open' : 'closed'}:${statuses.length > 0 ? 'ready' : 'empty'}`;
  const subscribeStorage = useCallback(
    (onStoreChange: () => void) => subscribeTimetableStorageKey(storageKey, onStoreChange),
    [storageKey],
  );
  const getStorageSnapshot = useCallback(() => readRawTimetableStorage(storageKey), [storageKey]);
  const externalRaw = useSyncExternalStore(subscribeStorage, getStorageSnapshot, () => null);
  const [lastSyncSignature, setLastSyncSignature] = useState(syncSignature);
  const [lastExternalRaw, setLastExternalRaw] = useState(externalRaw);
  const [settings, setSettings] = useState<TimetableSettings>(() => readTimetableSettings(storageKey, statuses));
  const [verification, setVerification] = useState<IntakeIssueVerification>(IDLE_INTAKE_VERIFICATION);

  const verifyRequestIdRef = useRef(0);
  const verifyAbortRef = useRef<AbortController | null>(null);

  if (lastSyncSignature !== syncSignature) {
    setLastSyncSignature(syncSignature);
    setLastExternalRaw(externalRaw);
    setSettings(readTimetableSettings(storageKey, statuses));
    if (open) {
      setVerification(IDLE_INTAKE_VERIFICATION);
    }
  } else if (externalRaw !== lastExternalRaw) {
    setLastExternalRaw(externalRaw);
    if (externalRaw !== null) {
      const incoming = parseTimetableSettings(externalRaw, statuses);
      if (shouldAcceptIncomingState(settings.updatedAt, incoming.updatedAt)) {
        setSettings(incoming);
      }
    }
  }

  const activitiesQuery = useQuery({
    queryKey: ['timetable-activities', dataUrl],
    queryFn: ({ signal }) => fetchTimetableActivities(dataUrl, signal),
    enabled: open,
    retry: false,
  });

  const activities = Array.isArray(activitiesQuery.data?.activities)
    ? activitiesQuery.data.activities
    : EMPTY_ACTIVITIES;
  const activitiesLoading = open && activitiesQuery.isFetching;
  const activitiesError = open && activitiesQuery.isError
    ? (activitiesQuery.error instanceof Error ? activitiesQuery.error.message : 'activities_fetch_failed')
    : null;

  const resetVerification = useCallback(() => {
    verifyRequestIdRef.current += 1;
    verifyAbortRef.current?.abort();
    verifyAbortRef.current = null;
    setVerification(IDLE_INTAKE_VERIFICATION);
  }, []);

  const verifyIntakeIssue = useCallback(async (rawId: string | number | null | undefined): Promise<IntakeIssueVerification> => {
    const asText = rawId === null || rawId === undefined ? '' : String(rawId).trim();
    if (!asText) {
      resetVerification();
      return IDLE_INTAKE_VERIFICATION;
    }

    const parsedId = parsePositiveIssueId(asText);
    if (parsedId === null) {
      const invalid: IntakeIssueVerification = {
        status: 'invalid',
        issue: null,
        reasons: ['invalid_id'],
        message: null,
      };
      setVerification(invalid);
      return invalid;
    }

    verifyAbortRef.current?.abort();
    const controller = new AbortController();
    verifyAbortRef.current = controller;
    const requestId = ++verifyRequestIdRef.current;

    setVerification({ status: 'loading', issue: null, reasons: [], message: null });

    try {
      const response = await validateIntakeIssue(dataUrl, parsedId, controller.signal);
      if (requestId !== verifyRequestIdRef.current || controller.signal.aborted) {
        return IDLE_INTAKE_VERIFICATION;
      }
      const next = evaluateIntakeIssue(response.issue);
      setVerification(next);
      return next;
    } catch (caught: unknown) {
      if (requestId !== verifyRequestIdRef.current || controller.signal.aborted || isAbortError(caught)) {
        return IDLE_INTAKE_VERIFICATION;
      }
      const next: IntakeIssueVerification = isHttpError(caught) && caught.status === 404
        ? { status: 'not_found', issue: null, reasons: ['not_found'], message: null }
        : {
          status: 'error',
          issue: null,
          reasons: ['error'],
          message: caught instanceof Error ? caught.message : null,
        };
      setVerification(next);
      return next;
    }
  }, [dataUrl, resetVerification]);

  const saveSettings = useCallback((draft: TimetableSettingsDraft): TimetableSettings => {
    const rawDisplayDays = draft.displayTimelineDays ?? settings.displayTimelineDays;
    const clampedDisplayDays = rawDisplayDays !== undefined
      ? resolveDisplayTimelineDays(rawDisplayDays, draft.maxTimelineDays ?? settings.maxTimelineDays)
      : undefined;
    const next: TimetableSettings = {
      ...draft,
      ...(clampedDisplayDays !== undefined ? { displayTimelineDays: clampedDisplayDays } : {}),
      version: TIMETABLE_SCHEMA_VERSION,
      updatedAt: Math.max(Date.now(), settings.updatedAt + 1),
    };
    if (writeTimetableSettings(storageKey, next)) {
      setLastExternalRaw(JSON.stringify(next));
    }
    setSettings(next);
    return next;
  }, [settings.displayTimelineDays, settings.maxTimelineDays, settings.updatedAt, storageKey]);

  const updateDisplayTimelineDays = useCallback((days: TimetableMaxDays): TimetableSettings => {
    const clampedDays = resolveDisplayTimelineDays(days, settings.maxTimelineDays);
    const next: TimetableSettings = {
      ...settings,
      displayTimelineDays: clampedDays,
      version: TIMETABLE_SCHEMA_VERSION,
      updatedAt: Math.max(Date.now(), settings.updatedAt + 1),
    };
    if (writeTimetableSettings(storageKey, next)) {
      setLastExternalRaw(JSON.stringify(next));
    }
    setSettings(next);
    return next;
  }, [settings, storageKey]);

  const updateLeftPaneWidth = useCallback((width: number | undefined): TimetableSettings => {
    const { leftPaneWidth: _previousWidth, ...rest } = settings;
    const next: TimetableSettings = {
      ...rest,
      ...(width !== undefined ? { leftPaneWidth: width } : {}),
      version: TIMETABLE_SCHEMA_VERSION,
      updatedAt: Math.max(Date.now(), settings.updatedAt + 1),
    };
    if (writeTimetableSettings(storageKey, next)) {
      setLastExternalRaw(JSON.stringify(next));
    }
    setSettings(next);
    return next;
  }, [settings, storageKey]);

  return {
    storageKey,
    settings,
    activities,
    activitiesLoading,
    activitiesError,
    verification,
    verifyIntakeIssue,
    resetVerification,
    saveSettings,
    updateDisplayTimelineDays,
    updateLeftPaneWidth,
  };
}
