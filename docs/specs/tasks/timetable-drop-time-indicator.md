# SPEC: タイムテーブル D&D 時のドロップ先時刻表示

## 1. Goal
- タイムテーブル(`TimetableCanvasBoard`)で、左ペインのカードまたは配置済みスロットをドラッグしている間、ドロップ先の開始時刻を時間軸ラベルのハイライト(例: `12:30`)で示す。あわせて隣接バッジに `HH:mm – HH:mm (N分)`(例: `12:30 – 13:00 (30分)`)を表示する。ドラッグ中のカードとプレビュー枠(例: `#75 機能実装フェーズ`)は添付画像の構成に従う。独立したカーソル追従バッジは設けない。

## 2. Non-goals / Out-of-scope
- カンバンボード(`frontend/src/ui/board/`)の D&D 表示。
- スナップ刻み(`snapMinutes`)、最小 15 分、18:00 クランプ、ドロップ確定ロジックの変更。
- 重複の禁止。既存予定との重ね置きは従来どおり許可する。
- 下端リサイズ中の時刻表示。
- 設定項目の追加、`rk_timetable_settings:*` のスキーマ変更、バックエンド/API 変更。

## 3. Acceptance Criteria
- [ ] **Happy Path (新規配置):** Given 左ペインのカードをドラッグ中でポインタがタイムライン上にあるとき、when ポインタを移動すると、then スナップ後の `HH:mm – HH:mm (N分)` が隣接バッジに表示され、離したときに確定する開始時刻・所要時間と一致する。
- [ ] **Happy Path (既存スロット移動):** Given 配置済みスロットをドラッグ中、when タイムライン上を移動すると、then 同形式の時刻がスナップ後の値で更新され、離したときの開始時刻と一致する。
- [ ] **Happy Path (時間軸ハイライト):** Given ドラッグ中でドロップ可能位置にあるとき、when 描画されると、then 時間軸ラベルのうちスナップ後の開始時刻のラベルだけがハイライトされる(終了時刻はハイライトしない)。
- [ ] **Happy Path (重ね置き):** Given ドロップ先が既存スロットと時間帯で重なるとき、when ドラッグすると、then 時刻バッジとハイライトは通常どおり表示され、離すとスロットが配置される。
- [ ] **Error / Boundary (クランプ):** Given ポインタが 18:00 付近またはタイムライン下端を超える位置にあるとき、when ドラッグすると、then 表示時刻は 18:00 にクランプされた値で、確定値と一致する。
- [ ] **Error / Boundary (タイムライン外):** Given ポインタがタイムライン枠外(左ペイン上など、システム上ドロップ不可能な位置)にあるとき、when ドラッグすると、then 時刻バッジとハイライトは表示されない。
- [ ] **Error / Boundary (キャンセル):** Given ドラッグ中、when `Escape` / `pointercancel` / `lostpointercapture` が発生すると、then 時刻バッジとハイライトが消え、スロットは変更されない。
- [ ] **Backward Compatibility / Spec Sync:** Given 既存スイート、when 実行すると、then `timetableDragInteraction.test.ts`, `TimetableCanvasBoard.test.tsx`, `TimetableCardDrawing.test.ts` が通り、`snapMinutes` 1/5/10/15 のスナップ結果は不変で、`docs/specs/timetable-and-focus-timer.md` が同一 PR で更新されている。

## 4. Public Interface / Data Contract
- None(Canvas 描画のみ。保存データ、API、localStorage スキーマは変更しない)。

## 5. Constraints
- **Security:** None(表示のみ)。
- **Performance:** ポインタ移動時の再描画は既存の Canvas 描画経路内で行い、追加の API リクエストは 0 件。

## Handoff
- Unresolved `[ASSUMPTION]`: なし(全項目ユーザー確認済み)。
- 添付画像は、AI 側で直接閲覧できなかったため、ユーザー記述を正とした。
