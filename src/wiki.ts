import { DEFAULT_TIMEOUT_MS, DEFAULT_USER_AGENT } from "./config.ts";
import { decodeHtmlEntities, normalizeSpaces } from "./text.ts";

export const WIKI_CAMPAIGN_INDEX_URL = "https://wiki.ffo.jp/html/34921.html";
const WIKI_ORIGIN = "https://wiki.ffo.jp";

const ANCHOR_RE = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
const HREF_ATTR_RE = /\bhref\s*=\s*["'](\/html\/\d+\.html)["']/i;
const TITLE_ATTR_RE = /\btitle\s*=\s*["']([^"']*)["']/i;

/** Normalize a Japanese campaign title for exact lookup against wiki.ffo.jp links. */
export function normalizeWikiTitle(input: string): string {
  return normalizeSpaces(decodeHtmlEntities(input))
    .replace(/["'“”‘’「」『』]/g, "")
    .replace(/[～〜]/g, "〜")
    .replace(/／/g, "/")
    .replace(/\s+/g, "")
    .toLowerCase();
}

/**
 * Parse internal `/html/<id>.html` links from a wiki.ffo.jp page into a
 * normalized title -> full HTTPS URL map.
 */
export function extractWikiLinksFromHtml(html: string): Map<string, string> {
  const map = new Map<string, string>();

  for (const match of html.matchAll(ANCHOR_RE)) {
    const attrs = match[1] ?? "";
    const hrefMatch = attrs.match(HREF_ATTR_RE);
    const path = hrefMatch?.[1];
    if (!path) continue;
    const url = `${WIKI_ORIGIN}${path}`;

    const titleMatch = attrs.match(TITLE_ATTR_RE);
    const titleAttr = titleMatch?.[1];
    const textInner = (match[2] ?? "").replace(/<[^>]*>/g, "");

    for (const candidate of [titleAttr, textInner]) {
      if (!candidate) continue;
      const key = normalizeWikiTitle(candidate);
      if (key && !map.has(key)) {
        map.set(key, url);
      }
    }
  }

  return map;
}

export interface FetchWikiOptions {
  timeoutMs?: number;
  userAgent?: string;
}

/** Fetch a wiki.ffo.jp HTML page and return its normalized link map. */
export async function fetchWikiLinkMap(
  url: string,
  options: FetchWikiOptions = {},
): Promise<Map<string, string>> {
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
    return extractWikiLinksFromHtml(html);
  } finally {
    clearTimeout(timer);
  }
}
