# SPEC: 固定枠テンプレートの時刻を5分刻みで任意設定

> Status: FROZEN (2027-01-02). Supersedes `timetable-fixed-band-active-period.md` (removed).

## 1. Goal
- 固定枠テンプレート（背景帯）の開始・終了時刻を、15分刻みの select ではなく時刻入力で5分刻みに任意設定できるようにする。
- 直前に追加した日付範囲（適用期間: `activeFrom` / `activeTo`）機能は削除する。

## 2. Non-goals / Out-of-scope
- 日をまたぐ枠（例: 23:00〜01:00）。終了は開始より後で、同日内（`00:00`〜`24:00`）のみ。
- 1分刻みの入力。刻みは5分固定。
- タイムライン表示範囲（`timelineStartMinutes` / `timelineEndMinutes`）の仕様変更。
- 枠のスロット配置制約・`dailyLogs`・`timer` への影響（背景帯は非インタラクティブのまま）。
- バックエンド API・DB、`version: 1` の変更。
- 曜日指定・繰り返し指定。

## 3. Acceptance Criteria
- [ ] **Happy Path（入力）:** Given `TimetableSettingsModal` の固定枠エディタ、when 各バンドの開始・終了を時刻入力（5分刻み）で `09:05` / `09:50` のように設定して保存する、then `startMinutes=545` / `endMinutes=590` が `rk_timetable_settings:*` に永続化され、再読込後も復元される。
- [ ] **Happy Path（描画）:** Given 15分の倍数でない時刻（例: `10:20–10:35`）のバンド、when タイムラインを描画する、then 分単位の位置・高さで背景帯が描かれ、ラベルは `10:20–10:35 <label>` と表示される。
- [ ] **Error / Boundary（5分刻み）:** Given 5の倍数でない分（例: `09:07`）を含むバンド、when 保存しようとする、then `validateFixedBands` のインラインエラーで保存がブロックされる。
- [ ] **Error / Boundary（範囲）:** Given `endMinutes <= startMinutes` のバンド、when 保存しようとする、then 既存の `invalid_range` エラーで保存がブロックされる。
- [ ] **Error / Boundary（破損データ）:** Given `localStorage` に5の倍数でない、または `0..1440` 範囲外の時刻を持つバンド、when 設定を読み込む、then そのバンドだけが除外され、例外は投げられない。
- [ ] **Removal（適用期間の削除）:** Given 固定枠エディタと描画、when 開く・描画する、then 日付入力は存在せず、すべてのバンドが全日の列に表示される。`FixedBand` から `activeFrom` / `activeTo`、`invalid_period` エラー、対応する `en` / `ja` ラベルが消えている。保存済みデータに残る `activeFrom` / `activeTo` は読み込み時に破棄され、再保存されない。
- [ ] **Backward Compatibility:** Given 15分刻みの既存保存データ、`DEFAULT_FIXED_BANDS`、`fixedBands: []`、when 読み込む・保存する、then 挙動は変わらず、表示範囲外のバンドは従来どおり非表示（`timetable-out-of-range-notice` の件数に含め、データは保持）で、既存の `TimetableFixedBands.test.tsx` / `domain.test.ts` / `TimetableCanvasBoard.test.tsx` / `TimetableSettingsModal.test.tsx` が通る。
- [ ] **Canonical Spec:** `docs/specs/timetable-and-focus-timer.md` の固定枠テンプレート記述（AC・Domain 一覧・UI 説明）が、5分刻み時刻入力に更新され、適用期間の記述が削除されている。

## 4. Public Interface / Data Contract
- `FixedBand.startMinutes` / `endMinutes` は `0..1440` の5の倍数の整数（従来は15の倍数）。
- `FixedBand` から `activeFrom` / `activeTo` を削除する。
- `rk_timetable_settings:*` の `version: 1` は据え置き。
- ロケールは `timetable_bands_active_from` / `timetable_bands_active_to` / `timetable_bands_error_invalid_period` を削除する。5分刻みエラー用に新キーを1つ追加する場合は、`en` / `ja` のキー数を揃え、`BoardLabels::TRANSLATION_KEYS` にも反映する。

## 5. Constraints
- **Security:** None（ローカル設定のみ。読み込み時に整数・5の倍数・範囲を厳密検証する）。
- **Performance:** 描画コストは従来と同等で、追加のネットワーク通信はない。
- **Architecture:** 検証ロジックは `model/timetable` に置く。`frontend/src` 変更後は `npm --prefix frontend run build` で生成アセットを更新する。

## Assumptions (non-blocking, audited at review)
- `type="time"` は `23:59` までしか入力できないため、終了時刻の入力上限は `23:55`。既存データの `24:00` は読み込み・描画できるが、編集すると `24:00` には戻せない。
- 5の倍数でない分は、保存前のインラインエラーで止める（自動丸めはしない）。
- 5分刻みエラー用の新ラベルを1つ追加する（既存の `invalid_range` メッセージと兼用も可）。
