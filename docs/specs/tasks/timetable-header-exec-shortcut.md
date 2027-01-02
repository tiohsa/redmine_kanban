# SPEC: ヘッダー実行開始／停止ボタン & ショートカット（PR 5）

## 1. Goal
- タイムライン実行画面のヘッダーに、停止中は「次の未実行を開始」、計測中は「現在の測定を停止」するトグルボタンとキーボードショートカット（`Alt+S`）を追加し、ワンクリック／1キーで計測フローを開始・停止できるようにする。

## 2. Non-goals / Out-of-scope
- 既存のフローティングタイマーバー（`data-testid="timetable-timer-bar"`）の削除や仕様変更。
- バックエンド API・Redmine DB スキーマ・マイグレーション・カンバンボード（`frontend/src/ui/board/`）・`WorkTimer` の変更。

## 3. Acceptance Criteria
- [ ] **Happy Path (次の未実行スロットの判定):** Given 当日（`state.date`）のスロット群と `dailyLogs` および `closedIssueIds` があるとき、when `findNextUnexecutedSlot` を呼び出すと、then 完了済み・`recordedSeconds > 0`・`unrecordedSeconds > 0` および他日付スロットを除外したうえで、`startMinutes` 昇順 → `issueId` 昇順 → `slotKey` 昇順で先頭の `{ slotKey, slot }` を返す（候補なしは `null`）。
- [ ] **Happy Path (ヘッダー開始／停止ボタン):** Given `onStartFocus` が提供された実行画面で停止中のとき、then `data-testid="timetable-header-exec-toggle-btn"` が `Start next`（日本語 `次の未実行を開始`、`title="... (Alt+S)"`）として表示され、クリックで `findNextUnexecutedSlot` のスロットを開始する（非プライマリスロットは `slotId` 付きで呼び出す；候補なし時は `disabled`）。計測中（`focus` / `light_interruption` / `heavy_interruption`）は `Stop current`（日本語 `現在の測定を停止`、`is-active`）に切り替わり、クリックで `onStopTimer` を呼び出す。
- [ ] **Happy Path / Boundary (`Alt+S` ショートカットとガード):** Given 実行画面で `Alt+S` を押したとき、then 停止中は次の未実行スロットを開始し、計測中は現在の測定を停止する。ただし IME 変換中（`isComposing` / `keyCode === 229`）、`input` / `textarea` / `select` / `contentEditable` フォーカス中、ロールオーバーモーダル表示中、記録ポップオーバー表示中、重い割り込みインライン入力中、または `[role="dialog"][aria-modal="true"]` 表示中は無視する。
- [ ] **Backward Compatibility & Canonical Spec Sync:** Given 全検証ゲート（`bash script/ci/frontend-static.sh all`）を実行したとき、then 全テストが回帰なく通過し、仕様が `docs/specs/timetable-and-focus-timer.md` に同期されている。

## 4. Public Interface / Data Contract
- **`frontend/src/model/timetable/timer.ts`:**
  - `findNextUnexecutedSlot(state, closedIssueIds?): { slotKey: string; slot: TimetableSlot } | null`
- **`frontend/src/ui/timetable/TimetableExecutionView.tsx`:**
  - `.rk-timetable-exec-header-right` 内に `data-testid="timetable-header-exec-toggle-btn"` と `window` `keydown` (`Alt+S`) ハンドラを追加。
- **ローカライズ（`config/locales/en.yml`, `config/locales/ja.yml`, `lib/redmine_kanban/board_labels.rb`）:**
  - `timetable_exec_start_next`: `"Start next"` / `"次の未実行を開始"`
  - `timetable_exec_stop_current`: `"Stop current"` / `"現在の測定を停止"`

## 5. Constraints
- **Security:** None（すべてクライアント側 UI と純粋ドメインモデルのみ。Redmine 権限・API 契約を変更しない）。
- **Performance:** `findNextUnexecutedSlot` は当日スロットに対するメモリ内走査のみとし、追加 API リクエストは 0 件とする。
