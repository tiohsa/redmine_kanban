# SPEC: 昨日からの未完了ロールオーバー（保護表示・上部ボタン・ドラッグ移動）

## 1. Goal
- 「今日の実行」タイムラインにおいて、昨日（`today - 1日`）に残った未完了タスクを薄色表示かつ保護状態（新規ドロップ・リサイズ・タイマー開始・一括解除の対象外）として安全に保持する。
- 昨日の未完了タスクを、上部のボタンによる「今日」への一括移動（元の時刻維持・重複許容）または個別ドラッグによる「今日以降」の任意時刻への移動で引き継げるようにする。

## 2. Non-goals / Out-of-scope
- 一昨日以前（`today - 2日` 以前）の未完了タスクの保持や復元（PR 1 の整理ルールに従い破棄）。
- 昨日の未完了タスクを「今日の空き枠へ自動詰め」するスケジューリング機能（元の時刻のまま移動し重複は許容）。
- 昨日列のタスクに対するフォーカスタイマー開始・リサイズ・直接の新規配置。
- バックエンド API・Redmine DB スキーマ・カンバンボード（`frontend/src/ui/board/`）の変更。

## 3. Acceptance Criteria
- [ ] **Happy Path (昨日の未完了タスクの薄色保護表示):** Given `昨日`（`today - 1日`）に未完了スロットが存在する状態で 2〜5日表示を描画したとき、then 昨日列の未完了スロットは通常スロットと視覚的に区別できる薄色（保護スタイル）で描画され、タイマー開始ボタン（`[▶]`）および下端リサイズハンドルは表示されずヒットもしない。
- [ ] **Happy Path (上部ボタンによる今日への一括移動):** Given `昨日` に 1 件以上の未完了スロットが存在するとき、when ヘッダー上部のロールオーバー一括移動ボタン（例: `[昨日の未完了を今日へ移動 (N)]`）をクリックすると、then 昨日の未完了スロット（完了済み課題は除外）がすべて元の開始時刻・期間のまま `今日` へ移動し（既存の今日スロットとの重複は許容）、昨日列から除去されてボタンが非表示になる。上部ボタンは昨日の未完了スロットが 1 件以上あるときにヘッダーへ表示し（1日表示時も含む）、0 件のときは非表示とする。
- [ ] **Happy Path (ドラッグによる昨日から今日以降への移動):** Given 2〜5日表示で `昨日` 列の未完了スロットをドラッグし、`今日` または `+1日`〜`+3日` の任意時刻へドロップしたとき、then 対象スロットは `昨日` から除去されてドロップ先日付のスナップ時刻へ移動し、通常の操作可能なスロットになる。
- [ ] **Error / Boundary Case (昨日列の保護：ドロップ禁止・リサイズ禁止・一括解除対象外):** Given 左ペインのカードまたは配置済みスロットを `昨日` 列へドラッグしたとき、then ドロッププレビューもドロップ時刻バッジも表示されず離しても配置・移動されない。また `[未完了枠を一括解除]` を実行しても `昨日` 列のスロットは削除されない。
- [ ] **Error / Boundary Case (キャンセル & `TimetableRolloverModal` 共存):** Given `昨日` 列のスロットをドラッグ中に `昨日` 列へ戻す、または `Escape` / `pointercancel` / `lostpointercapture` が発生したとき、then 昨日列のスロットは変更されない。また前日の未記録時間や稼働中タイマーにより `TimetableRolloverModal` が表示された後、`[破棄して今日を開始]` または `[実績を記録して今日を開始]` を完了したとき、未記録ログ・タイマーのみが初期化され昨日の未完了スロットは保護されたまま残る。
- [ ] **Backward Compatibility & Canonical Spec Sync:** Given 既存のタイムテーブル検証スイート（`frontend/src/ui/timetable/timetableDragInteraction.test.ts`、`frontend/src/ui/timetable/TimetableCanvasBoard.test.tsx`、`frontend/src/ui/timetable/TimetableExecutionView.test.tsx`、`frontend/src/ui/timetable/TimetableRolloverAndSync.test.tsx`、`bash script/ci/frontend-static.sh all`）を実行したとき、then 既存の単日・複数日操作およびロールオーバーモーダル動作が回帰なく全通過し、昨日の未完了ロールオーバー仕様が `docs/specs/timetable-and-focus-timer.md` に同一 PR で同期されている。

## 4. Public Interface / Data Contract
- **Pure Domain Model（`frontend/src/model/timetable/domain.ts`）:**
  - `rolloverYesterdayOpenSlotsToToday(state, today, closedIssueIds, now)`: `today - 1日` にある未完了スロット（`!closedIssueIds.has(issueId)`）を元の `startMinutes` / `durationMinutes` のまま `today` へ一括移動し、`yesterday` から除去した新しい `TimetableDailyState` を返す（対象が 0 件なら同一参照を返す）。
- **Application Hook（`useTimetableDailyState`）:**
  - `rolloverYesterdayToToday(closedIssueIds)` を公開する。
- **UI & ローカライズ（`config/locales/en.yml`・`config/locales/ja.yml`・`lib/redmine_kanban/board_labels.rb`）:**
  - 上部一括移動ボタンのラベルキー（`timetable_rollover_move_to_today`: `"Move yesterday's open (%{count}) to today"` / `"昨日の未完了を今日へ移動 (%{count})"`）を追加する。

## 5. Constraints
- **Security:** None（すべてクライアント側 `localStorage` と Canvas UI のみ。Redmine 権限・API 契約を変更しない）。
- **Performance:** 昨日列のドロップ拒否判定と実際のドロップ確定判定は同一の D&D 適格判定（`timetableDragInteraction.ts`）を共有し、追加 API リクエストは 0 件とする。
