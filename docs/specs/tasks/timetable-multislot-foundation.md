# SPEC: 同一チケット複数スロット対応（モデル・永続化基盤 / PR 3）

## 1. Goal
- `TimetableDailyState`（`slots` / `slotsByDate`、`version: 1` 維持）において、同一 `issueId` のスロットを同日内および他日跨ぎで複数保持・操作できるようにする。
- 既存の `issueId` キー形式の `localStorage` データおよび単一スロット API（`placeOrMoveSlot*`, `resizeSlot*`, `removeSlot*`）との 100% 後方互換を維持したまま、PR 4（Canvas・D&D・タイマー UI 統合）が利用する純粋ドメイン API とフック API を提供する。

## 2. Non-goals / Out-of-scope
- Canvas 描画・ヒットテスト・Pointer D&D ステートマシン・`TimetableExecutionView` の複数スロット操作 UI（PR 4 で実装）。
- タイムラインヘッダーの実行開始・停止ボタンおよびショートカット（PR 5 で実装）。
- バックエンド API・Redmine DB スキーマ・マイグレーション・カンバンボード（`frontend/src/ui/board/`）・`WorkTimer` の変更。

## 3. Acceptance Criteria
- [ ] **Happy Path (同日内・他日跨ぎの複数スロット追加):** Given `addSlotOnDate` を同一 `issueId` に対して複数回呼び出したとき、then 1 件目はキー `String(issueId)`（`id` 省略）、2 件目以降は全日付を通じて一意な `${issueId}#2`, `${issueId}#3`...（`id` 付与）で保持され、既存スロットは上書きされない。
- [ ] **Happy Path (スロット ID 単位の移動・リサイズ・削除):** Given 同一 `issueId` に複数のスロットがあるとき、when `moveSlotByIdOnDate` / `resizeSlotByIdOnDate` / `removeSlotByIdOnDate` を実行すると、then 指定 `(date, slotId)` のスロットのみが更新・移動・削除され、兄弟スロットは影響を受けない。存在しない `slotId` に対しては同一参照を返す。
- [ ] **Happy Path (複数スロットの永続化往復と削除同期):** Given 同日内・他日跨ぎの複数スロットを持つ `TimetableDailyState` があるとき、when `writeTimetableDailyState` / `readTimetableDailyState` および `parseTimetableDailyState` を通すと、then 兄弟スロットは統合されずに往復復元され、同一 `slotKey` のみ重複排除される。また `removeDeletedIssues` は削除対象 `issueId` の全兄弟スロットを全日付から削除する。
- [ ] **Happy Path (ロールオーバー・割り込みシフト・タイマーの複数スロット互換):** Given 同一 `issueId` の兄弟スロットがあるとき、then `rolloverYesterdayOpenSlotsToToday` は今日の既存スロットを上書きせずに移動し、`placeHeavyInterruptSlot` は各兄弟スロットを個別キーでシフトしつつ他日のスロットを削除しない。`canStartFocusTimer` / `startFocusTimer` / `extendActiveSlot` / `isActiveSlotOverdue` は任意の `slotId` を対象に動作し、`extendActiveSlot` は `slotsByDate` が存在する場合に `slotsByDate[state.date]` も同期更新する。
- [ ] **Error / Boundary Case (レガシー・不正キー後方互換):** Given `id` なし・`issueId` キーのレガシーデータ、または `id` なしで `${issueId}#<digits>` 形式ではない不正キー（例: `"ok"`）を含む JSON を読み込んだとき、then 従来どおり `String(issueId)` キーへ正規化されて安全に復元される。
- [ ] **Backward Compatibility & Canonical Spec Sync:** Given タイムテーブル検証スイートおよび静的検証（`bash script/ci/frontend-static.sh all`）を実行したとき、then 全テストが回帰なく通過し、複数スロット基盤のデータ契約が `docs/specs/timetable-and-focus-timer.md` に同期されている。

## 4. Public Interface / Data Contract
- **`frontend/src/model/timetable/types.ts`:**
  - `TimetableSlot` に任意フィールド `id?: string` を追加（`slotKey === String(issueId)` のときは省略）。
  - `TimetableTimerState` に任意フィールド `slotId?: string | null` を追加（未指定時は省略）。
- **`frontend/src/model/timetable/domain.ts`:**
  - `getSlotKey`, `generateNextSlotId`, `addSlotOnDate`, `moveSlotByIdOnDate`, `resizeSlotByIdOnDate`, `removeSlotByIdOnDate` を追加。
  - `normalizeSlotsByDateMap` は `slotKey` 単位で重複排除、`parseSlots` は明示 `id` または `${issueId}#<digits>` キーのみを複数スロットとして保持。
- **`frontend/src/model/timetable/timer.ts` & `layout.ts`:**
  - `canStartFocusTimer` / `startFocusTimer` / `extendActiveSlot` / `isActiveSlotOverdue` を `slotId` 対応に拡張。
  - `computeTimelineSlotLayout` のタイブレークに `slotKey` を追加。
- **`frontend/src/application/timetable/useTimetableDailyState.ts`:**
  - `addSlotOnDate`, `moveSlotByIdOnDate`, `resizeSlotByIdOnDate`, `removeSlotByIdOnDate` を公開。

## 5. Constraints
- **Security:** None（すべてクライアント側 `localStorage` と純粋ドメインモデルのみ。Redmine 権限・API 契約を変更しない）。
- **Performance:** 純粋ドメインモデルは React・DOM・HTTP・Storage に依存せず、追加 API リクエストは 0 件とする。
