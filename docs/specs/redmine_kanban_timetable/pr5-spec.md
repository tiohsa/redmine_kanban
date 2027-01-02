# SPEC: 日付跨ぎ保護モーダル・複数タブ同期／二重送信抑止（PR 5）

## 1. Goal
- 画面起動・タブ復帰・日付更新時に保存日付と当日日付の不一致を検知し、未停止タイマーや未記録実績がある場合は自動初期化を保留して前日未処理データ確認モーダルを表示、ない場合は自動初期化する。
- `storage` イベントによる複数タブ間の即時同期（`updatedAt` による古い状態の上書き防止）と、作業時間登録 API 送信直前の最新ストレージ再読込による二重送信抑止を実装し、Phase 1（コア検証 MVP）を完結させる。

## 2. Non-goals / Out-of-scope
- Phase 2 機能：`[＋ 割り込み起票 ▾]`・重い割り込みテンプレート＆インライン起票（**PR 6**）、送信失敗時のローカル退避キュー＆一括再送 UI（**PR 7**）、固定枠テンプレート画面編集 UI（**PR 8**）。
- 別 PC・別ブラウザ間のサーバー側タイムライン同期、新規 DB マイグレーション。
- 既存 `WorkTimer`（iframe 方式）のマルチタブ制御契約や既存 Canvas ボード（`frontend/src/ui/board/`）の変更。

## 3. Acceptance Criteria
- [ ] **Happy Path（日付変更・未処理データなし時の自動初期化）:** Given `localStorage` に前日日付のタイムライン配置のみが存在し未停止タイマーも未記録実績（`unrecordedSeconds > 0`）もない状態、when 画面起動・タブ復帰・当日日付更新を検知する、then 確認モーダルを表示せず `slots` / `dailyLogs` / `extraIssueIds` / `timer` を自動初期化し `date` を当日へ進める。
- [ ] **Happy Path（日付跨ぎ確認モーダル表示・仮停止）:** Given 前日日付のデータに未停止タイマーまたは未記録実績が存在する状態、when 画面起動・タブ復帰・当日日付更新を検知する、then 自動初期化を保留し、「今日の実行」ビュー表示中に前面で「前日の未処理データがあります」モーダルに対象日・未停止タイマー（開始時刻＋仮停止表示）・未記録実績一覧（件数・チケット・分数）を表示する（通常カンバン画面の操作は妨げない）。
- [ ] **Happy Path（`[破棄して今日を開始]` と `[実績を記録して今日を開始]`）:** Given 日付跨ぎ確認モーダル表示中、when `[破棄して今日を開始]` を押下すると前日データを破棄して当日空状態へ初期化する。when `[実績を記録して今日を開始]` を押下すると未停止タイマーをモーダル起動時点の経過秒数で仮停止して未記録実績へ反映し、共通実績記録ポップオーバーで前日日付（`spent_on: dailyState.date`）として順次記録でき、全件の記録／スキップ／破棄完了後に当日状態へ初期化する。
- [ ] **Happy Path（複数タブ即時同期と古い状態の上書き拒否）:** Given 同一ユーザー・プロジェクトの複数タブが開いている状態、when 別タブでタイマー開始／停止・枠配置変更・設定変更が行われ `storage` イベントが発火する、then `updatedAt` が現在状態より新しい変更のみが即時反映され、古い `updatedAt` の状態は無視される。
- [ ] **Error / Boundary Case（送信直前再読込による二重送信抑止）:** Given タブ A で共通実績記録ポップオーバーを開いた後に別タブ B で同一チケットの実績が既に記録済み（未記録秒数 `0` かつ対象タイマー非稼働）になった状態、when タブ A で送信を実行する、then `POST .../timetable/time_entries` を呼び出さず二重送信を抑止し、ローカル状態を最新へ同期して通知を表示する。
- [ ] **Error / Boundary Case（前日記録中断・API 失敗時の初期化保留）:** Given `[実績を記録して今日を開始]` から開いたポップオーバーで API 送信が失敗または `[×]`/`Esc` で中断された場合、when 失敗または閉じ操作が発生する、then 当日の自動初期化を行わず前日未記録データを保持し、再度モーダルから記録または破棄を選択できる。
- [ ] **Architecture & Static Verification:** Given PR 5 の変更、when `bash script/ci/frontend-static.sh all` を実行する、then ESLint・`lint:architecture`（ベースライン変更なし、`model/timetable/` 純粋、`ui -> application -> infrastructure -> model` 遵守）・`ast-grep`・TypeScript・Vitest・Vite ビルドがすべて通過し、`assets/` が最新化されている。
- [ ] **Backward Compatibility & Canonical Spec Sync:** Given PR 1〜4 および既存カンバン・`WorkTimer` の全テストスイート、when PR 5 を適用して全 Vitest スイートを実行する、then 全テストが通過し、`docs/specs/timetable-and-focus-timer.md` に Phase 1 完成版の仕様（日付跨ぎ保護・複数タブ同期・二重送信抑止・必須テスト）が同期されている。

## 4. Public Interface / Data Contract
- **UI Component (`TimetableRolloverModal.tsx`):**
  - 前日日付・未停止タイマー（仮停止表示）・未記録実績一覧・`[破棄して今日を開始]`・`[実績を記録して今日を開始]` を備える確認モーダル。
- **Multi-Tab Sync (`timetableStorage.ts` + `useSyncExternalStore`):**
  - `rk_timetable_settings:*` / `rk_timetable_daily:*` の `storage` イベント購読および `POST .../timetable/time_entries` 直前の最新 `localStorage` 再読込チェック。
- **Backend / DB Schema:** None（既存 PR 1 `POST .../timetable/time_entries` に `spent_on: dailyState.date` を渡すのみ）。

## 5. Constraints
- **Security:**
  - 二重送信抑止の直前再読込はクライアント側 UX・重複防止ガードであり、最終認可・バリデーションは PR 1 サーバー側が引き続き強制する。
- **Performance:**
  - 複数タブ同期は `window` の `storage` イベント駆動とし、ポーリングを行わない。
