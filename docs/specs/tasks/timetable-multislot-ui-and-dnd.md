# SPEC: 同一チケット複数スロット対応（Canvas・D&D・タイマー UI 統合 / PR 4）

## 1. Goal
- PR 3 で追加した複数スロット基盤を Canvas 描画・ヒットテスト・Pointer D&D ステートマシン・アクセシビリティミラー・フォーカスタイマー・`TimetableExecutionView` / `App` へ統合し、同一チケットを同日内・他日跨ぎで複数配置して個別に操作・計測できるようにする。

## 2. Non-goals / Out-of-scope
- タイムラインヘッダーの実行開始・停止ボタンおよびショートカット（PR 5 で実装）。
- バックエンド API・Redmine DB スキーマ・マイグレーション・カンバンボード（`frontend/src/ui/board/`）・`WorkTimer` の変更。

## 3. Acceptance Criteria
- [ ] **Happy Path (左ペインからの追加配置):** Given すでにタイムライン上に配置されている左ペインのカードがあるとき、when 任意の日列へドラッグ＆ドロップすると、then `onAddSlotOnDate` がデフォルト期間で新規スロットを追加し、既存スロットは維持される。
- [ ] **Happy Path (スロット ID 単位の Canvas 描画・ミラー・操作):** Given 同一 `issueId` の複数スロット（例: `'10'` と `'10#2'`）があるとき、then Canvas 上・アクセシビリティミラー上で別々の `slotId` として描画され（重複 React key なし、2件目以降は `timetable-slot-10#2` / `timetable-resize-10#2`）、ドラッグ移動・リサイズ・削除・`[▶]` 開始は対象 `slotId` のみに作用し兄弟スロットに影響しない。
- [ ] **Happy Path (D&D ステートマシンの `slotId` / `source` / `sourceDate` 伝播):** Given スロットを移動・左ペイン削除・リサイズするとき、then `TimetablePointerAction` に `source`, `sourceDate`, `slotId` が伝播する。
- [ ] **Happy Path (特定スロットに対するフォーカスタイマー・超過判定・延長):** Given 同一 `issueId` の兄弟スロット（例: 15分の `'10'` と 45分の `'10#2'`）があるとき、when `'10#2'` の `[▶]` で開始すると、then `timer.slotId = '10#2'` が保存され、超過判定・アクティブ表示・`[+15分延長]` は `'10#2'` のみを対象とする。
- [ ] **Backward Compatibility & Canonical Spec Sync:** Given 既存の単一スロット呼び出し（`onPlaceOrMoveSlot*` / `onResizeSlot*` / `onRemoveSlot*` / 1引数 `onStartFocus(issueId)`）および全検証ゲート（`bash script/ci/frontend-static.sh all`）を実行したとき、then 全テストが回帰なく通過し、仕様が `docs/specs/timetable-and-focus-timer.md` に同期されている。

## 4. Public Interface / Data Contract
- **`timetableCanvasLayout.ts`:** `TimetableSlotHitRect` およびスロット系 `TimetableHitTarget` に `slotId?: string` を追加。
- **`timetableDragInteraction.ts`:** `TimetablePointerState`, `startTimetableCardPress`, `startTimetableResize`, `TimetablePointerAction`（`place_or_move`, `remove_slot`, `resize`）に `slotId?: string`（および `place_or_move` に `source` / `sourceDate`）を追加。
- **`TimetableCanvasBoard.tsx` / `TimetableExecutionView.tsx`:** `onAddSlotOnDate`, `onMoveSlotByIdOnDate`, `onResizeSlotByIdOnDate`, `onRemoveSlotByIdOnDate` を任意 prop として追加、`onStartFocus` を `(issueId: number, slotId?: string) => void` へ拡張（プライマリスロットは既存互換のため1引数呼び出しを維持）。
- **`useTimetableFocusTimer.ts`:** `startFocus(issueId, slotId?)` とスロット ID 優先の超過通知探索に対応。
- **`App.tsx`:** `timetableDaily` の 4 つの複数スロットコールバックを `TimetableExecutionView` へ接続。

## 5. Constraints
- **Security:** None（すべてクライアント側 UI と `localStorage` のみ。Redmine 権限・API 契約を変更しない）。
- **Performance:** 単一 `<canvas>` 描画・独立ポインタ D&D ステートマシンを維持し、追加 API リクエストは 0 件とする。
