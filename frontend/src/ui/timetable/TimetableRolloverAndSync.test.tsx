// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HttpError, postJson } from '../../infrastructure/api/http';
import { useTimetableDailyState } from '../../application/timetable/useTimetableDailyState';
import { useTimetableFocusTimer } from '../../application/timetable/useTimetableFocusTimer';
import { useTimetableSettings } from '../../application/timetable/useTimetableSettings';
import type { BoardData } from '../../model/board/types';
import { buildRolloverSummary } from '../../model/timetable/rollover';
import type { TimetableStatusOption } from '../../model/timetable/types';
import cssContent from '../styles.css?raw';
import { TimetableExecutionView } from './TimetableExecutionView';

vi.mock('../../infrastructure/api/http', async () => {
  const actual = await vi.importActual<typeof import('../../infrastructure/api/http')>('../../infrastructure/api/http');
  return {
    ...actual,
    getJson: vi.fn(async () => ({ ok: true, activities: [] })),
    postJson: vi.fn(async () => ({ ok: true, time_entry: { id: 1 } })),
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
  timetable_timer_bulk_record: '実績を一括記録 (%{count})',
  timetable_record_title_interruption: '割り込み終了: #%{id}',
  timetable_record_title_complete: '実績記録: #%{id}',
  timetable_record_title_bulk: '一括記録: #%{id}',
  timetable_record_actual: '実測 %{time}',
  timetable_record_actual_minutes_chip: '実測 %{minutes}分',
  timetable_record_minutes_chip: '%{minutes}分',
  timetable_record_comment_placeholder: 'メモ（任意）',
  timetable_record_record_and_next: '記録して次へ',
  timetable_record_skip: 'スキップ',
  timetable_record_discard: '計測を破棄',
  timetable_record_retry: '再試行',
  timetable_record_submit_failed: '作業時間の登録に失敗しました。',
  timetable_record_duplicate_prevented: '別のタブで既に記録済みのため送信をスキップしました。',
  timetable_rollover_title: '前日の未処理データがあります',
  timetable_rollover_target_date: '対象日: %{date}',
  timetable_rollover_active_timer: '未停止のタイマー',
  timetable_rollover_started_at: '開始時刻: %{time}（仮停止中）',
  timetable_rollover_unrecorded_heading: '未記録の実績 (%{count}件)',
  timetable_rollover_minutes: '%{minutes}分',
  timetable_rollover_note: '記録または破棄を完了するまで、今日のタイムライン初期化は保留されます。',
  timetable_rollover_discard: '破棄して今日を開始',
  timetable_rollover_record: '実績を記録して今日を開始',
};

const BOARD: BoardData = {
  ok: true,
  contract_version: 3,
  scope_fingerprint: 'sha256:pr5',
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
    entity_count: 2,
  },
  columns: [{ id: 1, name: 'Today', is_closed: false }],
  lanes: [],
  issues: [],
  entities: [
    {
      id: 10,
      subject: 'Yesterday A',
      status_id: 1,
      is_closed: false,
      tracker_id: 1,
      description: null,
      assigned_to_id: 7,
      urls: { issue: '/issues/10', issue_edit: '/issues/10/edit' },
    },
    {
      id: 20,
      subject: 'Yesterday B',
      status_id: 1,
      is_closed: false,
      tracker_id: 1,
      description: null,
      assigned_to_id: 7,
      urls: { issue: '/issues/20', issue_edit: '/issues/20/edit' },
    },
  ],
  tree: { root_ids: [10, 20], children_by_parent_id: {} },
  lists: { assignees: [], trackers: [{ id: 1, name: 'Feature' }], priorities: [], projects: [], viewable_projects: [], creatable_projects: [] },
  labels: LABELS,
};

const STATUSES: TimetableStatusOption[] = [{ id: 1, name: 'Today', isClosed: false }];
const DATA_URL = '/projects/demo/kanban/data';
const DAILY_KEY = 'rk_timetable_daily:/projects/demo/kanban:user:7';
const SETTINGS_KEY = 'rk_timetable_settings:/projects/demo/kanban:user:7';
const YESTERDAY = '2026-12-30';
const TODAY = '2026-12-31';

function dispatchStorageEvent(key: string, newValue: string | null) {
  window.dispatchEvent(new StorageEvent('storage', { key, newValue }));
}

function Harness({ snapshotNow = Date.parse('2026-12-31T09:00:00Z') }: { snapshotNow?: number }) {
  const settingsHook = useTimetableSettings({ dataUrl: DATA_URL, userId: 7, statuses: STATUSES, open: false });
  const dailyHook = useTimetableDailyState({ dataUrl: DATA_URL, userId: 7, today: TODAY });
  const resolveIssueLabel = (issueId: number) => {
    const entity = (BOARD.entities ?? []).find((item) => item.id === issueId);
    return entity ? `#${entity.id} ${entity.subject}` : `#${issueId}`;
  };
  const timer = useTimetableFocusTimer({
    dataUrl: DATA_URL,
    today: TODAY,
    dailyState: dailyHook.state,
    updateDailyState: dailyHook.updateState,
    dailyStorageKey: dailyHook.storageKey,
    onSyncDailyFromStorage: dailyHook.syncFromStorage,
    onFinishRollover: dailyHook.finishRolloverAndStartToday,
    settings: settingsHook.settings,
    workTimerActive: false,
    labels: LABELS,
    resolveIssueLabel,
    onTransitionStatus: async () => true,
    onRequireSettings: () => {},
  });
  const rolloverSummary = dailyHook.rolloverPending
    ? buildRolloverSummary(dailyHook.state, snapshotNow)
    : null;

  return (
    <div>
      <span data-testid="settings-intake">{settingsHook.settings.intakeIssueId ?? 'none'}</span>
      <TimetableExecutionView
        data={BOARD}
        today={TODAY}
        settings={settingsHook.settings}
        dailyState={dailyHook.state}
        elapsedSeconds={timer.elapsedSeconds}
        isOverdue={timer.isOverdue}
        unrecordedIssueIds={timer.unrecordedIssueIds}
        feedback={timer.feedback}
        recordingPopover={timer.recordingPopover}
        rolloverSummary={rolloverSummary}
        rolloverVisible={dailyHook.rolloverPending && !timer.rolloverRecordingActive}
        resolveIssueLabel={resolveIssueLabel}
        onDiscardRollover={dailyHook.discardRolloverAndStartToday}
        onStartRolloverRecording={() => timer.startRolloverRecording(snapshotNow)}
        onBack={() => {}}
        onOpenSettings={() => {}}
        onPlaceOrMoveSlot={dailyHook.placeOrMove}
        onResizeSlot={dailyHook.resize}
        onRemoveSlot={dailyHook.remove}
        onClearUnclosed={dailyHook.clearUnclosed}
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
    </div>
  );
}

function renderHarness(snapshotNow?: number) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <Harness snapshotNow={snapshotNow} />
    </QueryClientProvider>,
  );
}

describe('TimetableRolloverAndSync', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-12-31T09:00:00Z'));
    localStorage.clear();
    mockedPostJson.mockReset();
    mockedPostJson.mockResolvedValue({ ok: true, time_entry: { id: 1 } });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('auto-resets previous-day slots without modal when there is no active timer or unrecorded time', () => {
    localStorage.setItem(DAILY_KEY, JSON.stringify({
      version: 1,
      date: YESTERDAY,
      updatedAt: 100,
      slots: { '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 } },
      dailyLogs: { '10': { unrecordedSeconds: 0, recordedSeconds: 1800, extensionCount: 0 } },
      timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
      extraIssueIds: [20],
    }));

    renderHarness();
    expect(screen.queryByRole('dialog', { name: '前日の未処理データがあります' })).toBeNull();
    expect(screen.queryByTestId('timetable-slot-10')).toBeNull();
    const saved = JSON.parse(localStorage.getItem(DAILY_KEY)!);
    expect(saved.date).toBe(TODAY);
    expect(saved.slots).toEqual({});
    expect(saved.dailyLogs).toEqual({});
    expect(saved.extraIssueIds).toBeUndefined();
  });

  it('shows rollover modal for unstopped timer and unrecorded logs, and discards cleanly', () => {
    const startedAt = Date.parse('2026-12-30T08:10:00Z');
    localStorage.setItem(DAILY_KEY, JSON.stringify({
      version: 1,
      date: YESTERDAY,
      updatedAt: 100,
      slots: {},
      dailyLogs: { '20': { unrecordedSeconds: 900, recordedSeconds: 0, extensionCount: 0 } },
      timer: { mode: 'focus', issueId: 10, returnIssueId: null, startedAt },
    }));

    renderHarness();
    const dialog = screen.getByRole('dialog', { name: '前日の未処理データがあります' });
    expect(dialog.textContent).toContain(`対象日: ${YESTERDAY}`);
    expect(dialog.textContent).toContain('#10 Yesterday A');
    expect(dialog.textContent).toContain('仮停止中');
    expect(dialog.textContent).toContain('#20 Yesterday B');
    expect(dialog.textContent).toContain('15分');

    fireEvent.click(screen.getByRole('button', { name: '破棄して今日を開始' }));
    expect(screen.queryByRole('dialog', { name: '前日の未処理データがあります' })).toBeNull();
    const saved = JSON.parse(localStorage.getItem(DAILY_KEY)!);
    expect(saved.date).toBe(TODAY);
    expect(saved.timer.mode).toBe('idle');
    expect(saved.dailyLogs).toEqual({});
  });

  it('records rollover items with spent_on set to previous date and resets only after queue completion', async () => {
    localStorage.setItem(DAILY_KEY, JSON.stringify({
      version: 1,
      date: YESTERDAY,
      updatedAt: 100,
      slots: {},
      dailyLogs: { '10': { unrecordedSeconds: 600, recordedSeconds: 0, extensionCount: 0 } },
      timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
    }));

    renderHarness();
    fireEvent.click(screen.getByRole('button', { name: '実績を記録して今日を開始' }));
    expect(await screen.findByText('一括記録: #10')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '記録して次へ' }));
    await waitFor(() => {
      expect(mockedPostJson).toHaveBeenCalledWith(
        '/projects/demo/kanban/timetable/time_entries',
        expect.objectContaining({ issue_id: 10, spent_on: YESTERDAY }),
      );
    });
    await waitFor(() => {
      const saved = JSON.parse(localStorage.getItem(DAILY_KEY)!);
      expect(saved.date).toBe(TODAY);
      expect(saved.dailyLogs).toEqual({});
    });
  });

  it('retains previous-day data when rollover popover is cancelled or API submission fails', async () => {
    localStorage.setItem(DAILY_KEY, JSON.stringify({
      version: 1,
      date: YESTERDAY,
      updatedAt: 100,
      slots: {},
      dailyLogs: { '10': { unrecordedSeconds: 600, recordedSeconds: 0, extensionCount: 0 } },
      timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
    }));

    renderHarness();
    fireEvent.click(screen.getByRole('button', { name: '実績を記録して今日を開始' }));
    fireEvent.keyDown(await screen.findByRole('dialog'), { key: 'Escape' });
    expect(screen.getByRole('dialog', { name: '前日の未処理データがあります' })).toBeTruthy();
    expect(JSON.parse(localStorage.getItem(DAILY_KEY)!).date).toBe(YESTERDAY);

    mockedPostJson.mockRejectedValueOnce(new HttpError(500, { ok: false, message: 'server error' }));
    fireEvent.click(screen.getByRole('button', { name: '実績を記録して今日を開始' }));
    fireEvent.click(await screen.findByRole('button', { name: '記録して次へ' }));
    expect((await screen.findByRole('alert')).textContent).toContain('server error');
    expect(JSON.parse(localStorage.getItem(DAILY_KEY)!).date).toBe(YESTERDAY);
    expect(JSON.parse(localStorage.getItem(DAILY_KEY)!).dailyLogs['10'].unrecordedSeconds).toBe(600);
  });

  it('syncs newer storage updates across tabs and ignores stale updatedAt values for daily state and settings', () => {
    localStorage.setItem(DAILY_KEY, JSON.stringify({
      version: 1,
      date: TODAY,
      updatedAt: 500,
      slots: { '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 } },
      dailyLogs: {},
      timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
    }));
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({
      version: 1,
      updatedAt: 500,
      intakeIssueId: 100,
      defaultActivityId: null,
      startStatusId: null,
      completeStatusId: null,
      targetStatusIds: [1],
    }));

    renderHarness();
    expect(screen.getByTestId('timetable-slot-10')).toBeTruthy();
    expect(screen.getByTestId('settings-intake').textContent).toBe('100');

    const staleDaily = JSON.stringify({
      version: 1,
      date: TODAY,
      updatedAt: 200,
      slots: {},
      dailyLogs: {},
      timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
    });
    const staleSettings = JSON.stringify({
      version: 1,
      updatedAt: 200,
      intakeIssueId: 999,
      defaultActivityId: null,
      startStatusId: null,
      completeStatusId: null,
      targetStatusIds: [1],
    });
    act(() => {
      localStorage.setItem(DAILY_KEY, staleDaily);
      dispatchStorageEvent(DAILY_KEY, staleDaily);
      localStorage.setItem(SETTINGS_KEY, staleSettings);
      dispatchStorageEvent(SETTINGS_KEY, staleSettings);
    });
    expect(screen.getByTestId('timetable-slot-10')).toBeTruthy();
    expect(screen.getByTestId('settings-intake').textContent).toBe('100');

    const newerDaily = JSON.stringify({
      version: 1,
      date: TODAY,
      updatedAt: 800,
      slots: { '20': { issueId: 20, startMinutes: 660, durationMinutes: 30 } },
      dailyLogs: {},
      timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
    });
    const newerSettings = JSON.stringify({
      version: 1,
      updatedAt: 800,
      intakeIssueId: 222,
      defaultActivityId: null,
      startStatusId: null,
      completeStatusId: null,
      targetStatusIds: [1],
    });
    act(() => {
      localStorage.setItem(DAILY_KEY, newerDaily);
      dispatchStorageEvent(DAILY_KEY, newerDaily);
      localStorage.setItem(SETTINGS_KEY, newerSettings);
      dispatchStorageEvent(SETTINGS_KEY, newerSettings);
    });
    expect(screen.queryByTestId('timetable-slot-10')).toBeNull();
    expect(screen.getByTestId('timetable-slot-20')).toBeTruthy();
    expect(screen.getByTestId('settings-intake').textContent).toBe('222');
  });

  it('prevents duplicate POST when another tab already recorded the issue before submit', async () => {
    localStorage.setItem(DAILY_KEY, JSON.stringify({
      version: 1,
      date: TODAY,
      updatedAt: 500,
      slots: {},
      dailyLogs: { '10': { unrecordedSeconds: 600, recordedSeconds: 0, extensionCount: 0 } },
      timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
    }));

    renderHarness();
    fireEvent.click(screen.getByRole('button', { name: '実績を一括記録 (1)' }));
    expect(screen.getByText('一括記録: #10')).toBeTruthy();

    localStorage.setItem(DAILY_KEY, JSON.stringify({
      version: 1,
      date: TODAY,
      updatedAt: 900,
      slots: {},
      dailyLogs: { '10': { unrecordedSeconds: 0, recordedSeconds: 600, extensionCount: 0 } },
      timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
    }));

    fireEvent.click(screen.getByRole('button', { name: '記録して次へ' }));
    expect(await screen.findByText('別のタブで既に記録済みのため送信をスキップしました。')).toBeTruthy();
    expect(mockedPostJson).not.toHaveBeenCalled();
  });

  it('sizes rollover modal action buttons to fit their labels without fixed 32px overflow', () => {
    localStorage.setItem(DAILY_KEY, JSON.stringify({
      version: 1,
      date: YESTERDAY,
      updatedAt: 100,
      slots: {},
      dailyLogs: { '20': { unrecordedSeconds: 900, recordedSeconds: 0, extensionCount: 0 } },
      timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
    }));

    renderHarness();
    const recordButton = screen.getByRole('button', { name: '実績を記録して今日を開始' });
    const actionsRow = recordButton.closest('.rk-timetable-rollover-actions');
    expect(actionsRow?.className).toContain('rk-modal-actions');
    expect(cssContent).toMatch(/\.rk-timetable-rollover-modal\s+\.rk-modal-actions\s+\.rk-btn\s*\{[^}]*width:\s*auto/);
    expect(cssContent).toMatch(/\.rk-timetable-rollover-modal\s+\.rk-modal-actions\s+\.rk-btn\s*\{[^}]*white-space:\s*normal/);
    expect(cssContent).toMatch(/\.rk-timetable-rollover-modal\s+\.rk-modal-actions\s*\{[^}]*flex-wrap:\s*wrap/);
  });

  it('preserves yesterday open slots in slotsByDate when discarding rollover modal unrecorded logs', () => {
    localStorage.setItem(DAILY_KEY, JSON.stringify({
      version: 1,
      date: YESTERDAY,
      updatedAt: 100,
      slots: {
        '10': { issueId: 10, startMinutes: 600, durationMinutes: 45 },
      },
      dailyLogs: { '20': { unrecordedSeconds: 900, recordedSeconds: 0, extensionCount: 0 } },
      timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
    }));

    renderHarness();
    fireEvent.click(screen.getByRole('button', { name: '破棄して今日を開始' }));

    const saved = JSON.parse(localStorage.getItem(DAILY_KEY)!);
    expect(saved.date).toBe(TODAY);
    expect(saved.slots).toEqual({});
    expect(saved.dailyLogs).toEqual({});
    expect(saved.slotsByDate?.[YESTERDAY]).toEqual({
      '10': { issueId: 10, startMinutes: 600, durationMinutes: 45 },
    });
  });
});
