# Architecture & Developer Guide

**English** | [日本語](architecture.ja.md)

This document describes the data pipeline, extraction CLI, output schema, and GitHub Actions setup for **FFXI Events Helper**. For end-user instructions on using the web viewer, see [README.md](../README.md).

## Domain Model

The project separates official announcements from player actions across two layers:

1. **Facts (`items` / `events`)**: Official announcements and parsed schedule windows extracted from PlayOnline RSS feeds and TOPICS detail pages.
2. **Actions (`todos`)**: Player-oriented ToDos derived from those events and monthly game cycles (sub-campaigns, Ambuscade play/reward exchange tied to the next monthly version update, login/reward reception deadlines, seasonal events, welcome-back/discounts, and maintenance/update reminders).

## Data Sources

| Source | URL | Purpose |
| --- | --- | --- |
| PlayOnline TOPICS (RSS 1.0) | `https://www.playonline.com/pcd2/topics/ff11/topics.xml` | Campaigns, events, next version update notices |
| PlayOnline INFORMATION (RSS 1.0) | `https://www.playonline.com/ff11/polnews/news.xml` | Maintenance, monthly processing, hotfix updates |
| TOPICS Detail Pages | `https://www.playonline.com/pcd2/topics/ff11/detail/{id}/detail.html` | Sub-campaign names (`<p class="tp_h4">` containing `キャンペーン`), official section headings (`<strong>【...】</strong>`), and schedule windows omitted from RSS excerpts (e.g. New Year event notices) |
| FF11 用語辞典 (Campaign Index) | `https://wiki.ffo.jp/html/34921.html` | Exact-match wiki links for parent campaigns and sub-campaigns (follows matching parent wiki pages; no search fallback) |
| FF11 用語辞典 (Ambuscade) | `https://wiki.ffo.jp/html/35476.html` | Latest monthly Ambuscade update date, Chapter 1/2 NM names, and related wiki links |

> The legacy pre-renewal feed `/pcd/topics/ff11/topics.xml` stopped updating in May 2026 and is intentionally not used. Legacy `http://www.playonline.com/...` item URLs are normalized to `https://`.

## CLI Usage (Node.js 26)

Requires **Node.js 26** or later. TypeScript is executed natively via Node type stripping—no build step or `tsx` is required.

```bash
npm install

# Fetch live feeds, enrich details/wiki/Ambuscade, merge into JSON, and export iCal
node src/index.ts --out data/schedule.json --ics-out data/schedule.ics
```

### Options

| Option | Description |
| --- | --- |
| `-o, --out <path>` | Write JSON output to a file (auto-merges if the file already exists) |
| `--ics-out <path>` | Write RFC 5545 iCalendar (`.ics`) output to a file |
| `--merge-from <path>` | Merge against an existing JSON at `<path>` instead of `--out` |
| `--no-merge` | Overwrite `--out` without merging existing items |
| `--prune-days <days>` | When merging, drop items whose latest schedule/published timestamp is older than `<days>` days |
| `--no-details` | Skip fetching TOPICS campaign detail HTML pages |
| `--no-wiki` | Skip fetching `wiki.ffo.jp` links and Ambuscade metadata |
| `--pretty` / `--compact` | Pretty-print JSON (default) or minify output |
| `--topics-file <path>` | Read topics RSS XML from a local file (disables detail/wiki HTTP calls) |
| `--polnews-file <path>` | Read polnews RSS XML from a local file (disables detail/wiki HTTP calls) |

### Verification Commands

```bash
npm run typecheck
npm test
```

## Output Formats

### JSON (`data/schedule.json`)

- `schemaVersion`: `1`
- `generatedAt`: Generation timestamp (ISO 8601 UTC)
- `timezone`: `"Asia/Tokyo"`
- `feeds`: Metadata for each fetched RSS feed (`id`, `url`, `title`, `itemCount`, `fetchedAt`)
- `items`: RSS entries sorted by `publishedAt` descending
  - `id`: Stable identifier (e.g. `topics:40551`, `polnews:news27856`)
  - `source`: `"topics"` | `"polnews"`
  - `category`: `"campaign"` | `"event"` | `"maintenance"` | `"update"` | `"notice"`
  - `title`, `url`, `wikiUrl?`, `publishedAt` (`+09:00`), `summary`
  - `schedules`: Extracted schedule windows (`label`, `kind`, `precision`, `start`, `end`, `approximate`, `approxYear?`, `approxMonth?`, `approxPart?`, `raw`, `url?`)
  - `subCampaigns?`: `{ name, section?, wikiUrl? }[]`
- `events`: Flattened view of `items[].schedules` sorted by `start` ascending
- `ambuscade?`: Latest monthly Ambuscade info (`cycle`, `updatedDate`, `chapter1`, `chapter2`, `wikiUrl`, `hallmarkUrl`, `gallantryUrl`, `versionUpdateUrl?`)
- `todos`: Derived player-oriented ToDos (`id`, `parentId`, `parentTitle`, `sourceEventId`, `kind`, `title`, `group?`, `note?`, `precision`, `start`, `end`, `approximate`, `approxYear?`, `approxMonth?`, `approxPart?`, `raw`, `officialUrl?`, `wikiUrl?`, `links?`)

### iCalendar (`data/schedule.ics`)

Derived from `events` in RFC 5545 format:
- CRLF line endings and UTF-8 75-octet safe line folding
- Datetime ranges converted to UTC (`Z`); date-only ranges use `VALUE=DATE` with exclusive `DTEND`
- Point-in-time events omit `DTEND`
- Approximate `month_part` schedules (e.g. `2027年1月中旬予定`) are excluded to avoid fake calendar dates
- Deterministic SHA-256 `UID`s prevent duplicate calendar entries on repeated runs
- `TRANSP:TRANSPARENT` keeps multi-week campaigns from marking calendars as busy

## Incremental Merge & Caching

Because PlayOnline RSS feeds only contain a small window of recent entries (5 items for `polnews`, 10 items for `topics`), `--out` automatically merges with the existing JSON file by `item.id`:
- Matching IDs are updated with the latest RSS data (while preserving previously resolved `subCampaigns` / `wikiUrl` when `publishedAt` is unchanged).
- Items that rotated off the RSS feed remain preserved unless pruned with `--prune-days`.
- `events` and `todos` are rebuilt cleanly from the merged state on every run.
- Existing `ambuscade` metadata is kept if a temporary wiki fetch error occurs.
- If no substantive content (`items`, `events`, `ambuscade`, `todos`, or non-timestamp feed metadata) changed compared to the existing file, `generatedAt` and `feeds[].fetchedAt` are preserved so scheduled runs only create commits when data actually changes.

## GitHub Actions

[.github/workflows/fetch-schedule.yml](../.github/workflows/fetch-schedule.yml) runs on **Node.js 26** (`actions/setup-node@v7`) every 6 hours (UTC) and supports manual execution via `workflow_dispatch`.
- Uploads `data/schedule.json` and `data/schedule.ics` as workflow artifacts.
- Automatically commits and pushes `data/schedule.json` and `data/schedule.ics` only when actual schedule data changes, keeping commit history clean while preserving merged history across runs and serving updates on GitHub Pages.

## Viewer Implementation Notes

[index.html](../index.html) is a single self-contained HTML file with no external libraries or build step, matching the design direction of `ffxi-nyzul-helper`:
- All JSON-derived content is rendered via `document.createElement` and `textContent` (no unsafe HTML sinks).
- External URLs are validated to allow only `http:` / `https:`.
- Settings modal uses native `<dialog>` with `closedby="any"` and a pointer fallback.
- Browser storage keys: `ffxi-events-helper-prefs-v1` (UI preferences) and `ffxi-events-helper-done-v1` (completed ToDo IDs).
