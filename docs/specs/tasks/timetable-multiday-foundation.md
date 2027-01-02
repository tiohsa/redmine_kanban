# SPEC: タイムライン複数日データ基盤 & MAX 日数設定（1〜5日）

## 1. Goal
- 「今日の実行」タイムラインの最大表示日数（1〜5日）を `TimetableSettingsModal` から設定・永続化できるようにし、1〜5日それぞれの列構成（1日=`今日`、2日=`昨日|今日`、3日=`昨日|今日|+1日`、4日=`昨日|今日|+1日|+2日`、5日=`昨日|今日|+1日|+2日|+3日`）を算出する純粋ドメインモデルを提供する。
- `rk_timetable_daily:*`（`version: 1`）を既存単日データと後方互換を保ったまま日付単位のスロット保持へ拡張し、日付跨ぎ時に昨日の未完了スロットおよび今日以降の予定スロットを保持・一昨日以前を整理できるようにする。

## 2. Non-goals / Out-of-scope
- ヘッダーの日数切替ボタン UI、複数日タイムラインの Canvas 描画・日跨ぎ D&D 操作（PR 2 で実装）。
- 昨日列の薄色保護表示、昨日列上部の「今日へ移動」ボタン、昨日スロットの保護ルール適用およびドラッグ移動 UI（PR 3 で実装）。
- バックエンド API・Redmine DB スキーマ・マイグレーションの追加や変更（すべてフロントエンド `localStorage` 完結）。
- カンバンボード（`frontend/src/ui/board/`）、`WorkTimer`、API v3 スナップショット契約の変更。
- 複数日タイムラインのサーバー側同期（クロスデバイス同期）。

## 3. Acceptance Criteria
- [ ] **Happy Path (MAX 日数設定の保存・復元):** Given `TimetableSettingsModal` の「タイムライン」セクションを開いているとき、when 最大表示日数（1〜5日）を選択して保存し画面を再読み込みすると、then `rk_timetable_settings:*`（`version: 1`）に `maxTimelineDays`（`1 | 2 | 3 | 4 | 5`）が永続化され、再読み込み後も選択値が維持される。
- [ ] **Error / Boundary Case (MAX 日数の未設定・不正値フォールバック):** Given `rk_timetable_settings:*` に `maxTimelineDays` が未設定、または 1〜5 以外の不正値（`0`・`6`・小数・文字列・破損 JSON）が含まれるとき、when 設定を読み込むと、then 例外を投げず既定値の `5`（5日）にフォールバックし、他の有効な設定項目は保持される。
- [ ] **Happy Path (表示日数ごとの列構成算出):** Given 基準日 `today`（`YYYY-MM-DD`）と希望表示日数および `maxTimelineDays`（1〜5）が与えられたとき、when 表示対象の日付列を算出すると、then 表示日数は `1..maxTimelineDays` にクランプされ、1日=`[今日]`、2日=`[昨日, 今日]`、3日=`[昨日, 今日, +1日]`、4日=`[昨日, 今日, +1日, +2日]`、5日=`[昨日, 今日, +1日, +2日, +3日]` に対応する ISO 日付配列と役割（`yesterday` / `today` / `future`）が決定論的に返る。
- [ ] **Happy Path (複数日スロットの配置・日跨ぎ移動・リサイズ・削除):** Given 純粋ドメインモデルで対象日を指定してスロットを配置・移動（同日内および日跨ぎ）・リサイズ・削除したとき、then 既存の `snapMinutes`・最小 15 分・`timelineStartMinutes..timelineEndMinutes` クランプ規則が適用され、全日程を通じて 1 課題 1 スロットが維持され（別日へ配置・移動時は移動元日から除去されて移動先日へ配置）、他日の他課題スロット・`dailyLogs`・`timer` は意図せず変更されない。
- [ ] **Happy Path (日付跨ぎ時のスロット保持と過去日整理):** Given `date` が昨日以前の `TimetableDailyState` に「一昨日以前」「昨日（完了済み・未完了）」「今日」「+1日〜+3日」のスロットが存在するとき、when `today` へ日付遷移（ロールオーバーリセット）を実行すると、then `dailyLogs`・`timer`・`extraIssueIds` は初期化されつつ、`昨日` の未完了スロット（完了済み課題 ID を除外）と `今日` 以降の予定スロットは維持され、一昨日以前のスロットは破棄される。
- [ ] **Error / Boundary Case (単日データ後方互換 & マルチタブ古い更新の拒否):** Given `slotsByDate` を持たない既存の `rk_timetable_daily:*`（`version: 1`、`slots` のみ）または `incomingUpdatedAt < currentUpdatedAt` の古いストレージデータを受け取ったとき、when 読み込み・同期すると、then 既存 `slots` は `state.date` のスロットとして欠損なく復元され、古い `updatedAt` の更新は拒否される。
- [ ] **Backward Compatibility & Canonical Spec Sync:** Given 既存のタイムテーブル単体テストおよび静的検証（`frontend/src/model/timetable/domain.test.ts`、`frontend/src/ui/timetable/TimetableSettingsModal.test.tsx`、`bash script/ci/frontend-static.sh all`）を実行したとき、then 既存の単日タイムテーブル挙動を含め全テストが通過し、変更された設定・データ契約が `docs/specs/timetable-and-focus-timer.md` に同一 PR で反映されている。

## 4. Public Interface / Data Contract
- **`localStorage` 設定契約（`rk_timetable_settings:<projectScope>:user:<userId>`、`version: 1` 維持）:**
  - 任意フィールド `maxTimelineDays?: 1 | 2 | 3 | 4 | 5` を追加（未設定または不正値時は `5` にフォールバック）。
- **`localStorage` 日次状態契約（`rk_timetable_daily:<projectScope>:user:<userId>`、`version: 1` 維持）:**
  - 既存の `slots: Record<string, TimetableSlot>` は `date`（当日）のスロットとして維持し、後方互換な任意フィールド `slotsByDate?: Record<string, Record<string, TimetableSlot>>`（キーは ISO 日付 `YYYY-MM-DD`）を追加する。
  - 全日程を通じて 1 課題 1 スロット（別日へ配置・移動すると旧日のスロットは移動先に置き換わる）。
  - 読み込み時、`slotsByDate` が未設定の既存データは `slots` を `[state.date]` として透過的に扱い、書き込み時は `slots` と `slotsByDate[state.date]` の整合性を保つ。
- **設定 UI（`TimetableSettingsModal`）:**
  - 「タイムライン」グループに MAX 表示日数セレクト（1日〜5日）を追加し、日英ラベル（`config/locales/*.yml`・`lib/redmine_kanban/board_labels.rb`）を提供する。

## 5. Constraints
- **Security:** None（すべてクライアント側 `localStorage` の設定・表示状態であり、Redmine 権限・認証・API 契約を変更しない）。
- **Performance:** 純粋ドメインモデル（`frontend/src/model/timetable/`）は React・DOM・HTTP・Storage への依存を持たないこと。日付跨ぎ時に一昨日以前のスロットを破棄することで `localStorage` 肥大化を防止し、追加 API リクエストは 0 件とする。
