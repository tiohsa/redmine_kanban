# SPEC: 終日予定の上端チップ帯・表示設定 ON/OFF・正規仕様書同期

> Status: FROZEN (2027-01-02).

## 1. Goal
- 取り込んだ終日予定（`isAllDay: true`）をタイムライン本体を覆わずに上端の専用 1 行チップ帯として表示できるようにする。
- `TimetableSettingsModal` に終日予定表示の ON/OFF 設定（初期値: ON）を追加し、`rk_timetable_settings:*` に永続化する。
- `docs/specs/timetable-and-focus-timer.md` を Outlook `.ics` 取り込み・背景描画・終日予定チップ・表示設定を含む最新仕様へ同期する。

## 2. Non-goals / Out-of-scope
- 終日予定の編集・削除・ドラッグ移動・リサイズ・タイマー計測対象化。
- Redmine サーバー（DB / API）への予定送信・保存。
- `version: 1` スキーマの破壊的変更。

## 3. Acceptance Criteria
- [ ] **Happy Path（終日予定チップ帯）:** Given 終日予定を含む取り込み済みデータおよび既定設定（`showAllDayCalendarEvents` 未設定または `true`）、when 「今日の実行」画面を表示する、then タイムライン上端に専用 1 行チップ帯（`timetable-all-day-strip`）が表示され、終日予定は読み取り専用チップとして視認でき、タイムライン本体の通常予定・タスク配置領域を埋め潰さない。
- [ ] **Happy Path（設定 ON/OFF 永続化）:** Given `TimetableSettingsModal`、when 「終日予定をタイムライン上端に表示」チェックボックスを OFF に切り替えて保存する、then `showAllDayCalendarEvents: false` が `rk_timetable_settings:*` に保存され、終日予定チップ帯が非表示になり、再読込後も維持される。
- [ ] **Error / Boundary Case（不正値・0件）:** Given `localStorage` の `showAllDayCalendarEvents` が boolean 以外の不正値、または終日予定が 0 件の状態、when 設定を読み込み画面を表示する、then 例外を投げず既定値 `true` にフォールバックし、終日予定が 0 件のときはチップ帯を描画しない。
- [ ] **Canonical Spec Sync:** `docs/specs/timetable-and-focus-timer.md` に Outlook `.ics` 取り込み・ローカル永続化・通常予定背景描画・終日予定チップ帯・`showAllDayCalendarEvents` 設定と追加テストが反映されている。
- [ ] **Backward Compatibility & Verification:** Given 既存の設定データ・スロット・タイマー・多言語ラベル、when `bash script/ci/frontend-static.sh all` およびロケール整合チェックを実行する、then 全チェック・全テスト・ビルドが通過する。

## 4. Public Interface / Data Contract
- `TimetableSettings.showAllDayCalendarEvents?: boolean`（既定値 `true`、`version: 1` 据え置き）。
- `config/locales/{en,ja}.yml` & `lib/redmine_kanban/board_labels.rb`: `timetable_settings_show_all_day_events`, `timetable_calendar_all_day_label`。

## 5. Constraints
- **Security:** 変更なし（ブラウザ内処理のみ）。
- **Performance:** 既存の `calendarEventsByDate` から `useMemo` で終日予定のみ抽出し、追加通信・再取得は行わない。
- **Architecture:** 非テスト `src/` にコメントを残さない。`useEffect` を追加しない。
