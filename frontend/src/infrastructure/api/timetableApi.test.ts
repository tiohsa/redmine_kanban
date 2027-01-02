// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HttpError } from './http';
import {
  createHeavyInterruptIssue,
  createTimetableTimeEntry,
  fetchTimetableActivities,
  validateIntakeIssue,
} from './timetableApi';

describe('timetableApi', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    document.head.innerHTML = '';
  });

  it('requests activities from the query-less project timetable path and forwards abort signal', async () => {
    const payload = { ok: true, activities: [{ id: 1, name: 'Dev', is_default: true }] };
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(payload), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const controller = new AbortController();

    const result = await fetchTimetableActivities('/redmine/projects/demo/kanban/data?foo=1', controller.signal);

    expect(result).toEqual(payload);
    expect(fetchMock).toHaveBeenCalledWith(
      '/redmine/projects/demo/kanban/timetable/activities',
      { credentials: 'same-origin', cache: 'no-store', signal: controller.signal },
    );
  });

  it('requests intake issue validation with encoded id and surfaces HttpError on 404', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: false, error: { code: 'ISSUE_NOT_FOUND' } }), { status: 404 }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(validateIntakeIssue('/projects/demo/kanban/data', 42)).rejects.toBeInstanceOf(HttpError);
    expect(fetchMock).toHaveBeenCalledWith(
      '/projects/demo/kanban/timetable/intake_issue/42',
      { credentials: 'same-origin', cache: 'no-store' },
    );
  });

  it('posts time entry payloads with CSRF token and returns the created record', async () => {
    document.head.innerHTML = '<meta name="csrf-token" content="tok-123">';
    const responseBody = {
      ok: true,
      time_entry: {
        id: 55,
        issue_id: 42,
        project_id: 7,
        hours: 0.5,
        activity_id: 1,
        spent_on: '2026-05-01',
        comments: 'Focus',
      },
    };
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(responseBody), { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);

    const payload = { issue_id: 42, hours: 0.5, activity_id: 1, spent_on: '2026-05-01', comments: 'Focus' };
    const result = await createTimetableTimeEntry('/projects/demo/kanban/data?tab=1', payload);

    expect(result).toEqual(responseBody);
    expect(fetchMock).toHaveBeenCalledWith(
      '/projects/demo/kanban/timetable/time_entries',
      {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': 'tok-123' },
        body: JSON.stringify(payload),
      },
    );
  });

  it('posts heavy interrupt issue payload wrapped in issue with operation_id and CSRF token', async () => {
    document.head.innerHTML = '<meta name="csrf-token" content="tok-456">';
    const responseBody = {
      ok: true,
      issue: { id: 128, subject: '[Outage] 05/03 09:05', status_id: 2, tracker_id: 1, project: { id: 7, name: 'Ops' } },
    };
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(responseBody), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const payload = {
      subject: '[Outage] 05/03 09:05',
      project_id: 7,
      tracker_id: 1,
      custom_field_values: { '5': 'P1' },
    };
    const result = await createHeavyInterruptIssue('/projects/demo/kanban/data?tab=1', payload);

    expect(result).toEqual(responseBody);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/projects/demo/kanban/issues');
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ 'Content-Type': 'application/json', 'X-CSRF-Token': 'tok-456' });
    const parsedBody = JSON.parse(String(init.body)) as { issue: Record<string, unknown> };
    expect(parsedBody.issue).toMatchObject(payload);
    expect(typeof parsedBody.issue.operation_id).toBe('string');
    expect(String(parsedBody.issue.operation_id).length).toBeGreaterThan(0);
  });
});
