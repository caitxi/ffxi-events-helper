import { DEFAULT_TIMEOUT_MS, DEFAULT_USER_AGENT } from "./config.ts";
import { decodeHtmlEntities, normalizeSpaces } from "./text.ts";
import type { SubCampaign } from "./types.ts";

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

export interface FetchDetailOptions {
  timeoutMs?: number;
  userAgent?: string;
}

/** Fetch a TOPICS detail HTML page and extract its sub-campaigns. */
export async function fetchSubCampaigns(
  url: string,
  options: FetchDetailOptions = {},
): Promise<SubCampaign[]> {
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

    const html = await response.text();
    return extractSubCampaignsFromHtml(html);
  } finally {
    clearTimeout(timer);
  }
}
