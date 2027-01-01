# SPEC: 固定枠テンプレート（背景帯）の画面編集 UI（PR 8）

## 1. Goal
- 設定モーダルの `Phase 2 拡張設定` に「固定枠テンプレート（背景帯）」の画面編集 UI（追加・時刻／ラベル／トーン編集・削除・初期値リセット）を追加し、`rk_timetable_settings:*` へ永続化する。
- 保存した固定枠テンプレートを「今日の実行」タイムラインの非インタラクティブ背景帯へ即時反映し、全 Phase 1〜2（PR 1〜8）の実装を完結させる。

## 2. Non-goals / Out-of-scope
- タイムライン時間軸自体（`09:00–18:00`）の可変化や 15 分未満の任意分刻み設定。
- 固定枠をドラッグ／リサイズしてタイムライン上で直接編集する機能（編集は設定モーダルで行う）。
- バックエンド API・DB スキーマ・既存 Canvas ボード（`frontend/src/ui/board/`）・既存 `WorkTimer` への変更。

## 3. Acceptance Criteria
- [ ] **Happy Path（純粋モデル＆後方互換ストレージ）:** Given `rk_timetable_settings:*`（`version: 1`）、when `fixedBands` が未指定（`undefined`）なら初期 7 帯（`DEFAULT_FIXED_BANDS`）を使用し、有効な `FixedBand[]`（空配列 `[]` を含む）が保存されていれば `startMinutes` 昇順で復元する。
- [ ] **Happy Path（設定モーダル：固定枠テンプレート CRUD ＆ 初期値リセット）:** Given 設定モーダルの `Phase 2 拡張設定` セクション、when `固定枠テンプレート（背景帯）` の `[編集]` を開き、固定枠の追加・開始／終了時刻（15 分刻み `09:00–18:00`）・ラベル・トーン（`neutral` / `break`）編集・削除、または `[初期値に戻す]` を実行して `[保存]` する、then `rk_timetable_settings:*` に永続化されリロード後も復元される。
- [ ] **Happy Path（タイムライン背景帯への即時反映）:** Given 設定モーダルで固定枠テンプレートを編集・保存した状態、when 「今日の実行」タイムラインを表示する、then 変更後の固定枠（時刻帯・ラベル・トーン）が非インタラクティブな背景帯として即時反映され、既存の配置枠・日次実績・タイマー状態には影響しない。
- [ ] **Error / Boundary Case（不正時刻・空ラベルのバリデーション・破損データ耐性）:** Given 終了時刻 `<=` 開始時刻または空ラベルの固定枠がある状態、when `[保存]` を押下する、then インラインエラーを表示して不正データの保存をブロックする。また `localStorage` に範囲外時刻や不正トーンを含む破損データがある場合は例外を投げず不正要素を安全に除外する。
- [ ] **Error / Boundary Case（0 件保存の保持とリセット復帰）:** Given 固定枠をすべて削除して 0 件（`[]`）で `[保存]` した場合、when リロードまたはタイムライン表示を行う、then 初期 7 帯へ勝手に復元されず 0 件のまま維持され、`[初期値に戻す]` 押下＋保存で初期 7 帯へ戻せる。
- [ ] **Architecture & Static Verification:** Given PR 8 の変更、when `bash script/ci/frontend-static.sh all` および `ruby -wc lib/redmine_kanban/board_labels.rb` / ロケール YAML チェックを実行する、then すべて通過し `assets/` が最新化されている。
- [ ] **Backward Compatibility & Canonical Spec Sync:** Given PR 1〜7 および既存カンバン・`WorkTimer` の全テストスイート、when PR 8 を適用する、then 全テストが通過し、`docs/specs/timetable-and-focus-timer.md` に Phase 2 完成版の固定枠テンプレート編集仕様・必須テストが同期されている。

## 4. Public Interface / Data Contract
- **Client Storage (`rk_timetable_settings:<projectScope>:user:<userId>`, `version: 1` 後方互換):**
  - Optional `fixedBands?: FixedBand[]`（未指定時は `DEFAULT_FIXED_BANDS` を使用、`[]` は明示的な 0 件として保持）。
- **Backend / DB Schema:** None。

## 5. Constraints
- **Security:**
  - `localStorage` には背景帯の表示設定のみ保存し、認証情報・機密情報は保存しない。
- **Performance:**
  - 固定枠の編集・反映はクライアントローカル完結とし、API リクエストを発生させない。
