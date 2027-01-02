// @vitest-environment jsdom

import React, { PropsWithChildren } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BoardData, Issue } from './types';
import { useKanbanActions } from './useKanbanActions';

function makeIssue(id = 1): Issue {
  return {
    id,
    subject: `Issue ${id}`,
    status_id: 1,
    tracker_id: 1,
    description: '',
    assigned_to_id: null,
    lock_version: 3,
    urls: { issue: `/issues/${id}`, issue_edit: `/issues/${id}/edit` },
  };
}

function makeBoardData(issue = makeIssue()): BoardData {
  return {
    ok: true,
    meta: {
      project_id: 1,
      current_user_id: 10,
      can_move: true,
      can_create: true,
      can_delete: true,
      lane_type: 'none',
      aging_warn_days: 3,
      aging_danger_days: 7,
      aging_exclude_closed: true,
    },
    columns: [{ id: 1, name: 'Open', is_closed: false, count: 1 }],
    lanes: [],
    lists: { assignees: [], trackers: [], priorities: [], projects: [], viewable_projects: [], creatable_projects: [] },
    issues: [issue],
    labels: { delete_failed: '削除に失敗しました' },
  };
}

function makeFilteredBoardData(issues: Issue[]): BoardData {
  const board = makeBoardData(issues[0]);
  board.issues = issues;
  board.meta.filter_scope = {
    q: 'needle', assignee_ids: [], include_unassigned: false, tracker_ids: [],
    priority_filter_enabled: false, priority_ids: [], include_no_priority: false, due: 'all',
  };
  board.columns = [
    { id: 1, name: 'Open', is_closed: false, count: issues.length },
    { id: 2, name: 'Closed', is_closed: true, count: 0 },
  ];
  return board;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => { resolve = complete; });
  return { promise, resolve };
}

function createWrapper(client: QueryClient) {
  return function Wrapper({ children }: PropsWithChildren) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

function renderActions(options: {
  data?: BoardData;
  refresh?: () => Promise<void>;
  setError?: (value: string | null) => void;
  setNotice?: (value: string | null) => void;
  isWorkTimerIssue?: (issueId: number) => boolean;
  timeEntryOnClose?: boolean;
  setIframeTimeEntryOperation?: (value: import('./iframe/timeEntryOperation').TimeEntryOperation | null) => void;
  onIssuesDeleted?: (issueIds: readonly number[]) => void;
} = {}) {
  const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  const setError = options.setError ?? vi.fn();
  const setNotice = options.setNotice ?? vi.fn();
  const refresh = options.refresh ?? vi.fn(async () => undefined);
  const setIframeTimeEntryOperation = options.setIframeTimeEntryOperation ?? vi.fn();
  const data = options.data ?? makeBoardData();
  queryClient.setQueryData(['kanban', 'board'], data);
  const hook = renderHook(
    () => useKanbanActions({
      baseUrl: '/projects/demo/kanban',
      boardQueryKey: ['kanban', 'board'],
      data,
      refresh,
      timeEntryOnClose: options.timeEntryOnClose ?? false,
      isWorkTimerIssue: options.isWorkTimerIssue,
      setNotice,
      setError,
      setIframeTimeEntryOperation,
      onIssuesDeleted: options.onIssuesDeleted,
    }),
    { wrapper: createWrapper(queryClient) },
  );
  return { ...hook, setError, setNotice, refresh, queryClient, setIframeTimeEntryOperation };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('filtered move overlap with board actions', () => {
  it.each(['create', 'delete'] as const)(
    'defers %s deltas and follow-up reads until the filtered move settles',
    async (otherAction) => {
      const board = makeFilteredBoardData([makeIssue(1), makeIssue(2)]);
      const moveResponse = deferred<Response>();
      const setNotice = vi.fn();
      const queryKey = ['kanban', 'board'] as const;
      const { result, queryClient } = renderActions({ data: board, setNotice });
      const invalidateQueries = vi.spyOn(queryClient, 'invalidateQueries');
      const requests: Array<{ url: string; method: string }> = [];
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        requests.push({ url, method });
        if (url.includes('/issues/1/move')) return moveResponse.promise;
        if (otherAction === 'create' && url.includes('/issues?') && method === 'POST') {
          return new Response(JSON.stringify({
            ok: true,
            created_issues: [makeIssue(3)],
            invalidations: { issue_ids: [3], column_counts: true },
          }), { status: 200 });
        }
        if (otherAction === 'delete' && url.includes('/issues/2')) {
          return new Response(JSON.stringify({
            ok: true,
            deleted_issue_ids: [2],
            invalidations: { issue_ids: [2], column_counts: true },
          }), { status: 200 });
        }
        throw new Error(`Unexpected request: ${method} ${url}`);
      });

      await act(async () => { result.current.moveIssue(1, 2); });
      await waitFor(() => expect(requests.some(({ url }) => url.includes('/issues/1/move'))).toBe(true));
      if (otherAction === 'create') {
        await act(async () => {
          await result.current.createIssueMutation.mutateAsync({ subject: 'Created during move', project_id: 1, tracker_id: 1, status_id: 1 });
        });
      } else {
        await act(async () => { result.current.requestDelete(2); });
        await waitFor(() => expect(result.current.pendingDeleteIssue?.id).toBe(2));
      }

      const beforeMoveSettles = queryClient.getQueryData<BoardData>(queryKey);
      expect(beforeMoveSettles?.issues.map((issue) => issue.id)).toEqual([1, 2]);
      expect(beforeMoveSettles?.issues.find((issue) => issue.id === 1)?.status_id).toBe(2);
      expect(requests.filter(({ method }) => method === 'GET')).toEqual([]);
      expect(invalidateQueries).not.toHaveBeenCalled();
      if (otherAction === 'delete') expect(result.current.pendingDeleteIssue?.id).toBe(2);

      await act(async () => {
        moveResponse.resolve(new Response(JSON.stringify({
          ok: true,
          issue: { ...makeIssue(1), subject: 'Move accepted', status_id: 2, lock_version: 4 },
          evicted_issue_ids: [2],
          invalidations: { issue_ids: [2], column_counts: true },
          warning: 'Move completed',
        }), { status: 200 }));
        await waitFor(() => expect(setNotice).toHaveBeenCalledWith('Move completed'));
      });

      expect(queryClient.getQueryData<BoardData>(queryKey)?.issues.map((issue) => issue.id)).toEqual([1, 2]);
      expect(requests.filter(({ method }) => method === 'GET')).toEqual([]);
      expect(invalidateQueries).toHaveBeenCalledTimes(1);
      expect(invalidateQueries).toHaveBeenCalledWith({ queryKey, exact: true });
      if (otherAction === 'delete') expect(result.current.pendingDeleteIssue?.id).toBe(2);
    },
  );

  it('keeps Undo available and defers restore membership and entity reads during a filtered move', async () => {
    const board = makeFilteredBoardData([makeIssue(1), makeIssue(2)]);
    const moveResponse = deferred<Response>();
    const setNotice = vi.fn();
    const queryKey = ['kanban', 'board'] as const;
    const { result, queryClient } = renderActions({ data: board, setNotice });
    const invalidateQueries = vi.spyOn(queryClient, 'invalidateQueries');
    const requests: Array<{ url: string; method: string }> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      requests.push({ url, method });
      if (url.includes('/issues/2?') && method === 'DELETE') {
        return new Response(JSON.stringify({ ok: true, deleted_issue_ids: [2] }), { status: 200 });
      }
      if (url.includes('/issues/1/move')) return moveResponse.promise;
      if (url.includes('/issues?') && method === 'POST') {
        return new Response(JSON.stringify({
          ok: true,
          created_issues: [makeIssue(3)],
          invalidations: { issue_ids: [3], column_counts: true },
        }), { status: 200 });
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });

    await act(async () => { result.current.requestDelete(2); });
    await waitFor(() => expect(result.current.pendingDeleteIssue?.id).toBe(2));
    expect(queryClient.getQueryData<BoardData>(queryKey)?.issues.map((issue) => issue.id)).toEqual([1]);

    await act(async () => { result.current.moveIssue(1, 2); });
    await waitFor(() => expect(requests.some(({ url }) => url.includes('/issues/1/move'))).toBe(true));
    await act(async () => { await result.current.handleUndo(); });

    expect(result.current.pendingDeleteIssue).toBeNull();
    expect(queryClient.getQueryData<BoardData>(queryKey)?.issues.map((issue) => issue.id)).toEqual([1]);
    expect(requests).toHaveLength(3);
    expect(requests.filter(({ method }) => method === 'GET')).toEqual([]);
    expect(invalidateQueries).not.toHaveBeenCalled();

    await act(async () => {
      moveResponse.resolve(new Response(JSON.stringify({
        ok: true,
        issue: { ...makeIssue(1), status_id: 2, lock_version: 4 },
        invalidations: { issue_ids: [1], column_counts: true },
        warning: 'Move completed',
      }), { status: 200 }));
      await waitFor(() => expect(setNotice).toHaveBeenCalledWith('Move completed'));
    });

    expect(queryClient.getQueryData<BoardData>(queryKey)?.issues.map((issue) => issue.id)).toEqual([1]);
    expect(requests.filter(({ method }) => method === 'GET')).toEqual([]);
    expect(invalidateQueries).toHaveBeenCalledTimes(1);
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey, exact: true });
  });
});

describe('useKanbanActions delete flow', () => {
  it('does not show an error after a successful delete without a full refresh', async () => {
    const setError = vi.fn();
    const refresh = vi.fn(async () => undefined);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    const { result } = renderActions({ refresh, setError });

    await act(async () => { result.current.requestDelete(1); });
    await waitFor(() => expect(result.current.pendingDeleteIssue?.id).toBe(1));

    expect(setError).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('keeps Undo available after a successful delete without a full refresh', async () => {
    const setError = vi.fn();
    const refresh = vi.fn(async () => { throw new Error('refetch failed'); });
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    const { result } = renderActions({ refresh, setError });

    await act(async () => { result.current.requestDelete(1); });
    await waitFor(() => expect(result.current.pendingDeleteIssue?.id).toBe(1));

    expect(result.current.pendingDeleteIssue?.id).toBe(1);
    expect(setError).not.toHaveBeenCalledWith('削除に失敗しました');
    expect(refresh).not.toHaveBeenCalled();
  });

  it('publishes an undone issue only after entity reconciliation supplies its current lock version', async () => {
    const restored = makeIssue(2);
    restored.lock_version = 4;
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, deleted_issue_ids: [1] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, created_issues: [{ ...restored, lock_version: 0 }] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, scope_fingerprint: 'project:1', entities: [restored], missing_issue_ids: [] }), { status: 200 }));
    const { result, queryClient } = renderActions();

    await act(async () => { result.current.requestDelete(1); });
    await waitFor(() => expect(result.current.pendingDeleteIssue?.id).toBe(1));
    await act(async () => { await result.current.handleUndo(); });

    expect(queryClient.getQueryData<BoardData>(['kanban', 'board'])?.issues).toEqual([
      expect.objectContaining({ id: 2, lock_version: 4 }),
    ]);
    expect(globalThis.fetch).toHaveBeenLastCalledWith(
      '/projects/demo/kanban/issues/entities?project_ids%5B%5D=1&ids%5B%5D=2&scope_status_ids_present=1&scope_status_ids%5B%5D=1&dependency_status_ids_present=1&dependency_status_ids%5B%5D=1&filter_q=&filter_include_unassigned=0&filter_priority_enabled=0&filter_include_no_priority=0&filter_due=all',
      expect.objectContaining({ cache: 'no-store', credentials: 'same-origin' }),
    );
  });

  it('resets the board snapshot when an undone issue cannot be entity-reconciled', async () => {
    const restored = makeIssue(2);
    const { result, queryClient } = renderActions();
    const resetQueries = vi.spyOn(queryClient, 'resetQueries');

    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, deleted_issue_ids: [1] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, created_issues: [restored] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, scope_fingerprint: 'project:1', entities: [], missing_issue_ids: [2] }), { status: 200 }));

    await act(async () => { result.current.requestDelete(1); });
    await waitFor(() => expect(result.current.pendingDeleteIssue?.id).toBe(1));
    await act(async () => { await result.current.handleUndo(); });

    expect(resetQueries).toHaveBeenCalledWith({ queryKey: ['kanban', 'board'] });
  });

  it('does not issue another DELETE when the delete notice is dismissed', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    const { result } = renderActions();

    await act(async () => { result.current.requestDelete(1); });
    await waitFor(() => expect(result.current.pendingDeleteIssue?.id).toBe(1));

    act(() => { result.current.dismissDeleteNotice(); });

    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      '/projects/demo/kanban/issues/1?scope_status_ids_present=1&scope_status_ids%5B%5D=1&dependency_status_ids_present=1&dependency_status_ids%5B%5D=1&filter_q=&filter_include_unassigned=0&filter_priority_enabled=0&filter_include_no_priority=0&filter_due=all',
      expect.objectContaining({ method: 'DELETE' }),
    );
    expect(result.current.pendingDeleteIssue).toBeNull();
  });

  it('shows the API message for an HTTP delete error and clears Undo', async () => {
    const setError = vi.fn();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ message: 'ロックが競合しました' }), { status: 409 }));
    const { result } = renderActions({ setError });

    await act(async () => { result.current.requestDelete(1); });
    await waitFor(() => expect(setError).toHaveBeenCalledWith('ロックが競合しました'));

    expect(result.current.pendingDeleteIssue).toBeNull();
  });

  it('treats an ok false response as a delete failure', async () => {
    const setError = vi.fn();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ ok: false, message: '削除できません' }), { status: 200 }));
    const { result } = renderActions({ setError });

    await act(async () => { result.current.requestDelete(1); });
    await waitFor(() => expect(setError).toHaveBeenCalledWith('削除できません'));

    expect(result.current.pendingDeleteIssue).toBeNull();
  });

  it('deletes a nested subtask and does not create an Undo payload', async () => {
    const board = makeBoardData(makeIssue(1));
    board.issues[0].subtasks = [{ id: 2, subject: 'Nested', status_id: 1, is_closed: false, lock_version: 4 }];
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    const { result } = renderActions({ data: board });

    await act(async () => { result.current.requestDelete(2); });
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(1));

    expect(globalThis.fetch).toHaveBeenCalledWith('/projects/demo/kanban/issues/2?scope_status_ids_present=1&scope_status_ids%5B%5D=1&dependency_status_ids_present=1&dependency_status_ids%5B%5D=1&filter_q=&filter_include_unassigned=0&filter_priority_enabled=0&filter_include_no_priority=0&filter_due=all', expect.objectContaining({ method: 'DELETE' }));
    expect(result.current.pendingDeleteIssue).toBeNull();
  });

  it('does not offer recreation when a child issue is displayed as an individual card', async () => {
    const childCard = makeIssue(2);
    childCard.parent_id = 1;
    const board = makeBoardData(childCard);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    const { result } = renderActions({ data: board });

    await act(async () => { result.current.requestDelete(2); });
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(1));

    expect(result.current.pendingDeleteIssue).toBeNull();
  });

  it('preserves the current board project scope for mutation requests', async () => {
    const board = makeBoardData();
    board.meta.project_ids = [3, 7];
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    const { result } = renderActions({ data: board });

    await act(async () => { result.current.requestDelete(1); });
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(1));

    expect(globalThis.fetch).toHaveBeenCalledWith(
      '/projects/demo/kanban/issues/1?project_ids%5B%5D=3&project_ids%5B%5D=7&scope_status_ids_present=1&scope_status_ids%5B%5D=1&dependency_status_ids_present=1&dependency_status_ids%5B%5D=1&filter_q=&filter_include_unassigned=0&filter_priority_enabled=0&filter_include_no_priority=0&filter_due=all',
      expect.objectContaining({ method: 'DELETE' }),
    );
  });

  it('uses legacy column ids as the mutation status scope when metadata is absent', async () => {
    const board = makeBoardData();
    board.columns = [
      { id: 1, name: 'Open', is_closed: false, count: 1 },
      { id: 2, name: 'Closed', is_closed: true, count: 0 },
    ];
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    const { result } = renderActions({ data: board });

    await act(async () => { result.current.requestDelete(1); });
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(1));

    expect(globalThis.fetch).toHaveBeenCalledWith(
      '/projects/demo/kanban/issues/1?scope_status_ids_present=1&scope_status_ids%5B%5D=1&scope_status_ids%5B%5D=2&dependency_status_ids_present=1&dependency_status_ids%5B%5D=1&dependency_status_ids%5B%5D=2&filter_q=&filter_include_unassigned=0&filter_priority_enabled=0&filter_include_no_priority=0&filter_due=all',
      expect.objectContaining({ method: 'DELETE' }),
    );
  });

  it('sends one DELETE while the same issue is in flight', async () => {
    let resolveFetch!: (response: Response) => void;
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise((resolve) => { resolveFetch = resolve; }));
    const { result } = renderActions();

    act(() => {
      result.current.requestDelete(1);
      result.current.requestDelete(1);
    });
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);

    await act(async () => { resolveFetch(new Response(JSON.stringify({ ok: true }), { status: 200 })); });
    await waitFor(() => expect(result.current.pendingDeleteIssue?.id).toBe(1));
  });
});

describe('useKanbanActions nested toggle flow', () => {
  it('uses the canonical lock version for a consecutive close then reopen', async () => {
    const queryKey = ['kanban', 'board', 'toggle'] as const;
    const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    const initial = makeBoardData(makeIssue(1));
    initial.columns = [
      { id: 1, name: 'Open', is_closed: false, count: 100 },
      { id: 2, name: 'Closed', is_closed: true, count: 20 },
    ];
    initial.issues[0].subtasks = [{
      id: 2,
      subject: 'Nested',
      status_id: 1,
      is_closed: false,
      lock_version: 3,
      allowed_status_ids: [1, 2],
    }];
    queryClient.setQueryData(queryKey, initial);

    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({
        issue: { ...makeIssue(2), status_id: 2, lock_version: 4 },
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        issue: { ...makeIssue(2), status_id: 1, lock_version: 5 },
      }), { status: 200 }));

    const { result, rerender } = renderHook(
      ({ data }: { data: BoardData }) => useKanbanActions({
        baseUrl: '/projects/demo/kanban',
        boardQueryKey: queryKey,
        data,
        refresh: vi.fn(async () => undefined),
        timeEntryOnClose: false,
        setNotice: vi.fn(),
        setError: vi.fn(),
        setIframeTimeEntryOperation: vi.fn(),
      }),
      {
        initialProps: { data: initial },
        wrapper: createWrapper(queryClient),
      },
    );

    act(() => { result.current.toggleSubtask(2, false); });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await waitFor(() => {
      expect(queryClient.getQueryData<BoardData>(queryKey)?.issues[0].subtasks?.[0]).toMatchObject({
        status_id: 2,
        is_closed: true,
        lock_version: 4,
      });
    });

    const afterClose = queryClient.getQueryData<BoardData>(queryKey)!;
    rerender({ data: afterClose });
    act(() => { result.current.toggleSubtask(2, true); });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));

    const firstRequest = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    const secondRequest = JSON.parse(String(fetchMock.mock.calls[1][1]?.body));
    expect(firstRequest.issue.lock_version).toBe(3);
    expect(secondRequest.issue.lock_version).toBe(4);
    await waitFor(() => {
      expect(queryClient.getQueryData<BoardData>(queryKey)?.issues[0].subtasks?.[0]).toMatchObject({
        status_id: 1,
        is_closed: false,
        lock_version: 5,
      });
    });
  });

  it.each([
    [422, 'Validation failed'],
    [409, 'Conflict'],
  ])('rolls back nested state and counts after an HTTP %i response', async (status, message) => {
    const queryKey = ['kanban', 'board', 'toggle-error', status] as const;
    const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    const initial = makeBoardData(makeIssue(1));
    initial.columns = [
      { id: 1, name: 'Open', is_closed: false, count: 100 },
      { id: 2, name: 'Closed', is_closed: true, count: 20 },
    ];
    initial.issues[0].subtasks = [{
      id: 2,
      subject: 'Nested',
      status_id: 1,
      is_closed: false,
      lock_version: 3,
      allowed_status_ids: [1, 2],
    }];
    queryClient.setQueryData(queryKey, initial);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
      if (url.includes('/issues/entities')) {
        return new Response(JSON.stringify({
          ok: true,
          scope_fingerprint: initial.scope_fingerprint,
          entities: [{ ...initial.issues[0].subtasks![0], lock_version: 3 }],
          missing_issue_ids: [],
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ message }), { status });
    });

    const { result } = renderHook(
      () => useKanbanActions({
        baseUrl: '/projects/demo/kanban',
        boardQueryKey: queryKey,
        data: initial,
        refresh: vi.fn(async () => undefined),
        timeEntryOnClose: false,
        setNotice: vi.fn(),
        setError: vi.fn(),
        setIframeTimeEntryOperation: vi.fn(),
      }),
      { wrapper: createWrapper(queryClient) },
    );

    act(() => { result.current.toggleSubtask(2, false); });

    await waitFor(() => {
      expect(queryClient.getQueryData<BoardData>(queryKey)?.issues[0].subtasks?.[0]).toMatchObject({
        status_id: 1,
        is_closed: false,
        lock_version: 3,
      });
    });
    expect(queryClient.getQueryData<BoardData>(queryKey)?.columns.map((column) => column.count)).toEqual([100, 20]);
  });

  it('allows toggling a parent subtask closed after a child close updates its allowed_status_ids at the same revision', async () => {
    const queryKey = ['kanban', 'board', 'toggle-parent-same-revision'] as const;
    const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    const initial = makeBoardData(makeIssue(1));
    initial.columns = [
      { id: 1, name: 'Open', is_closed: false, count: 1 },
      { id: 2, name: 'Closed', is_closed: true, count: 0 },
    ];
    initial.labels = { ...initial.labels, subtask_update_failed: 'Failed to update subtask' };
    initial.issues[0].subtasks = [{
      id: 2,
      subject: 'Parent Subtask',
      status_id: 1,
      is_closed: false,
      lock_version: 3,
      updated_on: '2026-01-01T00:00:00Z',
      allowed_status_ids: [1],
      subtasks: [{
        id: 3,
        subject: 'Child Subtask',
        status_id: 1,
        is_closed: false,
        lock_version: 1,
        updated_on: '2026-01-01T00:00:00Z',
        allowed_status_ids: [1, 2],
      }],
    }];
    queryClient.setQueryData(queryKey, initial);

    const setError = vi.fn();
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({
        ok: true,
        scope_fingerprint: initial.scope_fingerprint,
        issue_updates: [
          {
            id: 3,
            parent_id: 2,
            subject: 'Child Subtask',
            status_id: 2,
            is_closed: true,
            lock_version: 2,
            updated_on: '2026-01-01T00:01:00Z',
            allowed_status_ids: [1, 2],
          },
          {
            id: 2,
            parent_id: 1,
            subject: 'Parent Subtask',
            status_id: 1,
            is_closed: false,
            lock_version: 3,
            updated_on: '2026-01-01T00:00:00Z',
            allowed_status_ids: [1, 2],
          },
        ],
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        ok: true,
        scope_fingerprint: initial.scope_fingerprint,
        issue_updates: [
          {
            id: 2,
            parent_id: 1,
            subject: 'Parent Subtask',
            status_id: 2,
            is_closed: true,
            lock_version: 4,
            updated_on: '2026-01-01T00:02:00Z',
            allowed_status_ids: [1, 2],
          },
        ],
      }), { status: 200 }));

    const { result, rerender } = renderHook(
      ({ data }) => useKanbanActions({
        baseUrl: '/projects/demo/kanban',
        boardQueryKey: queryKey,
        data,
        refresh: vi.fn(async () => undefined),
        timeEntryOnClose: false,
        setNotice: vi.fn(),
        setError,
        setIframeTimeEntryOperation: vi.fn(),
      }),
      {
        initialProps: { data: initial },
        wrapper: createWrapper(queryClient),
      },
    );

    act(() => { result.current.toggleSubtask(3, false); });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await waitFor(() => {
      expect(queryClient.getQueryData<BoardData>(queryKey)?.issues[0].subtasks?.[0].allowed_status_ids).toEqual([1, 2]);
    });

    const afterChildClose = queryClient.getQueryData<BoardData>(queryKey)!;
    rerender({ data: afterChildClose });
    act(() => { result.current.toggleSubtask(2, false); });

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(String(fetchMock.mock.calls[1][0])).toContain('/issues/2/move');
    expect(setError).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(queryClient.getQueryData<BoardData>(queryKey)?.issues[0].subtasks?.[0]).toMatchObject({
        id: 2,
        status_id: 2,
        is_closed: true,
        lock_version: 4,
      });
    });
  });
});

describe('useKanbanActions snapshot-invalidated success', () => {
  it('reconciles the target entity once after a workflow rejection without retrying the mutation', async () => {
    const board = makeBoardData(makeIssue(1));
    board.columns = [
      { id: 1, name: 'Open', is_closed: false, count: 1 },
      { id: 2, name: 'Review', is_closed: false, count: 0 },
    ];
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({
        ok: false,
        message: 'Workflow rejected',
        error: { code: 'WORKFLOW_TRANSITION_NOT_ALLOWED' },
      }), { status: 422 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        ok: true,
        scope_fingerprint: 'project:1',
        entities: [{ ...makeIssue(1), allowed_status_ids: [1, 2], lock_version: 3 }],
        missing_issue_ids: [],
      }), { status: 200 }));
    const { result, queryClient } = renderActions({ data: board });

    await act(async () => { result.current.moveIssue(1, 2); });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));

    expect(fetchMock.mock.calls[0][0]).toContain('/issues/1/move');
    expect(fetchMock.mock.calls[1][0]).toContain('/issues/entities');
    expect(queryClient.getQueryData<BoardData>(['kanban', 'board'])?.issues[0]).toMatchObject({
      status_id: 1,
      allowed_status_ids: [1, 2],
    });
  });

  it('reconciles the target entity after a 409 conflict error to synchronize latest lock_version', async () => {
    const board = makeBoardData({ ...makeIssue(1), lock_version: 2 });
    board.columns = [
      { id: 1, name: 'Open', is_closed: false, count: 1 },
      { id: 2, name: 'Review', is_closed: false, count: 0 },
    ];
    board.labels.conflict = '他のユーザーによって更新されました。';
    const setError = vi.fn();
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({
        ok: false,
        message: 'Conflict',
      }), { status: 409 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        ok: true,
        scope_fingerprint: 'project:1',
        entities: [{ ...makeIssue(1), status_id: 1, lock_version: 3 }],
        missing_issue_ids: [],
      }), { status: 200 }));
    const { result, queryClient } = renderActions({ data: board, setError });

    await act(async () => { result.current.moveIssue(1, 2); });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));

    expect(fetchMock.mock.calls[0][0]).toContain('/issues/1/move');
    expect(fetchMock.mock.calls[1][0]).toContain('/issues/entities');
    expect(setError).toHaveBeenCalledWith('他のユーザーによって更新されました。');
    expect(queryClient.getQueryData<BoardData>(['kanban', 'board'])?.issues[0]).toMatchObject({
      status_id: 1,
      lock_version: 3,
    });
  });

  it('reconciles the target entity after updateIssue hits a 409 conflict error', async () => {
    const board = makeBoardData({ ...makeIssue(1), lock_version: 2 });
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({
        ok: false,
        message: 'Conflict',
      }), { status: 409 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        ok: true,
        scope_fingerprint: 'project:1',
        entities: [{ ...makeIssue(1), lock_version: 3, subject: 'Updated remotely' }],
        missing_issue_ids: [],
      }), { status: 200 }));
    const { result, queryClient } = renderActions({ data: board });

    await act(async () => {
      result.current.updateIssueMutation.mutate({ issueId: 1, patch: { subject: 'Local edit' }, lockVersion: 2 });
    });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));

    expect(fetchMock.mock.calls[0][0]).toContain('/issues/1');
    expect(fetchMock.mock.calls[1][0]).toContain('/issues/entities');
    expect(queryClient.getQueryData<BoardData>(['kanban', 'board'])?.issues[0]).toMatchObject({
      lock_version: 3,
      subject: 'Updated remotely',
    });
  });

  it('skips entity side effects and time entry UI when Move succeeds without an issue DTO', async () => {
    const board = makeBoardData(makeIssue(1));
    board.columns = [
      { id: 1, name: 'Open', is_closed: false, count: 1 },
      { id: 2, name: 'Closed', is_closed: true, count: 0 },
    ];
    const setIframeTimeEntryOperation = vi.fn();
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      ok: true,
      contract_version: 3,
      invalidations: { board_snapshot: true },
    }), { status: 200 }));
    const { result, queryClient } = renderActions({ data: board, timeEntryOnClose: true, setIframeTimeEntryOperation });
    const resetQueries = vi.spyOn(queryClient, 'resetQueries');
    const invalidateQueries = vi.spyOn(queryClient, 'invalidateQueries');

    await act(async () => { result.current.moveIssue(1, 2); });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    expect(resetQueries).not.toHaveBeenCalled();
    expect(queryClient.getQueryData<BoardData>(['kanban', 'board'])?.issues[0]?.status_id).toBe(2);
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ['kanban', 'board'], exact: true });
    expect(setIframeTimeEntryOperation).not.toHaveBeenCalled();
    expect(fetchMock.mock.calls[0][0]).toContain('/issues/1/move');
  });

  it.each([false, true])('opens close time entry with an issue DTO when board_snapshot is %s', async (invalidated) => {
    const board = makeBoardData(makeIssue(1));
    board.meta.filter_scope = {
      q: 'needle', assignee_ids: [], include_unassigned: false, tracker_ids: [],
      priority_filter_enabled: false, priority_ids: [], include_no_priority: false, due: 'all',
    };
    board.columns = [
      { id: 1, name: 'Open', is_closed: false, count: 1 },
      { id: 2, name: 'Closed', is_closed: true, count: 0 },
    ];
    const setIframeTimeEntryOperation = vi.fn();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      ok: true,
      contract_version: 3,
      issue: { ...makeIssue(1), status_id: 2, can_log_time: true, lock_version: 4 },
      invalidations: { board_snapshot: invalidated },
    }), { status: 200 }));
    const { result, queryClient } = renderActions({ data: board, timeEntryOnClose: true, setIframeTimeEntryOperation });
    const resetQueries = vi.spyOn(queryClient, 'resetQueries');

    await act(async () => { result.current.moveIssue(1, 2); });
    await waitFor(() => expect(setIframeTimeEntryOperation).toHaveBeenCalledWith(expect.objectContaining({ origin: 'time_entry_on_close', issueId: 1 })));
    expect(resetQueries).not.toHaveBeenCalled();
    expect(queryClient.getQueryData<BoardData>(['kanban', 'board'])).toMatchObject({ issues: expect.any(Array) });
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    expect(vi.mocked(globalThis.fetch).mock.calls[0][0]).toContain('filter_q=needle');
  });

  it.each([
    ['time entry on close is disabled', { timeEntryOnClose: false }],
    ['the issue belongs to the running timer', { timeEntryOnClose: true, isWorkTimerIssue: () => true }],
    ['the user cannot log time', { timeEntryOnClose: true, canLogTime: false }],
  ] as Array<[string, { timeEntryOnClose: boolean; isWorkTimerIssue?: (issueId: number) => boolean; canLogTime?: boolean }]>)('respects close time entry eligibility when %s', async (_scenario, options) => {
    const board = makeBoardData(makeIssue(1));
    board.labels.time_entry_permission_required = 'Time logging is unavailable';
    board.columns = [
      { id: 1, name: 'Open', is_closed: false, count: 1 },
      { id: 2, name: 'Closed', is_closed: true, count: 0 },
    ];
    const setIframeTimeEntryOperation = vi.fn();
    const setNotice = vi.fn();
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      ok: true,
      issue: { ...makeIssue(1), status_id: 2, can_log_time: options.canLogTime ?? true },
      invalidations: { board_snapshot: true },
    }), { status: 200 }));
    const { result } = renderActions({
      data: board,
      timeEntryOnClose: options.timeEntryOnClose,
      isWorkTimerIssue: options.isWorkTimerIssue,
      setNotice,
      setIframeTimeEntryOperation,
    });

    await act(async () => { result.current.moveIssue(1, 2); });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(result.current.busyIssueIds.has(1)).toBe(false));

    expect(setIframeTimeEntryOperation).not.toHaveBeenCalled();
    if (options.canLogTime === false) expect(setNotice).toHaveBeenCalledWith('Time logging is unavailable');
    else expect(setNotice).toHaveBeenCalledTimes(1); // moveIssue clears any prior notice.
  });

  it('moveIssueAsync resolves true and suppresses close time entry iframe when suppressTimeEntryOnClose is true', async () => {
    const board = makeBoardData(makeIssue(1));
    board.columns = [
      { id: 1, name: 'Open', is_closed: false, count: 1 },
      { id: 2, name: 'Closed', is_closed: true, count: 0 },
    ];
    const setIframeTimeEntryOperation = vi.fn();
    const setNotice = vi.fn();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      ok: true,
      contract_version: 3,
      issue: { ...makeIssue(1), status_id: 2, can_log_time: true, lock_version: 4 },
    }), { status: 200 }));
    const { result } = renderActions({ data: board, timeEntryOnClose: true, setNotice, setIframeTimeEntryOperation });

    let ok = false;
    await act(async () => {
      ok = await result.current.moveIssueAsync(1, 2, { suppressTimeEntryOnClose: true });
    });

    expect(ok).toBe(true);
    expect(setIframeTimeEntryOperation).not.toHaveBeenCalled();
    expect(setNotice).toHaveBeenCalledTimes(1);
    expect(setNotice).toHaveBeenCalledWith(null);
  });

  it('moveIssueAsync resolves false on HTTP 422, skips setError when suppressError is true, and rolls back', async () => {
    const board = makeBoardData(makeIssue(1));
    board.columns = [
      { id: 1, name: 'Open', is_closed: false, count: 1 },
      { id: 2, name: 'In Progress', is_closed: false, count: 0 },
    ];
    const setError = vi.fn();
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: false, message: 'Transition denied', error: { code: 'WORKFLOW_TRANSITION_NOT_ALLOWED' } }), { status: 422 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, contract_version: 3, entities: [makeIssue(1)] }), { status: 200 }));
    const { result, queryClient } = renderActions({ data: board, setError });

    let ok = true;
    await act(async () => {
      ok = await result.current.moveIssueAsync(1, 2, { suppressError: true });
    });

    expect(ok).toBe(false);
    expect(setError).not.toHaveBeenCalled();
    expect(queryClient.getQueryData<BoardData>(['kanban', 'board'])?.issues[0]?.status_id).toBe(1);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  });
});

describe('onIssuesDeleted callback', () => {
  it('calls onIssuesDeleted with deduplicated requested and cascaded deleted_issue_ids on success', async () => {
    const board = makeBoardData(makeIssue(2));
    const onIssuesDeleted = vi.fn();
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(JSON.stringify({
      ok: true,
      deleted_issue_ids: [2, 5, 2],
    }), { status: 200 }));
    const { result } = renderActions({ data: board, onIssuesDeleted });

    await act(async () => {
      await result.current.deleteIssue(2, board.issues[0]);
    });

    expect(onIssuesDeleted).toHaveBeenCalledTimes(1);
    expect(onIssuesDeleted).toHaveBeenCalledWith([2, 5]);
  });

  it('calls onIssuesDeleted with the requested issueId when snapshot invalidation returns empty deleted_issue_ids', async () => {
    const board = makeBoardData(makeIssue(2));
    const onIssuesDeleted = vi.fn();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      if ((init?.method ?? 'GET') === 'DELETE') {
        return new Response(JSON.stringify({
          ok: true,
          deleted_issue_ids: [],
          invalidations: { board_snapshot: true },
        }), { status: 200 });
      }
      return new Response(JSON.stringify(board), { status: 200 });
    });
    const { result } = renderActions({ data: board, onIssuesDeleted });

    await act(async () => {
      await result.current.deleteIssue(2, board.issues[0]);
    });

    expect(onIssuesDeleted).toHaveBeenCalledTimes(1);
    expect(onIssuesDeleted).toHaveBeenCalledWith([2]);
  });

  it.each([
    ['ok: false', async () => new Response(JSON.stringify({ ok: false, message: 'Denied' }), { status: 200 })],
    ['HTTP 403', async () => new Response(JSON.stringify({ ok: false, message: 'Forbidden' }), { status: 403 })],
    ['HTTP 409', async () => new Response(JSON.stringify({ ok: false, message: 'Conflict' }), { status: 409 })],
    ['HTTP 422', async () => new Response(JSON.stringify({ ok: false, message: 'Invalid' }), { status: 422 })],
    ['network error', async () => { throw new Error('Network down'); }],
  ] as const)('does not call onIssuesDeleted on delete failure (%s)', async (_label, mockFetch) => {
    const board = makeBoardData(makeIssue(2));
    const onIssuesDeleted = vi.fn();
    const setError = vi.fn();
    vi.spyOn(globalThis, 'fetch').mockImplementationOnce(mockFetch);
    const { result } = renderActions({ data: board, onIssuesDeleted, setError });

    await act(async () => {
      await result.current.deleteIssue(2, board.issues[0]);
    });

    expect(onIssuesDeleted).not.toHaveBeenCalled();
    expect(setError).toHaveBeenCalledTimes(1);
  });
});
