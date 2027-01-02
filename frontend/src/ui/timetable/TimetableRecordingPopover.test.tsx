// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RecordingPopoverState } from '../../application/timetable/useTimetableFocusTimer';
import { TimetableRecordingPopover } from './TimetableRecordingPopover';

const LABELS: Record<string, string> = {
  close: '閉じる',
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

function makePopover(overrides: Partial<RecordingPopoverState> = {}): RecordingPopoverState {
  return {
    mode: 'light_interruption_return',
    issueId: 9000,
    issueLabel: '#9000 受け皿',
    returnIssueId: 13,
    snapshotSeconds: 738,
    selectedMinutes: 15,
    comments: '',
    submitting: false,
    error: null,
    ...overrides,
  };
}

describe('TimetableRecordingPopover', () => {
  afterEach(() => {
    cleanup();
  });

  it('displays snapshot actual time, warning style at >= 60m, and mode-specific buttons', () => {
    const view = render(
      <TimetableRecordingPopover
        popover={makePopover()}
        labels={LABELS}
        onChangeComments={() => {}}
        onChangeMinutes={() => {}}
        onSubmit={() => {}}
        onSecondaryAction={() => {}}
        onDiscard={() => {}}
        onClose={() => {}}
      />,
    );

    expect(screen.getByText('割り込み終了: #9000')).toBeTruthy();
    const actual = screen.getByTestId('timetable-popover-actual');
    expect(actual.textContent).toBe('実測 12:18');
    expect(actual.className).not.toContain('is-long-warning');
    expect(screen.getByRole('button', { name: '記録して #13 に戻る' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '記録だけして停止' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '実測 13分' })).toBeTruthy();

    view.rerender(
      <TimetableRecordingPopover
        popover={makePopover({ mode: 'complete', issueId: 13, returnIssueId: null, snapshotSeconds: 3912, selectedMinutes: 70 })}
        labels={LABELS}
        onChangeComments={() => {}}
        onChangeMinutes={() => {}}
        onSubmit={() => {}}
        onSecondaryAction={() => {}}
        onDiscard={() => {}}
        onClose={() => {}}
      />,
    );

    const longActual = screen.getByTestId('timetable-popover-actual');
    expect(longActual.textContent).toBe('実測 65:12');
    expect(longActual.className).toContain('is-long-warning');
    expect(screen.getByRole('button', { name: '記録して完了' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '記録せず完了' })).toBeTruthy();
  });

  it('supports Alt+1..4 chips, -5/+5 with min 5m clamp, and discard action', () => {
    const onChangeMinutes = vi.fn();
    const onDiscard = vi.fn();

    render(
      <TimetableRecordingPopover
        popover={makePopover({ selectedMinutes: 5 })}
        labels={LABELS}
        onChangeComments={() => {}}
        onChangeMinutes={onChangeMinutes}
        onSubmit={() => {}}
        onSecondaryAction={() => {}}
        onDiscard={onDiscard}
        onClose={() => {}}
      />,
    );

    const dialog = screen.getByRole('dialog');
    fireEvent.keyDown(dialog, { key: '1', altKey: true });
    fireEvent.keyDown(dialog, { key: '2', altKey: true });
    fireEvent.keyDown(dialog, { key: '3', altKey: true });
    fireEvent.keyDown(dialog, { key: '4', altKey: true });
    expect(onChangeMinutes.mock.calls).toEqual([[5], [10], [15], [30]]);

    fireEvent.click(screen.getByRole('button', { name: '-5' }));
    fireEvent.click(screen.getByRole('button', { name: '+5' }));
    expect(onChangeMinutes.mock.calls.slice(4)).toEqual([[5], [10]]);

    fireEvent.click(screen.getByRole('button', { name: '計測を破棄' }));
    expect(onDiscard).toHaveBeenCalledTimes(1);
  });

  it('ignores IME composing Enter, submits on non-composing Enter, and closes on Esc or close button', () => {
    const onSubmit = vi.fn();
    const onClose = vi.fn();

    render(
      <TimetableRecordingPopover
        popover={makePopover({ comments: '確認作業' })}
        labels={LABELS}
        onChangeComments={() => {}}
        onChangeMinutes={() => {}}
        onSubmit={onSubmit}
        onSecondaryAction={() => {}}
        onDiscard={() => {}}
        onClose={onClose}
      />,
    );

    const input = screen.getByLabelText('メモ（任意）');
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
    expect(onSubmit).not.toHaveBeenCalled();

    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSubmit).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(input, { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: '閉じる' }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('retains error message with retry label and disables controls while submitting', () => {
    const onSubmit = vi.fn();
    const view = render(
      <TimetableRecordingPopover
        popover={makePopover({ comments: '保持メモ', error: 'HTTP 422' })}
        labels={LABELS}
        onChangeComments={() => {}}
        onChangeMinutes={() => {}}
        onSubmit={onSubmit}
        onSecondaryAction={() => {}}
        onDiscard={() => {}}
        onClose={() => {}}
      />,
    );

    expect(screen.getByRole('alert').textContent).toContain('HTTP 422');
    expect((screen.getByLabelText('メモ（任意）') as HTMLInputElement).value).toBe('保持メモ');
    fireEvent.click(screen.getByRole('button', { name: '再試行' }));
    expect(onSubmit).toHaveBeenCalledTimes(1);

    view.rerender(
      <TimetableRecordingPopover
        popover={makePopover({ comments: '保持メモ', submitting: true })}
        labels={LABELS}
        onChangeComments={() => {}}
        onChangeMinutes={() => {}}
        onSubmit={onSubmit}
        onSecondaryAction={() => {}}
        onDiscard={() => {}}
        onClose={() => {}}
      />,
    );

    expect((screen.getByRole('button', { name: '記録して #13 に戻る' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: '記録だけして停止' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: '計測を破棄' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows Open settings button only when openSettingsOnError is true', () => {
    const onOpenSettings = vi.fn();
    const view = render(
      <TimetableRecordingPopover
        popover={makePopover({ comments: '保持メモ', selectedMinutes: 15, error: '既定の作業分類がありません' })}
        labels={LABELS}
        onChangeComments={() => {}}
        onChangeMinutes={() => {}}
        onSubmit={() => {}}
        onSecondaryAction={() => {}}
        onDiscard={() => {}}
        onClose={() => {}}
        onOpenSettings={onOpenSettings}
      />,
    );

    expect(screen.queryByRole('button', { name: '設定を開く' })).toBeNull();

    view.rerender(
      <TimetableRecordingPopover
        popover={makePopover({
          comments: '保持メモ',
          selectedMinutes: 15,
          error: '既定の作業分類がありません',
          openSettingsOnError: true,
        })}
        labels={LABELS}
        onChangeComments={() => {}}
        onChangeMinutes={() => {}}
        onSubmit={() => {}}
        onSecondaryAction={() => {}}
        onDiscard={() => {}}
        onClose={() => {}}
        onOpenSettings={onOpenSettings}
      />,
    );

    expect((screen.getByLabelText('メモ（任意）') as HTMLInputElement).value).toBe('保持メモ');
    fireEvent.click(screen.getByRole('button', { name: '設定を開く' }));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it('shows Record & stop without secondary button for light_interruption_stop or missing returnIssueId', () => {
    const view = render(
      <TimetableRecordingPopover
        popover={makePopover({ mode: 'light_interruption_stop', returnIssueId: 13 })}
        labels={LABELS}
        onChangeComments={() => {}}
        onChangeMinutes={() => {}}
        onSubmit={() => {}}
        onSecondaryAction={() => {}}
        onDiscard={() => {}}
        onClose={() => {}}
      />,
    );

    expect(screen.getByRole('button', { name: '記録して停止' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '記録して #13 に戻る' })).toBeNull();
    expect(screen.queryByRole('button', { name: '記録だけして停止' })).toBeNull();

    view.rerender(
      <TimetableRecordingPopover
        popover={makePopover({ mode: 'light_interruption_stop', returnIssueId: null })}
        labels={LABELS}
        onChangeComments={() => {}}
        onChangeMinutes={() => {}}
        onSubmit={() => {}}
        onSecondaryAction={() => {}}
        onDiscard={() => {}}
        onClose={() => {}}
      />,
    );
    expect(screen.getByRole('button', { name: '記録して停止' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '記録だけして停止' })).toBeNull();

    view.rerender(
      <TimetableRecordingPopover
        popover={makePopover({ mode: 'light_interruption_return', returnIssueId: null })}
        labels={LABELS}
        onChangeComments={() => {}}
        onChangeMinutes={() => {}}
        onSubmit={() => {}}
        onSecondaryAction={() => {}}
        onDiscard={() => {}}
        onClose={() => {}}
      />,
    );
    expect(screen.getByRole('button', { name: '記録して停止' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '記録だけして停止' })).toBeNull();

    view.rerender(
      <TimetableRecordingPopover
        popover={makePopover({ mode: 'light_interruption_stop', returnIssueId: 13, error: 'HTTP 500' })}
        labels={LABELS}
        onChangeComments={() => {}}
        onChangeMinutes={() => {}}
        onSubmit={() => {}}
        onSecondaryAction={() => {}}
        onDiscard={() => {}}
        onClose={() => {}}
      />,
    );
    expect(screen.getByRole('button', { name: '再試行' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '記録だけして停止' })).toBeNull();
  });
});
