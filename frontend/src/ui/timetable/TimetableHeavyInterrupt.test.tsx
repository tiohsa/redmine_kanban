// @vitest-environment jsdom

import cssContent from '../styles.css?raw';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HttpError, postJson } from '../../infrastructure/api/http';
import { useTimetableDailyState } from '../../application/timetable/useTimetableDailyState';
import { useTimetableFocusTimer } from '../../application/timetable/useTimetableFocusTimer';
import { useTimetableSettings } from '../../application/timetable/useTimetableSettings';
import type { BoardData, BoardIssueEntity } from '../../model/board/types';
import { buildHeavyInterruptDefaultSubject } from '../../model/timetable/timer';
import type { HeavyInterruptTemplate, TimetableStatusOption } from '../../model/timetable/types';
import { TimetableExecutionView } from './TimetableExecutionView';
import { TimetableSettingsModal, type TimetableTemplateMasterOptions } from './TimetableSettingsModal';

vi.mock('../../infrastructure/api/http', async () => {
  const actual = await vi.importActual<typeof import('../../infrastructure/api/http')>('../../infrastructure/api/http');
  return {
    ...actual,
    getJson: vi.fn(async () => ({ ok: true, activities: [] })),
    postJson: vi.fn(),
  };
});

const mockedPostJson = vi.mocked(postJson);

const LABELS: Record<string, string> = {
  display_settings: '表示設定',
  help: 'ヘルプ',
  close: '閉じる',
  cancel: 'キャンセル',
  save: '保存',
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
  timetable_timer_work_timer_active: '既存の作業タイマーが実行中です。',
  timetable_record_title_complete: '実績記録: #%{id}',
  timetable_record_actual: '実測 %{time}',
  timetable_record_actual_minutes_chip: '実測 %{minutes}分',
  timetable_record_minutes_chip: '%{minutes}分',
  timetable_record_comment_placeholder: 'メモ（任意）',
  timetable_record_record_and_complete: '記録して完了',
  timetable_record_complete_without_record: '記録せず完了',
  timetable_record_discard: '計測を破棄',
  timetable_settings_title: '今日の実行・割り込み設定',
  timetable_settings_basic_section: '基本設定',
  timetable_settings_intake_issue: '受け皿チケットID',
  timetable_settings_verify: '検証',
  timetable_settings_default_activity: '既定の作業分類',
  timetable_settings_start_status: '開始時ステータス',
  timetable_settings_complete_status: '完了時ステータス',
  timetable_settings_target_statuses: '左ペイン対象列 (1〜2列)',
  timetable_heavy_open_settings: '設定を開く',
  timetable_heavy_phase2_section: '拡張設定',
  timetable_heavy_templates_label: '重い割り込みテンプレート (%{count}件)',
  timetable_heavy_edit: '編集',
  timetable_heavy_done: '完了',
  timetable_heavy_add_template: '+ テンプレートを追加',
  timetable_heavy_delete_template: '削除',
  timetable_heavy_name: 'テンプレート名',
  timetable_heavy_name_required: 'テンプレート名を入力してください。',
  timetable_heavy_subject_prefix: '件名プレフィックス',
  timetable_heavy_project: 'プロジェクト',
  timetable_heavy_tracker: 'トラッカー',
  timetable_heavy_priority: '優先度',
  timetable_heavy_status: 'ステータス',
  timetable_heavy_parent_issue: '親チケットID（任意）',
  timetable_heavy_custom_fields: 'カスタムフィールド既定値',
  timetable_heavy_cf_id: 'CF ID',
  timetable_heavy_cf_value: '値',
  timetable_heavy_cf_add: '+ CF追加',
  timetable_heavy_cf_remove: '削除',
  timetable_heavy_unset: '既定 / 未設定',
  timetable_heavy_create_trigger: '＋ 割り込み起票',
  timetable_heavy_empty_templates: '重い割り込みテンプレートが未登録です。',
  timetable_heavy_subject_placeholder: 'チケット件名を入力',
  timetable_heavy_creating: '起票中...',
  timetable_heavy_submit: '起票して開始',
};

const STATUSES: TimetableStatusOption[] = [
  { id: 1, name: 'Today', isClosed: false },
  { id: 2, name: 'In Progress', isClosed: false },
  { id: 3, name: 'Resolved', isClosed: true },
];

const TEMPLATE_OPTIONS: TimetableTemplateMasterOptions = {
  projects: [{ id: 1, name: 'Demo' }],
  trackers: [{ id: 1, name: 'Support', available_project_ids: [1] }],
  priorities: [{ id: 4, name: 'High' }],
};

const BASE_BOARD: BoardData = {
  ok: true,
  contract_version: 3,
  scope_fingerprint: 'sha256:pr6',
  meta: {
    project_id: 1,
    current_user_id: 7,
    can_move: true,
    can_create: true,
    can_delete: false,
    lane_type: 'none',
    aging_warn_days: 3,
    aging_danger_days: 7,
    aging_exclude_closed: true,
    complete: true,
    entity_count: 1,
  },
  columns: STATUSES.map((s) => ({ id: s.id, name: s.name, is_closed: s.isClosed })),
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
  ],
  tree: { root_ids: [10], children_by_parent_id: {} },
  lists: {
    assignees: [],
    trackers: TEMPLATE_OPTIONS.trackers,
    priorities: TEMPLATE_OPTIONS.priorities,
    projects: [{ id: 1, name: 'Demo', level: 0 }],
    viewable_projects: [],
    creatable_projects: [{ id: 1, name: 'Demo', level: 0 }],
  },
  labels: LABELS,
};

const DATA_URL = '/projects/demo/kanban/data';
const TODAY = '2026-12-31';
const SETTINGS_KEY = 'rk_timetable_settings:/projects/demo/kanban:user:7';
const DAILY_KEY = 'rk_timetable_daily:/projects/demo/kanban:user:7';

const SAMPLE_TEMPLATE: HeavyInterruptTemplate = {
  id: 'tpl-incident',
  name: '障害対応',
  subjectPrefix: '障害:',
  projectId: 1,
  trackerId: 1,
  priorityId: 4,
  statusId: 2,
  parentIssueId: 10,
  customFieldValues: { '12': 'SEV1' },
};

function Harness({ workTimerActive = false }: { workTimerActive?: boolean }) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [extraEntities, setExtraEntities] = useState<BoardIssueEntity[]>([]);
  const settingsHook = useTimetableSettings({ dataUrl: DATA_URL, userId: 7, statuses: STATUSES, open: settingsOpen });
  const dailyHook = useTimetableDailyState({ dataUrl: DATA_URL, userId: 7, today: TODAY });

  const mergedData: BoardData = {
    ...BASE_BOARD,
    entities: [...extraEntities, ...(BASE_BOARD.entities ?? [])],
    tree: {
      root_ids: [...extraEntities.map((item) => item.id), ...(BASE_BOARD.tree?.root_ids ?? [])],
      children_by_parent_id: {},
    },
  };

  const timer = useTimetableFocusTimer({
    dataUrl: DATA_URL,
    today: TODAY,
    dailyState: dailyHook.state,
    updateDailyState: dailyHook.updateState,
    dailyStorageKey: dailyHook.storageKey,
    onSyncDailyFromStorage: dailyHook.syncFromStorage,
    onPrependExtraIssue: dailyHook.prependExtraIssue,
    onIssueCreated: (issue) => {
      setExtraEntities((prev) => [
        {
          id: issue.id,
          subject: issue.subject,
          status_id: issue.status_id,
          tracker_id: issue.tracker_id,
          project: issue.project,
          description: null,
          assigned_to_id: null,
          is_closed: false,
          urls: { issue: `/issues/${issue.id}`, issue_edit: `/issues/${issue.id}/edit` },
        },
        ...prev.filter((item) => item.id !== issue.id),
      ]);
    },
    settings: settingsHook.settings,
    workTimerActive,
    labels: LABELS,
    resolveIssueLabel: (issueId) => {
      const entity = (mergedData.entities ?? []).find((item) => item.id === issueId);
      return entity ? `#${entity.id} ${entity.subject}` : `#${issueId}`;
    },
    onTransitionStatus: async () => true,
    onRequireSettings: () => setSettingsOpen(true),
  });

  return (
    <>
      <TimetableExecutionView
        data={mergedData}
        today={TODAY}
        settings={settingsHook.settings}
        dailyState={dailyHook.state}
        elapsedSeconds={timer.elapsedSeconds}
        isOverdue={timer.isOverdue}
        unrecordedIssueIds={timer.unrecordedIssueIds}
        feedback={timer.feedback}
        recordingPopover={timer.recordingPopover}
        heavyInterruptTemplates={settingsHook.settings.heavyInterruptTemplates}
        heavyInterruptSubmitting={timer.heavyInterruptSubmitting}
        onSubmitHeavyInterrupt={timer.submitHeavyInterrupt}
        onReturnFromHeavyInterrupt={timer.returnFromHeavyInterrupt}
        onBack={() => {}}
        onOpenSettings={() => setSettingsOpen(true)}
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
      <TimetableSettingsModal
        open={settingsOpen}
        labels={LABELS}
        settings={settingsHook.settings}
        statuses={STATUSES}
        activities={settingsHook.activities}
        activitiesLoading={settingsHook.activitiesLoading}
        activitiesError={settingsHook.activitiesError}
        verification={settingsHook.verification}
        templateOptions={TEMPLATE_OPTIONS}
        onVerifyIntakeIssue={settingsHook.verifyIntakeIssue}
        onResetVerification={settingsHook.resetVerification}
        onSave={settingsHook.saveSettings}
        onClose={() => setSettingsOpen(false)}
      />
    </>
  );
}

function renderHarness(workTimerActive = false) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <Harness workTimerActive={workTimerActive} />
    </QueryClientProvider>,
  );
}

describe('TimetableHeavyInterrupt', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-12-31T09:15:00Z'));
    localStorage.clear();
    mockedPostJson.mockReset();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('adds, persists, edits, and deletes heavy interrupt templates in settings modal and prompts when empty', async () => {
    renderHarness();

    fireEvent.click(screen.getByRole('button', { name: /割り込み起票/ }));
    expect(screen.getByText('重い割り込みテンプレートが未登録です。')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '設定を開く' }));

    const emptyRow = (await screen.findByText('重い割り込みテンプレート (0件)')).parentElement!;
    fireEvent.click(within(emptyRow).getByRole('button', { name: '編集' }));
    fireEvent.click(screen.getByRole('button', { name: '+ テンプレートを追加' }));

    const card = screen.getByTestId('heavy-template-card-0');
    fireEvent.change(within(card).getByLabelText('テンプレート名'), { target: { value: '障害対応' } });
    fireEvent.change(within(card).getByLabelText('件名プレフィックス'), { target: { value: '障害:' } });
    fireEvent.click(within(card).getByRole('button', { name: '+ CF追加' }));
    fireEvent.change(within(card).getByLabelText('CF ID'), { target: { value: '12' } });
    fireEvent.change(within(card).getByLabelText('値'), { target: { value: 'SEV1' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY)!);
    expect(saved.heavyInterruptTemplates).toHaveLength(1);
    expect(saved.heavyInterruptTemplates[0].name).toBe('障害対応');
    expect(saved.heavyInterruptTemplates[0].customFieldValues).toEqual({ '12': 'SEV1' });

    fireEvent.click(screen.getByRole('button', { name: '表示設定' }));
    const savedRow = (await screen.findByText('重い割り込みテンプレート (1件)')).parentElement!;
    fireEvent.click(within(savedRow).getByRole('button', { name: '編集' }));
    fireEvent.click(screen.getByRole('button', { name: '削除 #1' }));
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    expect(JSON.parse(localStorage.getItem(SETTINGS_KEY)!).heavyInterruptTemplates).toEqual([]);
  });

  it('creates issue on non-composing Enter with prefilled selected subject, places at floored current time with auto-shift, prepends left pane, and preserves returnIssueId', async () => {
    vi.setSystemTime(new Date(2026, 11, 31, 10, 14, 0));
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({
      version: 1,
      updatedAt: 100,
      intakeIssueId: null,
      defaultActivityId: null,
      startStatusId: null,
      completeStatusId: null,
      targetStatusIds: [1],
      heavyInterruptTemplates: [SAMPLE_TEMPLATE],
    }));
    mockedPostJson.mockResolvedValueOnce({
      ok: true,
      issue: { id: 501, subject: '障害: 12/31', status_id: 2, tracker_id: 1, project: { id: 1, name: 'Demo' } },
    });
    mockedPostJson.mockResolvedValueOnce({
      ok: true,
      issue: { id: 502, subject: '障害2', status_id: 2, tracker_id: 1, project: { id: 1, name: 'Demo' } },
    });

    localStorage.setItem(DAILY_KEY, JSON.stringify({
      version: 1,
      date: TODAY,
      updatedAt: 50,
      slots: { '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 } },
      dailyLogs: {},
      timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
    }));
    renderHarness();
    fireEvent.click(screen.getByRole('button', { name: '集中タイマー開始 slot #10' }));
    fireEvent.click(screen.getByRole('button', { name: /割り込み起票/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: '障害対応' }));

    const input = screen.getByLabelText('チケット件名を入力') as HTMLInputElement;
    expect(input.value).toBe(buildHeavyInterruptDefaultSubject('障害:', Date.now()));
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe(input.value.length);

    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
    expect(mockedPostJson).not.toHaveBeenCalled();

    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => {
      expect(mockedPostJson).toHaveBeenCalledWith(
        '/projects/demo/kanban/issues',
        expect.objectContaining({
          issue: expect.objectContaining({
            project_id: 1,
            tracker_id: 1,
            priority_id: 4,
            status_id: 2,
            parent_issue_id: 10,
            custom_field_values: { '12': 'SEV1' },
          }),
        }),
      );
    });

    expect(await screen.findByTestId('timetable-left-card-501')).toBeTruthy();
    const afterFirstDaily = JSON.parse(localStorage.getItem(DAILY_KEY)!);
    expect(afterFirstDaily.slots['501']).toEqual({ issueId: 501, startMinutes: 600, durationMinutes: 30 });
    expect(afterFirstDaily.slots['10']).toEqual({ issueId: 10, startMinutes: 630, durationMinutes: 30 });
    const firstCard = document.querySelector('.rk-timetable-card');
    expect(firstCard?.getAttribute('data-testid')).toBe('timetable-left-card-501');
    expect(screen.getByTestId('timetable-timer-bar').getAttribute('data-mode')).toBe('heavy_interruption');
    expect(screen.getByTestId('timetable-timer-bar').textContent).toContain('#10 に戻る');

    fireEvent.click(screen.getByRole('button', { name: /割り込み起票/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: '障害対応' }));
    fireEvent.keyDown(screen.getByLabelText('チケット件名を入力'), { key: 'Escape' });
    expect(screen.queryByLabelText('チケット件名を入力')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /割り込み起票/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: '障害対応' }));
    fireEvent.keyDown(screen.getByLabelText('チケット件名を入力'), { key: 'Enter' });
    await waitFor(() => {
      expect(screen.getByTestId('timetable-timer-bar').textContent).toContain('#502');
    });
    expect(screen.getByTestId('timetable-timer-bar').textContent).toContain('#10 に戻る');

    fireEvent.click(screen.getByRole('button', { name: /#10 に戻る/ }));
    expect(screen.getByTestId('timetable-timer-bar').getAttribute('data-mode')).toBe('focus');
    expect(screen.getByTestId('timetable-timer-bar').textContent).toContain('#10 Main Task');
  });

  it('keeps running focus timer and shows settings CTA when creation fails, and blocks when WorkTimer is active', async () => {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({
      version: 1,
      updatedAt: 100,
      intakeIssueId: null,
      defaultActivityId: null,
      startStatusId: null,
      completeStatusId: null,
      targetStatusIds: [1],
      heavyInterruptTemplates: [SAMPLE_TEMPLATE],
    }));
    mockedPostJson.mockRejectedValueOnce(new HttpError(422, { ok: false, message: 'CF required' }));

    localStorage.setItem(DAILY_KEY, JSON.stringify({
      version: 1,
      date: TODAY,
      updatedAt: 50,
      slots: { '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 } },
      dailyLogs: {},
      timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
    }));
    const view = renderHarness();
    fireEvent.click(screen.getByRole('button', { name: '集中タイマー開始 slot #10' }));
    fireEvent.click(screen.getByRole('button', { name: /割り込み起票/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: '障害対応' }));
    fireEvent.keyDown(screen.getByLabelText('チケット件名を入力'), { key: 'Enter' });

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('CF required');
    expect(within(alert).getByRole('button', { name: '設定を開く' })).toBeTruthy();
    expect(screen.getByTestId('timetable-timer-bar').getAttribute('data-mode')).toBe('focus');
    expect(JSON.parse(localStorage.getItem(DAILY_KEY)!).slots).toEqual({
      '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 },
    });
    view.unmount();

    localStorage.removeItem(DAILY_KEY);
    renderHarness(true);
    fireEvent.click(screen.getByRole('button', { name: /割り込み起票/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: '障害対応' }));
    fireEvent.keyDown(screen.getByLabelText('チケット件名を入力'), { key: 'Enter' });
    expect((await screen.findByRole('alert')).textContent).toContain('既存の作業タイマーが実行中です。');
    expect(mockedPostJson).toHaveBeenCalledTimes(1);
  });

  it('keeps long template names truncated with title tooltips and prevents submit button clipping', () => {
    const longName = '本番環境の決済ゲートウェイ障害における緊急一次切り分けとエスカレーション対応テンプレート';
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({
      version: 1,
      updatedAt: 100,
      intakeIssueId: null,
      defaultActivityId: null,
      startStatusId: null,
      completeStatusId: null,
      targetStatusIds: [1],
      heavyInterruptTemplates: [{ ...SAMPLE_TEMPLATE, id: 'tpl-long', name: longName }],
    }));

    renderHarness();
    fireEvent.click(screen.getByRole('button', { name: /割り込み起票/ }));
    const menuItem = screen.getByRole('menuitem', { name: longName });
    const menuText = menuItem.querySelector('span');
    expect(menuText?.getAttribute('title')).toBe(longName);

    fireEvent.click(menuItem);
    const dialog = screen.getByRole('dialog', { name: longName });
    const title = dialog.querySelector('.rk-timetable-heavy-inline-title');
    expect(title?.getAttribute('title')).toBe(longName);

    const submitButton = within(dialog).getByRole('button', { name: '起票して開始' });
    expect(submitButton.classList.contains('rk-timetable-heavy-submit-btn')).toBe(true);

    expect(cssContent).toContain('.rk-timetable-heavy-inline-row .rk-timetable-popover-input { flex: 1 1 auto; min-width: 0; width: auto; }');
    expect(cssContent).toContain('.rk-timetable-heavy-inline-row .rk-timetable-heavy-submit-btn { flex-shrink: 0; white-space: nowrap; }');
  });

  it('places overlapping at the floored current time without shifting existing slots when autoShiftOnHeavyInterrupt is false', async () => {
    vi.setSystemTime(new Date(2026, 11, 31, 10, 14, 0));
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({
      version: 1,
      updatedAt: 100,
      intakeIssueId: null,
      defaultActivityId: null,
      startStatusId: null,
      completeStatusId: null,
      targetStatusIds: [1],
      autoShiftOnHeavyInterrupt: false,
      heavyInterruptTemplates: [SAMPLE_TEMPLATE],
    }));
    localStorage.setItem(DAILY_KEY, JSON.stringify({
      version: 1,
      date: TODAY,
      updatedAt: 50,
      slots: { '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 } },
      dailyLogs: {},
      timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
    }));
    mockedPostJson.mockResolvedValueOnce({
      ok: true,
      issue: { id: 501, subject: '障害', status_id: 2, tracker_id: 1, project: { id: 1, name: 'Demo' } },
    });

    renderHarness();
    fireEvent.click(screen.getByRole('button', { name: /割り込み起票/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: '障害対応' }));
    fireEvent.keyDown(screen.getByLabelText('チケット件名を入力'), { key: 'Enter' });

    expect(await screen.findByTestId('timetable-left-card-501')).toBeTruthy();
    const daily = JSON.parse(localStorage.getItem(DAILY_KEY)!);
    expect(daily.slots).toEqual({
      '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 },
      '501': { issueId: 501, startMinutes: 600, durationMinutes: 30 },
    });
  });

  it('skips placement and warns while keeping existing slots and starting timer on shift overflow', async () => {
    vi.setSystemTime(new Date(2026, 11, 31, 17, 30, 0));
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({
      version: 1,
      updatedAt: 100,
      intakeIssueId: null,
      defaultActivityId: null,
      startStatusId: null,
      completeStatusId: null,
      targetStatusIds: [1],
      autoShiftOnHeavyInterrupt: true,
      heavyInterruptTemplates: [SAMPLE_TEMPLATE],
    }));
    localStorage.setItem(DAILY_KEY, JSON.stringify({
      version: 1,
      date: TODAY,
      updatedAt: 50,
      slots: { '10': { issueId: 10, startMinutes: 1050, durationMinutes: 30 } },
      dailyLogs: {},
      timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
    }));
    mockedPostJson.mockResolvedValueOnce({
      ok: true,
      issue: { id: 501, subject: '障害', status_id: 2, tracker_id: 1, project: { id: 1, name: 'Demo' } },
    });

    renderHarness();
    fireEvent.click(screen.getByRole('button', { name: /割り込み起票/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: '障害対応' }));
    fireEvent.keyDown(screen.getByLabelText('チケット件名を入力'), { key: 'Enter' });

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('exceed the timeline end');
    expect(screen.getByTestId('timetable-timer-bar').getAttribute('data-mode')).toBe('heavy_interruption');
    expect(JSON.parse(localStorage.getItem(DAILY_KEY)!).slots).toEqual({
      '10': { issueId: 10, startMinutes: 1050, durationMinutes: 30 },
    });
  });

  it('skips placement and warns while keeping existing slots and starting timer when current time is out of range', async () => {
    vi.setSystemTime(new Date(2026, 11, 31, 20, 0, 0));
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({
      version: 1,
      updatedAt: 100,
      intakeIssueId: null,
      defaultActivityId: null,
      startStatusId: null,
      completeStatusId: null,
      targetStatusIds: [1],
      heavyInterruptTemplates: [SAMPLE_TEMPLATE],
    }));
    localStorage.setItem(DAILY_KEY, JSON.stringify({
      version: 1,
      date: TODAY,
      updatedAt: 50,
      slots: { '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 } },
      dailyLogs: {},
      timer: { mode: 'idle', issueId: null, returnIssueId: null, startedAt: null },
    }));
    mockedPostJson.mockResolvedValueOnce({
      ok: true,
      issue: { id: 501, subject: '障害', status_id: 2, tracker_id: 1, project: { id: 1, name: 'Demo' } },
    });

    renderHarness();
    fireEvent.click(screen.getByRole('button', { name: /割り込み起票/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: '障害対応' }));
    fireEvent.keyDown(screen.getByLabelText('チケット件名を入力'), { key: 'Enter' });

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('outside the configured timeline range');
    expect(screen.getByTestId('timetable-timer-bar').getAttribute('data-mode')).toBe('heavy_interruption');
    expect(JSON.parse(localStorage.getItem(DAILY_KEY)!).slots).toEqual({
      '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 },
    });
  });
});
