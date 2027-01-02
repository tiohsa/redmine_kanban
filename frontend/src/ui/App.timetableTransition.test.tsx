// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HttpError, getJson, postJson } from '../infrastructure/api/http';
import { makeBoardSnapshot } from '../test/fixtures/boardSnapshot';
import { App } from './App';
import type { CanvasBoard, CanvasBoardHandle } from './board/CanvasBoard';

vi.mock('./board/CanvasBoard', async () => {
  const { forwardRef, useImperativeHandle } = await import('react');
  return {
    CanvasBoard: forwardRef<CanvasBoardHandle, ComponentProps<typeof CanvasBoard>>((_props, ref) => {
      useImperativeHandle(ref, () => ({
        scrollToTop: () => {},
        dateAnchorPosition: () => null,
      }));
      return <div data-testid="canvas-board" />;
    }),
  };
});

vi.mock('../infrastructure/api/http', async () => {
  const actual = await vi.importActual<typeof import('../infrastructure/api/http')>('../infrastructure/api/http');
  return {
    ...actual,
    getJson: vi.fn(),
    postJson: vi.fn(),
  };
});

const mockedGetJson = vi.mocked(getJson);
const mockedPostJson = vi.mocked(postJson);

const DATA_URL = '/projects/demo/kanban/data';
const SETTINGS_KEY = 'rk_timetable_settings:/projects/demo/kanban:user:7';
const CLOSE_TIME_ENTRY_KEY = 'rk_time_entry_on_close:user:7';

const LABELS: Record<string, string> = {
  display_settings: '表示設定',
  help: 'ヘルプ',
  close: '閉じる',
  timetable_exec_open: '今日の実行',
  timetable_exec_back: 'カンバン',
  timetable_exec_title: '今日の実行',
  timetable_exec_timer_idle: 'タイマー停止中',
  timetable_timer_start: '集中タイマー開始',
  timetable_timer_stop: '停止',
  timetable_timer_complete: '完了',
  timetable_timer_status_transition_failed: '開始時ステータスの更新に失敗しました。タイマーは継続中です。',
  timetable_timer_complete_status_failed: '実績は記録されましたが、完了時ステータスの更新に失敗しました。',
  timetable_record_title_complete: '実績記録: #%{id}',
  timetable_record_record_and_complete: '記録して完了',
  timetable_record_complete_without_record: '記録せず完了',
  timetable_record_discard: '計測を破棄',
  timetable_heavy_create_trigger: '＋ 割り込み起票',
  timetable_heavy_subject_placeholder: 'チケット件名を入力',
  timetable_heavy_open_settings: '設定を開く',
  timetable_heavy_submit: '起票して開始',
  timetable_heavy_create_failed: '割り込みチケットの起票に失敗しました。',
  move_failed: 'ステータス移動に失敗しました。',
  issue_priority: '優先度',
  due_date: '期日',
  issue_done_ratio: '進捗率',
  view: '詳細',
  edit: '編集',
  delete: '削除',
  update_failed: '更新に失敗しました。',
};

function makeSnapshot() {
  const snapshot = makeBoardSnapshot();
  snapshot.scope_fingerprint = 'sha256:timetable-transition';
  snapshot.meta.scope_status_ids = [1, 2, 3];
  snapshot.meta.dependency_status_ids = [1, 2, 3];
  snapshot.meta.scope_fingerprint = 'sha256:timetable-transition';
  snapshot.meta.lane_type = 'none';
  snapshot.meta.entity_count = 1;
  snapshot.columns = [
    { id: 1, name: 'Today', is_closed: false, count: 1 },
    { id: 2, name: 'In Progress', is_closed: false, count: 0 },
    { id: 3, name: 'Closed', is_closed: true, count: 0 },
  ];
  snapshot.lanes = [];
  snapshot.lists.trackers = [{ id: 1, name: 'Feature', workflow_status_ids: [1, 2, 3], default_status_id: 1, available_project_ids: [4] }];
  snapshot.lists.priorities = [
    { id: 1, name: 'Low' },
    { id: 2, name: 'Normal' },
  ];
  snapshot.entities = [
    {
      ...snapshot.entities[0],
      id: 10,
      subject: 'Transition Task',
      status_id: 1,
      status_is_closed: false,
      priority_id: 2,
      priority_name: 'Normal',
      due_date: '2027-01-10',
      done_ratio: 20,
      lock_version: 3,
      can_log_time: true,
      allowed_status_ids: [1, 2, 3],
      permissions: { can_move: true, can_edit: true, can_delete: true, can_edit_done_ratio: true },
      urls: { issue: '/issues/10', issue_edit: '/issues/10/edit' },
    },
  ];
  snapshot.tree = { root_ids: [10], children_by_parent_id: {} };
  snapshot.labels = { ...snapshot.labels, ...LABELS };
  return snapshot;
}

function makeMetadata() {
  return {
    ok: true,
    board: { id: 4, name: 'Demo', identifier: 'demo' },
    projects: [],
    viewable_projects: [],
    statuses: [
      { id: 1, name: 'Today', is_closed: false },
      { id: 2, name: 'In Progress', is_closed: false },
      { id: 3, name: 'Closed', is_closed: true },
    ],
    server_entity_limit: 10000,
    filter_options_complete: true,
    filter_options: { assignees: [], trackers: [], priorities: [] },
  };
}

describe('App timetable status transitions', () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({
      version: 1,
      updatedAt: 100,
      intakeIssueId: null,
      defaultActivityId: 5,
      startStatusId: 2,
      completeStatusId: 3,
      targetStatusIds: [1],
    }));
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    mockedGetJson.mockReset();
    mockedPostJson.mockReset();
    mockedGetJson.mockImplementation(async (url: string) => {
      if (url.includes('/metadata')) return makeMetadata();
      if (url.includes('/entities')) return { ok: true, contract_version: 3, entities: makeSnapshot().entities };
      return makeSnapshot();
    });
  });

  afterEach(() => {
    cleanup();
    queryClient.clear();
  });

  async function openTimetable() {
    render(
      <QueryClientProvider client={queryClient}>
        <App dataUrl={DATA_URL} initialCurrentUserId={7} initialLabels={LABELS} />
      </QueryClientProvider>,
    );
    await screen.findByTestId('canvas-board');
    fireEvent.click(await screen.findByRole('button', { name: '今日の実行' }));
    await screen.findByTestId('timetable-canvas');
  }

  function seedPlacedSlot10() {
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    localStorage.setItem('rk_timetable_daily:/projects/demo/kanban:user:7', JSON.stringify({
      version: 1,
      date: today,
      updatedAt: 50,
      slots: { '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 } },
      dailyLogs: {},
      timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
    }));
  }

  it('shows timetable warning without duplicate board error when start status move returns 422', async () => {
    seedPlacedSlot10();
    mockedPostJson.mockRejectedValueOnce(new HttpError(422, { ok: false, message: 'Transition denied', code: 'WORKFLOW_TRANSITION_NOT_ALLOWED' }));
    await openTimetable();

    fireEvent.click(screen.getByRole('button', { name: '集中タイマー開始 slot #10' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(LABELS.timetable_timer_status_transition_failed);
    expect(screen.getByTestId('timetable-timer-bar').getAttribute('data-mode')).toBe('focus');
    expect(screen.queryByText('Transition denied')).toBeNull();
  });

  it('keeps time recorded and shows timetable warning without duplicate board error when complete move returns 403', async () => {
    mockedPostJson.mockImplementation(async (url: string, body?: unknown) => {
      if (url.includes('/timetable/time_entries')) {
        return { ok: true, time_entry: { id: 99, issue_id: 10, project_id: 1, hours: 0.08, activity_id: 5, spent_on: '2026-12-31', comments: '' } };
      }
      const statusId = (body as { issue?: { status_id?: number } } | undefined)?.issue?.status_id;
      if (statusId === 3) {
        throw new HttpError(403, { ok: false, message: 'Forbidden' });
      }
      return {
        ok: true,
        contract_version: 3,
        issue: { ...makeSnapshot().entities[0], status_id: 2, lock_version: 4 },
      };
    });
    seedPlacedSlot10();
    await openTimetable();

    fireEvent.click(screen.getByRole('button', { name: '集中タイマー開始 slot #10' }));
    await waitFor(() => expect(screen.getByTestId('timetable-timer-bar').getAttribute('data-mode')).toBe('focus'));
    fireEvent.click(within(screen.getByTestId('timetable-timer-bar')).getByRole('button', { name: '完了' }));
    fireEvent.click(screen.getByRole('button', { name: '記録して完了' }));

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain(LABELS.timetable_timer_complete_status_failed);
    });
    expect(screen.queryByText('Forbidden')).toBeNull();
    const saved = JSON.parse(localStorage.getItem('rk_timetable_daily:/projects/demo/kanban:user:7') || '{}');
    expect(saved.dailyLogs['10'].recordedSeconds).toBe(300);
  });

  it('does not open legacy time entry iframe when completing a task with timeEntryOnClose enabled', async () => {
    localStorage.setItem(CLOSE_TIME_ENTRY_KEY, '1');
    mockedPostJson.mockImplementation(async (url: string, body?: unknown) => {
      if (url.includes('/timetable/time_entries')) {
        return { ok: true, time_entry: { id: 100, issue_id: 10, project_id: 1, hours: 0.08, activity_id: 5, spent_on: '2026-12-31', comments: '' } };
      }
      const statusId = (body as { issue?: { status_id?: number } } | undefined)?.issue?.status_id ?? 2;
      const isClosed = statusId === 3;
      return {
        ok: true,
        contract_version: 3,
        issue: { ...makeSnapshot().entities[0], status_id: statusId, is_closed: isClosed, status_is_closed: isClosed, lock_version: isClosed ? 5 : 4, can_log_time: true },
      };
    });
    seedPlacedSlot10();
    await openTimetable();

    fireEvent.click(screen.getByRole('button', { name: '集中タイマー開始 slot #10' }));
    await waitFor(() => expect(screen.getByTestId('timetable-timer-bar').getAttribute('data-mode')).toBe('focus'));
    fireEvent.click(within(screen.getByTestId('timetable-timer-bar')).getByRole('button', { name: '完了' }));
    fireEvent.click(screen.getByRole('button', { name: '記録して完了' }));

    await waitFor(() => {
      expect(mockedPostJson).toHaveBeenCalledWith(
        expect.stringContaining('/issues/10/move'),
        expect.objectContaining({ issue: expect.objectContaining({ status_id: 3 }) }),
        'PATCH',
      );
    });
    expect(document.querySelector('iframe')).toBeNull();
  });

  function seedHeavyTemplate() {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({
      version: 1,
      updatedAt: 200,
      intakeIssueId: null,
      defaultActivityId: 5,
      startStatusId: null,
      completeStatusId: null,
      targetStatusIds: [1],
      heavyInterruptTemplates: [{
        id: 'tpl-1',
        name: '障害対応',
        subjectPrefix: '障害:',
        projectId: 4,
        trackerId: 1,
        priorityId: 1,
        statusId: 2,
        parentIssueId: null,
        customFieldValues: {},
      }],
    }));
  }

  function makeHeavyCreatedIssue(id: number) {
    return {
      ...makeSnapshot().entities[0],
      id,
      subject: `障害: incident #${id}`,
      status_id: 2,
      status_is_closed: false,
      lock_version: 1,
      urls: { issue: `/issues/${id}`, issue_edit: `/issues/${id}/edit` },
    };
  }

  async function submitHeavyFromMenu() {
    fireEvent.click(screen.getByRole('button', { name: /＋ 割り込み起票/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: '障害対応' }));
    const subjectInput = screen.getByLabelText('チケット件名を入力');
    fireEvent.keyDown(subjectInput, { key: 'Enter' });
  }

  it('reconciles heavy interruption inline create via API v3 delta without refetching /kanban/data', async () => {
    seedHeavyTemplate();
    const createdIssue = makeHeavyCreatedIssue(55);
    mockedPostJson.mockImplementation(async (url: string) => {
      if (url.includes('/issues') && !url.includes('/move')) {
        return {
          ok: true,
          contract_version: 3,
          scope_fingerprint: 'sha256:timetable-transition',
          issue: createdIssue,
          created_issues: [createdIssue],
        };
      }
      return { ok: true };
    });
    await openTimetable();

    await submitHeavyFromMenu();

    await waitFor(() => {
      expect(screen.getByTestId('timetable-timer-bar').getAttribute('data-mode')).toBe('heavy_interruption');
    });
    expect(screen.getByTestId('timetable-timer-bar').textContent).toContain('#55');
    expect(screen.getByTestId('timetable-left-card-55')).toBeTruthy();
    expect(screen.getAllByTestId(/^timetable-left-card-/)[0].getAttribute('data-testid')).toBe('timetable-left-card-55');
    expect(mockedGetJson.mock.calls.filter(([url]) => url.includes('/kanban/data'))).toHaveLength(1);
  });

  it('refetches /kanban/data when heavy interruption create returns invalidations.board_snapshot: true', async () => {
    seedHeavyTemplate();
    const createdIssue = makeHeavyCreatedIssue(56);
    mockedPostJson.mockImplementation(async (url: string) => {
      if (url.includes('/issues') && !url.includes('/move')) {
        return {
          ok: true,
          issue: createdIssue,
          invalidations: { board_snapshot: true },
        };
      }
      return { ok: true };
    });
    await openTimetable();

    await submitHeavyFromMenu();

    await waitFor(() => {
      expect(mockedGetJson.mock.calls.filter(([url]) => url.includes('/kanban/data'))).toHaveLength(2);
    });
  });

  it('keeps focus timer running and shows warning with Open settings when heavy interruption create fails with 422', async () => {
    seedHeavyTemplate();
    seedPlacedSlot10();
    mockedPostJson.mockRejectedValueOnce(new HttpError(422, { ok: false, message: 'Subject invalid' }));
    await openTimetable();

    fireEvent.click(screen.getByRole('button', { name: '集中タイマー開始 slot #10' }));
    expect(screen.getByTestId('timetable-timer-bar').getAttribute('data-mode')).toBe('focus');

    await submitHeavyFromMenu();

    expect((await screen.findByRole('alert')).textContent).toContain('Subject invalid');
    expect(screen.getByRole('button', { name: '設定を開く' })).toBeTruthy();
    expect(screen.getByTestId('timetable-timer-bar').getAttribute('data-mode')).toBe('focus');
  });

  it('opens DatePopup from timetable, stays visible across scroll/resize, updates via API v3 with lock_version without refetching /kanban/data', async () => {
    seedPlacedSlot10();
    mockedPostJson.mockImplementation(async (url: string, body?: unknown) => {
      if (url.includes('/issues/10')) {
        const patch = (body as { issue?: Record<string, unknown> } | undefined)?.issue ?? {};
        return {
          ok: true,
          contract_version: 3,
          issue: { ...makeSnapshot().entities[0], ...patch, lock_version: 4 },
        };
      }
      return { ok: true };
    });

    await openTimetable();

    const leftCard = screen.getByTestId('timetable-left-card-10');
    fireEvent.click(within(leftCard).getByRole('button', { name: '期日 #10' }));
    await waitFor(() => {
      expect(document.querySelector('.rk-minimax-datepicker')).not.toBeNull();
    });
    fireEvent.scroll(window);
    fireEvent.resize(window);
    expect(document.querySelector('.rk-minimax-datepicker')).not.toBeNull();

    const dayCell = document.querySelector<HTMLElement>('.react-datepicker__day--020:not(.react-datepicker__day--outside-month)');
    expect(dayCell).not.toBeNull();
    fireEvent.click(dayCell!);

    await waitFor(() => {
      expect(mockedPostJson).toHaveBeenCalledWith(
        expect.stringContaining('/issues/10'),
        expect.objectContaining({ issue: expect.objectContaining({ due_date: '2027-01-20', lock_version: 3 }) }),
        'PATCH',
      );
    });
    expect(mockedGetJson.mock.calls.filter(([url]) => url.includes('/kanban/data'))).toHaveLength(1);

    const dailySaved = JSON.parse(localStorage.getItem('rk_timetable_daily:/projects/demo/kanban:user:7') || '{}');
    expect(dailySaved.slots['10']).toEqual({ issueId: 10, startMinutes: 600, durationMinutes: 30 });
  });

  it('keeps timeline slots and timer intact and shows error when inline priority update fails with 422', async () => {
    seedPlacedSlot10();
    mockedPostJson.mockRejectedValueOnce(new HttpError(422, { ok: false, message: 'Update rejected' }));
    await openTimetable();

    const leftCard = screen.getByTestId('timetable-left-card-10');
    fireEvent.click(within(leftCard).getByRole('button', { name: '優先度 #10' }));
    const popup = await screen.findByRole('group', { name: '優先度' });
    fireEvent.click(within(popup).getByRole('button', { name: 'Low' }));

    await waitFor(() => {
      expect(screen.getByText('Update rejected')).toBeTruthy();
    });
    const dailySaved = JSON.parse(localStorage.getItem('rk_timetable_daily:/projects/demo/kanban:user:7') || '{}');
    expect(dailySaved.slots['10']).toEqual({ issueId: 10, startMinutes: 600, durationMinutes: 30 });
  });

  it('fires start-time browser notification for placed open slot even while on Kanban board view', async () => {
    const originalNotification = globalThis.Notification;
    const notifications: Array<{ title: string; options?: NotificationOptions }> = [];
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(2027, 0, 1, 9, 59, 0, 0));

    class MockNotification {
      static permission: NotificationPermission = 'granted';
      constructor(title: string, options?: NotificationOptions) {
        notifications.push({ title, options });
      }
    }
    Object.defineProperty(globalThis, 'Notification', {
      configurable: true,
      writable: true,
      value: MockNotification,
    });

    try {
      seedPlacedSlot10();
      render(
        <QueryClientProvider client={queryClient}>
          <App dataUrl={DATA_URL} initialCurrentUserId={7} initialLabels={LABELS} />
        </QueryClientProvider>,
      );
      await screen.findByTestId('canvas-board');

      vi.advanceTimersByTime(60_000);
      await waitFor(() => {
        expect(notifications).toEqual([
          {
            title: 'Start time (10:00)',
            options: {
              body: '#10 Transition Task',
              tag: 'rk-timetable:2027-01-01:10:start:600',
            },
          },
        ]);
      });
    } finally {
      vi.useRealTimers();
      if (originalNotification === undefined) {
        delete (globalThis as { Notification?: typeof Notification }).Notification;
      } else {
        Object.defineProperty(globalThis, 'Notification', {
          configurable: true,
          writable: true,
          value: originalNotification,
        });
      }
    }
  });

  it('removes the timeline slot and stops its active timer when deleting a placed ticket from the left pane', async () => {
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const dailyKey = 'rk_timetable_daily:/projects/demo/kanban:user:7';
    localStorage.setItem(dailyKey, JSON.stringify({
      version: 1,
      date: today,
      updatedAt: 50,
      slots: {
        '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 },
        '20': { issueId: 20, startMinutes: 660, durationMinutes: 30 },
      },
      dailyLogs: { '10': { unrecordedSeconds: 60, recordedSeconds: 0, extensionCount: 0 } },
      timer: { mode: 'focus', issueId: 10, returnIssueId: null, startedAt: Date.now() - 5000 },
    }));
    mockedPostJson.mockResolvedValueOnce({ ok: true, deleted_issue_ids: [10] });
    await openTimetable();

    const leftCard = screen.getByTestId('timetable-left-card-10');
    fireEvent.click(within(leftCard).getByRole('button', { name: '削除 #10' }));

    await waitFor(() => {
      const saved = JSON.parse(localStorage.getItem(dailyKey) || '{}');
      expect(Object.keys(saved.slots ?? {})).toEqual(['20']);
    });
    const saved = JSON.parse(localStorage.getItem(dailyKey) || '{}');
    expect(saved.timer).toEqual({ mode: 'idle', issueId: null, returnIssueId: null, startedAt: null });
    expect(saved.dailyLogs).toEqual({ '10': { unrecordedSeconds: 60, recordedSeconds: 0, extensionCount: 0 } });
  });

  it('keeps the timeline slot and active timer intact when deleting a placed ticket fails with HTTP 403', async () => {
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const dailyKey = 'rk_timetable_daily:/projects/demo/kanban:user:7';
    const startedAt = Date.now() - 5000;
    localStorage.setItem(dailyKey, JSON.stringify({
      version: 1,
      date: today,
      updatedAt: 50,
      slots: { '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 } },
      dailyLogs: {},
      timer: { mode: 'focus', issueId: 10, returnIssueId: null, startedAt },
    }));
    mockedPostJson.mockRejectedValueOnce(new HttpError(403, { ok: false, message: 'Delete denied' }));
    await openTimetable();

    const leftCard = screen.getByTestId('timetable-left-card-10');
    fireEvent.click(within(leftCard).getByRole('button', { name: '削除 #10' }));

    await waitFor(() => {
      expect(screen.getByText('Delete denied')).toBeTruthy();
    });
    const saved = JSON.parse(localStorage.getItem(dailyKey) || '{}');
    expect(Object.keys(saved.slots ?? {})).toEqual(['10']);
    expect(saved.timer).toEqual({ mode: 'focus', issueId: 10, returnIssueId: null, startedAt });
  });
});
