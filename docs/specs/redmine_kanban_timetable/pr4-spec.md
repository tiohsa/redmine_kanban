# SPEC: ワンクリック集中タイマー・軽微な割り込み・共通実績記録ポップオーバー（PR 4）

## 1. Goal
- 「今日の実行」ビューにワンクリック集中タイマー（排他制御・リロード復元・ベストエフォート状態遷移・ソフトタイムボックス期限通知＋`[+15分延長]`）と `[⚡ 軽微な割り込み]`（受け皿チケット切替・復帰先保持）を追加する。
- 軽い割り込み終了・通常タスク `[完了]`・終業時 `[実績を一括記録]` で共通利用する実績記録ポップオーバー（IME ガード・5 分切り上げ丸めチップ・PR 1 `POST .../timetable/time_entries` 送信・失敗時入力保持）を実装する。

## 2. Non-goals / Out-of-scope
- 日付跨ぎ・前日未停止タイマー保護モーダル UI、複数タブ間のライブ `storage` 同期および送信直前再読込による二重送信抑止フロー（**PR 5**）。
- Phase 2 機能：`[＋ 割り込み起票 ▾]`・重い割り込みテンプレート＆インライン起票（**PR 6**）、送信失敗時のローカル退避キュー＆一括再送 UI（**PR 7**）、固定枠テンプレート編集 UI（**PR 8**）。
- 既存 `WorkTimer`（iframe 方式）の削除・契約変更、および既存 Canvas ボード（`frontend/src/ui/board/`）の変更。

## 3. Acceptance Criteria
- [ ] **Happy Path（ワンクリック集中タイマー・排他制御・リロード復元）:** Given 「今日の実行」ビューの左ペインカード（未配置含む）またはタイムライン配置枠、when `[▶]` を押下する、then ヘッダータイマーバーが通常稼働（青系）へ切り替わり `startedAt` が `localStorage` に永続化されリロード後も経過秒数を復元する。別カードの `[▶]` を押下すると旧タイマーが自動停止し経過秒数が `dailyLogs[prevId].unrecordedSeconds` へ加算されてから新タイマーが開始する（既存 Canvas カード自体は変更しない）。
- [ ] **Happy Path（ベストエフォート状態遷移・ソフトタイムボックス期限通知＆延長）:** Given `startStatusId` 設定済みの状態でタイマー開始時のステータス更新 API が `422` / `403` / 通信エラーで失敗した場合、when エラーが返却される、then タイマー計測は停止せず警告通知のみ表示する。また配置枠の予定時間に到達した場合、操作をブロックせずヘッダーバーを期限超過表示（許可時は Desktop Notification 通知）し、`[+15分延長]` 押下で枠を 15 分延長（上限 `18:00`）し `extensionCount` を加算する。
- [ ] **Happy Path（`[⚡ 軽微な割り込み]` 切替・復帰先保持・未設定時誘導）:** Given 通常タスク稼働中に `[⚡ 軽微な割り込み]` を押下した場合、when `intakeIssueId` が設定済みなら旧タイマーを停止して未記録秒数を加算・`returnIssueId` を退避し、受け皿チケットで割り込み稼働（オレンジ系）を開始する（割り込み中の再切替では `returnIssueId` を上書きしない）。`intakeIssueId` 未設定時はエラー停止せず `TimetableSettingsModal` を開く。
- [ ] **Happy Path（共通実績記録ポップオーバー：割り込み終了・`[完了]`・`[実績を一括記録]`）:** Given 割り込みの `[↩ #id に戻る]`／`[停止]`、通常タスクの `[完了]`、またはタイムラインヘッダーの `[実績を一括記録]`（未記録件数バッジ付き）、when 共通ポップオーバーが開く、then 開いた瞬間の経過秒数をスナップショット固定し 5 分切り上げ初期値（最小 5 分）・丸めチップ（`5分`/`10分`/`15分`/`30分`/`実測 X分`）・`[-5]`/`[+5]`・キーボード操作（IME 変換中ガード付き `Enter`、`Alt+1〜4`、`Esc`）が動作し、`POST .../timetable/time_entries` 成功後に `recordedSeconds` 加算・`unrecordedSeconds = 0` リセットおよび復帰／完了／次件遷移を行う（`[完了]` 後の完了ステータス更新失敗時は記録済みを維持し警告表示する）。
- [ ] **Error / Boundary Case（`[×]` 閉じ・`計測を破棄`・API 送信失敗時の入力保持）:** Given 共通ポップオーバー表示中、when `[×]` または `Esc` を押下すると API を送信せず閉じ（計測中なら計測継続）、`計測を破棄` を押下すると API を送信せず対象計測を破棄する。また `POST .../timetable/time_entries` が `403` / `404` / `422` / `通信エラー` で失敗した場合、ポップオーバーを閉じずコメント・選択分数を保持しエラー理由と再試行操作を表示する。
- [ ] **Error / Boundary Case（既存 `WorkTimer` との排他制御）:** Given 既存 `WorkTimer`（iframe 方式）のセッションがアクティブな状態、when 集中タイマーを開始しようとした場合、then 既存の未記録 `WorkTimer` セッションを暗黙破棄せず警告メッセージを表示して二重計測を防止する。
- [ ] **Architecture & Static Verification:** Given PR 4 の変更、when `bash script/ci/frontend-static.sh all` を実行する、then ESLint・`lint:architecture`（`model/timetable/` 純粋、`ui -> application -> infrastructure -> model` 遵守）・`ast-grep`・TypeScript・Vitest・Vite ビルドがすべて通過し、`assets/` が最新化されている。
- [ ] **Backward Compatibility & Canonical Spec Sync:** Given 既存の `WorkTimer`・Canvas ボード・PR 1〜3 テストスイート、when PR 4 を適用して全 Vitest スイートを実行する、then 既存テストがすべて通過し、`docs/specs/timetable-and-focus-timer.md` に PR 4 の集中タイマー・軽微な割り込み・共通実績記録ポップオーバー仕様が同期されている。

## 4. Public Interface / Data Contract
- **Backend API Usage:**
  - `POST /projects/:project_id/kanban/timetable/time_entries`（PR 1 実装済み、`hours` は選択分数を 60 で割り小数第 2 位丸め）。
  - 既存のステータス更新（`PATCH /projects/:project_id/kanban/issues/:id/move`、ベストエフォート）。
- **Client Storage (`localStorage`):**
  - PR 2/3 の `rk_timetable_daily:<projectScope>:user:<userId>`（`timer`, `dailyLogs`, `slots`）を使用（スキーマ `version: 1` 維持）。
- **DB Schema:** None。

## 5. Constraints
- **Security:**
  - 作業時間登録およびステータス変更の最終認可はサーバー側（PR 1 `TimetableTimeEntryCreator` / 既存 `IssueMover`）に委ねる。
  - 作業時間登録はユーザーの明示的な送信操作（ポップオーバー主ボタンまたは非変換時 `Enter`）でのみ実行し、送信中は二重クリックによる重複 POST を抑止する。
- **Performance:**
  - タイマー経過表示はローカルタイムスタンプ差分（`Date.now() - startedAt`）で算出し、バックグラウンド API ポーリングを行わない。
