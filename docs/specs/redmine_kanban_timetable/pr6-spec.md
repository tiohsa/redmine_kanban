# SPEC: 重い割り込みテンプレート設定＆インライン起票（PR 6）

## 1. Goal
- 設定モーダルに `Phase 2 拡張設定`（重い割り込みテンプレート CRUD：名称・件名プレフィックス・プロジェクト・トラッカー・優先度・ステータス・任意親チケット ID・任意カスタムフィールド既定値）を追加し、`rk_timetable_settings:*` へ永続化する。
- 「今日の実行」ヘッダーに `[＋ 割り込み起票 ▾]` を追加し、テンプレート選択→全選択済み 1 行インライン件名入力→`Enter` のみで既存 `POST .../issues` 経由の起票〜`heavy_interruption` 即時計測開始（タイムライン非自動配置・左ペイン先頭追加・復帰先保持）を完結させる。

## 2. Non-goals / Out-of-scope
- 作業時間登録失敗時のローカル退避キュー＆一括再送 UI（**PR 7**）。
- 固定枠テンプレート（背景帯）の画面編集 UI（**PR 8**）。
- 新規 DB テーブル／マイグレーション、または Redmine 標準 REST API（`/issues.json`）への直接送信。
- 既存 Canvas ボード（`frontend/src/ui/board/`）や既存 `WorkTimer`（iframe 方式）の契約変更。

## 3. Acceptance Criteria
- [ ] **Happy Path（バックエンド `IssueCreator` カスタムフィールド既定値対応）:** Given `manage_redmine_kanban` と対象プロジェクトの `add_issues` 権限を持つユーザー、when 既存 `POST /projects/:project_id/kanban/issues` に有効な `custom_field_values` ハッシュを含めて起票する、then Redmine の `safe_attributes=` を通してカスタムフィールド既定値が反映されたチケットが作成され、必須項目不足・不正値の場合は既存どおり HTTP `422`（`message`, `field_errors`）を返す。
- [ ] **Happy Path（設定モーダル：重い割り込みテンプレート CRUD）:** Given 設定モーダルの `Phase 2 拡張設定` セクション、when `重い割り込みテンプレート` の `[編集]` からテンプレート（名称・件名プレフィックス・プロジェクト・トラッカー・優先度・ステータス・任意親チケット ID・カスタムフィールド既定値）を追加・編集・削除して `[保存]` する、then `rk_timetable_settings:*`（`version: 1` 後方互換、初期値は空配列）へ永続化されリロード後も復元される。未登録時は `[＋ 割り込み起票 ▾]` から設定モーダルを開く誘導を表示する。
- [ ] **Happy Path（`[＋ 割り込み起票 ▾]` インライン起票〜即時計測開始）:** Given テンプレート登録済みの「今日の実行」ビュー、when `[＋ 割り込み起票 ▾]` からテンプレートを選択すると既定件名（`<プレフィックス> MM/DD HH:MM`）が全選択された 1 行入力が開き、`Enter`（非変換時）で起票成功すると、(a) タイムラインへは自動配置せず、(b) 左ペイン先頭へ追加し、(c) 通常稼働中タイマーを停止・`returnIssueId` を退避して `heavy_interruption` モードで即時計測を開始する。
- [ ] **Happy Path（重い割り込みの停止・元タスク復帰・完了記録）:** Given `heavy_interruption` 稼働中（ヘッダーバーにオレンジ系 `🔥 #id` 表示）、when `[停止]` を押下すると API 送信せず `unrecordedSeconds` へ加算し、`[↩ #returnId に戻る]` を押下すると `unrecordedSeconds` 加算後に元タスクの `focus` へ復帰し、`[完了]` を押下すると共通実績記録ポップオーバーで作業時間記録＋完了処理を行える。
- [ ] **Error / Boundary Case（起票失敗時の通常タイマー保護・`Esc`/IME ガード）:** Given 通常タイマー稼働中に重い割り込み起票 API が `422` / `403` / 通信エラーで失敗した場合、when エラーが返却される、then 稼働中の通常タイマーは停止せず Redmine のエラー内容と設定モーダルへの誘導を表示する。またインライン入力中の `Esc` は起票せずキャンセルし、日本語 IME 変換中の `Enter` は誤起票しない。
- [ ] **Error / Boundary Case（既存 `WorkTimer` 排他・`returnIssueId` 上書き防止）:** Given 既存 `WorkTimer` セッション稼働中は重い割り込みからの計測開始を警告ブロックする。また割り込み稼働中に別の重い割り込みを重ねても、元の通常タスク `returnIssueId` を上書きしない。
- [ ] **Architecture & Static Verification:** Given PR 6 の変更、when `bash script/ci/frontend-static.sh all` およびバックエンド構文・テスト検証を実行する、then すべて通過し `assets/` が最新化されている。
- [ ] **Backward Compatibility & Canonical Spec Sync:** Given PR 1〜5 および既存 `IssueCreator`・カンバン・`WorkTimer` の全テストスイート、when PR 6 を適用する、then 既存テストがすべて通過し、`docs/specs/timetable-and-focus-timer.md` および `docs/specs/issue-mutations-and-hierarchy.md` に変更契約が同期されている。

## 4. Public Interface / Data Contract
- **Backend (`POST /projects/:project_id/kanban/issues`):**
  - Optional `custom_field_values: Record<string, string | string[]>`（`Hash` のみ受理し Redmine `safe_attributes=` 経由で検証・適用）。
- **Client Storage (`rk_timetable_settings:<projectScope>:user:<userId>`, `version: 1` 後方互換):**
  - Optional `heavyInterruptTemplates?: HeavyInterruptTemplate[]`（`id`, `name`, `subjectPrefix`, `projectId`, `trackerId`, `priorityId`, `statusId`, `parentIssueId`, `customFieldValues`）。
- **DB Schema:** None。

## 5. Constraints
- **Security:**
  - 起票権限（`manage_redmine_kanban` + `add_issues`）、プロジェクト可視性、親チケット可視性、ワークフロー、およびカスタムフィールド権限はすべてサーバー側 `IssueCreator` / Redmine `safe_attributes=` で強制する。
- **Performance:**
  - テンプレート選択肢（プロジェクト・トラッカー・優先度・ステータス）は既存ボードスナップショット（`data.lists` / `data.columns`）を再利用し、追加のマスタ取得 API を発生させない。
