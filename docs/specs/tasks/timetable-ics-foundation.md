# SPEC: Outlook 予定（.ics）パース・JST 正規化・ローカル永続化基盤

> Status: FROZEN (2027-01-02).

## 1. Goal
- Outlook からエクスポートされた `.ics` ファイルをブラウザ内でパースし、対象日の予定を `Asia/Tokyo (JST)` 基準の `CalendarEvent` モデルへ正規化・レイアウト計算できる基盤を構築する。
- 正規化済み予定データをプロジェクト非依存（Redmine インスタンス＋ユーザー単位）の `localStorage` に日付別マップで永続化し、重複日の上書きおよび古い日付の自動クリーンアップを実現する。

## 2. Non-goals / Out-of-scope
- 統合ヘッダーのカレンダー取り込みアイコン・バッジ・クリアメニュー、タイムライン D&D オーバーレイ、トースト通知 UI（PR 2 で実装）。
- `TimetableCanvasBoard` 上への通常予定背景ブロック描画およびタスク配置との視覚的統合（PR 2 で実装）。
- 終日予定の上端チップ帯および `TimetableSettingsModal` の表示設定 ON/OFF（PR 3 で実装）。
- `docs/specs/timetable-and-focus-timer.md` へのユーザー向け機能仕様の追記（UI 公開時の PR 2 / PR 3 で同期）。
- Redmine サーバー（DB / API）への予定送信・保存、予定の Redmine チケット化・タイマー計測・工数記録への組み込み。
- ICS 公開 URL 購読、Microsoft Graph API 連携、Outlook 側への書き戻し。

## 3. Acceptance Criteria
- [ ] **Happy Path（VEVENT 抽出・TZ 正規化・補完）:** Given UTC（`Z`）・Windows タイムゾーン名（例: `Tokyo Standard Time`）・複数日分の `VEVENT`（`SUMMARY` 空または空白のみを含む）と `VTODO`・`VJOURNAL`・`STATUS:CANCELLED` を含む `.ics` テキストおよび対象日一覧、when ICS パース・正規化を実行する、then 対象日と 1 分以上重なる未キャンセルの `VEVENT` のみが `Asia/Tokyo` 基準の `CalendarEvent` として日付別マップへ抽出され、空 `SUMMARY` は `（予定あり）` で補完され、`VTODO` / `VJOURNAL` / `STATUS:CANCELLED` は除外される。
- [ ] **Happy Path（繰り返し展開）:** Given `RRULE`・`EXDATE`・`RECURRENCE-ID` による個別変更を含む `.ics` テキストと対象日一覧、when ICS パース・正規化を実行する、then 対象日範囲に一致する繰り返し予定が展開され、`EXDATE` に該当するインスタンスはスキップされ、`RECURRENCE-ID` で変更されたインスタンスは変更後の時刻・件名で置き換わる。
- [ ] **Happy Path（終日・日またぎ分割・範囲クリッピング・重複レイアウト）:** Given 終日予定、日をまたぐ予定（例: `23:00–01:00`）、タイムライン表示範囲をまたぐ予定（例: `08:30–10:00`）、および同時刻に重複する複数の通常予定、when モデルのクリッピング・レイアウト計算を実行する、then 終日予定は `isAllDay: true` として分離され、日またぎ予定は対象日の `00:00–24:00`（`0..1440` 分）に分割され、表示範囲をまたぐ予定は `rawStart` / `rawEnd` を保持したまま表示範囲へクリップされ（範囲外は除外）、重複する通常予定には均等分割された列位置・列数が算出される。
- [ ] **Happy Path（永続化・重複日上書き・自動クリーンアップ）:** Given `rk_timetable_calendar_events:<instanceBasePath>:user:<userId>` に既存の日付別予定（基準日から 7 日以上前の日付キーと既存の対象日データを含む）が保存されている状態、when 取り込んだ日付別予定をマージ保存し、基準日指定で読み込みまたはクリーンアップを実行する、then 予定が 1 件以上抽出された日付キーは既存配列をクリアして全件上書きされ、抽出結果が 0 件の日付キーおよび取り込みに含まれない保持期間内の日付は維持され、基準日（`today`）から暦日差 7 日以上前（`date <= today - 7日`）の日付キーは自動削除される。
- [ ] **Error / Boundary Case（ファイル入力検証・パース失敗）:** Given `.ics` 以外の拡張子を持つファイル、5MB（`5 * 1024 * 1024` バイト）を超えるファイル、または構文破損した `.ics` テキスト、when 入力検証またはパースを実行する、then 未捕捉例外を投げずに決定的なエラー種別（`invalid_extension` / `file_too_large` / `parse_failed`）を返し、既存の `localStorage` データは変更されない。
- [ ] **Error / Boundary Case（対象日 0 件・破損ストレージ）:** Given 対象日に該当する予定が 0 件の `.ics` テキスト、または `localStorage` に破損 JSON・不正スキーマが保存されている状態、when パースまたはストレージ読み込みを実行する、then 対象日 0 件時はエラーにせず空の結果を返して既存 `localStorage` データを維持し、破損ストレージ読み込み時は例外を投げず空マップへ安全にフォールバックする。
- [ ] **Backward Compatibility & Architecture:** Given 既存の `model/timetable`・`infrastructure/storage/timetableStorage`・アーキテクチャ依存ルール（`ui -> application -> infrastructure -> model`）、when `bash script/ci/frontend-static.sh all` を実行する、then `model` 層が外部 ICS ライブラリ（`ical.js`）・DOM・`localStorage` に依存せず、既存の型チェック・ESLint・アーキテクチャ検査・全 Vitest スイートが通過する。

## 4. Public Interface / Data Contract
- **データモデル（`model/timetable`）:**
  ```ts
  type CalendarEvent = {
    id: string;          // UID + "_" + 開始ISO時刻
    title: string;       // SUMMARY（空の場合は "（予定あり）"）
    startMinutes: number; // 0..1440（00:00 からの経過分数）
    endMinutes: number;   // 0..1440（00:00 からの経過分数）
    rawStart: string;     // 元の開始時刻（HH:mm、ツールチップ表示用）
    rawEnd: string;       // 元の終了時刻（HH:mm、ツールチップ表示用）
    isAllDay: boolean;
    source: 'outlook_ics';
  };
  type CalendarEventsByDate = Record<string, CalendarEvent[]>; // key: "YYYY-MM-DD"
  ```
- **永続化契約（`infrastructure/storage`）:**
  - キー: `rk_timetable_calendar_events:<instanceBasePath>:user:<userId>`（`buildInstanceBasePathFromDataUrl` を使用し、同一 Redmine インスタンス内の全プロジェクトボードで共有・ユーザー別に分離）。
  - 値: JSON 化された `{ version: 1, eventsByDate: CalendarEventsByDate }`（読み込み時にスキーマ・範囲を厳密検証し、不正エントリを破棄）。
- **ファイル検証・パース結果契約（`infrastructure`）:**
  - ファイル拡張子（大文字小文字不問 `.ics`）およびサイズ上限（`5 * 1024 * 1024` バイト）の検証。
  - パース結果は成功（`eventsByDate`・抽出件数・対象日付一覧）または決定的エラーコード（`invalid_extension` | `file_too_large` | `parse_failed`）の判別共用体で返却。
  - RFC 5545 パーサには `ical.js` を採用し、`frontend/src/infrastructure/ics/` に隔離する。

## 5. Constraints
- **Security:** 読み込んだ `.ics` データはブラウザ内のみで処理し、Redmine サーバーや外部 API へ一切送信しない。破損データや巨大ファイルによる DoS を防ぐため 5MB 上限をパース前に適用し、予定本文や `SUMMARY` を `console` へ出力しない。
- **Performance:** `.ics` パースおよび `RRULE` 展開は対象日範囲に限定して打ち切り、無期限繰り返し予定（`UNTIL` / `COUNT` なし）でも無限ループ・フリーズしないこと。
- **Architecture:** `model/timetable` は純粋関数のみ（React / DOM / Storage / `ical.js` 依存禁止）。外部ライブラリおよび `localStorage` 操作は `infrastructure` 層に配置する。
