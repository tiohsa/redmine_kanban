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
  move_failed: 'ステータス移動に失敗しました。',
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
  snapshot.entities = [
    {
      ...snapshot.entities[0],
      id: 10,
      subject: 'Transition Task',
      status_id: 1,
      status_is_closed: false,
      lock_version: 3,
      can_log_time: true,
      allowed_status_ids: [1, 2, 3],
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
    await screen.findByTestId('timetable-timer-bar');
  }

  it('shows timetable warning without duplicate board error when start status move returns 422', async () => {
    mockedPostJson.mockRejectedValueOnce(new HttpError(422, { ok: false, message: 'Transition denied', code: 'WORKFLOW_TRANSITION_NOT_ALLOWED' }));
    await openTimetable();

    fireEvent.click(screen.getByRole('button', { name: '集中タイマー開始 #10' }));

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
    await openTimetable();

    fireEvent.click(screen.getByRole('button', { name: '集中タイマー開始 #10' }));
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
    await openTimetable();

    fireEvent.click(screen.getByRole('button', { name: '集中タイマー開始 #10' }));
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
});
