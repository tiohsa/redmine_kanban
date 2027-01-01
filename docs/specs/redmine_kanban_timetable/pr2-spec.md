# SPEC: 「今日の実行」ドメインモデル・永続化・設定モーダル UI（PR 2）

## 1. Goal
- 「今日の実行」機能の純粋ドメインモデル（設定・タイムライン枠・日次実績ログ・4 状態集中タイマー・丸め計算・重複判定・日付跨ぎ判定）を `frontend/src/model/timetable/` に実装し、ユーザー／プロジェクト単位の `localStorage` 永続化と PR 1 バックエンド API クライアントを `frontend/src/infrastructure/` に整備する。
- `表示設定` ポップオーバーから開ける「今日の実行・割り込み設定」モーダル UI を実装し、作業分類（API 取得）・受け皿チケット検証・開始／完了ステータス・左ペイン表示対象列（1〜2 列）を設定・永続化できるようにする。

## 2. Non-goals / Out-of-scope
- 「今日の実行」2 ペインビュー、ツールバーの `[今日の実行]` 切替ボタン、タイムライン DnD／リサイズ UI（**PR 3**）。
- ワンクリック集中タイマーの稼働 UI、カードホバー `[▶]`、`[⚡ 軽微な割り込み]`、共通実績記録ポップオーバー、一括記録（**PR 4**）。
- 日付跨ぎ確認モーダル UI、複数タブ間のライブ UI 同期・送信直前二重送信抑止フロー（**PR 5**）。
- Phase 2 機能：重い割り込みテンプレート編集・インライン起票（**PR 6**）、送信失敗時ローカル退避キュー（**PR 7**）、固定枠テンプレート編集 UI（**PR 8**）。設定モーダル内の「Phase 2 拡張設定」セクションは PR 2 では非表示とし、PR 6 / PR 8 で追加する。
- 既存 `WorkTimer`（iframe 方式）・既存 Canvas ボード・既存 `DisplaySettingsPopover` 項目の挙動変更。

## 3. Acceptance Criteria
- [ ] **Happy Path（純粋ドメインモデル）:** Given `frontend/src/model/timetable/` の純粋関数（React / DOM / HTTP / Storage 非依存）、when (a) ステータス一覧から左ペイン初期対象列を解決（名称 `Today` 大文字小文字無視を優先、なければ先頭非クローズステータス）、(b) 実測秒数を 5 分単位切り上げ（最小 5 分）および小数第 2 位 `hours` へ変換、(c) タイムライン枠の 15 分スナップ配置／移動／リサイズ／重複判定・枠解除（日次実績ログを保持）、(d) 日付跨ぎ確認要否判定を実行する、then すべて決定的に仕様どおりの結果を返す。
- [ ] **Happy Path（`localStorage` 永続化と更新時刻ガード）:** Given ユーザー ID とプロジェクトスコープで分離されたストレージキー、when 実行設定および日次状態（タイムライン配置・日次実績・タイマー状態）を保存・復元・更新する、then スキーマバージョン（`version: 1`）と `updatedAt` を保持して復元でき、`updatedAt` が現在状態より古いデータによる上書きは拒否される。
- [ ] **Happy Path（設定モーダル起動・API 選択肢取得・保存復元）:** Given ボード画面の `表示設定` ポップオーバー、when 「今日の実行・割り込み設定」から設定モーダルを開き、`GET .../timetable/activities` の作業分類・開始／完了ステータス（未設定＝自動遷移スキップ）・左ペイン対象列（1〜2 列）を変更して `[保存]` する、then 設定が `localStorage` に保存されリロード後も復元される。設定モーダル内の「Phase 2 拡張設定」セクションは PR 2 では非表示とする。
- [ ] **Happy Path（受け皿チケット検証 UI）:** Given 設定モーダルで受け皿チケット ID を入力、when `[検証]` ボタンを押下する、then `GET .../timetable/intake_issue/:id` を呼び出し、未クローズ・`time_tracking_enabled: true`・`can_log_time: true` なら有効表示を出し、クローズ済み・時間管理無効・権限不足・`404` の場合はそれぞれの理由をモーダル内に明示する。受け皿チケット ID は未入力のまま他の設定のみ保存することを許可する。
- [ ] **Error / Boundary Case（対象列 1〜2 列制約・破損ストレージ耐性）:** Given 左ペイン対象列トグルで 0 列にしようとする操作または 3 列目を選択しようとする操作、when 操作を実行する、then 最低 1 列・最大 2 列の制約が強制される。また `localStorage` に破損 JSON や未対応スキーマバージョンが入っている場合、例外で画面を落とさず安全な初期値へフォールバックする。
- [ ] **Error / Boundary Case（API 失敗時のグレースフル処理）:** Given `GET .../timetable/activities` または `GET .../timetable/intake_issue/:id` がネットワークエラー・`403`・`500` を返した場合、when 設定モーダルを表示または検証を実行する、then 既存カンバン操作に影響を与えずモーダル内にエラー表示を行い、ステータスや対象列など他の設定の保存を妨げない。
- [ ] **Architecture & Static Verification:** Given PR 2 のフロントエンド変更、when `bash script/ci/frontend-static.sh all`（ESLint・レイヤー依存チェック `ui -> application -> infrastructure -> model`・`ast-grep`・TypeScript 型チェック・Vitest・Vite ビルド）を実行する、then すべて通過し `assets/` 配下の生成アセットが最新化されている。
- [ ] **Backward Compatibility & Canonical Spec Sync:** Given 既存の `DisplaySettingsPopover`・`useKanbanPreferences`・`WorkTimer` 利用者、when PR 2 を適用して既存 Vitest スイートを実行する、then 既存テストがすべて通過し、`docs/specs/timetable-and-focus-timer.md` に PR 2 のクライアント保存契約・設定 UI 仕様が同期されている。

## 4. Public Interface / Data Contract
- **Client API Wrapper (`frontend/src/infrastructure/api/timetableApi.ts`):**
  - PR 1 エンドポイント（`GET .../timetable/activities`, `GET .../timetable/intake_issue/:id`, `POST .../timetable/time_entries`）を既存 `http.ts`（`same-origin` + `X-CSRF-Token`）経由で呼び出す型付きクライアント。
- **Client Storage Keys (`localStorage`, ユーザー・プロジェクトスコープ):**
  - `rk_timetable_settings:<projectScope>:user:<userId>` (`version: 1`, `updatedAt`, `intakeIssueId`, `defaultActivityId`, `startStatusId`, `completeStatusId`, `targetStatusIds`)
  - `rk_timetable_daily:<projectScope>:user:<userId>` (`version: 1`, `date: "YYYY-MM-DD"`, `updatedAt`, `slots`, `dailyLogs`, `timer`)
- **DB Schema:** None。

## 5. Constraints
- **Security:**
  - `localStorage` には UI 設定・タイムライン配置・ローカル計測状態のみ保存し、認証情報・API キー・シークレットは一切保存しない。
  - フロントエンドの権限／検証結果表示は UX 補助であり、最終認可は PR 1 サーバー側検証に委ねる。
- **Performance:**
  - 作業分類一覧（`GET .../timetable/activities`）は設定モーダルを開いたときのみ取得し、通常のカンバン初期ロードに余分なリクエストを追加しない。
  - `frontend/src/model/timetable/` は純粋関数のみとし、React / DOM / HTTP / Storage を import しない（`lint:architecture` 準拠）。
