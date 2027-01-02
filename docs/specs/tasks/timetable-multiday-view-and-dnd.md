# SPEC: ヘッダー日数切替ボタン & 複数日タイムライン Canvas 表示・日跨ぎ D&D

## 1. Goal
- 「今日の実行」ヘッダーに、設定の `maxTimelineDays`（1〜5日）と自動連動する日数切替ボタンを追加し、1〜MAX 日の間で表示日数を即座に切り替えられるようにする。
- `TimetableCanvasBoard` およびポインタ D&D ステートマシンを複数日列（MAX 5日時は `昨日 | 今日 | +1日 | +2日 | +3日`）へ拡張し、任意の日列への新規配置・日跨ぎ移動・リサイズ・削除を行えるようにする。

## 2. Non-goals / Out-of-scope
- 昨日列の未完了タスクに対する薄色保護表示、昨日列の読み取り専用保護（新規ドロップ・リサイズ・タイマー開始・一括解除の禁止）、および昨日列上部の「今日へ移動」一括移動ボタン（PR 3 で実装）。
- 既存の未記録時間確認モーダル（`TimetableRolloverModal`）の UI・遷移変更（PR 3 で必要に応じて調整）。
- カンバンボード（`frontend/src/ui/board/`）、`WorkTimer`、バックエンド API、DB スキーマの変更。
- 複数日タイムラインの横スクロール専用ビューポート（右ペイン幅内で日数分の列を均等分割表示する）。

## 3. Acceptance Criteria
- [ ] **Happy Path (ヘッダー日数切替ボタンの MAX 連動):** Given `settings.maxTimelineDays` が `N`（1〜5）のとき、when `TimetableExecutionView` のヘッダーを描画すると、then `1日`〜`N日` の切替ボタンが表示され、選択中の日数が `aria-pressed="true"` となり（初期値 1日・変更時は `rk_timetable_settings:*` の `displayTimelineDays` に永続化）、設定で `maxTimelineDays` を現在の選択日数より小さく変更すると選択日数も自動的に新しい `maxTimelineDays` 以下へクランプされる。
- [ ] **Happy Path (複数日タイムライン列の描画と現在時刻線):** Given ヘッダーで表示日数 `2`〜`5` を選択したとき、when `TimetableCanvasBoard` を描画すると、then `buildTimelineDayColumns` に従う順序・列数（MAX 5日は `昨日 | 今日 | +1日 | +2日 | +3日`）で各日のヘッダーラベル（役割名＋`MM/DD` 形式、例: `昨日 05/09`, `今日 05/10`, `+1日 05/11`）・固定背景帯・配置済みスロットが横並び描画され、現在時刻線は `今日` 列のみに描画される。
- [ ] **Happy Path (左ペインから任意の日列への D&D 配置):** Given 複数日表示中に左ペインのカードをドラッグし、任意の日列のドロップ領域上へ移動して離したとき、then ドラッグ中はその日列内にスナップ済みプレビュー枠とドロップ時刻バッジが表示され、離すとその対象日付にスロットが確定保存される。
- [ ] **Happy Path (日跨ぎスロット移動と 1 課題 1 スロット維持):** Given 任意の日列に配置済みのスロットを別の日列へドラッグして離したとき、then 移動元日からスロットが除去されて移動先日のスナップ時刻へ配置され、`dailyLogs` と `timer` は変更されない。
- [ ] **Happy Path (各日列でのリサイズ・削除・左ペイン `[未配置のみ]` 連動):** Given 複数日表示中に任意の日列のスロット下端をドラッグリサイズ、または左ペインへのドラッグ解除・`[×]` クリックを行ったとき、then 対象日のスロットのみが更新・削除され、左ペインの `[未配置のみ]` フィルタは全日程（`slotsByDate` を含む）のいずれかに配置済みの課題を除外する。
- [ ] **Error / Boundary Case (キャンセル・範囲外ドロップ・1日表示互換):** Given 複数日表示中に時間軸レールやタイムライン枠外へドロップ、または `Escape` / `pointercancel` / `lostpointercapture` が発生したとき、then どの日のスロットも変更されずドラッグ状態が解除される。また表示日数 `1` を選択したときは従来どおり単日（`今日` のみ・日列ヘッダーなし）レイアウトで動作する。
- [ ] **Backward Compatibility & Canonical Spec Sync:** Given 既存のタイムテーブル検証スイート（`frontend/src/ui/timetable/timetableDragInteraction.test.ts`、`frontend/src/ui/timetable/TimetableCanvasBoard.test.tsx`、`frontend/src/ui/timetable/TimetableExecutionView.test.tsx`、`bash script/ci/frontend-static.sh all`）を実行したとき、then 既存の単日操作・タイマー・フィルタ挙動が回帰なく全通過し、変更された複数日表示・ヘッダー切替・日跨ぎ D&D の契約が `docs/specs/timetable-and-focus-timer.md` に同一 PR で同期されている。

## 4. Public Interface / Data Contract
- **`localStorage` 設定契約（`rk_timetable_settings:<projectScope>:user:<userId>`、`version: 1` 維持）:**
  - 任意フィールド `displayTimelineDays?: 1 | 2 | 3 | 4 | 5` を追加し、未設定・不正値時は `1` にフォールバック、利用時は常に `1..maxTimelineDays` にクランプする。
- **Application Hook（`useTimetableDailyState`）:**
  - 日付指定の配置・移動・リサイズ・削除操作（`placeOrMoveOnDate` / `resizeOnDate` / `removeOnDate` 等）を公開し、既存の単日コールバック（`placeOrMove` / `resize` / `remove`）と後方互換を維持する。
- **UI & ローカライズ（`config/locales/en.yml`・`config/locales/ja.yml`・`lib/redmine_kanban/board_labels.rb`）:**
  - ヘッダー日数切替ボタンおよび日列ラベル（`昨日` / `今日` / `+%{days}日`、英語 `Yesterday` / `Today` / `+%{days}d`）のラベルキーを追加する。

## 5. Constraints
- **Security:** None（すべてクライアント側 UI と `localStorage` のみ。Redmine 権限・API 契約を変更しない）。
- **Performance:** 複数日列の描画・ヒットテスト・日跨ぎ D&D は既存の単一 `<canvas>`（`TimetableCanvasBoard`）と独立ポインタ D&D ステートマシン内で完結させ、追加の API リクエストやカンバンボード側の再計算を発生させないこと。
