// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BoardData } from '../../model/board/types';
import { useTimetableDailyState } from '../../application/timetable/useTimetableDailyState';
import { useTimetableSettings } from '../../application/timetable/useTimetableSettings';
import { App } from '../App';
import type { CanvasBoard, CanvasBoardHandle } from '../board/CanvasBoard';
import { TimetableExecutionView } from './TimetableExecutionView';

vi.mock('../board/CanvasBoard', async () => {
  const { forwardRef } = await import('react');
  return {
    CanvasBoard: forwardRef<CanvasBoardHandle, ComponentProps<typeof CanvasBoard>>((_props, _ref) => (
      <div data-testid="canvas-board">canvas-board</div>
    )),
  };
});

vi.mock('../../infrastructure/api/http', async () => {
  const actual = await vi.importActual<typeof import('../../infrastructure/api/http')>('../../infrastructure/api/http');
  return {
    ...actual,
    getJson: vi.fn((url: string) => {
      if (url.includes('/trackers')) return Promise.resolve({ trackers: [] });
      if (url.includes('/metadata')) {
        return Promise.resolve({
          ok: true,
          board: { id: 1, name: 'Demo', identifier: 'demo' },
          projects: [],
          viewable_projects: [],
          statuses: [],
          server_entity_limit: 10000,
          filter_options_complete: true,
          filter_options: { assignees: [], trackers: [], priorities: [] },
        });
      }
      return Promise.resolve(SAMPLE_BOARD);
    }),
    postJson: vi.fn(),
  };
});

const LABELS: Record<string, string> = {
  display_settings: '表示設定',
  help: 'ヘルプ',
  close: '閉じる',
  timetable_exec_open: '今日の実行',
  timetable_exec_back: 'カンバン',
  timetable_exec_title: '今日の実行',
  timetable_exec_timer_idle: 'タイマー停止中',
  timetable_exec_unplaced_only: '未配置のみ',
  timetable_exec_add_from_other: '+ 他の列から追加',
  timetable_exec_add_picker_title: '親チケットを追加（当日表示のみ）',
  timetable_exec_add_picker_empty: '追加できる他列の未完了チケットがありません。',
  timetable_exec_left_empty: '対象列に表示するチケットがありません。',
  timetable_exec_timeline_title: '今日のタイムライン (09:00–18:00)',
  timetable_exec_timeline_empty: '左ペインのカードをここへドロップして30分枠を配置できます。',
  timetable_exec_clear_unclosed: '未完了枠を一括解除',
  timetable_exec_remove_slot: '枠を解除',
  timetable_exec_resize_slot: '枠の長さを調整',
  timetable_exec_overlap_badge: '重複',
  timetable_exec_unrecorded_minutes: '未記録 %{minutes}分',
  timetable_record_minutes_chip: '%{minutes}分',
  timetable_exec_subtasks_toggle: '子タスクを開閉',
  timetable_exec_closed_badge: '完了',
  timetable_settings_title: '今日の実行・割り込み設定',
};

const SAMPLE_BOARD: BoardData = {
  ok: true,
  contract_version: 3,
  scope_fingerprint: 'sha256:timetable-pr3',
  meta: {
    project_id: 1,
    project_ids: [1],
    scope_status_ids: [1, 2, 3],
    current_user_id: 7,
    can_move: true,
    can_create: false,
    can_delete: false,
    lane_type: 'none',
    aging_warn_days: 3,
    aging_danger_days: 7,
    aging_exclude_closed: true,
    complete: true,
    entity_count: 5,
    server_entity_limit: 10000,
  },
  columns: [
    { id: 1, name: 'New', is_closed: false },
    { id: 2, name: 'Today', is_closed: false },
    { id: 3, name: 'Closed', is_closed: true },
  ],
  lanes: [],
  issues: [],
  entities: [
    {
      id: 10,
      subject: 'API implementation',
      status_id: 2,
      is_closed: false,
      tracker_id: 1,
      description: null,
      assigned_to_id: 7,
      priority_name: 'High',
      due_date: '2026-12-31',
      done_ratio: 40,
      project: { id: 1, name: 'Demo' },
      urls: { issue: '/issues/10', issue_edit: '/issues/10/edit' },
    },
    {
      id: 11,
      subject: 'Child subtask',
      parent_id: 10,
      status_id: 2,
      is_closed: false,
      tracker_id: 1,
      description: null,
      assigned_to_id: 7,
      urls: { issue: '/issues/11', issue_edit: '/issues/11/edit' },
    },
    {
      id: 20,
      subject: 'Closed task',
      status_id: 3,
      is_closed: true,
      status_is_closed: true,
      tracker_id: 1,
      description: null,
      assigned_to_id: 7,
      urls: { issue: '/issues/20', issue_edit: '/issues/20/edit' },
    },
    {
      id: 30,
      subject: 'Backlog task',
      status_id: 1,
      is_closed: false,
      tracker_id: 2,
      description: null,
      assigned_to_id: 7,
      urls: { issue: '/issues/30', issue_edit: '/issues/30/edit' },
    },
    {
      id: 40,
      subject: 'UI polish',
      status_id: 2,
      is_closed: false,
      tracker_id: 2,
      description: null,
      assigned_to_id: 7,
      urls: { issue: '/issues/40', issue_edit: '/issues/40/edit' },
    },
  ],
  tree: {
    root_ids: [10, 20, 30, 40],
    children_by_parent_id: { '10': [11] },
  },
  lists: {
    assignees: [],
    trackers: [
      { id: 1, name: 'Feature' },
      { id: 2, name: 'Bug' },
    ],
    priorities: [],
    projects: [{ id: 1, name: 'Demo', level: 0 }],
    viewable_projects: [],
    creatable_projects: [],
  },
  labels: LABELS,
};

const DATA_URL = '/projects/demo/kanban/data';
const USER_ID = 7;
const TODAY = '2026-12-31';
const DAILY_KEY = 'rk_timetable_daily:/projects/demo/kanban:user:7';
const SETTINGS_KEY = 'rk_timetable_settings:/projects/demo/kanban:user:7';

function createCanvasContextStub(): CanvasRenderingContext2D {
  const noop = () => {};
  return {
    save: noop,
    restore: noop,
    setTransform: noop,
    scale: noop,
    translate: noop,
    clearRect: noop,
    clip: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    quadraticCurveTo: noop,
    arc: noop,
    rect: noop,
    fillRect: noop,
    strokeRect: noop,
    setLineDash: noop,
    fill: noop,
    stroke: noop,
    fillText: noop,
    measureText: (text: string) => ({ width: text.length * 7 }) as TextMetrics,
    fillStyle: '#000000',
    strokeStyle: '#000000',
    lineWidth: 1,
    font: '',
    textBaseline: 'top',
    textAlign: 'left',
    shadowColor: 'transparent',
    shadowBlur: 0,
    shadowOffsetY: 0,
    globalAlpha: 1,
  } as unknown as CanvasRenderingContext2D;
}

function mockCanvasRect(element: HTMLElement) {
  Object.defineProperty(element, 'getBoundingClientRect', {
    configurable: true,
    value: () => ({
      top: 0,
      bottom: 840,
      left: 0,
      right: 960,
      width: 960,
      height: 840,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }),
  });
}

function dragCanvasPointer(canvas: HTMLElement, fromX: number, fromY: number, toX: number, toY: number, pointerId = 1) {
  fireEvent.pointerDown(canvas, { pointerId, clientX: fromX, clientY: fromY, button: 0 });
  fireEvent.pointerMove(canvas, { pointerId, clientX: toX, clientY: toY });
  fireEvent.pointerUp(canvas, { pointerId, clientX: toX, clientY: toY });
}

function Harness({ data = SAMPLE_BOARD }: { data?: BoardData }) {
  const statuses = data.columns.map((column) => ({ id: column.id, name: column.name, isClosed: column.is_closed }));
  const settingsHook = useTimetableSettings({ dataUrl: DATA_URL, userId: USER_ID, statuses, open: false });
  const dailyHook = useTimetableDailyState({ dataUrl: DATA_URL, userId: USER_ID, today: TODAY });
  return (
    <TimetableExecutionView
      data={data}
      today={TODAY}
      settings={settingsHook.settings}
      dailyState={dailyHook.state}
      onBack={() => {}}
      onOpenSettings={() => {}}
      onOpenHelp={() => {}}
      onPlaceOrMoveSlot={dailyHook.placeOrMove}
      onResizeSlot={dailyHook.resize}
      onRemoveSlot={dailyHook.remove}
      onClearUnclosed={dailyHook.clearUnclosed}
      onAddExtraIssue={dailyHook.addExtraIssue}
      fontSize={13}
      cardDisplayMode="standard"
      colorTheme="light"
    />
  );
}

function renderHarness(data: BoardData = SAMPLE_BOARD) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <Harness data={data} />
    </QueryClientProvider>,
  );
}

describe('TimetableExecutionView', () => {
  let originalGetContext: typeof HTMLCanvasElement.prototype.getContext;

  beforeEach(() => {
    localStorage.clear();
    originalGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = vi.fn(() => createCanvasContextStub()) as unknown as typeof HTMLCanvasElement.prototype.getContext;
  });

  afterEach(() => {
    cleanup();
    HTMLCanvasElement.prototype.getContext = originalGetContext;
  });

  it('switches from Kanban toolbar button left of display settings and preserves board when returning', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <App dataUrl={DATA_URL} initialCurrentUserId={USER_ID} initialLabels={LABELS} />
      </QueryClientProvider>,
    );

    const canvas = await screen.findByTestId('canvas-board');
    const execButton = screen.getByRole('button', { name: '今日の実行' });
    const displayButton = screen.getByRole('button', { name: '表示設定' });
    expect(execButton.compareDocumentPosition(displayButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    fireEvent.click(execButton);
    expect(await screen.findByText('タイマー停止中')).toBeTruthy();
    expect(canvas.parentElement?.hasAttribute('hidden')).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'カンバン' }));
    expect(canvas.parentElement?.hasAttribute('hidden')).toBe(false);
    expect(screen.queryByText('タイマー停止中')).toBeNull();
  });

  it('shows left-pane cards, unrecorded badge, subtask toggle isolation, and adds extra issue locally', () => {
    localStorage.setItem(DAILY_KEY, JSON.stringify({
      version: 1,
      date: TODAY,
      updatedAt: 100,
      slots: {},
      dailyLogs: { '10': { unrecordedSeconds: 1500, recordedSeconds: 0, extensionCount: 0 } },
      timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
    }));

    renderHarness();
    expect(screen.getByTestId('timetable-left-card-10').textContent).toContain('未記録 25分');
    expect(screen.queryByTestId('timetable-left-card-30')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '子タスクを開閉 #10' }));
    expect(screen.getByText('#11 Child subtask')).toBeTruthy();
    expect(screen.queryByTestId('timetable-slot-10')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '+ 他の列から追加' }));
    fireEvent.click(screen.getByRole('button', { name: /#30 Backlog task/ }));
    expect(screen.getByTestId('timetable-left-card-30')).toBeTruthy();
    const persisted = JSON.parse(localStorage.getItem(DAILY_KEY)!);
    expect(persisted.extraIssueIds).toEqual([30]);
  });

  it('places, moves without duplicating, clamps out-of-range drops, and filters unplaced cards', () => {
    renderHarness();
    const canvas = screen.getByTestId('timetable-canvas');
    mockCanvasRect(canvas);

    // Card 10 starts at y=10; grabbing at y=40 gives offset.y=30.
    // Dropping at y=109.5 puts card top at 79.5 -> 67.5px from dropzone.y(12) -> 45min -> 09:45–10:15 (30m)
    dragCanvasPointer(canvas, 120, 40, 520, 109.5, 1);
    expect(screen.getByTestId('timetable-slot-10').textContent).toContain('09:45–10:15 (30分)');

    fireEvent.click(screen.getByRole('button', { name: '未配置のみ' }));
    expect(screen.queryByTestId('timetable-left-card-10')).toBeNull();
    expect(screen.getByTestId('timetable-left-card-40')).toBeTruthy();

    // Drag slot 10 (y=79.5..124.5) far below 18:00 -> clamped to 17:45–18:00 (15m)
    dragCanvasPointer(canvas, 520, 95, 520, 9999, 2);
    expect(screen.getAllByTestId('timetable-slot-10')).toHaveLength(1);
    expect(screen.getByTestId('timetable-slot-10').textContent).toContain('17:45–18:00 (15分)');
    fireEvent.keyDown(screen.getByTestId('timetable-resize-10'), { key: 'ArrowDown' });
    expect(screen.getByTestId('timetable-slot-10').textContent).toContain('17:45–18:00 (15分)');

    // Drag slot 10 (17:45 at y=799.5..822) above 09:00 -> clamped to 09:00–09:15 (15m)
    dragCanvasPointer(canvas, 520, 810, 520, -200, 3);
    expect(screen.getByTestId('timetable-slot-10').textContent).toContain('09:00–09:15 (15分)');
  });

  it('resizes slots with 15-minute steps, enforces min 15m and 18:00 upper clamp, and marks overlaps', () => {
    localStorage.setItem(DAILY_KEY, JSON.stringify({
      version: 1,
      date: TODAY,
      updatedAt: 100,
      slots: {
        '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 },
        '40': { issueId: 40, startMinutes: 615, durationMinutes: 45 },
      },
      dailyLogs: {},
      timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
    }));

    renderHarness();
    const slot10 = screen.getByTestId('timetable-slot-10');
    const slot40 = screen.getByTestId('timetable-slot-40');
    expect(slot10.getAttribute('data-overlapping')).toBe('true');
    expect(slot40.getAttribute('data-overlapping')).toBe('true');
    expect(within(slot10).getByText('重複')).toBeTruthy();
    expect(slot10.style.left).not.toBe(slot40.style.left);

    const handle = screen.getByTestId('timetable-resize-10');
    fireEvent.keyDown(handle, { key: 'ArrowUp' });
    expect(screen.getByTestId('timetable-slot-10').textContent).toContain('10:00–10:15 (15分)');
    fireEvent.keyDown(handle, { key: 'ArrowUp' });
    expect(screen.getByTestId('timetable-slot-10').textContent).toContain('10:00–10:15 (15分)');
    expect(screen.getByTestId('timetable-slot-10').getAttribute('data-overlapping')).toBe('false');

    fireEvent.keyDown(handle, { key: 'ArrowDown' });
    expect(screen.getByTestId('timetable-slot-10').textContent).toContain('10:00–10:30 (30分)');
  });

  it('removes single slot and bulk-clears open slots while preserving closed slots and dailyLogs', () => {
    localStorage.setItem(DAILY_KEY, JSON.stringify({
      version: 1,
      date: TODAY,
      updatedAt: 100,
      slots: {
        '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 },
        '40': { issueId: 40, startMinutes: 660, durationMinutes: 30 },
        '20': { issueId: 20, startMinutes: 780, durationMinutes: 30 },
      },
      dailyLogs: {
        '10': { unrecordedSeconds: 900, recordedSeconds: 300, extensionCount: 1 },
        '40': { unrecordedSeconds: 600, recordedSeconds: 0, extensionCount: 0 },
      },
      timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
    }));

    renderHarness();
    fireEvent.click(screen.getByRole('button', { name: '枠を解除 #10' }));
    expect(screen.queryByTestId('timetable-slot-10')).toBeNull();
    expect(screen.getByTestId('timetable-slot-40')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '未完了枠を一括解除' }));
    expect(screen.queryByTestId('timetable-slot-40')).toBeNull();
    expect(screen.getByTestId('timetable-slot-20')).toBeTruthy();

    const saved = JSON.parse(localStorage.getItem(DAILY_KEY)!);
    expect(Object.keys(saved.slots)).toEqual(['20']);
    expect(saved.dailyLogs['10']).toEqual({ unrecordedSeconds: 900, recordedSeconds: 300, extensionCount: 1 });
    expect(saved.dailyLogs['40']).toEqual({ unrecordedSeconds: 600, recordedSeconds: 0, extensionCount: 0 });
  });

  it('renders empty states cleanly when there are no target cards or placed slots', () => {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({
      version: 1,
      updatedAt: 100,
      intakeIssueId: null,
      defaultActivityId: null,
      startStatusId: null,
      completeStatusId: null,
      targetStatusIds: [999],
    }));

    renderHarness();
    expect(screen.getByText('対象列に表示するチケットがありません。')).toBeTruthy();
    expect(screen.getByText('左ペインのカードをここへドロップして30分枠を配置できます。')).toBeTruthy();
  });

  it('renders English slot duration and default fixed bands when English labels are provided', () => {
    const englishLabels: Record<string, string> = {
      timetable_exec_title: "Today's Execution",
      timetable_record_minutes_chip: '%{minutes}m',
      timetable_band_default_morning_triage: 'Morning triage & comms',
      timetable_band_default_lunch_break: 'Lunch break',
    };
    const englishBoard: BoardData = { ...SAMPLE_BOARD, labels: englishLabels };
    render(
      <TimetableExecutionView
        data={englishBoard}
        today={TODAY}
        settings={{
          version: 1,
          updatedAt: 100,
          intakeIssueId: null,
          defaultActivityId: null,
          startStatusId: null,
          completeStatusId: null,
          targetStatusIds: [2],
        }}
        dailyState={{
          version: 1,
          date: TODAY,
          updatedAt: 100,
          slots: { '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 } },
          dailyLogs: {},
          timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
        }}
        onBack={() => {}}
        onOpenSettings={() => {}}
        onOpenHelp={() => {}}
        onPlaceOrMoveSlot={() => {}}
        onResizeSlot={() => {}}
        onRemoveSlot={() => {}}
        onClearUnclosed={() => {}}
        onAddExtraIssue={() => {}}
      />,
    );

    expect(screen.getByTestId('timetable-slot-10').textContent).toContain('10:00–10:30 (30m)');
    expect(screen.getByTestId('timetable-slot-10').textContent).not.toContain('分');
    expect(screen.getByText(/09:00–09:45 Morning triage & comms/)).toBeTruthy();
    expect(screen.getByText(/12:00–13:00 Lunch break/)).toBeTruthy();
    expect(screen.queryByText(/朝トリアージ|昼休憩/)).toBeNull();
  });
});
