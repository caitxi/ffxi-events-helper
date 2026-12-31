import { isDeepStrictEqual } from "node:util";
import { fetchLatestAmbuscade, type FetchAmbuscadeOptions } from "./ambuscade.ts";
import { classifyItem } from "./classifier.ts";
import { OFFICIAL_FEEDS, type FeedDefinition } from "./config.ts";
import {
  extractDetailSchedulesFromHtml,
  extractSubCampaignsFromHtml,
  fetchTopicsDetailHtml,
  isTopicsDetailUrl,
  type FetchDetailOptions,
} from "./detail.ts";
import { fetchRssFeed, type FetchFeedOptions } from "./rss.ts";
import { extractSchedules } from "./schedule-parser.ts";
import { htmlToLines, parsePublishedAt, toSummary } from "./text.ts";
import { deriveTodos } from "./todos.ts";
import {
  fetchWikiLinkMap,
  normalizeWikiTitle,
  WIKI_CAMPAIGN_INDEX_URL,
  type FetchWikiOptions,
} from "./wiki.ts";
import type {
  FeedMeta,
  FeedSourceId,
  FlatScheduleEvent,
  ParsedFeed,
  ScheduleItem,
  ScheduleOutput,
  SubCampaign,
} from "./types.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Upgrade legacy http://www.playonline.com URLs to https://. */
export function normalizePlayOnlineUrl(url: string): string {
  return url.replace(/^http:\/\/www\.playonline\.com\//i, "https://www.playonline.com/");
}

/** Build a stable item ID from its source and canonical URL. */
export function deriveItemId(source: FeedSourceId, url: string): string {
  if (source === "topics") {
    const detailMatch = url.match(/\/detail\/(\d+)\//);
    if (detailMatch?.[1]) {
      return `topics:${detailMatch[1]}`;
    }
  }
  if (source === "polnews") {
    const newsMatch = url.match(/\/(news\d+)\.shtml/i);
    if (newsMatch?.[1]) {
      return `polnews:${newsMatch[1].toLowerCase()}`;
    }
  }
  const slug = url
    .replace(/^https?:\/\//i, "")
    .replace(/[^a-zA-Z0-9._-]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return `${source}:${slug}`;
}

function compareNullableAsc(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a.localeCompare(b);
}

function compareNullableDesc(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return b.localeCompare(a);
}

function flattenEvents(items: ScheduleItem[]): FlatScheduleEvent[] {
  const events: FlatScheduleEvent[] = [];
  for (const item of items) {
    for (const sched of item.schedules) {
      const ev: FlatScheduleEvent = {
        itemId: item.id,
        source: item.source,
        category: item.category,
        itemTitle: item.title,
        label: sched.label,
        url: sched.url ? normalizePlayOnlineUrl(sched.url) : item.url,
        kind: sched.kind,
        precision: sched.precision,
        start: sched.start,
        end: sched.end,
        approximate: sched.approximate,
        raw: sched.raw,
        publishedAt: item.publishedAt,
      };
      if (sched.approxYear !== undefined) ev.approxYear = sched.approxYear;
      if (sched.approxMonth !== undefined) ev.approxMonth = sched.approxMonth;
      if (sched.approxPart !== undefined) ev.approxPart = sched.approxPart;
      if (item.wikiUrl) ev.wikiUrl = item.wikiUrl;
      if (item.subCampaigns && item.subCampaigns.length > 0) {
        ev.subCampaigns = item.subCampaigns;
      }
      events.push(ev);
    }
  }

  events.sort((a, b) => {
    const startCmp = compareNullableAsc(a.start, b.start);
    if (startCmp !== 0) return startCmp;
    return compareNullableDesc(a.publishedAt, b.publishedAt);
  });

  return events;
}

/** Convert parsed RSS feeds into the unified ScheduleOutput JSON object. */
export function buildScheduleOutput(
  parsedFeeds: ParsedFeed[],
  generatedAt = new Date().toISOString(),
): ScheduleOutput {
  const feeds: FeedMeta[] = [];
  const itemsById = new Map<string, ScheduleItem>();

  for (const feed of parsedFeeds) {
    feeds.push({
      id: feed.id,
      url: feed.url,
      title: feed.title,
      itemCount: feed.items.length,
      fetchedAt: feed.fetchedAt,
    });

    for (const raw of feed.items) {
      const url = normalizePlayOnlineUrl(raw.link);
      const id = deriveItemId(feed.id, url);
      const lines = htmlToLines(raw.description);
      const plainText = lines.map((l) => l.text).join("\n");
      const pub = parsePublishedAt(raw.dcDate);
      const category = classifyItem(feed.id, raw.title, plainText);
      const schedules = extractSchedules(lines, category, {
        year: pub.year,
        month: pub.month,
        day: pub.day,
      });

      const item: ScheduleItem = {
        id,
        source: feed.id,
        category,
        title: raw.title,
        url,
        publishedAt: pub.iso,
        schedules,
        summary: toSummary(lines),
      };

      itemsById.set(id, item);
    }
  }

  const items = Array.from(itemsById.values()).sort((a, b) =>
    compareNullableDesc(a.publishedAt, b.publishedAt),
  );

  return {
    schemaVersion: 1,
    generatedAt,
    timezone: "Asia/Tokyo",
    feeds,
    items,
    events: flattenEvents(items),
  };
}

function getScheduleEndMs(sched: ScheduleItem["schedules"][number]): number | null {
  if (sched.precision === "month_part") {
    if (!sched.approxYear || !sched.approxMonth) return null;
    // Last millisecond of the approximate month in JST (+09:00)
    const endUtc = Date.UTC(sched.approxYear, sched.approxMonth, 0, 14, 59, 59, 999);
    return endUtc;
  }

  const target = sched.end ?? sched.start;
  if (!target) return null;

  if (sched.precision === "date") {
    const ms = Date.parse(`${target}T23:59:59+09:00`);
    return Number.isNaN(ms) ? null : ms;
  }

  const ms = Date.parse(target);
  return Number.isNaN(ms) ? null : ms;
}

function getItemLatestMs(item: ScheduleItem): number | null {
  let latest: number | null = null;
  for (const sched of item.schedules) {
    const ms = getScheduleEndMs(sched);
    if (ms !== null && (latest === null || ms > latest)) {
      latest = ms;
    }
  }
  if (latest !== null) return latest;

  if (item.publishedAt) {
    const pubMs = Date.parse(item.publishedAt);
    return Number.isNaN(pubMs) ? null : pubMs;
  }
  return null;
}

export interface MergeOptions {
  /** Drop items whose latest schedule/published timestamp is older than this many days */
  pruneDays?: number;
  /** Reference time in epoch ms for pruning (defaults to Date.parse(incoming.generatedAt)) */
  nowMs?: number;
}

function mergeSubCampaigns(
  prevList: SubCampaign[] | undefined,
  nextList: SubCampaign[] | undefined,
): SubCampaign[] | undefined {
  if (!nextList || nextList.length === 0) {
    return prevList && prevList.length > 0 ? prevList : undefined;
  }
  if (!prevList || prevList.length === 0) {
    return nextList;
  }
  const prevByName = new Map(prevList.map((s) => [s.name, s]));
  return nextList.map((sub) => {
    const prev = prevByName.get(sub.name);
    if (!prev) return sub;
    const merged: SubCampaign = { name: sub.name };
    const section = sub.section ?? prev.section;
    if (section) {
      merged.section = section;
    }
    const wikiUrl = sub.wikiUrl ?? prev.wikiUrl;
    if (wikiUrl) {
      merged.wikiUrl = wikiUrl;
    }
    return merged;
  });
}

function extractComparableContent(output: ScheduleOutput) {
  return {
    schemaVersion: output.schemaVersion,
    timezone: output.timezone,
    feeds: output.feeds.map(({ id, url, title, itemCount }) => ({
      id,
      url,
      title,
      itemCount,
    })),
    items: output.items,
    events: output.events,
    ambuscade: output.ambuscade ?? null,
    todos: output.todos ?? null,
  };
}

/**
 * Merge newly fetched RSS output into an existing ScheduleOutput by stable `item.id`.
 * Incoming items overwrite existing items with the same ID so schedule corrections apply,
 * while items that have rotated out of the RSS feeds are preserved.
 * When no substantive data changes, `generatedAt` and `feeds` timestamps are preserved
 * so automated runs do not emit timestamp-only diffs.
 */
export function mergeScheduleOutputs(
  existing: ScheduleOutput | null,
  incoming: ScheduleOutput,
  options: MergeOptions = {},
): ScheduleOutput {
  const itemsById = new Map<string, ScheduleItem>();

  if (existing) {
    for (const item of existing.items) {
      itemsById.set(item.id, item);
    }
  }

  for (const item of incoming.items) {
    const prev = itemsById.get(item.id);
    if (prev && prev.publishedAt === item.publishedAt) {
      const mergedItem: ScheduleItem = { ...item };
      if (mergedItem.schedules.length === 0 && prev.schedules.length > 0) {
        mergedItem.schedules = prev.schedules;
        if (mergedItem.category === "notice" && prev.category !== "notice") {
          mergedItem.category = prev.category;
        }
      }
      if (!mergedItem.wikiUrl && prev.wikiUrl) {
        mergedItem.wikiUrl = prev.wikiUrl;
      }
      const mergedSubs = mergeSubCampaigns(prev.subCampaigns, item.subCampaigns);
      if (mergedSubs) {
        mergedItem.subCampaigns = mergedSubs;
      }
      itemsById.set(item.id, mergedItem);
    } else {
      itemsById.set(item.id, item);
    }
  }

  let items = Array.from(itemsById.values());

  if (options.pruneDays !== undefined && options.pruneDays > 0) {
    const refMs =
      options.nowMs ??
      (Number.isNaN(Date.parse(incoming.generatedAt))
        ? Date.now()
        : Date.parse(incoming.generatedAt));
    const cutoffMs = refMs - options.pruneDays * DAY_MS;

    items = items.filter((item) => {
      const latestMs = getItemLatestMs(item);
      // Keep items whose timestamp cannot be determined rather than dropping unexpectedly
      return latestMs === null || latestMs >= cutoffMs;
    });
  }

  items.sort((a, b) => compareNullableDesc(a.publishedAt, b.publishedAt));

  const merged: ScheduleOutput = {
    schemaVersion: 1,
    generatedAt: incoming.generatedAt,
    timezone: "Asia/Tokyo",
    feeds: incoming.feeds,
    items,
    events: flattenEvents(items),
  };
  const amb = incoming.ambuscade ?? existing?.ambuscade;
  if (amb) {
    merged.ambuscade = amb;
  }
  merged.todos = deriveTodos(merged);

  if (
    existing &&
    isDeepStrictEqual(extractComparableContent(existing), extractComparableContent(merged))
  ) {
    merged.generatedAt = existing.generatedAt;
    merged.feeds = existing.feeds;
  }

  return merged;
}

export interface EnrichDetailsResult {
  output: ScheduleOutput;
  fetchedCount: number;
  subCampaignCount: number;
}

/**
 * Fetch TOPICS detail pages for campaign items (to populate `subCampaigns`)
 * and for TOPICS items with no schedules in the RSS excerpt (to recover schedules
 * that only appear on the detail page, such as New Year event notices).
 * Reuses cached values when `existing` has the same `publishedAt`.
 * Failures on individual detail pages are logged as warnings and skipped.
 */
export async function enrichCampaignDetails(
  output: ScheduleOutput,
  existing: ScheduleOutput | null,
  options: FetchDetailOptions = {},
): Promise<EnrichDetailsResult> {
  const existingById = new Map<string, ScheduleItem>();
  if (existing) {
    for (const item of existing.items) {
      existingById.set(item.id, item);
    }
  }

  let fetchedCount = 0;
  let subCampaignCount = 0;
  const items: ScheduleItem[] = [];

  for (const item of output.items) {
    const isCampaign = item.category === "campaign";
    const needsDetailSchedule = item.schedules.length === 0;
    if ((!isCampaign && !needsDetailSchedule) || !isTopicsDetailUrl(item.url)) {
      items.push(item);
      continue;
    }

    const prev = existingById.get(item.id);
    const samePublished = prev?.publishedAt === item.publishedAt;

    if (isCampaign) {
      const hasAllSections =
        prev?.subCampaigns &&
        prev.subCampaigns.length > 0 &&
        prev.subCampaigns.every((s) => s.section !== undefined);
      const hasSchedules = !needsDetailSchedule || Boolean(prev?.schedules && prev.schedules.length > 0);
      if (samePublished && prev?.subCampaigns && prev.subCampaigns.length > 0 && hasAllSections && hasSchedules) {
        subCampaignCount += prev.subCampaigns.length;
        const kept: ScheduleItem = { ...item, subCampaigns: prev.subCampaigns };
        if (needsDetailSchedule && prev.schedules.length > 0) {
          kept.schedules = prev.schedules;
        }
        if (!kept.wikiUrl && prev.wikiUrl) kept.wikiUrl = prev.wikiUrl;
        items.push(kept);
        continue;
      }
    } else if (samePublished && prev && prev.schedules.length > 0) {
      const kept: ScheduleItem = {
        ...item,
        category: prev.category,
        schedules: prev.schedules,
      };
      if (!kept.wikiUrl && prev.wikiUrl) kept.wikiUrl = prev.wikiUrl;
      if (prev.subCampaigns && prev.subCampaigns.length > 0) {
        kept.subCampaigns = prev.subCampaigns;
        subCampaignCount += prev.subCampaigns.length;
      }
      items.push(kept);
      continue;
    }

    try {
      const html = await fetchTopicsDetailHtml(item.url, options);
      fetchedCount += 1;

      const updated: ScheduleItem = { ...item };
      if (samePublished && !updated.wikiUrl && prev?.wikiUrl) {
        updated.wikiUrl = prev.wikiUrl;
      }

      if (needsDetailSchedule) {
        const detailResult = extractDetailSchedulesFromHtml(html, item);
        if (detailResult.schedules.length > 0) {
          updated.schedules = detailResult.schedules;
          updated.category = detailResult.category;
        }
      }

      if (updated.category === "campaign") {
        const subCampaigns = extractSubCampaignsFromHtml(html);
        if (subCampaigns.length > 0) {
          subCampaignCount += subCampaigns.length;
          updated.subCampaigns = samePublished
            ? (mergeSubCampaigns(prev?.subCampaigns, subCampaigns) ?? subCampaigns)
            : subCampaigns;
        }
      }

      items.push(updated);
    } catch (error: unknown) {
      console.error(
        `Warning: failed to fetch detail page for ${item.id} (${item.url}): ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      items.push(item);
    }
  }

  return {
    output: {
      ...output,
      items,
      events: flattenEvents(items),
    },
    fetchedCount,
    subCampaignCount,
  };
}

export interface EnrichWikiResult {
  output: ScheduleOutput;
  fetchedPages: number;
  resolvedLinks: number;
}

/**
 * Resolve exact FF11 用語辞典 (wiki.ffo.jp) URLs for campaign items and their sub-campaigns,
 * starting from https://wiki.ffo.jp/html/34921.html and following matching parent campaign pages.
 * No search URL fallback is used when no exact match exists.
 */
export async function enrichWikiLinks(
  output: ScheduleOutput,
  existing: ScheduleOutput | null,
  options: FetchWikiOptions = {},
): Promise<EnrichWikiResult> {
  const existingById = new Map<string, ScheduleItem>();
  if (existing) {
    for (const item of existing.items) {
      existingById.set(item.id, item);
    }
  }

  // Carry over cached wikiUrl values first
  const seededItems: ScheduleItem[] = output.items.map((item) => {
    const prev = existingById.get(item.id);
    if (!prev || prev.publishedAt !== item.publishedAt) return item;
    const next: ScheduleItem = { ...item };
    if (!next.wikiUrl && prev.wikiUrl) {
      next.wikiUrl = prev.wikiUrl;
    }
    if (next.subCampaigns && prev.subCampaigns) {
      const merged = mergeSubCampaigns(prev.subCampaigns, next.subCampaigns);
      if (merged) next.subCampaigns = merged;
    }
    return next;
  });

  const needsLookup = seededItems.some((item) => {
    if (item.category !== "campaign") return false;
    if (!item.wikiUrl) return true;
    return Boolean(item.subCampaigns?.some((s) => !s.wikiUrl));
  });

  if (!needsLookup) {
    return {
      output: { ...output, items: seededItems, events: flattenEvents(seededItems) },
      fetchedPages: 0,
      resolvedLinks: 0,
    };
  }

  let fetchedPages = 0;
  let resolvedLinks = 0;
  let indexMap: Map<string, string>;

  try {
    indexMap = await fetchWikiLinkMap(WIKI_CAMPAIGN_INDEX_URL, options);
    fetchedPages += 1;
  } catch (error: unknown) {
    console.error(
      `Warning: failed to fetch wiki index (${WIKI_CAMPAIGN_INDEX_URL}): ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return {
      output: { ...output, items: seededItems, events: flattenEvents(seededItems) },
      fetchedPages,
      resolvedLinks,
    };
  }

  const parentCache = new Map<string, Map<string, string>>();
  const items: ScheduleItem[] = [];

  for (const item of seededItems) {
    if (item.category !== "campaign") {
      items.push(item);
      continue;
    }

    const updated: ScheduleItem = { ...item };
    if (!updated.wikiUrl) {
      const match = indexMap.get(normalizeWikiTitle(item.title));
      if (match) {
        updated.wikiUrl = match;
        resolvedLinks += 1;
      }
    }

    if (updated.subCampaigns && updated.subCampaigns.length > 0) {
      const hasMissingSub = updated.subCampaigns.some((s) => !s.wikiUrl);
      let parentMap: Map<string, string> | undefined;

      if (hasMissingSub && updated.wikiUrl) {
        parentMap = parentCache.get(updated.wikiUrl);
        if (!parentMap) {
          try {
            parentMap = await fetchWikiLinkMap(updated.wikiUrl, options);
            fetchedPages += 1;
            parentCache.set(updated.wikiUrl, parentMap);
          } catch (error: unknown) {
            console.error(
              `Warning: failed to fetch wiki page (${updated.wikiUrl}): ${
                error instanceof Error ? error.message : String(error)
              }`,
            );
            parentMap = new Map<string, string>();
            parentCache.set(updated.wikiUrl, parentMap);
          }
        }
      }

      updated.subCampaigns = updated.subCampaigns.map((sub) => {
        if (sub.wikiUrl) return sub;
        const key = normalizeWikiTitle(sub.name);
        const url = parentMap?.get(key) ?? indexMap.get(key);
        if (!url) return sub;
        resolvedLinks += 1;
        return { ...sub, wikiUrl: url };
      });
    }

    items.push(updated);
  }

  return {
    output: { ...output, items, events: flattenEvents(items) },
    fetchedPages,
    resolvedLinks,
  };
}

/** Fetch latest monthly Ambuscade metadata from wiki.ffo.jp/html/35476.html. */
export async function enrichAmbuscade(
  output: ScheduleOutput,
  existing: ScheduleOutput | null,
  options: FetchAmbuscadeOptions = {},
): Promise<ScheduleOutput> {
  try {
    const info = await fetchLatestAmbuscade(options);
    if (info) {
      return { ...output, ambuscade: info };
    }
  } catch (error: unknown) {
    console.error(
      `Warning: failed to fetch Ambuscade wiki page: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
  if (existing?.ambuscade) {
    return { ...output, ambuscade: existing.ambuscade };
  }
  return output;
}

/** Fetch all configured feeds in parallel and build the ScheduleOutput. */
export async function fetchAndBuildSchedule(
  feeds: readonly FeedDefinition[] = OFFICIAL_FEEDS,
  options: FetchFeedOptions = {},
): Promise<ScheduleOutput> {
  const parsedFeeds = await Promise.all(
    feeds.map((feed) => fetchRssFeed(feed.id, feed.url, options)),
  );
  return buildScheduleOutput(parsedFeeds);
}
