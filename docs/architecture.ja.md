# 設計・開発ドキュメント

[English](architecture.md) | **日本語**

**FFXI Events Helper** のデータ取得パイプライン、CLI、出力スキーマ、GitHub Actions 運用に関する設計ドキュメントです。Web ビューアの使い方は [README.ja.md](../README.ja.md) を参照してください。

## ドメインモデル

本プロジェクトでは「公式の出来事」と「プレイヤーの行動」を 2 層に分けて扱います。

1. **事実（`items` / `events`）**: PlayOnline の公式 RSS フィードおよび TOPICS 詳細ページから抽出したお知らせ・期間情報。
2. **行動（`todos`）**: 公式イベントや月次サイクルから派生するプレイヤー向け ToDo（個別サブキャンペーン消化、次回バージョンアップに紐づくアンバスケード消化／報酬交換、受取・交換期限、イベント、復帰・割引、メンテ・更新確認）。

## データソース

| 取得元 | URL | 用途 |
| --- | --- | --- |
| PlayOnline TOPICS (RSS 1.0) | `https://www.playonline.com/pcd2/topics/ff11/topics.xml` | キャンペーン・イベント・次回バージョンアップ予告 |
| PlayOnline INFORMATION (RSS 1.0) | `https://www.playonline.com/ff11/polnews/news.xml` | メンテナンス・月次処理・更新情報 |
| TOPICS 詳細ページ | `https://www.playonline.com/pcd2/topics/ff11/detail/{id}/detail.html` | 個別サブキャンペーン名（`キャンペーン` を含む `<p class="tp_h4">`）・公式分類見出し（`<strong>【...】</strong>`）、および RSS 抜粋に載らない開催期間（謹賀新年など）の補完 |
| FF11 用語辞典（キャンペーン一覧） | `https://wiki.ffo.jp/html/34921.html` | 親キャンペーン・サブキャンペーンへの完全一致リンク補完（一致した親ページも辿る。検索フォールバックなし） |
| FF11 用語辞典（アンバスケード） | `https://wiki.ffo.jp/html/35476.html` | 最新月のアンバスケード更新日・一章／二章対象 NM・関連リンク |

> ※ `/pcd/topics/ff11/topics.xml` は 2026 年 5 月で更新停止している旧フィードのため不使用。本文・リンクの `http://www.playonline.com/...` は `https://` に正規化します。

## CLI の使い方（Node.js 26）

**Node.js 26** 以上を前提としています。標準の TypeScript 実行（type stripping）を使うため、ビルド工程や `tsx` は不要です。

```bash
npm install

# RSS 取得・詳細/用語辞典/アンバスケード補完・マージ・iCal 出力
node src/index.ts --out data/schedule.json --ics-out data/schedule.ics
```

### 主なオプション

| オプション | 説明 |
| --- | --- |
| `-o, --out <path>` | JSON 出力先（既存ファイルがある場合は自動で ID マージ） |
| `--ics-out <path>` | RFC 5545 準拠の iCalendar（`.ics`）出力先 |
| `--merge-from <path>` | `--out` 以外の既存 JSON ファイルとマージ |
| `--no-merge` | マージせず `--out` を完全上書き |
| `--prune-days <days>` | マージ時に、最終終了日／公開日が `<days>` 日より古い項目を削除 |
| `--no-details` | TOPICS 詳細ページの取得をスキップ |
| `--no-wiki` | `wiki.ffo.jp` のリンク補完・アンバスケード取得をスキップ |
| `--pretty` / `--compact` | 整形 JSON（デフォルト） / 圧縮 JSON |
| `--topics-file <path>` | ローカル XML を TOPICS として使用（詳細・Wiki 取得は自動スキップ） |
| `--polnews-file <path>` | ローカル XML を INFO として使用（詳細・Wiki 取得は自動スキップ） |

### 検証コマンド

```bash
npm run typecheck
npm test
```

## 出力フォーマット

### JSON（`data/schedule.json`）

- `schemaVersion`: `1`
- `generatedAt`: 生成日時（ISO 8601 UTC）
- `timezone`: `"Asia/Tokyo"`
- `feeds`: 取得元フィードのメタ情報（`id`, `url`, `title`, `itemCount`, `fetchedAt`）
- `items`: `publishedAt` 降順の RSS エントリ
  - `id`: 安定した ID（例: `topics:40551`, `polnews:news27856`）
  - `source`: `"topics"` | `"polnews"`
  - `category`: `"campaign"` | `"event"` | `"maintenance"` | `"update"` | `"notice"`
  - `title`, `url`, `wikiUrl?`, `publishedAt`（`+09:00`）, `summary`
  - `schedules`: 抽出されたスケジュール配列（`label`, `kind`, `precision`, `start`, `end`, `approximate`, `approxYear?`, `approxMonth?`, `approxPart?`, `raw`, `url?`）
  - `subCampaigns?`: `{ name, section?, wikiUrl? }[]`
- `events`: `items[].schedules` を `start` 昇順にフラット化した配列
- `ambuscade?`: `https://wiki.ffo.jp/html/35476.html` から取得した最新月アンバスケード情報（`cycle`, `updatedDate`, `chapter1`, `chapter2`, `wikiUrl`, `hallmarkUrl`, `gallantryUrl`, `versionUpdateUrl?`）
- `todos`: `events` と `ambuscade` から派生した ToDo 配列（`id`, `parentId`, `parentTitle`, `sourceEventId`, `kind`, `title`, `group?`, `note?`, `precision`, `start`, `end`, `approximate`, `approxYear?`, `approxMonth?`, `approxPart?`, `raw`, `officialUrl?`, `wikiUrl?`, `links?`）

### iCalendar（`data/schedule.ics`）

`events` から RFC 5545 準拠で派生生成します。
- CRLF 改行＋UTF-8 75 オクテット単位の安全な行折り返し
- 日時範囲は UTC（`Z`）変換、日付のみの範囲は `VALUE=DATE`＋排他的 `DTEND`（翌日）
- 単一点イベントは `DTEND` を省略
- 確定日のない `month_part`（`2027年1月中旬予定` 等）は除外
- SHA-256 ベースの決定的 `UID` により再取り込み時の重複を防止
- `TRANSP:TRANSPARENT` により長期キャンペーンで予定枠を塞がない

## 差分マージとキャッシュ

PlayOnline RSS の保持件数が少ない（`polnews` 5 件・`topics` 10 件）ため、`--out` 指定時は既存 JSON と `item.id` ベースで自動マージします。
- 同一 ID が RSS に含まれる場合は最新内容で上書き（`publishedAt` が同じなら既存の `subCampaigns` / `wikiUrl` を再利用・保護）。
- RSS から押し出された既存項目は保持（`--prune-days` 指定時のみ古い終了項目を整理）。
- `events` と `todos` はマージ結果から毎回再構築。
- 用語辞典やアンバスケードの取得に失敗した場合は警告ログのみ出力して既存値を保持し、抽出処理は止めません。
- 既存ファイルと比較して実質的なデータ（`items` / `events` / `ambuscade` / `todos` および時刻以外のフィード情報）に変化がない場合は、`generatedAt` と `feeds[].fetchedAt` を維持し、タイムスタンプだけの不要な差分・コミットを防ぎます。

## GitHub Actions

[.github/workflows/fetch-schedule.yml](../.github/workflows/fetch-schedule.yml) は **Node.js 26**（`actions/setup-node@v7`）で 6 時間ごと（UTC）＋手動実行（`workflow_dispatch`）に対応しています。
- `data/schedule.json` と `data/schedule.ics` を Artifact にアップロードします。
- 実質的なスケジュールデータに変化があったときだけ `data/schedule.json` と `data/schedule.ics` を自動コミット＆プッシュするため、コミット履歴を汚さずにマージ履歴の保持と GitHub Pages での最新データ配信を行えます。

## ビューア実装メモ

[index.html](../index.html) は `ffxi-nyzul-helper` と方針を揃えた、外部ライブラリ・ビルド不要の単一 HTML ファイルです。
- JSON 由来の描画はすべて `document.createElement` / `textContent` で行い、`innerHTML` 等の危険な DOM sink は不使用。
- 外部リンクは `http:` / `https:` プロトコルのみ許可。
- 設定ダイアログはネイティブ `<dialog>`（`closedby="any"`＋未対応ブラウザ向けフォールバック）。
- `localStorage` キー: `ffxi-events-helper-prefs-v1`（表示設定）、`ffxi-events-helper-done-v1`（ToDo 完了 ID）。
