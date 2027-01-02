// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HttpError, postJson } from '../../infrastructure/api/http';
import { useTimetableDailyState } from '../../application/timetable/useTimetableDailyState';
import { useTimetableFocusTimer } from '../../application/timetable/useTimetableFocusTimer';
import type { BoardData } from '../../model/board/types';
import type { TimetableSettings } from '../../model/timetable/types';
import { TimetableExecutionView } from './TimetableExecutionView';

vi.mock('../../infrastructure/api/http', async () => {
  const actual = await vi.importActual<typeof import('../../infrastructure/api/http')>('../../infrastructure/api/http');
  return {
    ...actual,
    postJson: vi.fn(),
  };
});

const mockedPostJson = vi.mocked(postJson);

const LABELS: Record<string, string> = {
  display_settings: '表示設定',
  help: 'ヘルプ',
  close: '閉じる',
  timetable_exec_back: 'カンバン',
  timetable_exec_title: '今日の実行',
  timetable_exec_timer_idle: 'タイマー停止中',
  timetable_exec_unplaced_only: '未配置のみ',
  timetable_exec_add_from_other: '+ 他の列から追加',
  timetable_exec_left_empty: '対象列なし',
  timetable_exec_timeline_title: '今日のタイムライン (09:00–18:00)',
  timetable_exec_timeline_empty: 'ドロップして配置',
  timetable_exec_clear_unclosed: '未完了枠を一括解除',
  timetable_exec_remove_slot: '枠を解除',
  timetable_exec_resize_slot: '枠の長さを調整',
  timetable_exec_overlap_badge: '重複',
  timetable_exec_unrecorded_minutes: '未記録 %{minutes}分',
  timetable_timer_stop: '停止',
  timetable_timer_complete: '完了',
  timetable_timer_start: '集中タイマー開始',
  timetable_timer_light_interrupt: '軽微な割り込み',
  timetable_timer_return_to: '#%{id} に戻る',
  timetable_timer_extend_15: '+15分延長',
  timetable_timer_work_timer_active: '既存の作業タイマーが実行中です。先に終了または破棄してください。',
  timetable_timer_status_transition_failed: '開始時ステータスの更新に失敗しました。タイマーは継続中です。',
  timetable_timer_complete_status_failed: '実績は記録されましたが、完了時ステータスの更新に失敗しました。',
  timetable_record_submit_failed: '作業時間の登録に失敗しました。',
  timetable_timer_bulk_record: '実績を一括記録 (%{count})',
  timetable_record_title_interruption: '割り込み終了: #%{id}',
  timetable_record_title_complete: '実績記録: #%{id}',
  timetable_record_title_bulk: '一括記録: #%{id}',
  timetable_record_actual: '実測 %{time}',
  timetable_record_actual_minutes_chip: '実測 %{minutes}分',
  timetable_record_minutes_chip: '%{minutes}分',
  timetable_record_comment_placeholder: 'メモ（任意）',
  timetable_record_return_and_record: '記録して #%{id} に戻る',
  timetable_record_stop_and_record: '記録して停止',
  timetable_record_record_only_stop: '記録だけして停止',
  timetable_record_record_and_complete: '記録して完了',
  timetable_record_complete_without_record: '記録せず完了',
  timetable_record_record_and_next: '記録して次へ',
  timetable_record_skip: 'スキップ',
  timetable_record_discard: '計測を破棄',
  timetable_record_retry: '再試行',
  timetable_heavy_open_settings: '設定を開く',
};

const BOARD: BoardData = {
  ok: true,
  contract_version: 3,
  scope_fingerprint: 'sha256:pr4',
  meta: {
    project_id: 1,
    current_user_id: 7,
    can_move: true,
    can_create: false,
    can_delete: false,
    lane_type: 'none',
    aging_warn_days: 3,
    aging_danger_days: 7,
    aging_exclude_closed: true,
    complete: true,
    entity_count: 3,
  },
  columns: [
    { id: 1, name: 'Today', is_closed: false },
    { id: 2, name: 'In Progress', is_closed: false },
    { id: 3, name: 'Resolved', is_closed: true },
  ],
  lanes: [],
  issues: [],
  entities: [
    {
      id: 10,
      subject: 'Focus Task A',
      status_id: 1,
      is_closed: false,
      tracker_id: 1,
      description: null,
      assigned_to_id: 7,
      urls: { issue: '/issues/10', issue_edit: '/issues/10/edit' },
    },
    {
      id: 20,
      subject: 'Focus Task B',
      status_id: 1,
      is_closed: false,
      tracker_id: 1,
      description: null,
      assigned_to_id: 7,
      urls: { issue: '/issues/20', issue_edit: '/issues/20/edit' },
    },
    {
      id: 9000,
      subject: 'Intake',
      status_id: 1,
      is_closed: false,
      tracker_id: 1,
      description: null,
      assigned_to_id: 7,
      urls: { issue: '/issues/9000', issue_edit: '/issues/9000/edit' },
    },
  ],
  tree: { root_ids: [10, 20], children_by_parent_id: {} },
  lists: { assignees: [], trackers: [{ id: 1, name: 'Feature' }], priorities: [], projects: [], viewable_projects: [], creatable_projects: [] },
  labels: LABELS,
};

const DATA_URL = '/projects/demo/kanban/data';
const TODAY = '2026-12-31';
const DAILY_KEY = 'rk_timetable_daily:/projects/demo/kanban:user:7';

const BASE_SETTINGS: TimetableSettings = {
  version: 1,
  updatedAt: 100,
  intakeIssueId: 9000,
  defaultActivityId: 5,
  startStatusId: 2,
  completeStatusId: 3,
  targetStatusIds: [1],
};

function Harness({
  settings = BASE_SETTINGS,
  workTimerActive = false,
  onTransitionStatus = vi.fn(async () => true),
  onRequireSettings = vi.fn(),
  onOpenSettings = () => {},
}: {
  settings?: TimetableSettings;
  workTimerActive?: boolean;
  onTransitionStatus?: (issueId: number, statusId: number) => Promise<boolean>;
  onRequireSettings?: () => void;
  onOpenSettings?: () => void;
}) {
  const daily = useTimetableDailyState({ dataUrl: DATA_URL, userId: 7, today: TODAY });
  const timer = useTimetableFocusTimer({
    dataUrl: DATA_URL,
    today: TODAY,
    dailyState: daily.state,
    updateDailyState: daily.updateState,
    settings,
    workTimerActive,
    labels: LABELS,
    resolveIssueLabel: (issueId) => {
      const entity = (BOARD.entities ?? []).find((item) => item.id === issueId);
      return entity ? `#${entity.id} ${entity.subject}` : `#${issueId}`;
    },
    onTransitionStatus,
    onRequireSettings,
  });

  return (
    <TimetableExecutionView
      data={BOARD}
      today={TODAY}
      settings={settings}
      dailyState={daily.state}
      elapsedSeconds={timer.elapsedSeconds}
      isOverdue={timer.isOverdue}
      unrecordedIssueIds={timer.unrecordedIssueIds}
      feedback={timer.feedback}
      recordingPopover={timer.recordingPopover}
      onBack={() => {}}
      onOpenSettings={onOpenSettings}
      onPlaceOrMoveSlot={daily.placeOrMove}
      onResizeSlot={daily.resize}
      onRemoveSlot={daily.remove}
      onClearUnclosed={daily.clearUnclosed}
      onClearFeedback={timer.clearFeedback}
      onStartFocus={timer.startFocus}
      onStopTimer={timer.stopTimer}
      onStartLightInterrupt={timer.startLightInterrupt}
      onExtendActive={timer.extendActive}
      onOpenLightInterruptPopover={timer.openLightInterruptPopover}
      onOpenCompletePopover={timer.openCompletePopover}
      onOpenBulkRecordingPopover={timer.openBulkRecordingPopover}
      onPopoverChangeComments={timer.setPopoverComments}
      onPopoverChangeMinutes={timer.setPopoverMinutes}
      onPopoverSubmit={timer.submitRecording}
      onPopoverSecondaryAction={timer.secondaryAction}
      onPopoverDiscard={timer.discardRecording}
      onPopoverClose={timer.closePopover}
    />
  );
}

describe('TimetableFocusTimer integration', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-12-31T10:00:00Z'));
    localStorage.clear();
    mockedPostJson.mockReset();
    mockedPostJson.mockResolvedValue({ ok: true, time_entry: { id: 1 } });
  });

  function seedSlots(slots: Record<string, { id?: string; issueId: number; startMinutes: number; durationMinutes: number }>) {
    localStorage.setItem(DAILY_KEY, JSON.stringify({
      version: 1,
      date: TODAY,
      updatedAt: 50,
      slots,
      dailyLogs: {},
      timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
    }));
  }

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('disables focus timer start on left-pane cards and ignores unplaced startFocus calls', () => {
    const onTransitionStatus = vi.fn(async () => true);
    render(<Harness onTransitionStatus={onTransitionStatus} />);

    expect(within(screen.getByTestId('timetable-left-card-10')).queryByRole('button', { name: /集中タイマー開始/ })).toBeNull();
    expect(within(screen.getByTestId('timetable-left-card-20')).queryByRole('button', { name: /集中タイマー開始/ })).toBeNull();
    expect(screen.queryByRole('button', { name: '集中タイマー開始 slot #10' })).toBeNull();
    expect(screen.queryByTestId('timetable-timer-bar')).toBeNull();
    expect(onTransitionStatus).not.toHaveBeenCalled();
  });

  it('starts focus timer from placed timeline slots, switches exclusively accumulating unrecordedSeconds, and restores on remount', async () => {
    seedSlots({
      '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 },
      '20': { issueId: 20, startMinutes: 660, durationMinutes: 30 },
    });
    const view = render(<Harness />);

    expect(within(screen.getByTestId('timetable-left-card-10')).queryByRole('button', { name: /集中タイマー開始/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '集中タイマー開始 slot #10' }));
    expect(screen.getByTestId('timetable-timer-bar').getAttribute('data-mode')).toBe('focus');

    await act(async () => {
      vi.advanceTimersByTime(125_000);
    });
    expect(screen.getByTestId('timetable-timer-bar').textContent).toContain('02:05');

    fireEvent.click(screen.getByRole('button', { name: '集中タイマー開始 slot #20' }));
    const saved = JSON.parse(localStorage.getItem(DAILY_KEY)!);
    expect(saved.dailyLogs['10'].unrecordedSeconds).toBe(125);
    expect(saved.timer.issueId).toBe(20);
    expect(screen.getByTestId('timetable-left-card-10').textContent).toContain('未記録 3分');
    view.unmount();

    await act(async () => {
      vi.advanceTimersByTime(65_000);
    });
    render(<Harness />);
    expect(screen.getByTestId('timetable-timer-bar').textContent).toContain('#20 Focus Task B');
    expect(screen.getByTestId('timetable-timer-bar').textContent).toContain('01:05');
  });

  it('keeps timer running with warning when best-effort start status transition fails', async () => {
    seedSlots({ '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 } });
    const onTransitionStatus = vi.fn(async () => false);
    render(<Harness onTransitionStatus={onTransitionStatus} />);

    fireEvent.click(screen.getByRole('button', { name: '集中タイマー開始 slot #10' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('開始時ステータスの更新に失敗しました。');
    expect(screen.getByTestId('timetable-timer-bar').getAttribute('data-mode')).toBe('focus');
  });

  it('shows overdue state and extends active slot by +15m incrementing extensionCount', async () => {
    const startMs = Date.now() - 1800 * 1000;
    localStorage.setItem(DAILY_KEY, JSON.stringify({
      version: 1,
      date: TODAY,
      updatedAt: 100,
      slots: { '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 } },
      dailyLogs: {},
      timer: { mode: 'focus', issueId: 10, returnIssueId: null, startedAt: startMs },
    }));

    render(<Harness />);
    const bar = screen.getByTestId('timetable-timer-bar');
    expect(bar.getAttribute('data-overdue')).toBe('true');

    fireEvent.click(within(bar).getByRole('button', { name: '+15分延長' }));
    const saved = JSON.parse(localStorage.getItem(DAILY_KEY)!);
    expect(saved.slots['10'].durationMinutes).toBe(45);
    expect(saved.dailyLogs['10'].extensionCount).toBe(1);
    expect(screen.getByTestId('timetable-timer-bar').getAttribute('data-overdue')).toBe('false');
  });

  it('opens settings when intakeIssueId is missing and preserves returnIssueId during light interruption', async () => {
    const onRequireSettings = vi.fn();
    const view = render(<Harness settings={{ ...BASE_SETTINGS, intakeIssueId: null }} onRequireSettings={onRequireSettings} />);
    fireEvent.click(screen.getByRole('button', { name: '軽微な割り込み' }));
    expect(onRequireSettings).toHaveBeenCalledTimes(1);
    view.unmount();

    seedSlots({ '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 } });
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: '集中タイマー開始 slot #10' }));
    fireEvent.click(screen.getByRole('button', { name: '軽微な割り込み' }));
    expect(screen.getByTestId('timetable-timer-bar').getAttribute('data-mode')).toBe('light_interruption');
    expect(screen.getByTestId('timetable-timer-bar').textContent).toContain('#10 に戻る');

    fireEvent.click(screen.getByRole('button', { name: '軽微な割り込み' }));
    expect(screen.getByTestId('timetable-timer-bar').textContent).toContain('#10 に戻る');

    fireEvent.click(screen.getByRole('button', { name: /#10 に戻る/ }));
    fireEvent.click(screen.getByRole('button', { name: '記録して #10 に戻る' }));

    await waitFor(() => {
      expect(mockedPostJson).toHaveBeenCalledWith(
        '/projects/demo/kanban/timetable/time_entries',
        expect.objectContaining({ issue_id: 9000, spent_on: TODAY }),
      );
    });
    expect(screen.getByTestId('timetable-timer-bar').getAttribute('data-mode')).toBe('focus');
    expect(screen.getByTestId('timetable-timer-bar').textContent).toContain('#10 Focus Task A');
  });

  it('keeps time recorded with warning when complete status transition fails', async () => {
    seedSlots({ '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 } });
    const onTransitionStatus = vi.fn(async (_issueId: number, statusId: number) => statusId !== 3);
    render(<Harness onTransitionStatus={onTransitionStatus} />);

    fireEvent.click(screen.getByRole('button', { name: '集中タイマー開始 slot #10' }));
    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });
    fireEvent.click(within(screen.getByTestId('timetable-timer-bar')).getByRole('button', { name: '完了' }));
    fireEvent.click(screen.getByRole('button', { name: '記録して完了' }));

    expect((await screen.findByRole('alert')).textContent).toContain('実績は記録されましたが、完了時ステータスの更新に失敗しました。');
    const saved = JSON.parse(localStorage.getItem(DAILY_KEY)!);
    expect(saved.dailyLogs['10'].unrecordedSeconds).toBe(0);
    expect(saved.dailyLogs['10'].recordedSeconds).toBe(300);
  });

  it('submits unrecorded items sequentially through bulk record popover and blocks start when WorkTimer is active', async () => {
    localStorage.setItem(DAILY_KEY, JSON.stringify({
      version: 1,
      date: TODAY,
      updatedAt: 100,
      slots: { '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 } },
      dailyLogs: {
        '10': { unrecordedSeconds: 600, recordedSeconds: 0, extensionCount: 0 },
        '20': { unrecordedSeconds: 300, recordedSeconds: 0, extensionCount: 0 },
      },
      timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
    }));

    const view = render(<Harness workTimerActive />);
    fireEvent.click(screen.getByRole('button', { name: '集中タイマー開始 slot #10' }));
    expect(screen.getByRole('alert').textContent).toContain('既存の作業タイマーが実行中です。');
    expect(screen.queryByTestId('timetable-timer-bar')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '実績を一括記録 (2)' }));
    expect(screen.getByText('一括記録: #10')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '記録して次へ' }));

    expect(await screen.findByText('一括記録: #20')).toBeTruthy();
    mockedPostJson.mockRejectedValueOnce(new HttpError(422, { ok: false, message: 'invalid' }));
    fireEvent.click(screen.getByRole('button', { name: '記録して次へ' }));

    expect(await screen.findByRole('dialog')).toBeTruthy();
    expect(screen.getByRole('button', { name: '再試行' })).toBeTruthy();
    view.unmount();
  });

  it('shows Open settings on DEFAULT_ACTIVITY_REQUIRED, preserves input, and retries with updated defaultActivityId', async () => {
    const onOpenSettings = vi.fn();
    mockedPostJson.mockRejectedValueOnce(new HttpError(422, {
      ok: false,
      message: 'No default activity configured',
      error: { code: 'DEFAULT_ACTIVITY_REQUIRED' },
      field_errors: { activity_id: ['No default activity configured'] },
    }));

    seedSlots({ '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 } });
    const view = render(
      <Harness
        settings={{ ...BASE_SETTINGS, defaultActivityId: null }}
        onOpenSettings={onOpenSettings}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '集中タイマー開始 slot #10' }));
    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });
    fireEvent.click(within(screen.getByTestId('timetable-timer-bar')).getByRole('button', { name: '完了' }));
    fireEvent.change(screen.getByLabelText('メモ（任意）'), { target: { value: '保持コメント' } });
    fireEvent.click(screen.getByRole('button', { name: '記録して完了' }));

    const settingsButton = await screen.findByRole('button', { name: '設定を開く' });
    expect((screen.getByLabelText('メモ（任意）') as HTMLInputElement).value).toBe('保持コメント');
    fireEvent.click(settingsButton);
    expect(onOpenSettings).toHaveBeenCalledTimes(1);

    mockedPostJson.mockResolvedValueOnce({ ok: true, time_entry: { id: 99 } });
    view.rerender(
      <Harness
        settings={{ ...BASE_SETTINGS, defaultActivityId: 42 }}
        onOpenSettings={onOpenSettings}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '再試行' }));

    await waitFor(() => {
      expect(mockedPostJson).toHaveBeenLastCalledWith(
        '/projects/demo/kanban/timetable/time_entries',
        expect.objectContaining({ issue_id: 10, activity_id: 42, comments: '保持コメント' }),
      );
    });
    expect(screen.queryByRole('button', { name: '設定を開く' })).toBeNull();
  });

  it('does not show Open settings for a generic 422 error', async () => {
    mockedPostJson.mockRejectedValueOnce(new HttpError(422, {
      ok: false,
      message: 'Hours invalid',
      field_errors: { hours: ['must be positive'] },
    }));

    seedSlots({ '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 } });
    render(<Harness onOpenSettings={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: '集中タイマー開始 slot #10' }));
    fireEvent.click(within(screen.getByTestId('timetable-timer-bar')).getByRole('button', { name: '完了' }));
    fireEvent.click(screen.getByRole('button', { name: '記録して完了' }));

    expect((await screen.findByRole('alert')).textContent).toContain('Hours invalid');
    expect(screen.queryByRole('button', { name: '設定を開く' })).toBeNull();
  });

  it('selects actual 2m chip for a 90s interruption, keeps -5 clamped at 5m, and submits 0.03 hours', async () => {
    seedSlots({ '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 } });
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: '集中タイマー開始 slot #10' }));
    fireEvent.click(screen.getByRole('button', { name: '軽微な割り込み' }));
    await act(async () => {
      vi.advanceTimersByTime(90_000);
    });
    fireEvent.click(screen.getByRole('button', { name: /#10 に戻る/ }));

    const actualChip = screen.getByRole('button', { name: '実測 2分' });
    fireEvent.click(actualChip);
    expect(actualChip.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: '-5' }));
    expect(screen.getByRole('button', { name: '5分' }).getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(actualChip);
    fireEvent.click(screen.getByRole('button', { name: '記録して #10 に戻る' }));
    await waitFor(() => {
      expect(mockedPostJson).toHaveBeenCalledWith(
        '/projects/demo/kanban/timetable/time_entries',
        expect.objectContaining({ issue_id: 9000, hours: 0.03 }),
      );
    });
  });

  it('shows Record & stop without return/duplicate button when stopping light interruption and transitions to idle', async () => {
    seedSlots({ '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 } });
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: '集中タイマー開始 slot #10' }));
    fireEvent.click(screen.getByRole('button', { name: '軽微な割り込み' }));
    const bar = screen.getByTestId('timetable-timer-bar');
    fireEvent.click(within(bar).getByRole('button', { name: '停止' }));

    expect(screen.getByRole('button', { name: '記録して停止' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '記録して #10 に戻る' })).toBeNull();
    expect(screen.queryByRole('button', { name: '記録だけして停止' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '記録して停止' }));
    await waitFor(() => {
      expect(mockedPostJson).toHaveBeenCalledWith(
        '/projects/demo/kanban/timetable/time_entries',
        expect.objectContaining({ issue_id: 9000, spent_on: TODAY }),
      );
    });
    expect(screen.queryByTestId('timetable-timer-bar')).toBeNull();
    expect(JSON.parse(localStorage.getItem(DAILY_KEY)!).dailyLogs['9000'].unrecordedSeconds).toBe(0);

    fireEvent.click(screen.getByRole('button', { name: '集中タイマー開始 slot #10' }));
    fireEvent.click(screen.getByRole('button', { name: '軽微な割り込み' }));
    fireEvent.click(within(screen.getByTestId('timetable-timer-bar')).getByRole('button', { name: '停止' }));
    fireEvent.keyDown(screen.getByLabelText('メモ（任意）'), { key: 'Enter' });

    await waitFor(() => {
      expect(mockedPostJson).toHaveBeenCalledTimes(2);
    });
    expect(screen.queryByTestId('timetable-timer-bar')).toBeNull();
  });

  it('transitions to idle after retrying a failed light_interruption_stop submission', async () => {
    mockedPostJson
      .mockRejectedValueOnce(new HttpError(500, { ok: false, message: 'Server error' }))
      .mockResolvedValueOnce({ ok: true, time_entry: { id: 7 } });

    seedSlots({ '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 } });
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: '集中タイマー開始 slot #10' }));
    fireEvent.click(screen.getByRole('button', { name: '軽微な割り込み' }));
    fireEvent.click(within(screen.getByTestId('timetable-timer-bar')).getByRole('button', { name: '停止' }));
    fireEvent.change(screen.getByLabelText('メモ（任意）'), { target: { value: '保持メモ' } });
    fireEvent.click(screen.getByRole('button', { name: '記録して停止' }));

    const retryButton = await screen.findByRole('button', { name: '再試行' });
    expect((screen.getByLabelText('メモ（任意）') as HTMLInputElement).value).toBe('保持メモ');
    expect(screen.queryByRole('button', { name: '記録だけして停止' })).toBeNull();

    fireEvent.click(retryButton);
    await waitFor(() => {
      expect(screen.queryByTestId('timetable-timer-bar')).toBeNull();
    });
    expect(JSON.parse(localStorage.getItem(DAILY_KEY)!).dailyLogs['9000'].unrecordedSeconds).toBe(0);
  });

  it('requests browser notification permission on focus timer start only when permission is default', () => {
    const originalNotification = globalThis.Notification;
    const requestPermission = vi.fn(() => Promise.resolve('granted' as NotificationPermission));
    let permission: NotificationPermission = 'default';
    Object.defineProperty(globalThis, 'Notification', {
      configurable: true,
      writable: true,
      value: {
        get permission() {
          return permission;
        },
        requestPermission,
      },
    });

    try {
      seedSlots({
        '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 },
        '20': { issueId: 20, startMinutes: 660, durationMinutes: 30 },
      });
      render(<Harness />);

      fireEvent.click(screen.getByRole('button', { name: '集中タイマー開始 slot #10' }));
      expect(requestPermission).toHaveBeenCalledTimes(1);

      permission = 'denied';
      fireEvent.click(screen.getByRole('button', { name: '集中タイマー開始 slot #20' }));
      expect(requestPermission).toHaveBeenCalledTimes(1);
    } finally {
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

  it('starts focus on a specific sibling slotId and extends only that slot', async () => {
    seedSlots({
      '10': { issueId: 10, startMinutes: 540, durationMinutes: 15 },
      '10#2': { id: '10#2', issueId: 10, startMinutes: 660, durationMinutes: 45 },
    });
    render(<Harness />);

    const second = screen.getByTestId('timetable-slot-10#2');
    fireEvent.click(within(second).getByRole('button', { name: /集中タイマー開始/ }));

    const afterStart = JSON.parse(localStorage.getItem(DAILY_KEY)!);
    expect(afterStart.timer.slotId).toBe('10#2');

    // After 20m, sibling #10 (15m) would be overdue, but active #10#2 (45m) is not.
    await act(async () => {
      vi.advanceTimersByTime(20 * 60 * 1000);
    });
    expect(screen.getByTestId('timetable-timer-bar').getAttribute('data-overdue')).toBe('false');

    await act(async () => {
      vi.advanceTimersByTime(25 * 60 * 1000);
    });
    expect(screen.getByTestId('timetable-timer-bar').getAttribute('data-overdue')).toBe('true');

    fireEvent.click(within(screen.getByTestId('timetable-timer-bar')).getByRole('button', { name: '+15分延長' }));
    const afterExtend = JSON.parse(localStorage.getItem(DAILY_KEY)!);
    expect(afterExtend.slots['10'].durationMinutes).toBe(15);
    expect(afterExtend.slots['10#2'].durationMinutes).toBe(60);
  });
});
