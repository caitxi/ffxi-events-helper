import type { FeedSourceId } from "./types.ts";

export interface FeedDefinition {
  id: FeedSourceId;
  url: string;
}

/**
 * Official RSS 1.0 (RDF) feeds linked from https://www.playonline.com/ff11/
 * Note: /pcd/topics/ff11/topics.xml is the legacy pre-renewal feed (stale as of May 2026);
 * /pcd2/topics/ff11/topics.xml is the active feed linked by the renewed site.
 */
export const OFFICIAL_FEEDS: readonly FeedDefinition[] = [
  {
    id: "topics",
    url: "https://www.playonline.com/pcd2/topics/ff11/topics.xml",
  },
  {
    id: "polnews",
    url: "https://www.playonline.com/ff11/polnews/news.xml",
  },
] as const;

export const DEFAULT_USER_AGENT =
  "ffxi-events-helper/0.1 (+https://github.com/caitxi/ffxi-events-helper)";

export const DEFAULT_TIMEOUT_MS = 15_000;
