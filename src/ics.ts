import { createHash } from "node:crypto";
import type { EventCategory, FlatScheduleEvent, ScheduleOutput } from "./types.ts";

const MAX_OCTETS = 75;

const GENERIC_LABELS = new Set([
  "開催期間",
  "実施期間",
  "日時",
  "予定時期",
]);

const CATEGORY_LABELS: Record<EventCategory, string> = {
  campaign: "キャンペーン",
  event: "イベント",
  maintenance: "メンテナンス",
  update: "アップデート",
  notice: "お知らせ",
};

/** Escape text values per RFC 5545 §3.3.11. */
export function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\r\n|\r|\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

/**
 * Fold a single content line to at most 75 UTF-8 octets per RFC 5545 §3.1,
 * never splitting a Unicode scalar value (code point) across lines.
 */
export function foldIcsLine(line: string): string {
  const encoder = new TextEncoder();
  if (encoder.encode(line).length <= MAX_OCTETS) {
    return line;
  }

  const lines: string[] = [];
  let current = "";
  let currentBytes = 0;

  for (const ch of line) {
    const chBytes = encoder.encode(ch).length;
    const limit = lines.length === 0 ? MAX_OCTETS : MAX_OCTETS - 1;
    if (currentBytes + chBytes > limit && current.length > 0) {
      lines.push(current);
      current = ch;
      currentBytes = chBytes;
    } else {
      current += ch;
      currentBytes += chBytes;
    }
  }

  if (current.length > 0) {
    lines.push(current);
  }

  return lines.join("\r\n ");
}

function formatUtcBasic(isoOrMs: string | number): string {
  const ms = typeof isoOrMs === "number" ? isoOrMs : Date.parse(isoOrMs);
  if (Number.isNaN(ms)) {
    throw new Error(`Invalid timestamp for iCalendar: ${String(isoOrMs)}`);
  }
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${String(d.getUTCFullYear()).padStart(4, "0")}` +
    `${pad(d.getUTCMonth() + 1)}` +
    `${pad(d.getUTCDate())}T` +
    `${pad(d.getUTCHours())}` +
    `${pad(d.getUTCMinutes())}` +
    `${pad(d.getUTCSeconds())}Z`
  );
}

function formatDateCompact(dateStr: string): string {
  return dateStr.replace(/-/g, "");
}

/** Add 1 calendar day to YYYY-MM-DD (used for exclusive DTEND with VALUE=DATE). */
function addOneDay(dateStr: string): string {
  const match = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) {
    throw new Error(`Invalid date string for iCalendar: ${dateStr}`);
  }
  const year = Number.parseInt(match[1] ?? "", 10);
  const month = Number.parseInt(match[2] ?? "", 10);
  const day = Number.parseInt(match[3] ?? "", 10);
  const d = new Date(Date.UTC(year, month - 1, day + 1));
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${String(d.getUTCFullYear()).padStart(4, "0")}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`;
}

function buildStableUid(ev: FlatScheduleEvent): string {
  const key = [
    ev.itemId,
    ev.label ?? "",
    ev.start ?? "",
    ev.end ?? "",
    ev.url,
  ].join("|");
  const digest = createHash("sha256").update(key).digest("hex").slice(0, 16);
  const safeId = ev.itemId.replace(/[^a-zA-Z0-9._-]+/g, "-");
  return `${safeId}-${digest}@ffxi-events-helper.local`;
}

function buildSummary(ev: FlatScheduleEvent): string {
  if (ev.label && !GENERIC_LABELS.has(ev.label)) {
    return `${ev.itemTitle}（${ev.label}）`;
  }
  return ev.itemTitle;
}

function buildDescription(ev: FlatScheduleEvent): string {
  const parts: string[] = [];
  parts.push(`種別: ${CATEGORY_LABELS[ev.category]}`);
  if (ev.label) {
    parts.push(`項目: ${ev.label}`);
  }
  parts.push(`期間表記: ${ev.raw}`);
  if (ev.approximate) {
    parts.push("※開始・終了時刻は前後する可能性があります。");
  }
  if (ev.subCampaigns && ev.subCampaigns.length > 0) {
    parts.push(`対象キャンペーン (${ev.subCampaigns.length}件):`);
    for (const sub of ev.subCampaigns) {
      parts.push(`・${sub.name}`);
    }
  }
  if (ev.wikiUrl) {
    parts.push(`FF11用語辞典: ${ev.wikiUrl}`);
  }
  parts.push(`出典: ${ev.source === "polnews" ? "PlayOnline INFORMATION" : "PlayOnline TOPICS"}`);
  parts.push(`公式ページ: ${ev.url}`);
  return parts.join("\n");
}

/**
 * Convert a ScheduleOutput JSON structure into an RFC 5545 iCalendar (.ics) string.
 * Approximate `month_part` schedules (e.g. "2027年1月中旬予定") are omitted because
 * they lack an exact calendar date.
 */
export function buildIcsCalendar(output: ScheduleOutput): string {
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//ffxi-events-helper//PlayOnline RSS Schedule//JA",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "X-WR-CALNAME:FFXI Events Helper",
    `X-WR-TIMEZONE:${output.timezone}`,
  ];

  const fallbackStamp = formatUtcBasic(output.generatedAt);

  for (const ev of output.events) {
    // Skip schedules without a concrete date/datetime (e.g. "1月中旬予定")
    if (ev.precision === "month_part" || !ev.start) {
      continue;
    }

    const dtStamp = ev.publishedAt ? formatUtcBasic(ev.publishedAt) : fallbackStamp;

    lines.push("BEGIN:VEVENT");
    lines.push(`UID:${buildStableUid(ev)}`);
    lines.push(`DTSTAMP:${dtStamp}`);

    if (ev.precision === "date") {
      lines.push(`DTSTART;VALUE=DATE:${formatDateCompact(ev.start)}`);
      if (ev.kind === "range" && ev.end) {
        lines.push(`DTEND;VALUE=DATE:${addOneDay(ev.end)}`);
      } else {
        lines.push(`DTEND;VALUE=DATE:${addOneDay(ev.start)}`);
      }
    } else {
      lines.push(`DTSTART:${formatUtcBasic(ev.start)}`);
      if (ev.kind === "range" && ev.end) {
        lines.push(`DTEND:${formatUtcBasic(ev.end)}`);
      }
    }

    lines.push(`SUMMARY:${escapeIcsText(buildSummary(ev))}`);
    lines.push(`DESCRIPTION:${escapeIcsText(buildDescription(ev))}`);
    lines.push(`CATEGORIES:${escapeIcsText(CATEGORY_LABELS[ev.category])}`);
    lines.push(`URL:${ev.url}`);
    lines.push("TRANSP:TRANSPARENT");
    lines.push("END:VEVENT");
  }

  lines.push("END:VCALENDAR");
  return `${lines.map(foldIcsLine).join("\r\n")}\r\n`;
}
