# SPEC: 「今日の実行」バックエンド API 基盤（作業分類・受け皿チケット検証・作業時間登録）

## 1. Goal
- 「今日の実行」設定 UI および実績記録ポップオーバーから利用する 3 つのプラグイン専用 JSON API（作業分類一覧取得、受け皿チケット検証、作業時間登録）を `RedmineKanban::ApiController` と `lib/redmine_kanban/` に追加する。
- Redmine の既存権限（`view_redmine_kanban`, `log_time`）、チケット可視性（`Issue.visible`）、時間管理モジュール有効性（`time_tracking`）、およびネイティブ `TimeEntry` バリデーションをサーバー側で強制し、DB マイグレーションなしで Redmine 6.0 / 6.1 / 7.0 互換を維持する。

## 2. Non-goals / Out-of-scope
- 新規データベーステーブル追加・マイグレーション、または Redmine 標準 REST API（`/issues/:id.json`, `/time_entries.json`）への変更。
- 既存 `WorkTimer`（iframe 経由の時間記録）や既存カンバン API v3 ボードスナップショット契約の変更。
- **PR 2 以降へ先送りする項目:**
  - PR 2: フロントエンドの「今日の実行」ドメインモデル・`localStorage` 永続化・設定モーダル UI
  - PR 3: 「今日の実行」2 ペインビュー・タイムライン配置／移動／リサイズ／重複警告
  - PR 4: ワンクリック集中タイマー・軽微な割り込み・共通実績記録ポップオーバー・一括記録
  - PR 5: 日付跨ぎ確認モーダル・複数タブ同期／二重送信抑止
  - PR 6〜8（Phase 2）: 重い割り込みテンプレート＆インライン起票、送信失敗時のローカル退避キュー＆再送 UI、固定枠テンプレート編集 UI

## 3. Acceptance Criteria
- [ ] **Happy Path（作業分類一覧取得）:** Given `view_redmine_kanban` 権限を持つログインユーザー、when `GET /projects/:project_id/kanban/timetable/activities` を呼び出す、then HTTP `200` で `ok: true` とボードプロジェクト `@project.activities` を `position` 順に並べた一覧（`activities: [{ id, name, is_default }]`）を返す。
- [ ] **Happy Path（受け皿チケット検証・正常）:** Given `view_redmine_kanban` 権限を持つログインユーザーと、可視・未クローズ・対象プロジェクトで `time_tracking` モジュール有効かつ `log_time` 権限のあるチケット、when `GET /projects/:project_id/kanban/timetable/intake_issue/:id` を呼び出す、then HTTP `200` で `ok: true` と `issue: { id, subject, project_id, project_name, status_id, is_closed: false, time_tracking_enabled: true, can_log_time: true }` を返す。
- [ ] **Error / Boundary Case（受け皿チケット検証・不在または不可視）:** Given 存在しない ID、非正整数、または `Issue.visible(User.current)` に含まれないチケット ID、when `GET /projects/:project_id/kanban/timetable/intake_issue/:id` を呼び出す、then チケットの存在有無を漏洩せず HTTP `404`（`ok: false`, `error: { code: "ISSUE_NOT_FOUND" }`）を返す。
- [ ] **Error / Boundary Case（受け皿チケット検証・状態／権限フラグ）:** Given 可視チケットのうちクローズ済み、`time_tracking` モジュール無効、または `log_time` 権限不足のいずれかに該当するチケット、when `GET /projects/:project_id/kanban/timetable/intake_issue/:id` を呼び出す、then HTTP `200`（`ok: true`）で該当する `is_closed` / `time_tracking_enabled` / `can_log_time` の真偽値を正確に返す。
- [ ] **Happy Path（作業時間登録）:** Given `view_redmine_kanban` 権限を持ち、対象チケットのプロジェクトで `time_tracking` モジュール有効かつ `log_time` 権限のあるユーザー、when 有効な `issue_id`・`hours`（`> 0`）・任意 `activity_id`（省略時はプロジェクト既定の作業分類）・任意 `spent_on`（`YYYY-MM-DD`、省略時は `User.current.today`）・任意 `comments` で `POST /projects/:project_id/kanban/timetable/time_entries`（`time_entry` ラッパーまたはトップレベル）を呼び出す、then Redmine の `TimeEntry` が 1 件作成され HTTP `201` で `ok: true` と `time_entry: { id, issue_id, project_id, hours, activity_id, spent_on, comments }` を返す。
- [ ] **Error / Boundary Case（認可・時間管理モジュール無効）:** Given `view_redmine_kanban` 権限がないユーザーによる 3 エンドポイントいずれかの呼び出し、または対象チケットのプロジェクトで `time_tracking` 無効／`log_time` 権限なしの状態での `POST .../timetable/time_entries` 呼び出し、when リクエストを実行する、then `TimeEntry` を作成せず HTTP `403`（`ok: false`、作業時間登録の権限／モジュール不足時は `error: { code: "TIME_TRACKING_FORBIDDEN" }`）を返す。
- [ ] **Error / Boundary Case（作業時間バリデーションエラー）:** Given `hours <= 0`・数値以外の `hours`・不正な `spent_on` 形式・対象プロジェクトで無効な `activity_id`・または Redmine ネイティブの `TimeEntry` バリデーション（必須カスタムフィールド等）に違反する入力、when `POST /projects/:project_id/kanban/timetable/time_entries` を呼び出す、then `TimeEntry` を作成せず HTTP `422`（`ok: false`, `message`, `field_errors`）を返す。
- [ ] **Backward Compatibility & Canonical Spec Sync:** Given 既存機能の利用者およびテストスイート、when PR 1 の変更を適用して `test/functional/api_controller_test.rb`・`test/unit/permission_policy_test.rb` および新規追加の Unit / Functional テストを実行する、then 既存テストがすべて通過し、Redmine 6.0 / 6.1 / 7.0 互換性を保ったまま正本仕様書（`docs/specs/timetable-and-focus-timer.md` 新設および `docs/specs/README.md` 更新）が同一 PR で同期されている。

## 4. Public Interface / Data Contract
- **Routes (`config/routes.rb`, `scope 'projects/:project_id/kanban'` 内):**
  - `GET /projects/:project_id/kanban/timetable/activities`
    - Response `200`: `{ ok: true, activities: [{ id: integer, name: string, is_default: boolean }] }`
  - `GET /projects/:project_id/kanban/timetable/intake_issue/:id`
    - Response `200`: `{ ok: true, issue: { id: integer, subject: string, project_id: integer, project_name: string, status_id: integer, is_closed: boolean, time_tracking_enabled: boolean, can_log_time: boolean } }`
    - Response `404`: `{ ok: false, message: string, error: { code: "ISSUE_NOT_FOUND" } }`
  - `POST /projects/:project_id/kanban/timetable/time_entries`
    - Request JSON (`time_entry` ラッパーまたはトップレベル): `{ issue_id: integer, hours: number, activity_id?: integer, spent_on?: "YYYY-MM-DD", comments?: string }`
    - Response `201`: `{ ok: true, time_entry: { id: integer, issue_id: integer, project_id: integer, hours: number, activity_id: integer, spent_on: string, comments: string } }`
    - Response `403`: `{ ok: false, message: string, error: { code: "TIME_TRACKING_FORBIDDEN" } }`
    - Response `404`: `{ ok: false, message: string, error: { code: "ISSUE_NOT_FOUND" } }`
    - Response `422`: `{ ok: false, message: string, field_errors: Record<string, string[]> }`
- **DB Schema:** None（既存の Redmine `time_entries` / `issues` / `enumerations` テーブルのみ使用）。

## 5. Constraints
- **Security:**
  - 全エンドポイントでセッション認証 + Rails CSRF 保護および `PermissionPolicy#can_view_board?(@project)` を強制する。
  - `intake_issue` および `time_entries` は必ず `Issue.visible(User.current)` で対象チケットを解決し、不可視チケットの存在有無を 403/404 の差で漏洩させない。
  - `time_entries` の登録は対象チケットの所属プロジェクトに対して `project.module_enabled?(:time_tracking)` と `PermissionPolicy#can_log_time?(issue.project)` の双方を検証し、作成者 `user` は常に `User.current` に固定する（クライアント指定の `user_id` は受け付けない）。
  - ビジネスロジックは `lib/redmine_kanban/` に配置し、`ApiController` は薄い HTTP アダプタに留める。
- **Performance:**
  - いずれのエンドポイントも単一チケット／マスタ取得・単一レコード作成に限定し、ボード全体スナップショットの再計算を行わない。
