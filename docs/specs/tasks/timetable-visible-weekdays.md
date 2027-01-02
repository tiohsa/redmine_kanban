# SPEC: タイムライン表示曜日の設定（PR 1）

## 1. Goal
- `TimetableSettingsModal` の「タイムライン」セクションでタイムラインに表示する曜日（1〜7曜日）を設定・永続化できるようにする。
- 複数日タイムラインの未来列（`today` より後の列）が設定された表示曜日のみを対象に日付を算出するようにし、非稼働曜日（例: 土日）をスキップして予定を配置・確認できるようにする。

## 2. Non-goals / Out-of-scope
- 過去列（1列目）を固定の「昨日（`today - 1日`）」から「最後に設定した日」へ変更する処理、および日次ロールオーバー保持対象・ヘッダー一括移動ボタンの変更（PR 2 で実装）。
- 同一チケットを同日内および他日に複数スロット配置できるデータモデル・`localStorage` 契約・Canvas/D&D/タイマー対応（PR 3・PR 4 で実装）。
- タイムラインヘッダーへの実行開始・停止ボタンおよびキーボードショートカットの追加（PR 5 で実装）。
- バックエンド API・Redmine DB スキーマ・マイグレーション・カンバンボード（`frontend/src/ui/board/`）・`WorkTimer` の変更。
- 祝日カレンダー対応やサーバー側での設定同期。

## 3. Acceptance Criteria
- [ ] **Happy Path (表示曜日の設定・保存・復元):** Given `TimetableSettingsModal` の「タイムライン」セクションを開いているとき、when 表示曜日のトグルチップ（1〜7曜日）を変更して保存し画面を再読み込みすると、then `rk_timetable_settings:*`（`version: 1`）に `visibleWeekdays`（`0`〜`6` の重複なし昇順配列、`0=日`..`6=土`）が永続化され、再読み込み後も選択状態が維持される。
- [ ] **Error / Boundary Case (0 曜日選択の防止):** Given `TimetableSettingsModal` で表示曜日が 1 曜日のみ選択されているとき、when その最後の 1 曜日をクリックして解除しようとすると、then 解除は無視されて 1 曜日以上が選択された状態が維持され、0 曜日での保存ができない。
- [ ] **Error / Boundary Case (未設定・不正値・破損データのフォールバック):** Given `rk_timetable_settings:*` に `visibleWeekdays` が未設定、空配列 `[]`、全要素が不正値（`-1`・`7`・小数・文字列）、または破損 JSON が含まれるとき、when 設定を読み込むと、then 例外を投げず既定値の全曜日 `[0, 1, 2, 3, 4, 5, 6]` にフォールバックし、他の有効な設定項目は保持される（一部のみ不正値を含む配列は有効な `0..6` 整数のみを重複除去・昇順化して採用する）。
- [ ] **Happy Path (複数日タイムライン未来列での非表示曜日スキップ):** Given `visibleWeekdays` に `[1, 2, 3, 4, 5]`（月〜金）が設定され、基準日 `today` が金曜（例: `2026-05-08`）かつ表示日数が `5` のとき、when タイムラインの日付列を算出・描画すると、then 未来列（3〜5列目）は土曜・日曜をスキップして `2026-05-11`（`offsetDays: 3`）・`2026-05-12`（`offsetDays: 4`）・`2026-05-13`（`offsetDays: 5`）となり、`TimetableCanvasBoard` 上に各日付と `+N日 MM/DD` ラベルで描画され、各列への D&D 配置・移動・リサイズ・削除がその日付に保存される。
- [ ] **Error / Boundary Case (当日が非表示曜日の場合と 1 日表示):** Given `visibleWeekdays` に当日の曜日が含まれない（例: 月〜金のみ設定で `today` が土曜 `2026-05-09`）とき、when 表示日数 `1` または `2〜5` でタイムライン列を算出・描画すると、then 当日 `today` 列は常に表示され（1日表示では `[today]` のみ）、複数日表示の未来列（3列目以降）のみ設定曜日に合致する直近の未来日（例: 月・火・水）が選ばれる。
- [ ] **Error / Boundary Case (マルチタブ同期と古い更新の拒否):** Given 同一ユーザー・プロジェクトの別タブで `visibleWeekdays` が更新されたとき、when `storage` イベントを受信すると、then `incomingUpdatedAt >= currentUpdatedAt` の更新のみが反映され、古い `updatedAt` の更新は拒否される。
- [ ] **Backward Compatibility & Canonical Spec Sync:** Given 既存のタイムテーブル検証スイート（`frontend/src/model/timetable/domain.test.ts`、`frontend/src/ui/timetable/TimetableSettingsModal.test.tsx`、`frontend/src/ui/timetable/TimetableExecutionView.test.tsx`、`bash script/ci/frontend-static.sh all`）を実行したとき、then 全曜日 ON 時の既存挙動を含め全テストが回帰なく通過し、表示曜日設定の契約が `docs/specs/timetable-and-focus-timer.md` に同一 PR で同期されている。

## 4. Public Interface / Data Contract
- **`localStorage` 設定契約（`rk_timetable_settings:<projectScope>:user:<userId>`、`version: 1` 維持）:**
  - 任意フィールド `visibleWeekdays?: TimetableWeekday[]`（`TimetableWeekday = 0 | 1 | 2 | 3 | 4 | 5 | 6`、`0=Sun`..`6=Sat`、1〜7件・重複なし昇順）を追加する。未設定または不正値時は `[0, 1, 2, 3, 4, 5, 6]` にフォールバックする。
- **純粋ドメインモデル（`frontend/src/model/timetable/domain.ts`）:**
  - `buildTimelineDayColumns(today, requestedDays, maxTimelineDays?, visibleWeekdays?)` が未来列の算出時に `visibleWeekdays` を参照し、非表示曜日をスキップした日付と実カレンダー日差の `offsetDays` を返す。
  - `parseVisibleWeekdays` / `resolveVisibleWeekdays` / `toggleVisibleWeekday`（1曜日未満への解除を防止）を提供する。
- **設定 UI & ローカライズ（`TimetableSettingsModal`・`config/locales/en.yml`・`config/locales/ja.yml`・`lib/redmine_kanban/board_labels.rb`）:**
  - 「タイムライン」グループに表示曜日選択チップ群（月・火・水・木・金・土・日 / Mon–Sun）を追加する。
  - 設定ラベル・ヒントおよび曜日短縮ラベル（日〜土 / Sun–Sat）の翻訳キーを追加する。

## 5. Constraints
- **Security:** None（すべてクライアント側 `localStorage` と UI のみ。Redmine 権限・認証・API 契約を変更しない）。
- **Performance:** 純粋ドメインモデル（`frontend/src/model/timetable/`）は React・DOM・HTTP・Storage への依存を持たないこと。未来列の曜日探索は 1 列あたり最大 7 日以内の有界ループとし、追加 API リクエストは 0 件とする。
