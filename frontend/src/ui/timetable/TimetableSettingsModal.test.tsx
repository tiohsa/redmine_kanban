// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getJson, HttpError } from '../../infrastructure/api/http';
import { useTimetableSettings } from '../../application/timetable/useTimetableSettings';
import type { TimetableStatusOption } from '../../model/timetable/types';
import { TimetableSettingsModal } from './TimetableSettingsModal';

vi.mock('../../infrastructure/api/http', async () => {
  const actual = await vi.importActual<typeof import('../../infrastructure/api/http')>('../../infrastructure/api/http');
  return {
    ...actual,
    getJson: vi.fn(),
  };
});

const mockedGetJson = vi.mocked(getJson);

const STATUSES: TimetableStatusOption[] = [
  { id: 1, name: 'New', isClosed: false },
  { id: 2, name: 'Today', isClosed: false },
  { id: 3, name: 'Assigned', isClosed: false },
  { id: 4, name: 'Resolved', isClosed: true },
];

const LABELS: Record<string, string> = {
  close: '閉じる',
  cancel: 'キャンセル',
  save: '保存',
  timetable_settings_title: '今日の実行・割り込み設定',
  timetable_settings_basic_section: '基本設定',
  timetable_settings_intake_issue: '受け皿チケットID',
  timetable_settings_intake_placeholder: '例: 9000',
  timetable_settings_verify: '検証',
  timetable_settings_verifying: '検証中...',
  timetable_settings_intake_valid: '有効 (時間管理ON)',
  timetable_settings_intake_closed: 'クローズ済みのチケットです。',
  timetable_settings_intake_time_tracking_disabled: 'このプロジェクトでは時間管理モジュールが無効です。',
  timetable_settings_intake_log_time_denied: 'このチケットに工数を記録する権限がありません。',
  timetable_settings_intake_not_found: 'チケットが見つからないか、閲覧権限がありません。',
  timetable_settings_intake_invalid_id: '正の整数のチケットIDを入力してください。',
  timetable_settings_intake_error: '受け皿チケットの検証に失敗しました。',
  timetable_settings_default_activity: '既定の作業分類',
  timetable_settings_activity_unset: 'プロジェクト既定',
  timetable_settings_activities_loading: '作業分類を読み込み中...',
  timetable_settings_activities_error: '作業分類の取得に失敗しました。他の設定は保存できます。',
  timetable_settings_start_status: '開始時ステータス',
  timetable_settings_complete_status: '完了時ステータス',
  timetable_settings_status_unset: '未設定（自動遷移なし）',
  timetable_settings_target_statuses: '左ペイン対象列 (1〜2列)',
  timetable_settings_target_statuses_hint: '1列以上2列以下で選択してください。',
};

const DATA_URL = '/projects/demo/kanban/data';
const USER_ID = 7;

function Harness({ open, onClose = () => {} }: { open: boolean; onClose?: () => void }) {
  const hook = useTimetableSettings({
    dataUrl: DATA_URL,
    userId: USER_ID,
    statuses: STATUSES,
    open,
  });
  return (
    <TimetableSettingsModal
      open={open}
      labels={LABELS}
      settings={hook.settings}
      statuses={STATUSES}
      activities={hook.activities}
      activitiesLoading={hook.activitiesLoading}
      activitiesError={hook.activitiesError}
      verification={hook.verification}
      onVerifyIntakeIssue={hook.verifyIntakeIssue}
      onResetVerification={hook.resetVerification}
      onSave={hook.saveSettings}
      onClose={onClose}
    />
  );
}

function renderWithQueryClient(open: boolean, onClose?: () => void) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <Harness open={open} onClose={onClose} />
    </QueryClientProvider>,
  );
  return {
    ...view,
    queryClient,
    rerenderOpen: (nextOpen: boolean) => view.rerender(
      <QueryClientProvider client={queryClient}>
        <Harness open={nextOpen} onClose={onClose} />
      </QueryClientProvider>,
    ),
  };
}

describe('TimetableSettingsModal', () => {
  beforeEach(() => {
    localStorage.clear();
    mockedGetJson.mockReset();
    mockedGetJson.mockImplementation(async (url: string) => {
      if (url.includes('/timetable/activities')) {
        return {
          ok: true,
          activities: [
            { id: 10, name: '開発', is_default: true },
            { id: 11, name: 'レビュー', is_default: false },
          ],
        };
      }
      throw new HttpError(404, { ok: false, error: { code: 'ISSUE_NOT_FOUND' } });
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('does not fetch activities while closed and lazy-fetches only when opened', async () => {
    const view = renderWithQueryClient(false);
    expect(mockedGetJson).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();

    view.rerenderOpen(true);
    expect(await screen.findByRole('dialog', { name: '今日の実行・割り込み設定' })).toBeTruthy();
    await waitFor(() => {
      expect(mockedGetJson).toHaveBeenCalledWith(
        '/projects/demo/kanban/timetable/activities',
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });
    expect(await screen.findByRole('option', { name: '開発' })).toBeTruthy();
    expect(screen.queryByText('Phase 1')).toBeNull();
    expect(screen.queryByText('Phase 2')).toBeNull();
  });

  it('verifies a valid intake issue', async () => {
    mockedGetJson.mockImplementation(async (url: string) => {
      if (url.includes('/timetable/activities')) return { ok: true, activities: [] };
      if (url.includes('/timetable/intake_issue/9000')) {
        return {
          ok: true,
          issue: {
            id: 9000,
            subject: '割り込み受け皿',
            project_id: 1,
            project_name: 'Demo',
            status_id: 1,
            is_closed: false,
            time_tracking_enabled: true,
            can_log_time: true,
          },
        };
      }
      throw new HttpError(404, { ok: false });
    });

    renderWithQueryClient(true);
    fireEvent.change(screen.getByLabelText('受け皿チケットID'), { target: { value: '9000' } });
    fireEvent.click(screen.getByRole('button', { name: '検証' }));

    expect((await screen.findByText(/有効 \(時間管理ON\)/)).textContent).toContain('有効 (時間管理ON)');
  });

  it.each([
    {
      name: 'closed issue',
      payload: { is_closed: true, time_tracking_enabled: true, can_log_time: true },
      expected: 'クローズ済みのチケットです。',
    },
    {
      name: 'time tracking disabled',
      payload: { is_closed: false, time_tracking_enabled: false, can_log_time: false },
      expected: 'このプロジェクトでは時間管理モジュールが無効です。',
    },
    {
      name: 'log_time denied',
      payload: { is_closed: false, time_tracking_enabled: true, can_log_time: false },
      expected: 'このチケットに工数を記録する権限がありません。',
    },
  ])('reports inline reason for $name', async ({ payload, expected }) => {
    mockedGetJson.mockImplementation(async (url: string) => {
      if (url.includes('/timetable/activities')) return { ok: true, activities: [] };
      return {
        ok: true,
        issue: { id: 123, subject: 'Target', project_id: 1, project_name: 'Demo', status_id: 1, ...payload },
      };
    });

    renderWithQueryClient(true);
    fireEvent.change(screen.getByLabelText('受け皿チケットID'), { target: { value: '123' } });
    fireEvent.click(screen.getByRole('button', { name: '検証' }));

    expect((await screen.findByRole('alert')).textContent).toContain(expected);
  });

  it('reports 404 and network errors during intake issue verification', async () => {
    mockedGetJson.mockImplementation(async (url: string) => {
      if (url.includes('/timetable/activities')) return { ok: true, activities: [] };
      if (url.includes('/intake_issue/404')) throw new HttpError(404, { ok: false });
      throw new Error('network down');
    });

    renderWithQueryClient(true);
    fireEvent.change(screen.getByLabelText('受け皿チケットID'), { target: { value: '404' } });
    fireEvent.click(screen.getByRole('button', { name: '検証' }));
    expect((await screen.findByRole('alert')).textContent).toContain('チケットが見つからないか、閲覧権限がありません。');

    fireEvent.change(screen.getByLabelText('受け皿チケットID'), { target: { value: '500' } });
    fireEvent.click(screen.getByRole('button', { name: '検証' }));
    expect((await screen.findByRole('alert')).textContent).toContain('受け皿チケットの検証に失敗しました。');
  });

  it('enforces 1 to 2 target columns via toggle chips', async () => {
    renderWithQueryClient(true);
    const group = await screen.findByRole('group', { name: '左ペイン対象列 (1〜2列)' });
    const todayBtn = within(group).getByRole('button', { name: /Today/ });
    const assignedBtn = within(group).getByRole('button', { name: /Assigned/ });
    const newBtn = within(group).getByRole('button', { name: /New/ });

    expect(todayBtn.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(todayBtn);
    expect(todayBtn.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(assignedBtn);
    expect(assignedBtn.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(newBtn);
    expect(newBtn.getAttribute('aria-pressed')).toBe('false');
  });

  it('handles activities API failure gracefully and still saves settings with empty intake ID', async () => {
    mockedGetJson.mockRejectedValue(new HttpError(500, { ok: false }));
    const onClose = vi.fn();

    renderWithQueryClient(true, onClose);
    expect((await screen.findByRole('alert')).textContent).toContain('作業分類の取得に失敗しました。他の設定は保存できます。');

    fireEvent.change(screen.getByLabelText('開始時ステータス'), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText('完了時ステータス'), { target: { value: '4' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    expect(onClose).toHaveBeenCalledTimes(1);
    const saved = JSON.parse(localStorage.getItem('rk_timetable_settings:/projects/demo/kanban:user:7')!);
    expect(saved.intakeIssueId).toBeNull();
    expect(saved.startStatusId).toBe(3);
    expect(saved.completeStatusId).toBe(4);
    expect(saved.targetStatusIds).toEqual([2]);
  });

  it('persists settings across remount and closes on Escape and backdrop click', async () => {
    const onClose = vi.fn();
    const view = renderWithQueryClient(true, onClose);
    await screen.findByRole('option', { name: 'レビュー' });

    fireEvent.change(screen.getByLabelText('受け皿チケットID'), { target: { value: '9000' } });
    fireEvent.change(screen.getByLabelText('既定の作業分類'), { target: { value: '11' } });
    fireEvent.change(screen.getByLabelText('開始時ステータス'), { target: { value: '3' } });
    fireEvent.click(within(screen.getByRole('group', { name: '左ペイン対象列 (1〜2列)' })).getByRole('button', { name: /Assigned/ }));
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    view.unmount();

    const remount = renderWithQueryClient(true, onClose);
    await screen.findByRole('option', { name: 'レビュー' });
    expect((screen.getByLabelText('受け皿チケットID') as HTMLInputElement).value).toBe('9000');
    expect((screen.getByLabelText('既定の作業分類') as HTMLSelectElement).value).toBe('11');
    expect((screen.getByLabelText('開始時ステータス') as HTMLSelectElement).value).toBe('3');
    expect(within(screen.getByRole('group', { name: '左ペイン対象列 (1〜2列)' })).getByRole('button', { name: /Assigned/ }).getAttribute('aria-pressed')).toBe('true');

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);

    fireEvent.mouseDown(screen.getByTestId('timetable-settings-backdrop'));
    expect(onClose).toHaveBeenCalledTimes(3);
    remount.unmount();
  });

  it('validates, saves, and resets left pane width', async () => {
    const onClose = vi.fn();
    const view = renderWithQueryClient(true, onClose);
    await screen.findByRole('option', { name: 'レビュー' });

    const widthInput = screen.getByLabelText('Left pane width (px)') as HTMLInputElement;
    fireEvent.change(widthInput, { target: { value: '100' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    expect(screen.getByRole('alert').textContent).toContain('240');
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.change(widthInput, { target: { value: '560' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    const saved = JSON.parse(localStorage.getItem('rk_timetable_settings:/projects/demo/kanban:user:7')!);
    expect(saved.leftPaneWidth).toBe(560);
    view.unmount();

    const remount = renderWithQueryClient(true, onClose);
    await screen.findByRole('option', { name: 'レビュー' });
    expect((screen.getByLabelText('Left pane width (px)') as HTMLInputElement).value).toBe('560');
    const resetBtn = screen.getByRole('button', { name: 'Reset to default' });
    expect(resetBtn.classList.contains('rk-timetable-settings-verify-btn')).toBe(true);
    expect(resetBtn.classList.contains('rk-btn')).toBe(false);
    fireEvent.click(resetBtn);
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    const resetSaved = JSON.parse(localStorage.getItem('rk_timetable_settings:/projects/demo/kanban:user:7')!);
    expect(resetSaved.leftPaneWidth).toBeUndefined();
    remount.unmount();
  });

  it('configures and persists snapMinutes step setting', async () => {
    const onClose = vi.fn();
    const view = renderWithQueryClient(true, onClose);
    await screen.findByRole('option', { name: 'レビュー' });

    const snapSelect = screen.getByLabelText('Snap step') as HTMLSelectElement;
    expect(snapSelect.value).toBe('15');
    fireEvent.change(snapSelect, { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    const saved = JSON.parse(localStorage.getItem('rk_timetable_settings:/projects/demo/kanban:user:7')!);
    expect(saved.snapMinutes).toBe(5);
    view.unmount();

    const remount = renderWithQueryClient(true, onClose);
    await screen.findByRole('option', { name: 'レビュー' });
    expect((screen.getByLabelText('Snap step') as HTMLSelectElement).value).toBe('5');
    remount.unmount();
  });

  it('configures and persists the timeline start and end hours', async () => {
    const onClose = vi.fn();
    const view = renderWithQueryClient(true, onClose);
    await screen.findByRole('option', { name: 'レビュー' });

    const startSelect = screen.getByLabelText('Timeline start') as HTMLSelectElement;
    const endSelect = screen.getByLabelText('Timeline end') as HTMLSelectElement;
    expect([startSelect.value, endSelect.value]).toEqual(['540', '1080']);
    fireEvent.change(startSelect, { target: { value: '420' } });
    fireEvent.change(endSelect, { target: { value: '1200' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    const saved = JSON.parse(localStorage.getItem('rk_timetable_settings:/projects/demo/kanban:user:7')!);
    expect([saved.timelineStartMinutes, saved.timelineEndMinutes]).toEqual([420, 1200]);
    view.unmount();

    const remount = renderWithQueryClient(true, onClose);
    await screen.findByRole('option', { name: 'レビュー' });
    expect((screen.getByLabelText('Timeline start') as HTMLSelectElement).value).toBe('420');
    remount.unmount();
  });

  it('blocks saving when the end hour is not after the start hour', async () => {
    const onClose = vi.fn();
    renderWithQueryClient(true, onClose);
    await screen.findByRole('option', { name: 'レビュー' });

    fireEvent.change(screen.getByLabelText('Timeline start') as HTMLSelectElement, { target: { value: '1080' } });
    fireEvent.change(screen.getByLabelText('Timeline end') as HTMLSelectElement, { target: { value: '1080' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    expect(screen.getByRole('alert').textContent).toContain('End time must be at least one hour after the start time');
    expect(localStorage.getItem('rk_timetable_settings:/projects/demo/kanban:user:7')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('configures and persists defaultSlotDurationMinutes setting', async () => {
    const onClose = vi.fn();
    const view = renderWithQueryClient(true, onClose);
    await screen.findByRole('option', { name: 'レビュー' });

    const durationSelect = screen.getByLabelText('Default drop duration') as HTMLSelectElement;
    expect(durationSelect.value).toBe('30');
    fireEvent.change(durationSelect, { target: { value: '20' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    const saved = JSON.parse(localStorage.getItem('rk_timetable_settings:/projects/demo/kanban:user:7')!);
    expect(saved.defaultSlotDurationMinutes).toBe(20);
    view.unmount();

    const remount = renderWithQueryClient(true, onClose);
    await screen.findByRole('option', { name: 'レビュー' });
    expect((screen.getByLabelText('Default drop duration') as HTMLSelectElement).value).toBe('20');
    remount.unmount();
  });

  it('configures and persists autoShiftOnHeavyInterrupt setting defaulting to true', async () => {
    const onClose = vi.fn();
    const view = renderWithQueryClient(true, onClose);
    await screen.findByRole('option', { name: 'レビュー' });

    const checkbox = screen.getByLabelText('Auto-shift subsequent slots on interruption') as HTMLInputElement;
    expect(checkbox.checked).toBe(true);
    fireEvent.click(checkbox);
    expect(checkbox.checked).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    const saved = JSON.parse(localStorage.getItem('rk_timetable_settings:/projects/demo/kanban:user:7')!);
    expect(saved.autoShiftOnHeavyInterrupt).toBe(false);
    view.unmount();

    const remount = renderWithQueryClient(true, onClose);
    await screen.findByRole('option', { name: 'レビュー' });
    expect((screen.getByLabelText('Auto-shift subsequent slots on interruption') as HTMLInputElement).checked).toBe(false);
    remount.unmount();
  });

  it('configures and persists showAllDayCalendarEvents setting defaulting to true', async () => {
    const onClose = vi.fn();
    const view = renderWithQueryClient(true, onClose);
    await screen.findByRole('option', { name: 'レビュー' });

    const checkbox = screen.getByTestId('timetable-settings-show-all-day-events') as HTMLInputElement;
    expect(checkbox.checked).toBe(true);
    fireEvent.click(checkbox);
    expect(checkbox.checked).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    const saved = JSON.parse(localStorage.getItem('rk_timetable_settings:/projects/demo/kanban:user:7')!);
    expect(saved.showAllDayCalendarEvents).toBe(false);
    view.unmount();

    const remount = renderWithQueryClient(true, onClose);
    await screen.findByRole('option', { name: 'レビュー' });
    expect((screen.getByTestId('timetable-settings-show-all-day-events') as HTMLInputElement).checked).toBe(false);
    remount.unmount();
  });

  it('groups basic settings into four subsections', async () => {
    renderWithQueryClient(true, vi.fn());
    await screen.findByRole('option', { name: 'レビュー' });

    expect(screen.getByRole('region', { name: 'Interruption & Time Entry' }).textContent).toContain('受け皿チケットID');
    expect(screen.getByRole('region', { name: 'Status Transitions' }).textContent).toContain('開始時ステータス');
    expect(screen.getByRole('region', { name: 'Left Pane Display' }).textContent).toContain('左ペイン対象列 (1〜2列)');
    expect(screen.getByRole('region', { name: 'Timeline' }).textContent).toContain('Snap step');
  });

  it('places timeline range selects inline inside the scrollable body with a fixed footer', async () => {
    renderWithQueryClient(true, vi.fn());
    await screen.findByRole('option', { name: 'レビュー' });

    const startSelect = screen.getByLabelText('Timeline start');
    const endSelect = screen.getByLabelText('Timeline end');
    expect(startSelect.closest('.rk-timetable-settings-range')).toBe(endSelect.closest('.rk-timetable-settings-range'));
    expect(startSelect.closest('.rk-timetable-settings-body')?.contains(endSelect)).toBe(true);
    expect(screen.getByRole('button', { name: '保存' }).closest('.rk-timetable-settings-footer')?.className).toContain('rk-modal-actions');
  });

  it('configures and persists maxTimelineDays (1-5) defaulting to 5', async () => {
    const onClose = vi.fn();
    const view = renderWithQueryClient(true, onClose);
    await screen.findByRole('option', { name: 'レビュー' });

    const select = screen.getByLabelText('Max timeline days') as HTMLSelectElement;
    expect(select.value).toBe('5');
    fireEvent.change(select, { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    const saved = JSON.parse(localStorage.getItem('rk_timetable_settings:/projects/demo/kanban:user:7')!);
    expect(saved.maxTimelineDays).toBe(3);
    view.unmount();

    const remount = renderWithQueryClient(true, onClose);
    await screen.findByRole('option', { name: 'レビュー' });
    expect((screen.getByLabelText('Max timeline days') as HTMLSelectElement).value).toBe('3');
    remount.unmount();
  });

  it('renders weekday chips Mon-Sun all pressed by default and persists visibleWeekdays', async () => {
    const onClose = vi.fn();
    const view = renderWithQueryClient(true, onClose);
    await screen.findByRole('option', { name: 'レビュー' });

    const group = screen.getByRole('group', { name: 'Timeline weekdays' });
    const buttons = Array.from(group.querySelectorAll('button'));
    expect(buttons.map((btn) => btn.getAttribute('data-testid'))).toEqual([
      'timetable-weekday-chip-1',
      'timetable-weekday-chip-2',
      'timetable-weekday-chip-3',
      'timetable-weekday-chip-4',
      'timetable-weekday-chip-5',
      'timetable-weekday-chip-6',
      'timetable-weekday-chip-0',
    ]);
    expect(buttons.every((btn) => btn.getAttribute('aria-pressed') === 'true')).toBe(true);

    fireEvent.click(screen.getByTestId('timetable-weekday-chip-6'));
    fireEvent.click(screen.getByTestId('timetable-weekday-chip-0'));
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    const saved = JSON.parse(localStorage.getItem('rk_timetable_settings:/projects/demo/kanban:user:7')!);
    expect(saved.visibleWeekdays).toEqual([1, 2, 3, 4, 5]);
    view.unmount();
  });

  it('prevents deselecting the last remaining visible weekday chip', async () => {
    localStorage.setItem(
      'rk_timetable_settings:/projects/demo/kanban:user:7',
      JSON.stringify({
        version: 1,
        updatedAt: 100,
        intakeIssueId: null,
        defaultActivityId: null,
        startStatusId: null,
        completeStatusId: null,
        targetStatusIds: [2],
        visibleWeekdays: [1],
      }),
    );
    renderWithQueryClient(true, vi.fn());
    await screen.findByRole('option', { name: 'レビュー' });

    const monday = screen.getByTestId('timetable-weekday-chip-1');
    expect(monday.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(monday);
    expect(monday.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    const saved = JSON.parse(localStorage.getItem('rk_timetable_settings:/projects/demo/kanban:user:7')!);
    expect(saved.visibleWeekdays).toEqual([1]);
  });
});
