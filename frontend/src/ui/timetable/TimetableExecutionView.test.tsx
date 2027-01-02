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
import cssContent from '../styles.css?raw';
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
  const dailyHook = useTimetableDailyState({
    dataUrl: DATA_URL,
    userId: USER_ID,
    today: TODAY,
    snapMinutes: settingsHook.settings.snapMinutes,
  });
  return (
    <TimetableExecutionView
      data={data}
      today={TODAY}
      settings={settingsHook.settings}
      dailyState={dailyHook.state}
      onBack={() => {}}
      onOpenSettings={() => {}}
      onPlaceOrMoveSlot={dailyHook.placeOrMove}
      onResizeSlot={dailyHook.resize}
      onRemoveSlot={dailyHook.remove}
      onClearUnclosed={dailyHook.clearUnclosed}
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
    expect(await screen.findByTestId('timetable-canvas')).toBeTruthy();
    expect(screen.queryByTestId('timetable-timer-bar')).toBeNull();
    expect(canvas.parentElement?.hasAttribute('hidden')).toBe(true);
    expect(document.querySelector('.rk-root')?.classList.contains('rk-root-timetable')).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'カンバン' }));
    expect(canvas.parentElement?.hasAttribute('hidden')).toBe(false);
    expect(screen.queryByTestId('timetable-canvas')).toBeNull();
    expect(document.querySelector('.rk-root')?.classList.contains('rk-root-timetable')).toBe(false);
  });

  it('shows left-pane cards, unrecorded badge, subtask toggle isolation, and renders existing extraIssueIds without add-from-other picker', () => {
    localStorage.setItem(DAILY_KEY, JSON.stringify({
      version: 1,
      date: TODAY,
      updatedAt: 100,
      slots: {},
      dailyLogs: { '10': { unrecordedSeconds: 1500, recordedSeconds: 0, extensionCount: 0 } },
      timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
      extraIssueIds: [30],
    }));

    renderHarness();
    expect(screen.getByTestId('timetable-left-card-10').textContent).toContain('未記録 25分');
    expect(screen.getByTestId('timetable-left-card-30')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '子タスクを開閉 #10' }));
    expect(screen.getByText('#11 Child subtask')).toBeTruthy();
    expect(screen.queryByTestId('timetable-slot-10')).toBeNull();

    expect(screen.queryByRole('button', { name: '+ 他の列から追加' })).toBeNull();
  });

  it('renders unified 1-row menu header with icon-only action buttons and no right-pane header or help button', () => {
    const { container } = render(
      <TimetableExecutionView
        data={{
          ...SAMPLE_BOARD,
          labels: {
            ...LABELS,
            timetable_timer_light_interrupt: '軽微な割り込み',
            timetable_heavy_create_trigger: '＋ 割り込み起票',
            timetable_timer_bulk_record: '実績を一括記録 (%{count})',
          },
        }}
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
          slots: {},
          dailyLogs: {},
          timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
        }}
        onBack={() => {}}
        onOpenSettings={() => {}}
        onPlaceOrMoveSlot={() => {}}
        onResizeSlot={() => {}}
        onRemoveSlot={() => {}}
        onClearUnclosed={() => {}}
        onStartFocus={() => {}}
        onStartLightInterrupt={() => {}}
        onSubmitHeavyInterrupt={async () => false}
      />,
    );

    const header = container.querySelector('.rk-timetable-exec-header') as HTMLElement;
    const headerLeft = container.querySelector('.rk-timetable-exec-header-left') as HTMLElement;
    const headerRight = container.querySelector('.rk-timetable-exec-header-right') as HTMLElement;
    expect(within(headerLeft).getByText(`今日の実行 (${TODAY} 09:00–18:00)`)).toBeTruthy();
    expect(container.querySelector('.rk-timetable-date-label')).toBeNull();
    expect(cssContent).toMatch(/\.rk-timetable-exec-header\s*\{[^}]*box-sizing:\s*border-box;[^}]*min-height:\s*36px;[^}]*padding:\s*0 16px 4px;/);
    expect(cssContent).toMatch(/\.rk-timetable-exec-title,\s*#redmine-kanban-root\s+\.rk-timetable-exec-title\s*\{[^}]*margin:\s*0;[^}]*padding:\s*0;/);
    expect(cssContent).toMatch(/\.rk-root\.rk-root-timetable\s*\{[^}]*margin-top:\s*0;/);
    const backBtn = within(headerRight).getByRole('button', { name: 'カンバン' });
    const clearBtn = within(headerRight).getByRole('button', { name: '未完了枠を一括解除' });
    const lightBtn = within(headerRight).getByRole('button', { name: '軽微な割り込み' });
    const settingsBtn = within(headerRight).getByRole('button', { name: '表示設定' });
    expect(Boolean(clearBtn.compareDocumentPosition(backBtn) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(Boolean(backBtn.compareDocumentPosition(lightBtn) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(Boolean(backBtn.compareDocumentPosition(settingsBtn) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(within(header).getByRole('button', { name: '実績を一括記録 (0)' })).toBeTruthy();
    expect(within(header).getByRole('button', { name: '＋ 割り込み起票' }).getAttribute('title')).toBe('＋ 割り込み起票');
    expect(within(header).queryByRole('button', { name: 'ヘルプ' })).toBeNull();
    expect(within(header).queryByTestId('timetable-timer-bar')).toBeNull();
    expect(screen.queryByTestId('timetable-timer-bar')).toBeNull();
    expect(container.querySelector('.rk-timetable-pane-bar-right')).toBeNull();
  });

  it('renders active timer as bottom-right floating popup outside header and unifies header button height to 32px', () => {
    const { container } = render(
      <TimetableExecutionView
        data={{
          ...SAMPLE_BOARD,
          labels: {
            ...LABELS,
            timetable_timer_stop: '停止',
            timetable_timer_complete: '完了',
            timetable_timer_extend_15: '+15分延長',
            work_timer: '作業タイマー',
          },
        }}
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
          timer: { mode: 'focus', issueId: 10, returnIssueId: null, startedAt: Date.now() - 65_000 },
        }}
        elapsedSeconds={65}
        isOverdue
        onBack={() => {}}
        onOpenSettings={() => {}}
        onPlaceOrMoveSlot={() => {}}
        onResizeSlot={() => {}}
        onRemoveSlot={() => {}}
        onClearUnclosed={() => {}}
      />,
    );

    const header = container.querySelector('.rk-timetable-exec-header') as HTMLElement;
    expect(within(header).queryByTestId('timetable-timer-bar')).toBeNull();
    const popup = screen.getByTestId('timetable-timer-bar');
    expect(popup.tagName).toBe('ASIDE');
    expect(popup.classList.contains('rk-work-timer')).toBe(true);
    expect(popup.classList.contains('rk-work-timer-running')).toBe(true);
    expect(popup.getAttribute('data-mode')).toBe('focus');
    expect(popup.getAttribute('data-overdue')).toBe('true');
    const subject = popup.querySelector('.rk-work-timer-subject') as HTMLElement;
    expect(subject.getAttribute('title')).toBe('#10 API implementation');
    expect(within(popup).getByRole('button', { name: '+15分延長' })).toBeTruthy();
    expect(within(popup).getByRole('button', { name: '停止' })).toBeTruthy();
    expect(within(popup).getByRole('button', { name: '完了' })).toBeTruthy();
    expect(cssContent).toMatch(/\.rk-timetable-exec-header\s+\.rk-timetable-control-btn\s*\{[^}]*height:\s*32px;/);
  });

  it('places, moves without duplicating, clamps out-of-range drops, and filters unplaced cards', () => {
    renderHarness();
    const canvas = screen.getByTestId('timetable-canvas');
    mockCanvasRect(canvas);

    // Card 10 starts at y=44(header)+10=54; grabbing at y=84 gives offset.y=30.
    // Dropping at y=109.5 puts card top at 79.5 -> 67.5px from dropzone.y(12) -> 45min -> 09:45–10:15 (30m)
    dragCanvasPointer(canvas, 120, 84, 520, 109.5, 1);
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

  it('resizes slots with 1-minute steps when configured, enforces min 15m and 18:00 upper clamp, and marks overlaps', () => {
    localStorage.setItem('rk_timetable_settings:/projects/demo/kanban:user:7', JSON.stringify({
      version: 1,
      updatedAt: 100,
      intakeIssueId: null,
      defaultActivityId: null,
      startStatusId: null,
      completeStatusId: null,
      targetStatusIds: [2],
      snapMinutes: 1,
    }));
    localStorage.setItem(DAILY_KEY, JSON.stringify({
      version: 1,
      date: TODAY,
      updatedAt: 100,
      slots: {
        '10': { issueId: 10, startMinutes: 600, durationMinutes: 16 },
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
    expect(screen.getByTestId('timetable-slot-10').textContent).toContain('10:00–10:16 (16分)');
    expect(screen.getByTestId('timetable-slot-10').getAttribute('data-overlapping')).toBe('true');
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
        onPlaceOrMoveSlot={() => {}}
        onResizeSlot={() => {}}
        onRemoveSlot={() => {}}
        onClearUnclosed={() => {}}
      />,
    );

    expect(screen.getByTestId('timetable-slot-10').textContent).toContain('10:00–10:30 (30m)');
    expect(screen.getByTestId('timetable-slot-10').textContent).not.toContain('分');
    expect(screen.getByText(/09:00–09:45 Morning triage & comms/)).toBeTruthy();
    expect(screen.getByText(/12:00–13:00 Lunch break/)).toBeTruthy();
    expect(screen.queryByText(/朝トリアージ|昼休憩/)).toBeNull();
  });

  it('inherits Kanban filter and sort order, renders 2 columns in Kanban column order, and assigns extra issues by status order', () => {
    const onChangeLeftPaneWidth = vi.fn();
    const { container } = render(
      <TimetableExecutionView
        data={SAMPLE_BOARD}
        today={TODAY}
        settings={{
          version: 1,
          updatedAt: 100,
          intakeIssueId: null,
          defaultActivityId: null,
          startStatusId: null,
          completeStatusId: null,
          // Stored reversed vs board columns [1: New, 2: Today, 3: Closed]
          targetStatusIds: [2, 1],
        }}
        dailyState={{
          version: 1,
          date: TODAY,
          updatedAt: 100,
          slots: {},
          dailyLogs: {},
          timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
          // Closed status (3) should be placed in column 2 (Today) side
          extraIssueIds: [20],
        }}
        filteredIssueIds={new Set([10, 30, 40])}
        sortConfig={[{ field: 'due', direction: 'asc' }]}
        onBack={() => {}}
        onOpenSettings={() => {}}
        onPlaceOrMoveSlot={() => {}}
        onResizeSlot={() => {}}
        onRemoveSlot={() => {}}
        onClearUnclosed={() => {}}
        onChangeLeftPaneWidth={onChangeLeftPaneWidth}
      />,
    );

    const paneBarLeft = container.querySelector('.rk-timetable-pane-bar-left') as HTMLElement;
    expect(paneBarLeft.style.width).toBe('620px');

    const col1 = screen.getByTestId('timetable-left-column-1');
    const col2 = screen.getByTestId('timetable-left-column-2');
    expect(col1.compareDocumentPosition(col2) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(col1.textContent).toContain('New (1)');
    expect(col2.textContent).toContain('Today (3)');
    expect(within(col1).getByTestId('timetable-left-card-30')).toBeTruthy();
    expect(within(col2).getByTestId('timetable-left-card-20')).toBeTruthy();
    expect(within(col2).getByTestId('timetable-left-card-10')).toBeTruthy();
    expect(within(col2).getByTestId('timetable-left-card-40')).toBeTruthy();

    const col2CardOrder = Array.from(col2.querySelectorAll('[data-testid^="timetable-left-card-"]')).map(
      (node) => node.getAttribute('data-testid'),
    );
    expect(col2CardOrder).toEqual([
      'timetable-left-card-20',
      'timetable-left-card-10',
      'timetable-left-card-40',
    ]);

    const divider = screen.getByTestId('timetable-pane-divider');
    fireEvent.keyDown(divider, { key: 'ArrowRight' });
    expect(onChangeLeftPaneWidth).toHaveBeenCalledWith(640);
  });

  it('filters out Kanban-excluded issues, shows empty columns, and respects custom leftPaneWidth', () => {
    const { container } = render(
      <TimetableExecutionView
        data={SAMPLE_BOARD}
        today={TODAY}
        settings={{
          version: 1,
          updatedAt: 100,
          intakeIssueId: null,
          defaultActivityId: null,
          startStatusId: null,
          completeStatusId: null,
          targetStatusIds: [1, 2],
          leftPaneWidth: 480,
        }}
        dailyState={{
          version: 1,
          date: TODAY,
          updatedAt: 100,
          slots: {},
          dailyLogs: {},
          timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
        }}
        filteredIssueIds={new Set([10])}
        onBack={() => {}}
        onOpenSettings={() => {}}
        onPlaceOrMoveSlot={() => {}}
        onResizeSlot={() => {}}
        onRemoveSlot={() => {}}
        onClearUnclosed={() => {}}
      />,
    );

    const paneBarLeft = container.querySelector('.rk-timetable-pane-bar-left') as HTMLElement;
    expect(paneBarLeft.style.width).toBe('480px');
    expect(screen.getByTestId('timetable-left-column-1').textContent).toContain('New (0)');
    expect(screen.getByTestId('timetable-left-column-1').textContent).toContain('対象列に表示するチケットがありません。');
    expect(screen.queryByTestId('timetable-left-card-40')).toBeNull();
    expect(screen.getByTestId('timetable-left-card-10')).toBeTruthy();
  });

  it('clamps left pane sub-header width on narrow viewports to match Canvas divider clamp', () => {
    const originalGetBoundingClientRect = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function mockNarrowRect(this: HTMLElement) {
      if (this.classList.contains('rk-timetable-canvas-host')) {
        return {
          x: 0,
          y: 0,
          top: 0,
          left: 0,
          right: 700,
          bottom: 640,
          width: 700,
          height: 640,
          toJSON: () => ({}),
        } as DOMRect;
      }
      return originalGetBoundingClientRect.call(this);
    };
    try {
      const { container } = render(
        <TimetableExecutionView
          data={SAMPLE_BOARD}
          today={TODAY}
          settings={{
            version: 1,
            updatedAt: 100,
            intakeIssueId: null,
            defaultActivityId: null,
            startStatusId: null,
            completeStatusId: null,
            targetStatusIds: [1, 2],
          }}
          dailyState={{
            version: 1,
            date: TODAY,
            updatedAt: 100,
            slots: {},
            dailyLogs: {},
            timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
          }}
          onBack={() => {}}
          onOpenSettings={() => {}}
          onPlaceOrMoveSlot={() => {}}
          onResizeSlot={() => {}}
          onRemoveSlot={() => {}}
          onClearUnclosed={() => {}}
        />,
      );

      const paneBarLeft = container.querySelector('.rk-timetable-pane-bar-left') as HTMLElement;
      expect(paneBarLeft.style.width).toBe('480px');
    } finally {
      HTMLElement.prototype.getBoundingClientRect = originalGetBoundingClientRect;
    }
  });

  it('shows a notice with the count of slots and bands hidden outside the configured range', () => {
    render(
      <TimetableExecutionView
        data={{ ...SAMPLE_BOARD, labels: { ...LABELS, timetable_out_of_range_notice: '範囲外の予定が %{count} 件あります' } }}
        today={TODAY}
        settings={{
          version: 1,
          updatedAt: 100,
          intakeIssueId: null,
          defaultActivityId: null,
          startStatusId: null,
          completeStatusId: null,
          targetStatusIds: [2],
          timelineStartMinutes: 600,
          timelineEndMinutes: 720,
          fixedBands: [{ id: 'early', startMinutes: 540, endMinutes: 570, label: 'Early', tone: 'neutral' }],
        }}
        dailyState={{
          version: 1,
          date: TODAY,
          updatedAt: 100,
          slots: {
            '10': { issueId: 10, startMinutes: 1000, durationMinutes: 30 },
            '11': { issueId: 11, startMinutes: 600, durationMinutes: 30 },
          },
          dailyLogs: {},
          timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
        }}
        onBack={() => {}}
        onOpenSettings={() => {}}
        onPlaceOrMoveSlot={() => {}}
        onResizeSlot={() => {}}
        onRemoveSlot={() => {}}
        onClearUnclosed={() => {}}
      />,
    );

    expect(screen.getByTestId('timetable-out-of-range-notice').textContent).toBe('範囲外の予定が 2 件あります');
  });

  it('uses a viewport-bounded flex layout with header wrap above canvas dragging and below rollover modal', () => {
    const readZIndex = (selectorPattern: RegExp): number => {
      const match = cssContent.match(selectorPattern);
      return Number(match?.[1]);
    };

    const execRule = cssContent.match(/(?<!\.rk-root-fullwindow\s)\.rk-timetable-exec\s*\{([^}]*)\}/)?.[1] ?? '';
    expect(execRule).toMatch(/display:\s*flex;/);
    expect(execRule).toMatch(/flex-direction:\s*column;/);
    expect(execRule).toMatch(/height:\s*calc\(100vh - 120px\);/);
    expect(execRule).toMatch(/min-height:\s*480px;/);
    expect(execRule).not.toMatch(/overflow:\s*hidden/);

    const fullWindowExecRule = cssContent.match(/\.rk-root-fullwindow\s+\.rk-timetable-exec\s*\{([^}]*)\}/)?.[1] ?? '';
    expect(fullWindowExecRule).toMatch(/flex:\s*1;/);
    expect(fullWindowExecRule).toMatch(/min-height:\s*0;/);
    expect(fullWindowExecRule).toMatch(/height:\s*auto;/);

    const canvasHostRule = cssContent.match(/\.rk-timetable-canvas-host\s*\{([^}]*)\}/)?.[1] ?? '';
    expect(canvasHostRule).toMatch(/flex:\s*1;/);
    expect(canvasHostRule).toMatch(/min-height:\s*0;/);
    expect(canvasHostRule).toMatch(/overflow:\s*hidden;/);
    expect(cssContent).not.toContain('.rk-timetable-exec-body');

    const headerWrapRule = cssContent.match(/\.rk-timetable-exec-header-wrap\s*\{([^}]*)\}/)?.[1] ?? '';
    expect(headerWrapRule).toMatch(/position:\s*relative;/);
    expect(headerWrapRule).toMatch(/flex-shrink:\s*0;/);
    expect(headerWrapRule).toMatch(/background:\s*var\(--rk-bg-surface\);/);

    expect(cssContent).not.toContain('.rk-timetable-exec-header-wrap.is-pinned');
    expect(cssContent).not.toContain('.rk-timetable-exec-header-sentinel');
    expect(cssContent).not.toContain('.rk-timetable-exec-header-spacer');

    const draggingZ = readZIndex(/\.rk-timetable-canvas\.is-dragging\s*\{[^}]*z-index:\s*(\d+);/);
    const headerWrapZ = readZIndex(/\.rk-timetable-exec-header-wrap\s*\{[^}]*z-index:\s*(\d+);/);
    const rolloverZ = readZIndex(/\.rk-timetable-rollover-backdrop\s*\{[^}]*z-index:\s*(\d+);/);
    expect(draggingZ < headerWrapZ && headerWrapZ < rolloverZ).toBe(true);
  });

  it('syncs header day switcher buttons with maxTimelineDays, clamps active selection, and persists changes', () => {
    const onChangeDisplayTimelineDays = vi.fn();
    const baseSettings = {
      version: 1 as const,
      updatedAt: 100,
      intakeIssueId: null,
      defaultActivityId: null,
      startStatusId: null,
      completeStatusId: null,
      targetStatusIds: [2],
      maxTimelineDays: 3 as const,
      displayTimelineDays: 3 as const,
    };
    const emptyDaily = {
      version: 1 as const,
      date: TODAY,
      updatedAt: 100,
      slots: {},
      dailyLogs: {},
      timer: { mode: 'idle' as const, issueId: null, returnIssueId: null, startedAt: null },
    };

    const view = render(
      <TimetableExecutionView
        data={SAMPLE_BOARD}
        today={TODAY}
        settings={baseSettings}
        dailyState={emptyDaily}
        onBack={() => {}}
        onOpenSettings={() => {}}
        onChangeDisplayTimelineDays={onChangeDisplayTimelineDays}
        onPlaceOrMoveSlot={() => {}}
        onResizeSlot={() => {}}
        onRemoveSlot={() => {}}
        onClearUnclosed={() => {}}
      />,
    );

    expect(screen.getByTestId('timetable-days-btn-1').getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByTestId('timetable-days-btn-3').getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByTestId('timetable-days-btn-4')).toBeNull();
    expect(screen.getByTestId('timetable-day-headers').textContent).toContain('Yesterday');
    expect(screen.getByTestId('timetable-day-headers').textContent).toContain('Today');
    expect(screen.getByTestId('timetable-day-headers').textContent).toContain('+1d');

    fireEvent.click(screen.getByTestId('timetable-days-btn-2'));
    expect(onChangeDisplayTimelineDays).toHaveBeenCalledWith(2);

    view.rerender(
      <TimetableExecutionView
        data={SAMPLE_BOARD}
        today={TODAY}
        settings={{ ...baseSettings, maxTimelineDays: 2 }}
        dailyState={emptyDaily}
        onBack={() => {}}
        onOpenSettings={() => {}}
        onChangeDisplayTimelineDays={onChangeDisplayTimelineDays}
        onPlaceOrMoveSlot={() => {}}
        onResizeSlot={() => {}}
        onRemoveSlot={() => {}}
        onClearUnclosed={() => {}}
      />,
    );

    expect(screen.getByTestId('timetable-days-btn-2').getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByTestId('timetable-days-btn-3')).toBeNull();
    expect(screen.getByTestId('timetable-day-headers').textContent).toContain('Yesterday');
    expect(screen.getByTestId('timetable-day-headers').textContent).toContain('Today');
    expect(screen.getByTestId('timetable-day-headers').textContent).not.toContain('+1d');
  });

  it('excludes issues scheduled on another day when filtering unplaced cards only', () => {
    render(
      <TimetableExecutionView
        data={SAMPLE_BOARD}
        today={TODAY}
        settings={{
          version: 1,
          updatedAt: 100,
          intakeIssueId: null,
          defaultActivityId: null,
          startStatusId: null,
          completeStatusId: null,
          targetStatusIds: [2],
          maxTimelineDays: 3,
          displayTimelineDays: 3,
        }}
        dailyState={{
          version: 1,
          date: TODAY,
          updatedAt: 100,
          slots: {},
          slotsByDate: {
            '2027-01-01': {
              '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 },
            },
          },
          dailyLogs: {},
          timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
        }}
        onBack={() => {}}
        onOpenSettings={() => {}}
        onPlaceOrMoveSlot={() => {}}
        onResizeSlot={() => {}}
        onRemoveSlot={() => {}}
        onClearUnclosed={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '未配置のみ' }));
    expect(screen.queryByTestId('timetable-left-card-10')).toBeNull();
    expect(screen.getByTestId('timetable-left-card-40')).toBeTruthy();
  });

  it('shows the top yesterday rollover button when open slots exist on yesterday and moves them to today', () => {
    const onRolloverYesterdayToToday = vi.fn();
    const onClearUnclosed = vi.fn();
    const view = render(
      <TimetableExecutionView
        data={SAMPLE_BOARD}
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
          slots: {},
          slotsByDate: {
            '2026-12-30': {
              '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 },
              '20': { issueId: 20, startMinutes: 660, durationMinutes: 30 },
            },
          },
          dailyLogs: {},
          timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
        }}
        onBack={() => {}}
        onOpenSettings={() => {}}
        onPlaceOrMoveSlot={() => {}}
        onResizeSlot={() => {}}
        onRemoveSlot={() => {}}
        onClearUnclosed={onClearUnclosed}
        onRolloverYesterdayToToday={onRolloverYesterdayToToday}
      />,
    );

    const rolloverBtn = screen.getByTestId('timetable-rollover-yesterday-btn');
    expect(rolloverBtn.textContent).toContain('(1)');
    fireEvent.click(rolloverBtn);
    expect(onRolloverYesterdayToToday).toHaveBeenCalledTimes(1);

    view.rerender(
      <TimetableExecutionView
        data={SAMPLE_BOARD}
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
          updatedAt: 200,
          slots: { '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 } },
          dailyLogs: {},
          timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
        }}
        onBack={() => {}}
        onOpenSettings={() => {}}
        onPlaceOrMoveSlot={() => {}}
        onResizeSlot={() => {}}
        onRemoveSlot={() => {}}
        onClearUnclosed={onClearUnclosed}
        onRolloverYesterdayToToday={onRolloverYesterdayToToday}
      />,
    );
    expect(screen.queryByTestId('timetable-rollover-yesterday-btn')).toBeNull();
  });

  it('excludes closed yesterday slots from outOfRangeCount while still counting open out-of-range slots', () => {
    render(
      <TimetableExecutionView
        data={SAMPLE_BOARD}
        today={TODAY}
        settings={{
          version: 1,
          updatedAt: 100,
          intakeIssueId: null,
          defaultActivityId: null,
          startStatusId: null,
          completeStatusId: null,
          targetStatusIds: [2],
          maxTimelineDays: 2,
          displayTimelineDays: 2,
          timelineStartMinutes: 600,
          timelineEndMinutes: 960,
          fixedBands: [],
        }}
        dailyState={{
          version: 1,
          date: TODAY,
          updatedAt: 100,
          slots: {},
          slotsByDate: {
            '2026-12-30': {
              // Both outside 10:00–16:00 (600–960): #20 is closed (excluded), #10 is open (counted).
              '20': { issueId: 20, startMinutes: 540, durationMinutes: 30 },
              '10': { issueId: 10, startMinutes: 1000, durationMinutes: 30 },
            },
          },
          dailyLogs: {},
          timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
        }}
        onBack={() => {}}
        onOpenSettings={() => {}}
        onChangeDisplayTimelineDays={() => {}}
        onPlaceOrMoveSlot={() => {}}
        onResizeSlot={() => {}}
        onRemoveSlot={() => {}}
        onClearUnclosed={() => {}}
      />,
    );

    expect(screen.getByTestId('timetable-out-of-range-notice').textContent).toBe(
      '1 item(s) are outside the timeline range and hidden.',
    );
  });

  function renderPinnedHeaderFixture(extraProps: Partial<ComponentProps<typeof TimetableExecutionView>> = {}) {
    return render(
      <TimetableExecutionView
        data={SAMPLE_BOARD}
        today={TODAY}
        settings={{
          version: 1,
          updatedAt: 100,
          intakeIssueId: null,
          defaultActivityId: null,
          startStatusId: null,
          completeStatusId: null,
          targetStatusIds: [2],
          fixedBands: [],
        }}
        dailyState={{
          version: 1,
          date: TODAY,
          updatedAt: 100,
          slots: {},
          dailyLogs: {},
          timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
        }}
        onBack={() => {}}
        onOpenSettings={() => {}}
        onPlaceOrMoveSlot={() => {}}
        onResizeSlot={() => {}}
        onRemoveSlot={() => {}}
        onClearUnclosed={() => {}}
        {...extraProps}
      />,
    );
  }

  it('keeps header wrap static without sentinel, spacer, or dynamic pinning styles on scroll and resize', () => {
    const { container } = renderPinnedHeaderFixture();
    const headerWrap = screen.getByTestId('timetable-exec-header-wrap');

    expect(container.querySelector('.rk-timetable-exec-header-sentinel')).toBeNull();
    expect(screen.queryByTestId('timetable-header-spacer')).toBeNull();
    expect(headerWrap.classList.contains('is-pinned')).toBe(false);
    expect(headerWrap.style.left).toBe('');
    expect(headerWrap.style.width).toBe('');

    fireEvent.scroll(window);
    fireEvent.resize(window);

    expect(container.querySelector('.rk-timetable-exec-header-sentinel')).toBeNull();
    expect(screen.queryByTestId('timetable-header-spacer')).toBeNull();
    expect(headerWrap.classList.contains('is-pinned')).toBe(false);
    expect(headerWrap.style.left).toBe('');
    expect(headerWrap.style.width).toBe('');
  });

  it('renders feedback banner inside the header wrapper', () => {
    renderPinnedHeaderFixture({
      feedback: { kind: 'warning', message: 'Status update failed' },
    });

    const headerWrap = screen.getByTestId('timetable-exec-header-wrap');
    expect(within(headerWrap).getByRole('alert').textContent).toContain('Status update failed');
  });

  it('skips hidden weekdays in future day column headers starting from Friday', () => {
    render(
      <TimetableExecutionView
        data={SAMPLE_BOARD}
        today="2026-05-08"
        settings={{
          version: 1,
          updatedAt: 100,
          intakeIssueId: null,
          defaultActivityId: null,
          startStatusId: null,
          completeStatusId: null,
          targetStatusIds: [2],
          maxTimelineDays: 5,
          displayTimelineDays: 5,
          visibleWeekdays: [1, 2, 3, 4, 5],
        }}
        dailyState={{
          version: 1,
          date: '2026-05-08',
          updatedAt: 100,
          slots: {},
          dailyLogs: {},
          timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
        }}
        onBack={() => {}}
        onOpenSettings={() => {}}
        onChangeDisplayTimelineDays={() => {}}
        onPlaceOrMoveSlot={() => {}}
        onResizeSlot={() => {}}
        onRemoveSlot={() => {}}
        onClearUnclosed={() => {}}
      />,
    );

    const headersText = screen.getByTestId('timetable-day-headers').textContent ?? '';
    expect(headersText).toContain('05/07');
    expect(headersText).toContain('05/08');
    expect(headersText).toContain('05/11');
    expect(headersText).toContain('05/12');
    expect(headersText).toContain('05/13');
  });

  it('keeps today column visible when today weekday is hidden', () => {
    const view = render(
      <TimetableExecutionView
        data={SAMPLE_BOARD}
        today="2026-05-09"
        settings={{
          version: 1,
          updatedAt: 100,
          intakeIssueId: null,
          defaultActivityId: null,
          startStatusId: null,
          completeStatusId: null,
          targetStatusIds: [2],
          maxTimelineDays: 5,
          displayTimelineDays: 1,
          visibleWeekdays: [1, 2, 3, 4, 5],
        }}
        dailyState={{
          version: 1,
          date: '2026-05-09',
          updatedAt: 100,
          slots: {},
          dailyLogs: {},
          timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
        }}
        onBack={() => {}}
        onOpenSettings={() => {}}
        onChangeDisplayTimelineDays={() => {}}
        onPlaceOrMoveSlot={() => {}}
        onResizeSlot={() => {}}
        onRemoveSlot={() => {}}
        onClearUnclosed={() => {}}
      />,
    );

    expect(screen.queryByTestId('timetable-day-headers')).toBeNull();
    expect(screen.getByRole('heading', { level: 2 }).textContent).toContain('2026-05-09');
    view.rerender(
      <TimetableExecutionView
        data={SAMPLE_BOARD}
        today="2026-05-09"
        settings={{
          version: 1,
          updatedAt: 100,
          intakeIssueId: null,
          defaultActivityId: null,
          startStatusId: null,
          completeStatusId: null,
          targetStatusIds: [2],
          maxTimelineDays: 5,
          displayTimelineDays: 5,
          visibleWeekdays: [1, 2, 3, 4, 5],
        }}
        dailyState={{
          version: 1,
          date: '2026-05-09',
          updatedAt: 100,
          slots: {},
          dailyLogs: {},
          timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
        }}
        onBack={() => {}}
        onOpenSettings={() => {}}
        onChangeDisplayTimelineDays={() => {}}
        onPlaceOrMoveSlot={() => {}}
        onResizeSlot={() => {}}
        onRemoveSlot={() => {}}
        onClearUnclosed={() => {}}
      />,
    );
    const headersText = screen.getByTestId('timetable-day-headers').textContent ?? '';
    expect(headersText).toContain('05/09');
    expect(headersText).toContain('05/11');
    expect(headersText).not.toContain('05/10');
  });

  it('displays the last scheduled past date and labeled rollover button across a multi-day gap', () => {
    const onRolloverYesterdayToToday = vi.fn();
    render(
      <TimetableExecutionView
        data={SAMPLE_BOARD}
        today="2026-05-11"
        settings={{
          version: 1,
          updatedAt: 100,
          intakeIssueId: null,
          defaultActivityId: null,
          startStatusId: null,
          completeStatusId: null,
          targetStatusIds: [2],
          maxTimelineDays: 5,
          displayTimelineDays: 3,
          visibleWeekdays: [1, 2, 3, 4, 5],
        }}
        dailyState={{
          version: 1,
          date: '2026-05-11',
          updatedAt: 100,
          slots: {},
          slotsByDate: {
            '2026-05-07': { '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 } },
          },
          dailyLogs: {},
          timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
        }}
        onBack={() => {}}
        onOpenSettings={() => {}}
        onChangeDisplayTimelineDays={() => {}}
        onPlaceOrMoveSlot={() => {}}
        onResizeSlot={() => {}}
        onRemoveSlot={() => {}}
        onClearUnclosed={() => {}}
        onRolloverYesterdayToToday={onRolloverYesterdayToToday}
      />,
    );

    expect(screen.getByTestId('timetable-day-header-2026-05-07').textContent).toBe('Last day 05/07');
    const rolloverBtn = screen.getByTestId('timetable-rollover-yesterday-btn');
    expect(rolloverBtn.textContent).toBe("Move 05/07's open (1) to today");
    fireEvent.click(rolloverBtn);
    expect(onRolloverYesterdayToToday).toHaveBeenCalledTimes(1);
  });

  it('falls back to the previous visible weekday when no past open slots exist', () => {
    render(
      <TimetableExecutionView
        data={SAMPLE_BOARD}
        today="2026-05-11"
        settings={{
          version: 1,
          updatedAt: 100,
          intakeIssueId: null,
          defaultActivityId: null,
          startStatusId: null,
          completeStatusId: null,
          targetStatusIds: [2],
          maxTimelineDays: 5,
          displayTimelineDays: 2,
          visibleWeekdays: [1, 2, 3, 4, 5],
        }}
        dailyState={{
          version: 1,
          date: '2026-05-11',
          updatedAt: 100,
          slots: {},
          dailyLogs: {},
          timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
        }}
        onBack={() => {}}
        onOpenSettings={() => {}}
        onChangeDisplayTimelineDays={() => {}}
        onPlaceOrMoveSlot={() => {}}
        onResizeSlot={() => {}}
        onRemoveSlot={() => {}}
        onClearUnclosed={() => {}}
        onRolloverYesterdayToToday={() => {}}
      />,
    );

    expect(screen.getByTestId('timetable-day-header-2026-05-08').textContent).toBe('Last day 05/08');
    expect(screen.queryByTestId('timetable-rollover-yesterday-btn')).toBeNull();
  });

  it('starts the next unexecuted open slot from the header button and disables when none remain', () => {
    const onStartFocus = vi.fn();
    const view = render(
      <TimetableExecutionView
        data={SAMPLE_BOARD}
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
          slots: {
            '20': { issueId: 20, startMinutes: 540, durationMinutes: 30 },
            '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 },
            '40#2': { id: '40#2', issueId: 40, startMinutes: 660, durationMinutes: 30 },
          },
          dailyLogs: {
            '10': { recordedSeconds: 60, unrecordedSeconds: 0, extensionCount: 0 },
          },
          timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
        }}
        onBack={() => {}}
        onOpenSettings={() => {}}
        onPlaceOrMoveSlot={() => {}}
        onResizeSlot={() => {}}
        onRemoveSlot={() => {}}
        onClearUnclosed={() => {}}
        onStartFocus={onStartFocus}
      />,
    );

    const btn = screen.getByTestId('timetable-header-exec-toggle-btn') as HTMLButtonElement;
    expect(btn.textContent).toBe('Start next');
    expect(btn.title).toBe('Start next (Alt+S)');
    expect(btn.disabled).toBe(false);
    fireEvent.click(btn);
    expect(onStartFocus).toHaveBeenCalledWith(40, '40#2');

    view.rerender(
      <TimetableExecutionView
        data={SAMPLE_BOARD}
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
          slots: {},
          dailyLogs: {},
          timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
        }}
        onBack={() => {}}
        onOpenSettings={() => {}}
        onPlaceOrMoveSlot={() => {}}
        onResizeSlot={() => {}}
        onRemoveSlot={() => {}}
        onClearUnclosed={() => {}}
        onStartFocus={onStartFocus}
      />,
    );
    expect((screen.getByTestId('timetable-header-exec-toggle-btn') as HTMLButtonElement).disabled).toBe(true);
  });

  it('switches header button to Stop current when a timer is running and invokes onStopTimer', () => {
    const onStopTimer = vi.fn();
    render(
      <TimetableExecutionView
        data={SAMPLE_BOARD}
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
          slots: {},
          dailyLogs: {},
          timer: { mode: 'light_interruption', issueId: 10, returnIssueId: null, startedAt: 1000 },
        }}
        onBack={() => {}}
        onOpenSettings={() => {}}
        onPlaceOrMoveSlot={() => {}}
        onResizeSlot={() => {}}
        onRemoveSlot={() => {}}
        onClearUnclosed={() => {}}
        onStartFocus={() => {}}
        onStopTimer={onStopTimer}
      />,
    );

    const btn = screen.getByTestId('timetable-header-exec-toggle-btn') as HTMLButtonElement;
    expect(btn.textContent).toBe('Stop current');
    expect(btn.title).toBe('Stop current (Alt+S)');
    fireEvent.click(btn);
    expect(onStopTimer).toHaveBeenCalledTimes(1);
  });

  it('triggers start/stop on Alt+S and ignores input focus, rollover modal, popover, and dialogs', () => {
    const onStartFocus = vi.fn();
    const onStopTimer = vi.fn();
    const view = render(
      <div>
        <input aria-label="test input" />
        <TimetableExecutionView
          data={SAMPLE_BOARD}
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
          onPlaceOrMoveSlot={() => {}}
          onResizeSlot={() => {}}
          onRemoveSlot={() => {}}
          onClearUnclosed={() => {}}
          onStartFocus={onStartFocus}
          onStopTimer={onStopTimer}
        />
      </div>,
    );

    fireEvent.keyDown(screen.getByLabelText('test input'), { key: 's', altKey: true });
    expect(onStartFocus).not.toHaveBeenCalled();

    fireEvent.keyDown(window, { key: 's', altKey: true });
    expect(onStartFocus).toHaveBeenCalledWith(10);

    view.rerender(
      <div>
        <input aria-label="test input" />
        <TimetableExecutionView
          data={SAMPLE_BOARD}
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
            timer: { mode: 'focus', issueId: 10, returnIssueId: null, startedAt: 1000 },
          }}
          onBack={() => {}}
          onOpenSettings={() => {}}
          onPlaceOrMoveSlot={() => {}}
          onResizeSlot={() => {}}
          onRemoveSlot={() => {}}
          onClearUnclosed={() => {}}
          onStartFocus={onStartFocus}
          onStopTimer={onStopTimer}
        />
      </div>,
    );
    fireEvent.keyDown(window, { key: 's', altKey: true });
    expect(onStopTimer).toHaveBeenCalledTimes(1);

    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    document.body.appendChild(dialog);
    try {
      fireEvent.keyDown(window, { key: 's', altKey: true });
      expect(onStopTimer).toHaveBeenCalledTimes(1);
    } finally {
      dialog.remove();
    }
  });
});
