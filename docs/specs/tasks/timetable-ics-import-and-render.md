# SPEC: Outlook 予定（.ics）取り込み・クリア導線 UI と通常予定のタイムライン背景描画

> Status: FROZEN (2027-01-02).

## 1. Goal
- 統合ヘッダーアイコンおよびタイムライン領域へのドラッグ＆ドロップから Outlook `.ics` ファイルを取り込み・再取り込み上書き・即時クリアできる UI 導線を追加する。
- 取り込んだ通常予定（時間帯あり）をタイムライン背景の読み取り専用ブロックとして描画し、重複時の横幅均等分割・ツールチップ表示・タスク配置との共存を実現する。

## 2. Non-goals / Out-of-scope
- 終日予定の上端チップ帯および `TimetableSettingsModal` の終日予定表示 ON/OFF 設定（PR 3 で実装）。
- `docs/specs/timetable-and-focus-timer.md` の最終同期（PR 3 で実施）。
- Redmine サーバー（DB / API）への予定送信・保存、チケット化・タイマー計測・実績記録への組み込み。

## 3. Acceptance Criteria
- [ ] **Happy Path（ヘッダー取り込み）:** Given 「今日の実行」画面、when 統合ヘッダーのカレンダー取り込みアイコンをクリックし有効な `.ics` ファイルを選択する、then 表示中日付の予定が取り込まれ、件数バッジと成功通知が表示される。
- [ ] **Happy Path（タイムライン D&D 取り込み）:** Given タイムライン領域、when `.ics` ファイルをドラッグしてドロップする、then ドラッグ中は破線オーバーレイと案内文が表示され、ドロップで即時取り込みが行われる。
- [ ] **Happy Path（再取り込み上書き・即時クリア）:** Given 当日または表示中日付に 1 件以上の取り込み予定が存在する状態、when 再取り込みまたはメニューから「今日の取り込み予定をクリア」を実行する、then 再取り込み時は重複せず上書きされ、クリア時は確認ダイアログなしで即時消去され通知が表示される。
- [ ] **Happy Path（背景描画・クリッピング・重複均等分割・ツールチップ）:** Given タイムライン表示範囲をまたぐ予定と同時刻に重複する複数の通常予定、when タイムラインを描画する、then 予定は落ち着いたスレートグレー系の読み取り専用背景ブロックとして描画され、重複枠は横幅が均等分割され、ツールチップで元の開始〜終了時刻と件名全文を確認できる。
- [ ] **Happy Path（タスク配置との共存）:** Given 通常予定の背景ブロック上、when タスクカードをドラッグ＆ドロップする、then タスクカードは予定枠の上に配置・前面表示され、タイマーや実績記録の対象に予定枠が混入しない。
- [ ] **Error / Boundary Case（不正入力・0件）:** Given `.ics` 以外のファイル、5MB 超のファイル、壊れた `.ics`、または対象日 0 件の `.ics`、when 取り込みを実行する、then 画面がクラッシュせず対応するエラー／0 件通知が表示され、既存の予定データは維持される。
- [ ] **Backward Compatibility:** Given 既存の「今日の実行」画面・固定枠・スロット・タイマー動作、when `bash script/ci/frontend-static.sh all` を実行する、then 既存の型チェック・ESLint・アーキテクチャ検査・全 Vitest スイート・ビルドが通過する。

## 4. Public Interface / Data Contract
- `useTimetableCalendarEvents({ dataUrl, userId, today })`:
  - `eventsByDate: CalendarEventsByDate`
  - `importFile(file: File, targetDates: readonly string[]): Promise<CalendarFileImportOutcome>`
  - `clearDates(dates: readonly string[]): void`
- `TimetableExecutionView` optional props: `calendarEventsByDate`, `onImportCalendarFile`, `onClearCalendarEvents`.
- `TimetableCanvasBoard` optional prop: `calendarEventsByDate`.
- `config/locales/{en,ja}.yml` & `lib/redmine_kanban/board_labels.rb`: `timetable_calendar_*` キーを追加（日英・Ruby 間でキー一致）。

## 5. Constraints
- **Security:** ファイルはブラウザ内のみで処理しサーバー送信しない。予定件名を `console` へ出力しない。
- **Performance:** 背景描画は Canvas の既存描画ループ内で処理し、予定ブロックの操作ハンドラを増やさない。
- **Architecture:** `useTimetableCalendarEvents` は `useEffect` を使用せず、`application/timetable` に配置する。非テスト `src/` にコメントを残さない。
