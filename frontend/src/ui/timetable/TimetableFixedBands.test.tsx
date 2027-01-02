// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useTimetableDailyState } from '../../application/timetable/useTimetableDailyState';
import { useTimetableSettings } from '../../application/timetable/useTimetableSettings';
import type { BoardData } from '../../model/board/types';
import type { TimetableStatusOption } from '../../model/timetable/types';
import { TimetableExecutionView } from './TimetableExecutionView';
import { TimetableSettingsModal } from './TimetableSettingsModal';

vi.mock('../../infrastructure/api/http', async () => {
  const actual = await vi.importActual<typeof import('../../infrastructure/api/http')>('../../infrastructure/api/http');
  return {
    ...actual,
    getJson: vi.fn(async () => ({ ok: true, activities: [] })),
    postJson: vi.fn(),
  };
});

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
  timetable_settings_title: '今日の実行・割り込み設定',
  timetable_settings_basic_section: '基本設定',
  timetable_settings_intake_issue: '受け皿チケットID',
  timetable_settings_verify: '検証',
  timetable_settings_default_activity: '既定の作業分類',
  timetable_settings_start_status: '開始時ステータス',
  timetable_settings_complete_status: '完了時ステータス',
  timetable_settings_target_statuses: '左ペイン対象列 (1〜2列)',
  timetable_heavy_phase2_section: '拡張設定',
  timetable_heavy_templates_label: '重い割り込みテンプレート (%{count}件)',
  timetable_heavy_edit: '編集',
  timetable_heavy_done: '完了',
  timetable_bands_label: '固定枠テンプレート（背景帯） (%{count}件)',
  timetable_bands_add: '+ 固定枠を追加',
  timetable_bands_reset: '初期値に戻す',
  timetable_bands_start: '開始',
  timetable_bands_end: '終了',
  timetable_bands_band_label: 'ラベル',
  timetable_bands_tone: 'トーン',
  timetable_bands_tone_neutral: '通常',
  timetable_bands_tone_break: '休憩',
  timetable_bands_delete: '削除',
  timetable_bands_error_empty_label: 'すべての固定枠にラベルを入力してください。',
  timetable_bands_error_invalid_range: '時刻は5分刻みで、終了時刻は開始時刻より後にしてください。',
  timetable_band_default_morning_triage: '朝トリアージ・連絡枠',
  timetable_band_default_buffer_1: 'バッファ①（吸収・雑務）',
  timetable_band_default_lunch_break: '昼休憩',
  timetable_band_default_afternoon_triage: '運用トリアージ②',
  timetable_band_default_buffer_2: 'バッファ②（延長・障害吸収）',
  timetable_band_default_wrap_up: '振り返り・巻き取り枠',
  timetable_band_default_spare_margin: '予備余白',
};

const STATUSES: TimetableStatusOption[] = [{ id: 1, name: 'Today', isClosed: false }];

const BOARD: BoardData = {
  ok: true,
  contract_version: 3,
  scope_fingerprint: 'sha256:pr8',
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
    entity_count: 1,
  },
  columns: [{ id: 1, name: 'Today', is_closed: false }],
  lanes: [],
  issues: [],
  entities: [
    {
      id: 10,
      subject: 'Keep Me',
      status_id: 1,
      is_closed: false,
      tracker_id: 1,
      description: null,
      assigned_to_id: 7,
      urls: { issue: '/issues/10', issue_edit: '/issues/10/edit' },
    },
  ],
  tree: { root_ids: [10], children_by_parent_id: {} },
  lists: { assignees: [], trackers: [{ id: 1, name: 'Feature' }], priorities: [], projects: [], viewable_projects: [], creatable_projects: [] },
  labels: LABELS,
};

const DATA_URL = '/projects/demo/kanban/data';
const TODAY = '2026-12-31';
const SETTINGS_KEY = 'rk_timetable_settings:/projects/demo/kanban:user:7';
const DAILY_KEY = 'rk_timetable_daily:/projects/demo/kanban:user:7';

function Harness() {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsHook = useTimetableSettings({ dataUrl: DATA_URL, userId: 7, statuses: STATUSES, open: settingsOpen });
  const dailyHook = useTimetableDailyState({ dataUrl: DATA_URL, userId: 7, today: TODAY });

  return (
    <>
      <TimetableExecutionView
        data={BOARD}
        today={TODAY}
        settings={settingsHook.settings}
        dailyState={dailyHook.state}
        onBack={() => {}}
        onOpenSettings={() => setSettingsOpen(true)}
        onPlaceOrMoveSlot={dailyHook.placeOrMove}
        onResizeSlot={dailyHook.resize}
        onRemoveSlot={dailyHook.remove}
        onClearUnclosed={dailyHook.clearUnclosed}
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
        onVerifyIntakeIssue={settingsHook.verifyIntakeIssue}
        onResetVerification={settingsHook.resetVerification}
        onSave={settingsHook.saveSettings}
        onClose={() => setSettingsOpen(false)}
      />
    </>
  );
}

function renderHarness() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <Harness />
    </QueryClientProvider>,
  );
}

function openBandEditor() {
  fireEvent.click(screen.getByRole('button', { name: '表示設定' }));
  const summary = screen.getByText(/固定枠テンプレート（背景帯）/).parentElement!;
  fireEvent.click(within(summary).getByRole('button', { name: '編集' }));
  return screen.getByTestId('fixed-band-editor');
}

describe('TimetableFixedBands', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
  });

  it('edits and saves custom bands reflected immediately without disturbing slots, dailyLogs, or timer', () => {
    localStorage.setItem(DAILY_KEY, JSON.stringify({
      version: 1,
      date: TODAY,
      updatedAt: 500,
      slots: { '10': { issueId: 10, startMinutes: 600, durationMinutes: 30 } },
      dailyLogs: { '10': { unrecordedSeconds: 300, recordedSeconds: 600, extensionCount: 1 } },
      timer: { mode: 'focus', issueId: 10, returnIssueId: null, startedAt: 1000 },
    }));

    const view = renderHarness();
    expect(document.querySelectorAll('.rk-timetable-band')).toHaveLength(7);

    const editor = openBandEditor();
    fireEvent.click(within(editor).getByRole('button', { name: '+ 固定枠を追加' }));
    const newRow = screen.getByTestId('fixed-band-row-7');
    fireEvent.change(within(newRow).getByLabelText('ラベル #8'), { target: { value: '夕方レビュー' } });
    fireEvent.change(within(newRow).getByLabelText('開始 #8'), { target: { value: '17:00' } });
    fireEvent.change(within(newRow).getByLabelText('終了 #8'), { target: { value: '17:30' } });
    fireEvent.change(within(newRow).getByLabelText('トーン #8'), { target: { value: 'break' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    expect(document.querySelectorAll('.rk-timetable-band')).toHaveLength(8);
    expect(screen.getByText(/17:00–17:30 夕方レビュー/)).toBeTruthy();
    expect(screen.getByTestId('timetable-slot-10')).toBeTruthy();
    const dailyAfter = JSON.parse(localStorage.getItem(DAILY_KEY)!);
    expect(dailyAfter.dailyLogs['10']).toEqual({ unrecordedSeconds: 300, recordedSeconds: 600, extensionCount: 1 });
    expect(dailyAfter.timer.mode).toBe('focus');

    view.unmount();
    renderHarness();
    expect(document.querySelectorAll('.rk-timetable-band')).toHaveLength(8);
    expect(screen.getByText(/17:00–17:30 夕方レビュー/)).toBeTruthy();
  });

  it('blocks save on empty label and invalid time range with inline errors', () => {
    renderHarness();
    const editor = openBandEditor();
    fireEvent.click(within(editor).getByRole('button', { name: '+ 固定枠を追加' }));
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    expect(screen.getByRole('alert').textContent).toContain('すべての固定枠にラベルを入力してください。');
    expect(localStorage.getItem(SETTINGS_KEY)).toBeNull();

    const newRow = screen.getByTestId('fixed-band-row-7');
    fireEvent.change(within(newRow).getByLabelText('ラベル #8'), { target: { value: '逆転枠' } });
    fireEvent.change(within(newRow).getByLabelText('開始 #8'), { target: { value: '12:00' } });
    fireEvent.change(within(newRow).getByLabelText('終了 #8'), { target: { value: '11:00' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    expect(screen.getByRole('alert').textContent).toContain('時刻は5分刻みで、終了時刻は開始時刻より後にしてください。');
    expect(localStorage.getItem(SETTINGS_KEY)).toBeNull();
  });

  it('uses 5-minute time inputs and persists arbitrary 5-minute band times', () => {
    renderHarness();
    const editor = openBandEditor();
    fireEvent.click(within(editor).getByRole('button', { name: '+ 固定枠を追加' }));
    const newRow = screen.getByTestId('fixed-band-row-7');
    const startInput = within(newRow).getByLabelText('開始 #8') as HTMLInputElement;
    expect(startInput.type).toBe('time');
    expect(startInput.step).toBe('300');
    expect(within(newRow).queryByLabelText('開始日 #8')).toBeNull();

    fireEvent.change(within(newRow).getByLabelText('ラベル #8'), { target: { value: '朝会' } });
    fireEvent.change(startInput, { target: { value: '09:05' } });
    fireEvent.change(within(newRow).getByLabelText('終了 #8'), { target: { value: '09:50' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY)!).fixedBands;
    expect(saved.find((band: { label: string }) => band.label === '朝会')).toMatchObject({ startMinutes: 545, endMinutes: 590 });
    expect(screen.getByText(/09:05–09:50 朝会/)).toBeTruthy();
  });

  it('blocks save when a band time minute is not a multiple of 5', () => {
    renderHarness();
    const editor = openBandEditor();
    fireEvent.click(within(editor).getByRole('button', { name: '+ 固定枠を追加' }));
    const newRow = screen.getByTestId('fixed-band-row-7');
    const saveButton = within(screen.getByRole('dialog')).getByRole('button', { name: '保存' });
    expect(saveButton.closest('form')?.noValidate).toBe(true);
    fireEvent.change(within(newRow).getByLabelText('ラベル #8'), { target: { value: '端数' } });
    fireEvent.change(within(newRow).getByLabelText('開始 #8'), { target: { value: '09:07' } });
    fireEvent.change(within(newRow).getByLabelText('終了 #8'), { target: { value: '10:00' } });
    fireEvent.click(saveButton);
    expect(screen.getByRole('alert').textContent).toContain('終了時刻は開始時刻より後');
    expect(localStorage.getItem(SETTINGS_KEY)).toBeNull();
  });

  it('preserves untouched legacy 24:00 fixed band on save with native validation disabled', () => {
    const legacyBand = { id: 'late', startMinutes: 1380, endMinutes: 1440, label: '深夜枠', tone: 'neutral' };
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({
      version: 1,
      updatedAt: 100,
      targetStatusIds: [1],
      timelineStartMinutes: 540,
      timelineEndMinutes: 1440,
      fixedBands: [legacyBand],
    }));

    renderHarness();
    openBandEditor();
    const row = screen.getByTestId('fixed-band-row-0');
    const saveButton = within(screen.getByRole('dialog')).getByRole('button', { name: '保存' });
    expect(saveButton.closest('form')?.noValidate).toBe(true);
    expect((within(row).getByLabelText('終了 #1') as HTMLInputElement).value).toBe('23:59');
    fireEvent.click(saveButton);

    expect(JSON.parse(localStorage.getItem(SETTINGS_KEY)!).fixedBands).toEqual([legacyBand]);
  });

  it('preserves explicit empty band list across reload and restores 7 defaults on reset', () => {
    const view = renderHarness();
    const editor = openBandEditor();
    for (let i = 0; i < 7; i += 1) {
      fireEvent.click(within(editor).getByRole('button', { name: '削除 band #1' }));
    }
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    expect(document.querySelectorAll('.rk-timetable-band')).toHaveLength(0);
    expect(JSON.parse(localStorage.getItem(SETTINGS_KEY)!).fixedBands).toEqual([]);
    view.unmount();

    renderHarness();
    expect(document.querySelectorAll('.rk-timetable-band')).toHaveLength(0);

    const reopen = openBandEditor();
    fireEvent.click(within(reopen).getByRole('button', { name: '初期値に戻す' }));
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    expect(document.querySelectorAll('.rk-timetable-band')).toHaveLength(7);
    expect(JSON.parse(localStorage.getItem(SETTINGS_KEY)!).fixedBands).toHaveLength(7);
    expect(screen.getByText(/09:00–09:45 朝トリアージ・連絡枠/)).toBeTruthy();
    expect(screen.getByText(/12:00–13:00 昼休憩/)).toBeTruthy();
  });

  it('uses English default fixed-band labels when English labels are provided', () => {
    const englishLabels: Record<string, string> = {
      ...LABELS,
      timetable_band_default_morning_triage: 'Morning triage & comms',
      timetable_band_default_buffer_1: 'Buffer 1 (overflow & admin)',
      timetable_band_default_lunch_break: 'Lunch break',
      timetable_band_default_afternoon_triage: 'Afternoon triage',
      timetable_band_default_buffer_2: 'Buffer 2 (overrun & incidents)',
      timetable_band_default_wrap_up: 'Wrap-up & review',
      timetable_band_default_spare_margin: 'Spare margin',
    };
    render(
      <TimetableExecutionView
        data={{ ...BOARD, labels: englishLabels }}
        today={TODAY}
        settings={{
          version: 1,
          updatedAt: 100,
          intakeIssueId: null,
          defaultActivityId: null,
          startStatusId: null,
          completeStatusId: null,
          targetStatusIds: [1],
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

    expect(screen.getByText(/09:00–09:45 Morning triage & comms/)).toBeTruthy();
    expect(screen.getByText(/12:00–13:00 Lunch break/)).toBeTruthy();
    expect(screen.queryByText(/朝トリアージ|昼休憩/)).toBeNull();
  });
});
