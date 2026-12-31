import { XMLParser } from "fast-xml-parser";
import { DEFAULT_TIMEOUT_MS, DEFAULT_USER_AGENT } from "./config.ts";
import { decodeHtmlEntities } from "./text.ts";
import type { FeedSourceId, ParsedFeed, RawFeedItem } from "./types.ts";

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  trimValues: true,
  parseTagValue: false,
  parseAttributeValue: false,
  processEntities: true,
  isArray: (tagName) => tagName === "item",
});

function asText(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  if (value && typeof value === "object" && "#text" in value) {
    const inner = (value as { "#text"?: unknown })["#text"];
    return typeof inner === "string" ? inner : "";
  }
  return "";
}

/**
 * Parse an RDF/RSS 1.0 (or RSS 2.0) XML string into a normalized ParsedFeed.
 */
export function parseRssXml(
  xml: string,
  id: FeedSourceId,
  url: string,
  fetchedAt = new Date().toISOString(),
): ParsedFeed {
  const parsed = xmlParser.parse(xml) as Record<string, unknown>;

  const rdfRoot = parsed["rdf:RDF"] as Record<string, unknown> | undefined;
  const rssRoot = parsed["rss"] as Record<string, unknown> | undefined;
  const root = rdfRoot ?? (rssRoot?.["channel"] as Record<string, unknown> | undefined);

  if (!root || typeof root !== "object") {
    throw new Error(`Unsupported or invalid RSS XML for feed "${id}" (${url})`);
  }

  const channel = (rdfRoot?.["channel"] as Record<string, unknown> | undefined) ?? root;
  const channelTitle = decodeHtmlEntities(asText(channel["title"])).trim();

  const rawItems = (root["item"] as unknown[] | undefined) ?? [];
  const items: RawFeedItem[] = [];

  for (const entry of rawItems) {
    if (!entry || typeof entry !== "object") {
      continue;
    }
    const obj = entry as Record<string, unknown>;
    const title = decodeHtmlEntities(asText(obj["title"])).trim();
    const link = asText(obj["link"]).trim() || asText(obj["@_rdf:about"]).trim();
    const description = asText(obj["description"]);
    const dcDateRaw = asText(obj["dc:date"]).trim() || asText(obj["pubDate"]).trim();

    if (!title && !link) {
      continue;
    }

    items.push({
      title,
      link,
      description,
      dcDate: dcDateRaw || null,
    });
  }

  return {
    id,
    url,
    title: channelTitle || id,
    items,
    fetchedAt,
  };
}

export interface FetchFeedOptions {
  timeoutMs?: number;
  userAgent?: string;
}

/** Fetch an RSS feed over HTTP(S) and parse it. */
export async function fetchRssFeed(
  id: FeedSourceId,
  url: string,
  options: FetchFeedOptions = {},
): Promise<ParsedFeed> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const userAgent = options.userAgent ?? DEFAULT_USER_AGENT;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent": userAgent,
        Accept: "application/rss+xml, application/rdf+xml, application/xml, text/xml;q=0.9, */*;q=0.1",
      },
    });

    if (!response.ok) {
      throw new Error(`Failed to fetch feed "${id}" (${url}): HTTP ${response.status}`);
    }

    const xml = await response.text();
    return parseRssXml(xml, id, url, new Date().toISOString());
  } finally {
    clearTimeout(timer);
  }
}
