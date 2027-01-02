# SPEC: 「今日の実行」2 ペインビュー＆タイムライン操作（PR 3）

## 1. Goal
- カンバン上部ツールバー右端（`表示設定` の左隣）に `[今日の実行]` 切替ボタンを追加し、既存カンバン画面と専用 1 行ヘッダー＋2 ペインの「今日の実行」ビューを相互切替できるようにする。
- 左ペイン（設定対象列の親カード一覧・未配置フィルタ・子タスク展開・他列からの追加）から右ペイン（`09:00–18:00` 固定背景帯付きタイムライン）への 1 カード＝1 枠の配置・移動・下端リサイズ・重複警告表示・枠解除／一括解除を、既存 Canvas DnD 状態機械とは独立した DOM ベース操作で実装する。

## 2. Non-goals / Out-of-scope
- ワンクリック集中タイマーの開始／停止／完了稼働、カードホバー `[▶]`、ベストエフォート状態遷移、期限通知＋`[+15分延長]`、`[⚡ 軽微な割り込み]`、共通実績記録ポップオーバー、`[実績を一括記録]`（**PR 4**。PR 3 のヘッダー中央タイマーバーは非稼働表示のみとし、未実装ボタンは表示しない）。
- 日付跨ぎ確認モーダル、複数タブ間のライブ同期・送信直前二重送信抑止（**PR 5**）。
- Phase 2 機能：重い割り込み起票（**PR 6**）、ローカル退避キュー（**PR 7**）、固定枠テンプレート画面編集 UI（**PR 8**）。
- 既存 Canvas ボード（`frontend/src/ui/board/`）のレイアウト・DnD 状態機械・既存 `WorkTimer`（iframe 方式）への変更。

## 3. Acceptance Criteria
- [ ] **Happy Path（ビュー相互切替）:** Given カンバン画面の上部ツールバー、when `表示設定` の左隣にある `[今日の実行]` ボタンをクリックする、then 既存フィルタバーと Canvas カンバンを隠して専用 1 行ヘッダー＋2 ペインの「今日の実行」ビューへ切り替わり、`[← カンバン]` ボタンで既存フィルタ・スクロール・ボード状態を壊さずカンバン画面へ戻れる。
- [ ] **Happy Path（左ペイン表示・未配置フィルタ・子タスク展開・他列追加）:** Given 設定対象列（1〜2 ステータス）に属する親チケット群、when 「今日の実行」ビューを開く、then 左ペインに対象列の親カード一覧（対象列名・件数・優先度・期日・未記録実績バッジ・子タスクの展開／折りたたみ）が表示され、未配置フィルタで未配置カードのみに絞り込め、`[+ 他の列から追加]` から他ステータスの親カードを Redmine ステータスを変更せず当日の左ペイン表示対象へローカル追加できる。
- [ ] **Happy Path（タイムライン配置・移動・1 カード＝1 枠）:** Given 左ペインの親カード、when 右ペイン（`09:00–18:00`、初期 7 固定背景帯付き）へドロップする、then 15 分単位スナップ・初期 30 分枠で配置され `localStorage`（`rk_timetable_daily:*`）へ永続化される。配置済みカードを別時刻へ再ドロップまたは枠ドラッグ移動した場合、複製せず同一チケットの枠を移動する。
- [ ] **Happy Path（下端リサイズ・重複警告）:** Given タイムライン上の配置枠、when 下端リサイズハンドルを操作する、then 15 分単位（最小 15 分、終端 `18:00` 上限）で枠の長さが更新される。また複数枠の時間帯が重複する場合、他枠を自動押し出しせず該当枠に警告枠線と `重複` バッジを付け、視認可能な横オフセットで描画する。
- [ ] **Happy Path（枠解除・一括解除と日次実績保護）:** Given タイムラインに配置済みで `dailyLogs` に未記録実績を持つチケット、when 枠の `[×]` またはタイムラインヘッダーの `[未完了枠を一括解除]` を実行する、then タイムライン配置（`slots`）のみから削除され（一括解除は未クローズ `is_closed: false` の枠のみ対象としクローズ済み枠は保持）、該当チケットの `dailyLogs`（未記録／記録済み秒数）および Redmine チケット自体は保持される。
- [ ] **Error / Boundary Case（範囲外操作・子タスク展開・空状態）:** Given タイムライン上下端外へのドロップまたは 15 分未満へのリサイズ操作、when 操作を確定する、then `09:00–18:00` および最小 15 分の範囲内へクランプされる。対象列のカード 0 件・配置枠 0 件でもエラーなく空状態を表示し、子タスク展開トグルのクリックが誤ってタイムライン配置を発生させない。
- [ ] **Architecture & Static Verification:** Given PR 3 の変更、when `bash script/ci/frontend-static.sh all` を実行する、then ESLint・`lint:architecture`（`ui -> application -> infrastructure -> model`、既存 Canvas DnD 状態機械非変更）・`ast-grep`・TypeScript・Vitest・Vite ビルドがすべて通過し、`assets/` が最新化されている。
- [ ] **Backward Compatibility & Canonical Spec Sync:** Given 既存のカンバン表示・DnD・フィルタ・`DisplaySettingsPopover`・`WorkTimer` 利用者、when PR 3 を適用して既存 Vitest スイートおよび新規 PR 3 テストを実行する、then 既存テストがすべて通過し、`docs/specs/timetable-and-focus-timer.md` に PR 3 の 2 ペインビューおよびタイムライン操作仕様が同期されている。

## 4. Public Interface / Data Contract
- **UI Entry Points:**
  - `KanbanToolbar`: `DisplaySettingsPopover` の左隣に `[今日の実行]` 切替ボタンを追加。
  - `TimetableExecutionView`: 専用 1 行ヘッダー（`[← カンバン]`、タイトル、非稼働タイマーバー、`[表示設定]`、`[?]`）＋左ペイン（幅 300〜340px 固定）＋右ペイン（`09:00–18:00` タイムライン）。
- **Client Storage (`localStorage`):**
  - PR 2 の `rk_timetable_daily:<projectScope>:user:<userId>`（`slots`, `dailyLogs`, `timer`, 任意の `extraIssueIds`）を利用（後方互換・スキーマ `version: 1` 維持）。
- **Backend / DB Schema:** None（Redmine チケット更新 API は呼ばない）。

## 5. Constraints
- **Security:**
  - 左ペイン・タイムラインに表示するチケットは既存 API v3 ボードスナップショット（`Issue.visible(User.current)` 済み）のエンティティのみを使用し、独自のサーバー参照を追加しない。
- **Performance:**
  - タイムライン配置・移動・リサイズ・解除はすべてクライアントローカル完結とし、不要な API リフェッチや Canvas ボード再計算を発生させない。
  - 重複レイアウト計算および 15 分スナップ計算は純粋関数（`frontend/src/model/timetable/`）で実行する。
