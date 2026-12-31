export type FeedSourceId = "topics" | "polnews";

export type EventCategory =
  | "campaign"
  | "event"
  | "maintenance"
  | "update"
  | "notice";

export type ScheduleKind = "range" | "point" | "approximate";

export type SchedulePrecision = "datetime" | "date" | "month_part";

export type MonthPart = "early" | "mid" | "late";

export type TodoKind =
  | "deadline"
  | "campaign"
  | "event"
  | "monthly"
  | "service"
  | "ops";

export interface TodoLink {
  label: string;
  url: string;
}

export interface SubCampaign {
  /** Official sub-campaign name (e.g. "アビセアキャンペーン") */
  name: string;
  /** Official section heading on the detail page, if present */
  section?: string;
  /** Exact FF11 用語辞典 URL when matched (no search fallback) */
  wikiUrl?: string;
}

export interface ScheduleWindow {
  /** Label extracted from the feed (e.g. "開催期間", "ウェルカムバックキャンペーン", "受け渡し期間") */
  label: string | null;
  kind: ScheduleKind;
  precision: SchedulePrecision;
  /**
   * Start timestamp in ISO 8601 format with JST offset (`+09:00`) for `datetime`,
   * `YYYY-MM-DD` for `date`, or `null` for `month_part`.
   */
  start: string | null;
  /**
   * End timestamp in ISO 8601 format with JST offset (`+09:00`) for `datetime`,
   * `YYYY-MM-DD` for `date`, or `null` for `point` / `month_part`.
   */
  end: string | null;
  /** True when the text contains hedging such as "頃", "予定", or month_part precision */
  approximate: boolean;
  /** Year for `month_part` approximate schedules (e.g. 2027) */
  approxYear?: number;
  /** Month (1-12) for `month_part` approximate schedules */
  approxMonth?: number;
  /** Period within the month: 上旬=early, 中旬=mid, 下旬=late */
  approxPart?: MonthPart;
  /** Raw matched schedule text */
  raw: string;
  /** Associated URL if found directly on the label or following line (e.g. in digest posts) */
  url?: string;
}

export interface ScheduleItem {
  id: string;
  source: FeedSourceId;
  category: EventCategory;
  title: string;
  url: string;
  /** Exact FF11 用語辞典 URL for the parent campaign page when matched */
  wikiUrl?: string;
  /** ISO 8601 string with `+09:00` offset parsed from `dc:date` */
  publishedAt: string | null;
  schedules: ScheduleWindow[];
  /** Individual sub-campaigns extracted from the TOPICS detail page, if any */
  subCampaigns?: SubCampaign[];
  summary: string;
}

export interface FlatScheduleEvent {
  itemId: string;
  source: FeedSourceId;
  category: EventCategory;
  itemTitle: string;
  label: string | null;
  url: string;
  /** Exact FF11 用語辞典 URL for the parent campaign page when matched */
  wikiUrl?: string;
  kind: ScheduleKind;
  precision: SchedulePrecision;
  start: string | null;
  end: string | null;
  approximate: boolean;
  approxYear?: number;
  approxMonth?: number;
  approxPart?: MonthPart;
  /** Individual sub-campaigns extracted from the parent TOPICS detail page, if any */
  subCampaigns?: SubCampaign[];
  raw: string;
  publishedAt: string | null;
}

export interface AmbuscadeInfo {
  /** Monthly cycle key (e.g. "2026-12") */
  cycle: string;
  /** Last update date in YYYY-MM-DD (e.g. "2026-12-10") */
  updatedDate: string | null;
  /** Chapter 1 NM description */
  chapter1: string | null;
  /** Chapter 2 NM description */
  chapter2: string | null;
  wikiUrl: string;
  hallmarkUrl: string;
  gallantryUrl: string;
  versionUpdateUrl?: string;
}

export interface TodoItem {
  /** Stable deterministic ID for localStorage completion tracking */
  id: string;
  /** Parent grouping ID (e.g. "topics:40529", "ambuscade:2026-12") */
  parentId: string;
  parentTitle: string;
  sourceEventId: string | null;
  kind: TodoKind;
  title: string;
  /** Section/group heading (e.g. official campaign section heading) */
  group?: string;
  /** Helpful action note (e.g. NM names, logout reminder, exchange deadline) */
  note?: string;
  precision: SchedulePrecision;
  start: string | null;
  end: string | null;
  approximate: boolean;
  approxYear?: number;
  approxMonth?: number;
  approxPart?: MonthPart;
  raw: string;
  officialUrl?: string;
  wikiUrl?: string;
  links?: TodoLink[];
}

export interface FeedMeta {
  id: FeedSourceId;
  url: string;
  title: string;
  itemCount: number;
  fetchedAt: string;
}

export interface ScheduleOutput {
  schemaVersion: 1;
  generatedAt: string;
  timezone: "Asia/Tokyo";
  feeds: FeedMeta[];
  items: ScheduleItem[];
  events: FlatScheduleEvent[];
  /** Latest monthly Ambuscade metadata fetched from wiki.ffo.jp/html/35476.html */
  ambuscade?: AmbuscadeInfo;
  /** Player-oriented ToDos derived from events and monthly cycles */
  todos?: TodoItem[];
}

export interface RawFeedItem {
  title: string;
  link: string;
  description: string;
  dcDate: string | null;
}

export interface ParsedFeed {
  id: FeedSourceId;
  url: string;
  title: string;
  items: RawFeedItem[];
  fetchedAt: string;
}
