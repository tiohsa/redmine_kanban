# SPEC: 「昨日」ではなく「最後に設定した日」の表示・ロールオーバー（PR 2）

## 1. Goal
- 複数日タイムラインの過去列（1列目）とロールオーバー一括移動・保持・クローズ整理の対象を、固定の「昨日（`today - 1日`）」から「未完了スロットが 1 件以上残っている最新の過去日（最後に設定した日）」へ拡張する。
- 過去日スロットが 0 件の場合は、PR 1 で設定した `visibleWeekdays` に基づく「直前の表示曜日」を過去列として表示し、土日・連休を跨いでも自然な過去列と引き継ぎ動線を維持する。

## 2. Non-goals / Out-of-scope
- 同一チケットを同日内および他日に複数スロット配置できるデータモデル・`localStorage` 契約・Canvas/D&D/タイマー対応（PR 3・PR 4 で実装）。
- タイムラインヘッダーへの実行開始・停止ボタンおよびキーボードショートカットの追加（PR 5 で実装）。
- `TimelineDayRole` の `'yesterday'` 値の変更や `data-testid="timetable-rollover-yesterday-btn"` のリネーム（既存の保護判定・回帰テストとの互換性を維持）。
- バックエンド API・Redmine DB スキーマ・マイグレーション・カンバンボード（`frontend/src/ui/board/`）・`WorkTimer` の変更。

## 3. Acceptance Criteria
- [ ] **Happy Path (最後に設定した過去日の解決と列表示):** Given `today` より前の過去日に未完了スロットが存在する（例: `today = 2026-05-11` で `2026-05-06` と `2026-05-08` に未完了スロット、または `2026-05-07` にのみ未完了スロットがある）とき、when 2〜5日タイムライン列を算出・描画すると、then 過去列には未完了スロットを持つ最新の過去日（例: `2026-05-08` または `2026-05-07`）と実カレンダー日差の `offsetDays` が割り当てられ、`offsetDays < -1` のときはヘッダーに `Last day MM/DD`（日本語 `前回 MM/DD`）が表示される（`offsetDays === -1` は従来どおり `Yesterday MM/DD` / `昨日 MM/DD`）。
- [ ] **Happy Path (過去スロット 0 件時の直前表示曜日フォールバック):** Given `today` より前の過去日に未完了スロットが 1 件も存在しない（すべて完了済みを含む）とき、when 2〜5日タイムライン列を算出・描画すると、then `visibleWeekdays` に含まれる直前の過去日（例: 月曜 `2026-05-11`・月〜金設定なら金曜 `2026-05-08`）が過去列として表示され、ロールオーバー一括移動ボタンは非表示になる。
- [ ] **Happy Path (週末・連休跨ぎのロールオーバー一括移動):** Given `2026-05-07` など昨日以外の過去日に未完了スロットが 1 件以上残っているとき、when 実行画面を表示すると、then ヘッダーの一括移動ボタンに `Move 05/07's open (N) to today`（日本語 `05/07の未完了を今日へ移動 (N)`）が表示され、クリックで未完了スロットが元の時刻・期間のまま `today` へ移動し、過去日から除去される（`offsetDays === -1` のときは従来文言を維持）。
- [ ] **Happy Path (日次ロールオーバー時の最新過去日保持と過去クローズ整理):** Given `resetStateForToday` が週末・連休を跨いで実行されたとき、then `date < today` のうち未完了スロットが 1 件以上ある最新の過去日 1 日分のみを保持し、それより古い過去日と完了済みスロットを破棄し、`today` 以降の予定を保持する。また `pruneClosedYesterdaySlots` は `date < today` の全過去日バケットから完了済みスロットを除去し、空になったバケットを削除する。
- [ ] **Error / Boundary Case (保護ルール維持と不正日付):** Given 非昨日の過去日列（`role: 'yesterday'`, `offsetDays < -1`）が表示されているとき、then 既存の保護ルール（薄色表示、`[▶]`・リサイズハンドル非表示、新規ドロップ拒否、一括解除対象外、今日以降へのドラッグ移動可）がそのまま適用される。また `diffIsoDates` は不正日付に対して `null` を返し、`resolvePreviousVisibleDate` は不正日付で `shiftIsoDate(today, -1)` に安全フォールバックする。
- [ ] **Backward Compatibility & Canonical Spec Sync:** Given 既存のタイムテーブル検証スイート（`domain.test.ts`, `rollover.test.ts`, `TimetableCanvasBoard.test.tsx`, `TimetableExecutionView.test.tsx`, `useTimetableDailyState.test.tsx`, `bash script/ci/frontend-static.sh all`）を実行したとき、then 全テストが回帰なく通過し、仕様が `docs/specs/timetable-and-focus-timer.md` に同期されている。

## 4. Public Interface / Data Contract
- **純粋ドメインモデル（`frontend/src/model/timetable/domain.ts`）:**
  - `diffIsoDates(fromIso, toIso): number | null`（UTC カレンダー日差）
  - `resolveLastScheduledPastDate(state, today, closedIssueIds?): string | null`
  - `resolvePreviousVisibleDate(today, visibleWeekdays?): string`
  - `buildTimelineDayColumns(today, requestedDays, maxTimelineDays?, visibleWeekdays?, pastDateOverride?)`
  - `getYesterdayOpenSlots` / `rolloverYesterdayOpenSlotsToToday` は `resolveLastScheduledPastDate` を対象日付として使用する。
- **ロールオーバーモデル（`frontend/src/model/timetable/rollover.ts`）:**
  - `resetStateForToday` は最新の未完了スロットあり過去日 1 日分を保持、`pruneClosedYesterdaySlots` は全過去日バケットの完了済みスロットを整理する。
- **ローカライズ（`config/locales/en.yml`, `config/locales/ja.yml`, `lib/redmine_kanban/board_labels.rb`）:**
  - `timetable_day_last_scheduled`: `"Last day"` / `"前回"`
  - `timetable_rollover_move_last_day_to_today`: `"Move %{date}'s open (%{count}) to today"` / `"%{date}の未完了を今日へ移動 (%{count})"`

## 5. Constraints
- **Security:** None（すべてクライアント側 `localStorage` と Canvas UI のみ。Redmine 権限・API 契約を変更しない）。
- **Performance:** 純粋ドメイン・ロールオーバーモデルは React・DOM・HTTP・Storage に依存せず、日付差計算は UTC 基準で DST の影響を受けないこと。追加 API リクエストは 0 件とする。
