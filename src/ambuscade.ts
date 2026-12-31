import { DEFAULT_TIMEOUT_MS, DEFAULT_USER_AGENT } from "./config.ts";
import { decodeHtmlEntities, normalizeSpaces, pad2, pad4 } from "./text.ts";
import type { AmbuscadeInfo } from "./types.ts";

export const AMBUSCADE_WIKI_URL = "https://wiki.ffo.jp/html/35476.html";
export const HALLMARK_WIKI_URL = "https://wiki.ffo.jp/html/35531.html";
export const GALLANTRY_WIKI_URL = "https://wiki.ffo.jp/html/35562.html";
const WIKI_ORIGIN = "https://wiki.ffo.jp";

const ROW_RE = /<tr[^>]*>\s*<th[^>]*>\s*(\d{4})年(\d{1,2})月\s*<\/th>([\s\S]*?)<\/tr>/gi;
const TD_RE = /<td[^>]*>([\s\S]*?)<\/td>/gi;
const HREF_RE = /href\s*=\s*["'](\/html\/\d+\.html)["']/i;
const DATE_RE = /(\d{4})\.(\d{1,2})\.(\d{1,2})/;

function cleanCellText(html: string): string {
  return normalizeSpaces(decodeHtmlEntities(html.replace(/<[^>]*>/g, "")));
}

/**
 * Parse the latest monthly Ambuscade cycle row from https://wiki.ffo.jp/html/35476.html.
 */
export function extractLatestAmbuscadeFromHtml(html: string): AmbuscadeInfo | null {
  let latestCycle = "";
  let latest: AmbuscadeInfo | null = null;

  for (const match of html.matchAll(ROW_RE)) {
    const year = Number.parseInt(match[1] ?? "", 10);
    const month = Number.parseInt(match[2] ?? "", 10);
    if (!Number.isFinite(year) || !Number.isFinite(month) || month < 1 || month > 12) {
      continue;
    }

    const cycle = `${pad4(year)}-${pad2(month)}`;
    if (cycle < latestCycle) {
      continue;
    }

    const cells: string[] = [];
    for (const tdMatch of (match[3] ?? "").matchAll(TD_RE)) {
      cells.push(tdMatch[1] ?? "");
    }

    const dateCell = cells[0] ?? "";
    const dateMatch = dateCell.match(DATE_RE);
    const updatedDate = dateMatch
      ? `${pad4(Number.parseInt(dateMatch[1] ?? "", 10))}-${pad2(Number.parseInt(dateMatch[2] ?? "", 10))}-${pad2(Number.parseInt(dateMatch[3] ?? "", 10))}`
      : null;
    const vuHrefMatch = dateCell.match(HREF_RE);
    const versionUpdateUrl = vuHrefMatch?.[1] ? `${WIKI_ORIGIN}${vuHrefMatch[1]}` : undefined;

    // Older rows may have 3 or 5 columns; chapters occupy the last two cells.
    const ch1Raw = cells.length >= 2 ? (cells[cells.length - 2] ?? "") : "";
    const ch2Raw = cells.length >= 1 ? (cells[cells.length - 1] ?? "") : "";
    const chapter1 = cleanCellText(ch1Raw) || null;
    const chapter2 = cleanCellText(ch2Raw) || null;

    const info: AmbuscadeInfo = {
      cycle,
      updatedDate,
      chapter1,
      chapter2,
      wikiUrl: AMBUSCADE_WIKI_URL,
      hallmarkUrl: HALLMARK_WIKI_URL,
      gallantryUrl: GALLANTRY_WIKI_URL,
    };
    if (versionUpdateUrl) {
      info.versionUpdateUrl = versionUpdateUrl;
    }

    latestCycle = cycle;
    latest = info;
  }

  return latest;
}

export interface FetchAmbuscadeOptions {
  timeoutMs?: number;
  userAgent?: string;
}

/** Fetch the Ambuscade wiki page and parse its latest monthly entry. */
export async function fetchLatestAmbuscade(
  options: FetchAmbuscadeOptions = {},
): Promise<AmbuscadeInfo | null> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const userAgent = options.userAgent ?? DEFAULT_USER_AGENT;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(AMBUSCADE_WIKI_URL, {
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
    return extractLatestAmbuscadeFromHtml(html);
  } finally {
    clearTimeout(timer);
  }
}
