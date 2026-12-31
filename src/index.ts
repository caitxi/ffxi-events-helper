import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { OFFICIAL_FEEDS } from "./config.ts";
import {
  buildScheduleOutput,
  enrichAmbuscade,
  enrichCampaignDetails,
  enrichWikiLinks,
  fetchAndBuildSchedule,
  mergeScheduleOutputs,
} from "./extractor.ts";
import { buildIcsCalendar } from "./ics.ts";
import { parseRssXml } from "./rss.ts";
import { deriveTodos } from "./todos.ts";
import type { ParsedFeed, ScheduleOutput } from "./types.ts";

interface CliOptions {
  outPath: string | null;
  icsOutPath: string | null;
  pretty: boolean;
  merge: boolean;
  mergeFrom: string | null;
  fetchDetails: boolean;
  fetchWiki: boolean;
  pruneDays: number | undefined;
  topicsFile: string | null;
  polnewsFile: string | null;
}

function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = {
    outPath: null,
    icsOutPath: null,
    pretty: true,
    merge: true,
    mergeFrom: null,
    fetchDetails: true,
    fetchWiki: true,
    pruneDays: undefined,
    topicsFile: null,
    polnewsFile: null,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--out" || arg === "-o") {
      const value = argv[++i];
      if (!value) throw new Error(`Missing path for ${arg}`);
      options.outPath = value;
    } else if (arg === "--ics-out") {
      const value = argv[++i];
      if (!value) throw new Error(`Missing path for ${arg}`);
      options.icsOutPath = value;
    } else if (arg === "--merge-from") {
      const value = argv[++i];
      if (!value) throw new Error(`Missing path for ${arg}`);
      options.mergeFrom = value;
    } else if (arg === "--no-merge") {
      options.merge = false;
    } else if (arg === "--no-details") {
      options.fetchDetails = false;
    } else if (arg === "--no-wiki") {
      options.fetchWiki = false;
    } else if (arg === "--prune-days") {
      const value = argv[++i];
      const days = value ? Number.parseInt(value, 10) : Number.NaN;
      if (!Number.isInteger(days) || days <= 0 || String(days) !== value) {
        throw new Error(`Invalid --prune-days value (expected positive integer): ${value ?? ""}`);
      }
      options.pruneDays = days;
    } else if (arg === "--compact") {
      options.pretty = false;
    } else if (arg === "--pretty") {
      options.pretty = true;
    } else if (arg === "--topics-file") {
      const value = argv[++i];
      if (!value) throw new Error(`Missing path for ${arg}`);
      options.topicsFile = value;
    } else if (arg === "--polnews-file") {
      const value = argv[++i];
      if (!value) throw new Error(`Missing path for ${arg}`);
      options.polnewsFile = value;
    } else if (arg === "--help" || arg === "-h") {
      printUsage();
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return options;
}

function printUsage(): void {
  console.log(`Usage: ffxi-events-helper [options]

Options:
  -o, --out <path>          Write JSON output to a file (auto-merges if file already exists)
      --ics-out <path>      Write iCalendar (.ics) output to a file
      --merge-from <path>   Merge with an existing schedule JSON at <path> instead of --out
      --no-merge            Overwrite --out without merging existing items
      --no-details          Skip fetching TOPICS campaign detail pages
      --no-wiki             Skip resolving FF11 用語辞典 (wiki.ffo.jp) links
      --prune-days <days>   When merging, drop items older than <days> days
      --pretty              Pretty-print JSON with 2-space indent (default)
      --compact             Minify JSON output
      --topics-file <path>  Read topics RSS XML from a local file instead of HTTP
      --polnews-file <path> Read polnews RSS XML from a local file instead of HTTP
  -h, --help                Show this help message
`);
}

async function readExistingJson(filePath: string): Promise<ScheduleOutput | null> {
  let raw: string;
  try {
    raw = await readFile(resolve(filePath), "utf8");
  } catch (error: unknown) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
      return null;
    }
    throw error;
  }

  const parsed: unknown = JSON.parse(raw);
  if (
    !parsed ||
    typeof parsed !== "object" ||
    !("items" in parsed) ||
    !Array.isArray((parsed as { items: unknown }).items)
  ) {
    throw new Error(`Existing file is not a valid ScheduleOutput JSON: ${filePath}`);
  }
  return parsed as ScheduleOutput;
}

async function run(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));

  const mergePath = options.merge ? (options.mergeFrom ?? options.outPath) : null;
  const existing = mergePath ? await readExistingJson(mergePath) : null;

  let incoming: ScheduleOutput;
  const isOffline = Boolean(options.topicsFile || options.polnewsFile);
  if (isOffline) {
    const parsedFeeds: ParsedFeed[] = [];
    const now = new Date().toISOString();

    if (options.topicsFile) {
      const xml = await readFile(resolve(options.topicsFile), "utf8");
      const feedDef = OFFICIAL_FEEDS.find((f) => f.id === "topics");
      parsedFeeds.push(parseRssXml(xml, "topics", feedDef?.url ?? options.topicsFile, now));
    }
    if (options.polnewsFile) {
      const xml = await readFile(resolve(options.polnewsFile), "utf8");
      const feedDef = OFFICIAL_FEEDS.find((f) => f.id === "polnews");
      parsedFeeds.push(parseRssXml(xml, "polnews", feedDef?.url ?? options.polnewsFile, now));
    }

    incoming = buildScheduleOutput(parsedFeeds, now);
  } else {
    incoming = await fetchAndBuildSchedule(OFFICIAL_FEEDS);
    if (options.fetchDetails) {
      const enriched = await enrichCampaignDetails(incoming, existing);
      incoming = enriched.output;
      if (enriched.fetchedCount > 0 || enriched.subCampaignCount > 0) {
        console.error(
          `Enriched campaigns: fetched ${enriched.fetchedCount} detail page(s), ${enriched.subCampaignCount} sub-campaign(s)`,
        );
      }
    }
    if (options.fetchWiki) {
      const wikiResult = await enrichWikiLinks(incoming, existing);
      incoming = wikiResult.output;
      if (wikiResult.fetchedPages > 0 || wikiResult.resolvedLinks > 0) {
        console.error(
          `Enriched wiki links: fetched ${wikiResult.fetchedPages} page(s), resolved ${wikiResult.resolvedLinks} link(s)`,
        );
      }
      incoming = await enrichAmbuscade(incoming, existing);
      if (incoming.ambuscade) {
        console.error(
          `Enriched Ambuscade: cycle ${incoming.ambuscade.cycle} (updated ${incoming.ambuscade.updatedDate ?? "unknown"})`,
        );
      }
    }
  }

  let output = incoming;
  let existingCount: number | null = null;
  if (existing) {
    existingCount = existing.items.length;
    const mergeOpts =
      options.pruneDays !== undefined ? { pruneDays: options.pruneDays } : {};
    output = mergeScheduleOutputs(existing, incoming, mergeOpts);
  } else {
    output = { ...incoming, todos: deriveTodos(incoming) };
  }

  const todoCount = output.todos?.length ?? 0;
  if (options.outPath) {
    const json = options.pretty
      ? `${JSON.stringify(output, null, 2)}\n`
      : `${JSON.stringify(output)}\n`;
    const target = resolve(options.outPath);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, json, "utf8");
    if (existingCount !== null) {
      console.error(
        `Merged ${incoming.items.length} incoming with ${existingCount} existing -> ${output.items.length} items (${output.events.length} schedule events, ${todoCount} todos) at ${target}`,
      );
    } else {
      console.error(
        `Wrote ${output.items.length} items (${output.events.length} schedule events, ${todoCount} todos) to ${target}`,
      );
    }
  } else if (!options.icsOutPath) {
    const json = options.pretty
      ? `${JSON.stringify(output, null, 2)}\n`
      : `${JSON.stringify(output)}\n`;
    process.stdout.write(json);
  }

  if (options.icsOutPath) {
    const ics = buildIcsCalendar(output);
    const target = resolve(options.icsOutPath);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, ics, "utf8");
    const eventCount = (ics.match(/^BEGIN:VEVENT$/gm) ?? []).length;
    console.error(`Wrote ${eventCount} calendar events to ${target}`);
  }
}

run().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
