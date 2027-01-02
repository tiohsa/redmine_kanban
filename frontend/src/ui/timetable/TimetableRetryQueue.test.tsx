// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HttpError, postJson } from '../../infrastructure/api/http';
import { useTimetableDailyState } from '../../application/timetable/useTimetableDailyState';
import { useTimetableFocusTimer } from '../../application/timetable/useTimetableFocusTimer';
import { useTimetableRetryQueue } from '../../application/timetable/useTimetableRetryQueue';
import type { BoardData } from '../../model/board/types';
import type { TimetableSettings } from '../../model/timetable/types';
import { TimetableExecutionView } from './TimetableExecutionView';
import { TimetableRetryQueueModal } from './TimetableRetryQueueModal';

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
  timetable_record_record_and_next: '記録して次へ',
  timetable_record_skip: 'スキップ',
  timetable_record_discard: '計測を破棄',
  timetable_record_retry: '再試行',
  timetable_retry_stashed: '未送信キューに退避しました。',
  timetable_retry_stash_and_continue: 'ローカルに退避して戻る',
  timetable_retry_badge: '未送信 (%{count})',
  timetable_retry_modal_title: '未送信の作業時間',
  timetable_retry_empty: '未送信の作業時間はありません。',
  timetable_retry_resend_one: '再送',
  timetable_retry_resend_all: 'すべて再送',
  timetable_retry_delete: '削除',
  timetable_retry_sending: '送信中...',
  timetable_retry_send_failed: '作業時間の再送に失敗しました。',
  timetable_retry_already_processed: '別タブで既に送信または削除済みのためスキップしました。',
  timetable_retry_partial_failure: '%{sent}件送信、%{failed}件失敗しました。',
};

const BOARD: BoardData = {
  ok: true,
  contract_version: 3,
  scope_fingerprint: 'sha256:pr7',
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
      subject: 'Main Task',
      status_id: 1,
      is_closed: false,
      tracker_id: 1,
      description: null,
      assigned_to_id: 7,
      urls: { issue: '/issues/10', issue_edit: '/issues/10/edit' },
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
  tree: { root_ids: [10], children_by_parent_id: {} },
  lists: { assignees: [], trackers: [{ id: 1, name: 'Feature' }], priorities: [], projects: [], viewable_projects: [], creatable_projects: [] },
  labels: LABELS,
};

const SETTINGS: TimetableSettings = {
  version: 1,
  updatedAt: 100,
  intakeIssueId: 9000,
  defaultActivityId: 5,
  startStatusId: null,
  completeStatusId: null,
  targetStatusIds: [1],
};

const DATA_URL = '/projects/demo/kanban/data';
const TODAY = '2026-12-31';
const DAILY_KEY = 'rk_timetable_daily:/projects/demo/kanban:user:7';
const RETRY_KEY = 'rk_timetable_retry_queue:/projects/demo/kanban:user:7';

function Harness({ today = TODAY }: { today?: string }) {
  const [modalOpen, setModalOpen] = useState(false);
  const daily = useTimetableDailyState({ dataUrl: DATA_URL, userId: 7, today });
  const retryQueue = useTimetableRetryQueue({ dataUrl: DATA_URL, userId: 7, labels: LABELS });
  const timer = useTimetableFocusTimer({
    dataUrl: DATA_URL,
    today,
    dailyState: daily.state,
    updateDailyState: daily.updateState,
    dailyStorageKey: daily.storageKey,
    onSyncDailyFromStorage: daily.syncFromStorage,
    onStashFailedRecording: retryQueue.enqueue,
    settings: SETTINGS,
    workTimerActive: false,
    labels: LABELS,
    resolveIssueLabel: (issueId) => {
      const entity = (BOARD.entities ?? []).find((item) => item.id === issueId);
      return entity ? `#${entity.id} ${entity.subject}` : `#${issueId}`;
    },
    onTransitionStatus: async () => true,
    onRequireSettings: () => {},
  });

  return (
    <>
      <TimetableExecutionView
        data={BOARD}
        today={today}
        settings={SETTINGS}
        dailyState={daily.state}
        elapsedSeconds={timer.elapsedSeconds}
        isOverdue={timer.isOverdue}
        unrecordedIssueIds={timer.unrecordedIssueIds}
        feedback={timer.feedback}
        recordingPopover={timer.recordingPopover}
        retryQueueCount={retryQueue.entries.length}
        onOpenRetryQueue={() => setModalOpen(true)}
        onStashRecording={timer.stashFailedRecording}
        onBack={() => {}}
        onOpenSettings={() => {}}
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
      {modalOpen ? (
        <TimetableRetryQueueModal
          entries={retryQueue.entries}
          sending={retryQueue.sending}
          sendingEntryId={retryQueue.sendingEntryId}
          feedback={retryQueue.feedback}
          labels={LABELS}
          onRetryOne={retryQueue.retryOne}
          onRetryAll={retryQueue.retryAll}
          onRemove={retryQueue.removeEntry}
          onClose={() => setModalOpen(false)}
        />
      ) : null}
    </>
  );
}

describe('TimetableRetryQueue', () => {
  beforeEach(() => {
    localStorage.clear();
    mockedPostJson.mockReset();
  });

  afterEach(() => {
    cleanup();
  });

  it('stashes failed light interruption recording, resets unrecordedSeconds, returns to focus, and survives rollover', async () => {
    mockedPostJson.mockRejectedValueOnce(new HttpError(500, { ok: false, message: 'Server error' }));

    localStorage.setItem(DAILY_KEY, JSON.stringify({
      version: 1,
      date: TODAY,
      updatedAt: 50,
      slots: { '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 } },
      dailyLogs: {},
      timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
    }));
    const view = render(<Harness />);
    expect(screen.queryByRole('button', { name: /未送信/ })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '集中タイマー開始 slot #10' }));
    fireEvent.click(screen.getByRole('button', { name: '軽微な割り込み' }));
    fireEvent.click(screen.getByRole('button', { name: /#10 に戻る/ }));
    fireEvent.change(screen.getByLabelText('メモ（任意）'), { target: { value: '環境質問' } });
    fireEvent.click(screen.getByRole('button', { name: '記録して #10 に戻る' }));

    const stashButton = await screen.findByRole('button', { name: 'ローカルに退避して戻る' });
    fireEvent.click(stashButton);

    expect(screen.getByTestId('timetable-timer-bar').getAttribute('data-mode')).toBe('focus');
    expect(screen.getByTestId('timetable-timer-bar').textContent).toContain('#10 Main Task');
    expect(screen.getByRole('button', { name: '未送信 (1)' })).toBeTruthy();

    const daily = JSON.parse(localStorage.getItem(DAILY_KEY)!);
    expect(daily.dailyLogs['9000']?.unrecordedSeconds ?? 0).toBe(0);
    const queued = JSON.parse(localStorage.getItem(RETRY_KEY)!);
    expect(queued.entries).toHaveLength(1);
    expect(queued.entries[0].comments).toBe('環境質問');
    expect(queued.entries[0].spentOn).toBe(TODAY);

    view.unmount();
    render(<Harness today="2027-01-01" />);
    expect(screen.getByRole('button', { name: '未送信 (1)' })).toBeTruthy();
  });

  it('retries sequentially with partial failure retention, disables controls while sending, and supports delete', async () => {
    localStorage.setItem(RETRY_KEY, JSON.stringify({
      version: 1,
      updatedAt: 100,
      entries: [
        {
          id: 'r1',
          issueId: 10,
          issueLabel: '#10 Main Task',
          hours: 0.25,
          minutes: 15,
          comments: 'First memo',
          activityId: 5,
          spentOn: TODAY,
          createdAt: 100,
          lastError: 'timeout',
        },
        {
          id: 'r2',
          issueId: 9000,
          issueLabel: '#9000 Intake',
          hours: 0.5,
          minutes: 30,
          comments: 'Second memo',
          activityId: 5,
          spentOn: TODAY,
          createdAt: 101,
          lastError: 'HTTP 500',
        },
      ],
    }));

    let resolveFirst!: (value: unknown) => void;
    mockedPostJson
      .mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve; }))
      .mockRejectedValueOnce(new HttpError(422, { ok: false, message: 'Still invalid' }));

    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: '未送信 (2)' }));

    const dialog = screen.getByRole('dialog', { name: '未送信の作業時間' });
    expect(within(dialog).getByText('First memo')).toBeTruthy();
    expect(within(dialog).getByText('Second memo')).toBeTruthy();
    expect(within(dialog).getByText('15分 / 0.25 h')).toBeTruthy();

    fireEvent.click(within(dialog).getByRole('button', { name: 'すべて再送' }));
    expect(mockedPostJson).toHaveBeenCalledTimes(1);
    expect(within(dialog).getAllByRole('button', { name: '送信中...' }).every((btn) => (btn as HTMLButtonElement).disabled)).toBe(true);
    expect(within(dialog).getAllByRole('button', { name: '削除' }).every((btn) => (btn as HTMLButtonElement).disabled)).toBe(true);

    await act(async () => {
      resolveFirst({ ok: true, time_entry: { id: 1 } });
    });

    await waitFor(() => {
      expect(mockedPostJson).toHaveBeenCalledTimes(2);
    });
    expect(await within(dialog).findByText('Still invalid')).toBeTruthy();
    expect(within(dialog).getByRole('alert').textContent).toBe('1件送信、1件失敗しました。');
    expect(within(dialog).getByRole('alert').textContent).not.toContain('%{sent}');
    expect(within(dialog).queryByText('First memo')).toBeNull();

    fireEvent.click(within(dialog).getByRole('button', { name: '削除' }));
    expect(within(dialog).getByText('未送信の作業時間はありません。')).toBeTruthy();
    expect(JSON.parse(localStorage.getItem(RETRY_KEY)!).entries).toEqual([]);
  });

  it('formats retry queue duration using English minutes template and stashes light_interruption_stop to idle', async () => {
    const view = render(
      <TimetableRetryQueueModal
        entries={[{
          id: 'r-en',
          issueId: 10,
          issueLabel: '#10 Main Task',
          hours: 0.25,
          minutes: 15,
          comments: 'English memo',
          activityId: 5,
          spentOn: TODAY,
          createdAt: 100,
          lastError: 'timeout',
        }]}
        sending={false}
        sendingEntryId={null}
        labels={{ timetable_record_minutes_chip: '%{minutes}m' }}
        onRetryOne={() => {}}
        onRetryAll={() => {}}
        onRemove={() => {}}
        onClose={() => {}}
      />,
    );
    expect(screen.getByText('15m / 0.25 h')).toBeTruthy();
    expect(screen.queryByText(/分/)).toBeNull();
    view.unmount();

    mockedPostJson.mockRejectedValueOnce(new HttpError(500, { ok: false, message: 'Server error' }));
    localStorage.setItem(DAILY_KEY, JSON.stringify({
      version: 1,
      date: TODAY,
      updatedAt: 50,
      slots: { '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 } },
      dailyLogs: {},
      timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
    }));
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: '集中タイマー開始 slot #10' }));
    fireEvent.click(screen.getByRole('button', { name: '軽微な割り込み' }));
    fireEvent.click(within(screen.getByTestId('timetable-timer-bar')).getByRole('button', { name: '停止' }));
    fireEvent.click(screen.getByRole('button', { name: '記録して停止' }));

    const stashButton = await screen.findByRole('button', { name: 'ローカルに退避して戻る' });
    fireEvent.click(stashButton);

    expect(screen.queryByTestId('timetable-timer-bar')).toBeNull();
    const daily = JSON.parse(localStorage.getItem(DAILY_KEY)!);
    expect(daily.dailyLogs['9000']?.unrecordedSeconds ?? 0).toBe(0);
    expect(JSON.parse(localStorage.getItem(RETRY_KEY)!).entries).toHaveLength(1);
  });

  it('skips duplicate POST when another tab already sent or removed the entry before resend', async () => {
    localStorage.setItem(RETRY_KEY, JSON.stringify({
      version: 1,
      updatedAt: 100,
      entries: [
        {
          id: 'r-cross',
          issueId: 10,
          issueLabel: '#10 Main Task',
          hours: 0.25,
          minutes: 15,
          comments: 'Cross tab',
          activityId: 5,
          spentOn: TODAY,
          createdAt: 100,
          lastError: 'timeout',
        },
      ],
    }));

    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: '未送信 (1)' }));

    localStorage.setItem(RETRY_KEY, JSON.stringify({
      version: 1,
      updatedAt: 900,
      entries: [],
    }));

    fireEvent.click(screen.getByRole('button', { name: '再送' }));
    await waitFor(() => {
      expect(mockedPostJson).not.toHaveBeenCalled();
    });
    expect(screen.getByText('未送信の作業時間はありません。')).toBeTruthy();
  });
});
