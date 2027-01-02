# SPEC: 作業時間登録失敗時のローカル退避キュー＆一括再送 UI（PR 7）

## 1. Goal
- 共通実績記録ポップオーバーで `POST .../timetable/time_entries` が失敗した際に、`[ローカルに退避して戻る]` で未送信データをローカル退避キューへ保存し、元タスクへの復帰・通常作業を止めずに続行できるようにする。
- 「今日の実行」ビューに未送信件数バッジ付き `[未送信 (N)]` ボタンと退避キューモーダル（一覧確認・`[すべて再送]`・個別 `[再送]`・個別 `[削除]`）を追加し、後から安全に一括再送できるようにする。

## 2. Non-goals / Out-of-scope
- 固定枠テンプレート（背景帯）の画面編集 UI（**PR 8**）。
- バックグラウンド自動再送（再送はユーザーの明示操作のみとし、意図しない重複 POST を防ぐ）。
- サーバー側 DB テーブル追加・マイグレーション、またはバックエンド API の変更（既存 PR 1 `POST .../timetable/time_entries` をそのまま使用）。
- 既存 Canvas ボード（`frontend/src/ui/board/`）や既存 `WorkTimer`（iframe 方式）の変更。

## 3. Acceptance Criteria
- [ ] **Happy Path（純粋退避キューモデル＆永続化）:** Given `frontend/src/model/timetable/retryQueue.ts` と独立キー `rk_timetable_retry_queue:<projectScope>:user:<userId>`（`version: 1`）、when 退避エントリの追加・削除・エラー更新・`localStorage` 保存復元を実行する、then 日次状態（`rk_timetable_daily:*`）の日付跨ぎ初期化とは独立して保持され、複数タブ間の `storage` 変更も `updatedAt` ガード付きで即時同期される。
- [ ] **Happy Path（送信失敗時の `[ローカルに退避して戻る]`）:** Given 共通実績記録ポップオーバーで `POST .../timetable/time_entries` が失敗した状態、when `[ローカルに退避して戻る]` を押下する、then 入力中の `issueId` / `hours` / `comments` / `activityId` / `spentOn` / `lastError` が退避キューへ保存され、該当タスクの `unrecordedSeconds` が 0 にリセットされて本来の次状態（割り込み復帰・停止・完了・一括記録の次件）へ遷移する。
- [ ] **Happy Path（未送信バッジ＆退避キューモーダル一覧）:** Given 退避キューに 1 件以上のエントリがある状態、when 「今日の実行」ビューを表示する、then `[未送信 (N)]` ボタンが表示され、クリックで退避済み全件（チケット `#id`・対象日 `spentOn`・時間・コメント・エラー理由）を一覧表示するモーダルが開く（0 件時はボタン非表示）。
- [ ] **Happy Path（`[すべて再送]`・個別 `[再送]`・個別 `[削除]`）:** Given 退避キューに複数件のエントリがある状態、when `[すべて再送]` または個別 `[再送]` を押下する、then `POST .../timetable/time_entries` へ順次送信し成功分をキューから除去する。個別 `[削除]` を押下したエントリは API 送信せずキューから除去する。
- [ ] **Error / Boundary Case（一括再送の一部失敗・二重クリック抑止）:** Given `[すべて再送]` 実行中に一部エントリが失敗した場合、when 全件の試行が完了する、then 成功分のみキューから削除され失敗分は最新エラー理由でキューに残る。送信処理中は再送・削除操作を無効化し二重送信を防ぐ。
- [ ] **Error / Boundary Case（別タブ再送済みエントリの二重送信抑止・破損ストレージ耐性）:** Given タブ A でモーダルを開いた後に別タブ B で対象エントリが既に再送・削除された状態、when タブ A で再送を実行する、then 送信直前の最新キュー再読込により当該エントリの `POST` を抑止する。また破損 JSON がストレージにある場合は例外を投げず空キューへフォールバックする。
- [ ] **Architecture & Static Verification:** Given PR 7 の変更、when `bash script/ci/frontend-static.sh all` および `ruby -wc lib/redmine_kanban/board_labels.rb` / ロケール YAML チェックを実行する、then すべて通過し `assets/` が最新化されている。
- [ ] **Backward Compatibility & Canonical Spec Sync:** Given PR 1〜6 および既存カンバン・`WorkTimer` の全テストスイート、when PR 7 を適用する、then 全テストが通過し、`docs/specs/timetable-and-focus-timer.md` に退避キュー契約・再送 UI・必須テストが同期されている。

## 4. Public Interface / Data Contract
- **Client Storage (`localStorage`, ユーザー・プロジェクトスコープ):**
  - `rk_timetable_retry_queue:<projectScope>:user:<userId>` (`version: 1`, `updatedAt: number`, `entries: RetryQueueEntry[]`)
  - `RetryQueueEntry = { id: string, issueId: number, issueLabel: string, hours: number, minutes: number, comments: string, activityId: number | null, spentOn: string, createdAt: number, lastError: string }`
- **Backend / DB Schema:** None（既存 PR 1 `POST /projects/:project_id/kanban/timetable/time_entries` を利用）。

## 5. Constraints
- **Security:**
  - 退避キューには作業時間登録ペイロードと表示用ラベルのみ保存し、認証情報・トークンは保存しない。再送時の認可・バリデーションは PR 1 サーバー側が強制する。
- **Performance:**
  - 再送は 1 件ずつ順次実行し、複数件の同時バースト送信を行わない。
