import { classifyItem } from "./classifier.ts";
import { DEFAULT_TIMEOUT_MS, DEFAULT_USER_AGENT } from "./config.ts";
import { extractSchedules, type ReferenceDate } from "./schedule-parser.ts";
import { decodeHtmlEntities, htmlToLines, normalizeSpaces } from "./text.ts";
import type { EventCategory, FeedSourceId, ScheduleWindow, SubCampaign } from "./types.ts";

const TOPICS_DETAIL_URL_RE =
  /^https:\/\/www\.playonline\.com\/pcd2\/topics\/ff11\/detail\/\d+\/detail\.html$/i;

const SECTION_OR_TP_H4_RE =
  /<strong>\s*【([^】]+)】\s*<\/strong>|<p\b[^>]*\bclass\s*=\s*["'][^"']*\btp_h4\b[^"']*["'][^>]*>([\s\S]*?)<\/p>/gi;

/** Return true if URL points to a PlayOnline TOPICS detail HTML page. */
export function isTopicsDetailUrl(url: string): boolean {
  return TOPICS_DETAIL_URL_RE.test(url);
}

/**
 * Extract individual sub-campaigns (with their official section heading when present)
 * from a PlayOnline TOPICS detail page HTML.
 * Only `<p class="tp_h4">` headings containing "キャンペーン" are included to avoid
 * unrelated subheadings such as "1回目のログイン".
 */
export function extractSubCampaignsFromHtml(html: string): SubCampaign[] {
  const seen = new Set<string>();
  const results: SubCampaign[] = [];
  let currentSection: string | undefined;

  for (const match of html.matchAll(SECTION_OR_TP_H4_RE)) {
    if (match[1] !== undefined) {
      const sec = normalizeSpaces(decodeHtmlEntities(match[1].replace(/<[^>]*>/g, "")));
      currentSection = sec || undefined;
      continue;
    }

    const rawInner = match[2] ?? "";
    const stripped = rawInner.replace(/<[^>]*>/g, "");
    const name = normalizeSpaces(decodeHtmlEntities(stripped));
    if (!name || !name.includes("キャンペーン") || seen.has(name)) {
      continue;
    }
    seen.add(name);

    const entry: SubCampaign = { name };
    if (currentSection) {
      entry.section = currentSection;
    }
    results.push(entry);
  }

  return results;
}

/** Extract the inner HTML of `<div class="topics-detail">` before the footer nav gutter. */
export function extractTopicsDetailBodyHtml(html: string): string {
  const startMatch = html.match(/<div\b[^>]*\bclass\s*=\s*["'][^"']*\btopics-detail\b[^"']*["'][^>]*>/i);
  if (!startMatch || startMatch.index === undefined) {
    return html;
  }
  const afterStart = html.slice(startMatch.index + startMatch[0].length);
  const gutterIdx = afterStart.search(/<div\b[^>]*\bclass\s*=\s*["'][^"']*\bgutter\b[^"']*["'][^>]*>/i);
  const chunk = gutterIdx >= 0 ? afterStart.slice(0, gutterIdx) : afterStart;
  return chunk
    .replace(/<i\b[^>]*\bclass\s*=\s*["'][^"']*\bright-arrow-label\b[^"']*["'][^>]*>[\s\S]*?<\/i>/i, "")
    .replace(/<h4\b[^>]*\bclass\s*=\s*["'][^"']*\btx_topics_tl\b[^"']*["'][^>]*>[\s\S]*?<\/h4>/i, "");
}

function parseRefFromIso(publishedAt: string | null): ReferenceDate {
  const match = publishedAt?.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match?.[1] || !match[2] || !match[3]) {
    return { year: null, month: null, day: null };
  }
  return {
    year: Number.parseInt(match[1], 10),
    month: Number.parseInt(match[2], 10),
    day: Number.parseInt(match[3], 10),
  };
}

export interface DetailScheduleExtraction {
  category: EventCategory;
  schedules: ScheduleWindow[];
}

/**
 * Extract schedule windows and re-evaluate category from a PlayOnline TOPICS detail page HTML.
 * Used when the RSS feed excerpt omits schedule dates (e.g. New Year greeting + event announcements).
 */
export function extractDetailSchedulesFromHtml(
  html: string,
  item: { source: FeedSourceId; title: string; publishedAt: string | null },
): DetailScheduleExtraction {
  const bodyHtml = extractTopicsDetailBodyHtml(html);
  const lines = htmlToLines(bodyHtml);
  const plainText = lines.map((l) => l.text).join("\n");
  const ref = parseRefFromIso(item.publishedAt);
  let category = classifyItem(item.source, item.title, plainText);
  const schedules = extractSchedules(lines, category, ref);
  if (schedules.length > 0 && category === "notice") {
    category = "event";
  }
  return { category, schedules };
}

export interface FetchDetailOptions {
  timeoutMs?: number;
  userAgent?: string;
}

/** Fetch raw HTML of a PlayOnline TOPICS detail page. */
export async function fetchTopicsDetailHtml(
  url: string,
  options: FetchDetailOptions = {},
): Promise<string> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const userAgent = options.userAgent ?? DEFAULT_USER_AGENT;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent": userAgent,
        Accept: "text/html, application/xhtml+xml;q=0.9, */*;q=0.1",
      },
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    return await response.text();
  } finally {
    clearTimeout(timer);
  }
}

/** Fetch a TOPICS detail HTML page and extract its sub-campaigns. */
export async function fetchSubCampaigns(
  url: string,
  options: FetchDetailOptions = {},
): Promise<SubCampaign[]> {
  const html = await fetchTopicsDetailHtml(url, options);
  return extractSubCampaignsFromHtml(html);
}
