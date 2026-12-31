import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { extractLatestAmbuscadeFromHtml } from "../src/ambuscade.ts";
import {
  extractDetailSchedulesFromHtml,
  extractSubCampaignsFromHtml,
  isTopicsDetailUrl,
} from "../src/detail.ts";
import { buildScheduleOutput, mergeScheduleOutputs } from "../src/extractor.ts";
import { buildIcsCalendar, escapeIcsText, foldIcsLine } from "../src/ics.ts";
import { parseRssXml } from "../src/rss.ts";
import { deriveTodos } from "../src/todos.ts";
import { extractWikiLinksFromHtml, normalizeWikiTitle } from "../src/wiki.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const fixturesDir = join(__dirname, "fixtures");

async function loadFixture(name: string): Promise<string> {
  return readFile(join(fixturesDir, name), "utf8");
}

describe("FFXI RSS schedule extraction (Dec 2026 live snapshots)", () => {
  it("extracts campaigns, events, maintenance, and updates accurately", async () => {
    const [topicsXml, polnewsXml] = await Promise.all([
      loadFixture("topics_2026-12.xml"),
      loadFixture("polnews_2026-12.xml"),
    ]);

    const output = buildScheduleOutput(
      [
        parseRssXml(topicsXml, "topics", "https://www.playonline.com/pcd2/topics/ff11/topics.xml", "2026-12-31T08:40:00.000Z"),
        parseRssXml(polnewsXml, "polnews", "https://www.playonline.com/ff11/polnews/news.xml", "2026-12-31T08:40:00.000Z"),
      ],
      "2026-12-31T08:40:00.000Z",
    );

    assert.equal(output.schemaVersion, 1);
    assert.equal(output.timezone, "Asia/Tokyo");
    assert.equal(output.items.length, 15);

    const byId = new Map(output.items.map((item) => [item.id, item]));

    // Next version update with approximate month-part schedule (rolls over Dec 2026 -> Jan 2027)
    const nextUpdate = byId.get("topics:40545");
    assert.ok(nextUpdate);
    assert.equal(nextUpdate.category, "update");
    assert.equal(nextUpdate.schedules.length, 1);
    assert.deepEqual(
      {
        kind: nextUpdate.schedules[0]?.kind,
        precision: nextUpdate.schedules[0]?.precision,
        approxYear: nextUpdate.schedules[0]?.approxYear,
        approxMonth: nextUpdate.schedules[0]?.approxMonth,
        approxPart: nextUpdate.schedules[0]?.approxPart,
      },
      {
        kind: "approximate",
        precision: "month_part",
        approxYear: 2027,
        approxMonth: 1,
        approxPart: "mid",
      },
    );

    // Multiple schedules in one campaign announcement
    const wcb = byId.get("topics:40551");
    assert.ok(wcb);
    assert.equal(wcb.category, "campaign");
    assert.equal(wcb.schedules.length, 2);
    assert.equal(wcb.schedules[0]?.label, "ウェルカムバックキャンペーン");
    assert.equal(wcb.schedules[0]?.start, "2026-12-23T17:00:00+09:00");
    assert.equal(wcb.schedules[0]?.end, "2027-01-06T17:00:00+09:00");
    assert.equal(wcb.schedules[1]?.label, "ディスカウントキャンペーン");
    assert.equal(wcb.schedules[1]?.start, "2026-12-23T17:00:00+09:00");
    assert.equal(wcb.schedules[1]?.end, "2027-01-15T17:00:00+09:00");

    // End date omits year (same year as start)
    const wkr = byId.get("topics:40542");
    assert.ok(wkr);
    assert.equal(wkr.category, "campaign");
    assert.equal(wkr.schedules.length, 1);
    assert.equal(wkr.schedules[0]?.start, "2026-12-28T17:00:00+09:00");
    assert.equal(wkr.schedules[0]?.end, "2026-12-31T23:59:00+09:00");

    // Notice articles with prose dates should NOT emit noisy schedules
    const starter = byId.get("topics:40535");
    assert.ok(starter);
    assert.equal(starter.category, "notice");
    assert.equal(starter.schedules.length, 0);

    const survey = byId.get("topics:sqex.to_zeILh");
    assert.ok(survey);
    assert.equal(survey.category, "notice");
    assert.equal(survey.schedules.length, 0);

    // Maintenance split across two lines ("より\n...")
    const monthly = byId.get("polnews:news27856");
    assert.ok(monthly);
    assert.equal(monthly.category, "maintenance");
    assert.equal(monthly.url, "https://www.playonline.com/ff11/polnews/news27856.shtml");
    assert.equal(monthly.schedules.length, 1);
    assert.equal(monthly.schedules[0]?.label, "日時");
    assert.equal(monthly.schedules[0]?.start, "2026-12-31T23:50:00+09:00");
    assert.equal(monthly.schedules[0]?.end, "2027-01-01T02:00:00+09:00");

    // Same-day maintenance time range ("16:40より17:00頃まで")
    const worldTransfer = byId.get("polnews:news27852");
    assert.ok(worldTransfer);
    assert.equal(worldTransfer.category, "maintenance");
    assert.equal(worldTransfer.schedules.length, 1);
    assert.equal(worldTransfer.schedules[0]?.start, "2026-12-23T16:40:00+09:00");
    assert.equal(worldTransfer.schedules[0]?.end, "2026-12-23T17:00:00+09:00");

    // Date-only range ("2026年12月29日(火)より2027年1月3日(日)まで")
    const support = byId.get("polnews:news27855");
    assert.ok(support);
    assert.equal(support.category, "notice");
    assert.equal(support.schedules.length, 1);
    assert.equal(support.schedules[0]?.precision, "date");
    assert.equal(support.schedules[0]?.start, "2026-12-29");
    assert.equal(support.schedules[0]?.end, "2027-01-03");

    // Point-in-time update ("2026年12月18日(金) 15:30頃")
    const hotfix = byId.get("polnews:news27846");
    assert.ok(hotfix);
    assert.equal(hotfix.category, "update");
    assert.equal(hotfix.schedules.length, 1);
    assert.equal(hotfix.schedules[0]?.kind, "point");
    assert.equal(hotfix.schedules[0]?.start, "2026-12-18T15:30:00+09:00");
    assert.equal(hotfix.schedules[0]?.end, null);
    assert.equal(hotfix.schedules[0]?.approximate, true);
  });
});

describe("FFXI RSS edge cases (May 2026 snapshot)", () => {
  it("handles digest posts, missing start years, narrow NBSP, typos in dates, and sub-entry URLs", async () => {
    const xml = await loadFixture("topics_2026-05.xml");
    const output = buildScheduleOutput([
      parseRssXml(xml, "topics", "https://www.playonline.com/pcd/topics/ff11/topics.xml", "2026-05-16T08:00:00.000Z"),
    ]);

    const byId = new Map(output.items.map((item) => [item.id, item]));

    // Digest post with 13 labeled sub-events without years
    const digest = byId.get("topics:40247");
    assert.ok(digest);
    assert.equal(digest.schedules.length, 13);
    assert.equal(digest.schedules[0]?.label, "アニバーサリーイベント「違いのわかる冒険者養成プログラム」");
    assert.equal(digest.schedules[0]?.start, "2026-05-15T17:00:00+09:00");
    assert.equal(digest.schedules[0]?.end, "2026-06-09T23:59:00+09:00");
    assert.equal(digest.schedules[0]?.url, "https://sqex.to/i8JB2");

    // Narrow NBSP in "24周年記念ノマドモグボナンザ"
    const bonanza = digest.schedules.find((s) => s.label === "24周年記念ノマドモグボナンザ");
    assert.ok(bonanza);
    assert.equal(bonanza.start, "2026-05-14T17:00:00+09:00");
    assert.equal(bonanza.end, "2026-05-26T23:59:00+09:00");
    assert.equal(bonanza.url, "https://sqex.to/BfJRT");

    // Sub-entry with anchor URL directly on the label line
    const wcbSub = digest.schedules.find((s) => s.label === "ウェルカムバックキャンペーン");
    assert.ok(wcbSub);
    assert.equal(wcbSub.url, "https://sqex.to/sBZ");

    // Login campaign with space before "日" ("6月9 日（火）") and two labeled windows
    const login = byId.get("topics:sqex.to_GaTcg");
    assert.ok(login);
    assert.equal(login.category, "campaign");
    assert.equal(login.schedules.length, 2);
    assert.equal(login.schedules[0]?.label, "ポイント付与期間");
    assert.equal(login.schedules[0]?.end, "2026-06-02T23:00:00+09:00");
    assert.equal(login.schedules[1]?.label, "ポイント交換期間");
    assert.equal(login.schedules[1]?.end, "2026-06-09T23:59:00+09:00");
  });
});

describe("iCalendar (.ics) export", () => {
  it("escapes text and folds lines by UTF-8 octet length without splitting characters", () => {
    assert.equal(escapeIcsText("A,B;C\\D\nE"), "A\\,B\\;C\\\\D\\nE");

    const longJp = `SUMMARY:${"あ".repeat(40)}`;
    const folded = foldIcsLine(longJp);
    const parts = folded.split("\r\n");
    assert.ok(parts.length > 1);
    const encoder = new TextEncoder();
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i] ?? "";
      assert.ok(encoder.encode(part).length <= 75);
      if (i > 0) {
        assert.ok(part.startsWith(" "));
      }
    }
    const unfolded = parts.map((p, i) => (i === 0 ? p : p.slice(1))).join("");
    assert.equal(unfolded, longJp);
  });

  it("generates RFC 5545 VCALENDAR with UTC datetimes, exclusive all-day DTEND, and excludes month_part", async () => {
    const [topicsXml, polnewsXml] = await Promise.all([
      loadFixture("topics_2026-12.xml"),
      loadFixture("polnews_2026-12.xml"),
    ]);

    const output = buildScheduleOutput(
      [
        parseRssXml(topicsXml, "topics", "https://www.playonline.com/pcd2/topics/ff11/topics.xml", "2026-12-31T08:40:00.000Z"),
        parseRssXml(polnewsXml, "polnews", "https://www.playonline.com/ff11/polnews/news.xml", "2026-12-31T08:40:00.000Z"),
      ],
      "2026-12-31T08:40:00.000Z",
    );

    const ics = buildIcsCalendar(output);
    const icsAgain = buildIcsCalendar(output);
    assert.equal(ics, icsAgain, "UIDs and output must be deterministic");
    assert.ok(ics.endsWith("\r\n"));

    // Unfold lines for assertions
    const unfolded = ics.replace(/\r\n /g, "");
    const eventCount = (unfolded.match(/^BEGIN:VEVENT$/gm) ?? []).length;
    // 13 schedule events minus 1 month_part ("次回バージョンアップのお知らせ") = 12 VEVENTs
    assert.equal(eventCount, 12);

    assert.ok(!unfolded.includes("次回バージョンアップのお知らせ"));
    // Maintenance JST 2026-12-31 23:50 -> UTC 20261231T145000Z, end JST 2027-01-01 02:00 -> UTC 20261231T170000Z
    assert.ok(unfolded.includes("DTSTART:20261231T145000Z"));
    assert.ok(unfolded.includes("DTEND:20261231T170000Z"));
    // All-day range 2026-12-29 .. 2027-01-03 -> exclusive DTEND 2027-01-04
    assert.ok(unfolded.includes("DTSTART;VALUE=DATE:20261229"));
    assert.ok(unfolded.includes("DTEND;VALUE=DATE:20270104"));

    // Point-in-time update (news27846: 2026-12-18 15:30 JST -> 06:30 UTC) should omit DTEND
    const blocks = unfolded.split("BEGIN:VEVENT").slice(1);
    const hotfixBlock = blocks.find((b) => b.includes("polnews-news27846"));
    assert.ok(hotfixBlock);
    assert.ok(hotfixBlock.includes("DTSTART:20261218T063000Z"));
    assert.ok(!hotfixBlock.includes("DTEND:"));
  });
});

describe("Incremental ID-based merge", () => {
  it("preserves rotated-out items, updates matching IDs without duplicates, and prunes old ended items", async () => {
    const [mayXml, decTopicsXml, decNewsXml] = await Promise.all([
      loadFixture("topics_2026-05.xml"),
      loadFixture("topics_2026-12.xml"),
      loadFixture("polnews_2026-12.xml"),
    ]);

    const mayOutput = buildScheduleOutput(
      [parseRssXml(mayXml, "topics", "https://www.playonline.com/pcd/topics/ff11/topics.xml", "2026-05-16T08:00:00.000Z")],
      "2026-05-16T08:00:00.000Z",
    );
    const decOutput = buildScheduleOutput(
      [
        parseRssXml(decTopicsXml, "topics", "https://www.playonline.com/pcd2/topics/ff11/topics.xml", "2026-12-31T08:40:00.000Z"),
        parseRssXml(decNewsXml, "polnews", "https://www.playonline.com/ff11/polnews/news.xml", "2026-12-31T08:40:00.000Z"),
      ],
      "2026-12-31T08:40:00.000Z",
    );

    // Clone one existing Dec item with an outdated title and shorter end date to verify overwrite wins
    const existingWithOverride = {
      ...mayOutput,
      items: [
        ...mayOutput.items,
        {
          id: "topics:40542",
          source: "topics" as const,
          category: "campaign" as const,
          title: "OLD TITLE",
          url: "https://www.playonline.com/pcd2/topics/ff11/detail/40542/detail.html",
          publishedAt: "2026-12-21T17:00:00+09:00",
          schedules: [
            {
              label: "開催期間",
              kind: "range" as const,
              precision: "datetime" as const,
              start: "2026-12-28T17:00:00+09:00",
              end: "2026-12-30T23:59:00+09:00",
              approximate: true,
              raw: "old",
            },
          ],
          summary: "old",
        },
        // Old publication date, but still active on 2026-12-31 -> MUST survive pruneDays: 30
        {
          id: "topics:long-running",
          source: "topics" as const,
          category: "event" as const,
          title: "Long-running event",
          url: "https://www.playonline.com/pcd2/topics/ff11/detail/99999/detail.html",
          publishedAt: "2026-09-01T17:00:00+09:00",
          schedules: [
            {
              label: "開催期間",
              kind: "range" as const,
              precision: "datetime" as const,
              start: "2026-09-01T17:00:00+09:00",
              end: "2027-01-05T23:59:00+09:00",
              approximate: false,
              raw: "long",
            },
          ],
          summary: "long",
        },
      ],
    };

    // 1. Without pruning: all May + Dec + long-running items retained, and topics:40542 updated once
    const mergedAll = mergeScheduleOutputs(existingWithOverride, decOutput);
    assert.equal(mergedAll.items.length, mayOutput.items.length + decOutput.items.length + 1);
    const updated40542 = mergedAll.items.find((i) => i.id === "topics:40542");
    assert.equal(updated40542?.title, "「ワイルドキーパー・レイヴキャンペーン」がHQにパワーアップ！");
    assert.equal(
      mergedAll.events.filter((e) => e.itemId === "topics:40542").length,
      1,
      "Overwritten item must not produce duplicate flattened events",
    );
    assert.equal(updated40542?.schedules[0]?.end, "2026-12-31T23:59:00+09:00");

    // 2. With pruneDays: 30 on 2026-12-31: May items are pruned, long-running active event is kept!
    const mergedPruned = mergeScheduleOutputs(existingWithOverride, decOutput, {
      pruneDays: 30,
      nowMs: Date.parse("2026-12-31T08:40:00.000Z"),
    });
    assert.equal(mergedPruned.items.length, decOutput.items.length + 1);
    assert.ok(mergedPruned.items.some((i) => i.id === "topics:long-running"));
    assert.ok(!mergedPruned.items.some((i) => i.id === "topics:40247"));

    // 3. Flattened events and iCal match cleanly
    const ics = buildIcsCalendar(mergedPruned);
    assert.ok(ics.includes("topics-long-running"));
  });

  it("preserves generatedAt and feed fetchedAt when merged content is unchanged, and updates them on real changes", async () => {
    const decTopicsXml = await loadFixture("topics_2026-12.xml");
    const decNewsXml = await loadFixture("polnews_2026-12.xml");

    const first = mergeScheduleOutputs(
      null,
      buildScheduleOutput(
        [
          parseRssXml(decTopicsXml, "topics", "https://www.playonline.com/pcd2/topics/ff11/topics.xml", "2026-12-31T08:40:00.000Z"),
          parseRssXml(decNewsXml, "polnews", "https://www.playonline.com/ff11/polnews/news.xml", "2026-12-31T08:40:01.000Z"),
        ],
        "2026-12-31T08:40:02.000Z",
      ),
    );

    const laterSame = buildScheduleOutput(
      [
        parseRssXml(decTopicsXml, "topics", "https://www.playonline.com/pcd2/topics/ff11/topics.xml", "2026-12-31T14:40:00.000Z"),
        parseRssXml(decNewsXml, "polnews", "https://www.playonline.com/ff11/polnews/news.xml", "2026-12-31T14:40:01.000Z"),
      ],
      "2026-12-31T14:40:02.000Z",
    );

    const unchanged = mergeScheduleOutputs(first, laterSame);
    assert.equal(unchanged.generatedAt, first.generatedAt);
    assert.deepEqual(unchanged.feeds, first.feeds);
    assert.equal(JSON.stringify(unchanged), JSON.stringify(first));
    assert.equal(buildIcsCalendar(unchanged), buildIcsCalendar(first));

    const laterChanged = {
      ...laterSame,
      items: laterSame.items.map((item, idx) =>
        idx === 0 ? { ...item, title: `${item.title} (更新)` } : item,
      ),
    };
    const changed = mergeScheduleOutputs(first, laterChanged);
    assert.equal(changed.generatedAt, "2026-12-31T14:40:02.000Z");
    assert.equal(changed.feeds[0]?.fetchedAt, "2026-12-31T14:40:00.000Z");
  });
});

describe("Campaign detail page sub-campaign extraction", () => {
  it("extracts all 14 sub-campaigns with official sections from detail_40529.html and skips non-campaign tp_h4 headings", async () => {
    const html = await loadFixture("detail_40529.html");
    const list = extractSubCampaignsFromHtml(html);

    assert.equal(list.length, 14);
    assert.deepEqual(list[0], {
      name: "経験値ステップアップキャンペーン-HQ",
      section: "キャラクターが成長しやすくなります！",
    });
    assert.deepEqual(
      list.find((s) => s.name === "戦闘／魔法スキル強化キャンペーン"),
      {
        name: "戦闘／魔法スキル強化キャンペーン",
        section: "スキルが上がりやすくなります！",
      },
    );
    assert.deepEqual(
      list.find((s) => s.name === "アビセアキャンペーン"),
      {
        name: "アビセアキャンペーン",
        section: "コンテンツが遊びやすくなります！",
      },
    );
    assert.deepEqual(list[13], {
      name: "SPダイヤルキャンペーン",
      section: "報酬が増えます！",
    });

    // Non-campaign tp_h4 headings (e.g. from 40532) should be filtered out
    const nonCampaign = extractSubCampaignsFromHtml(
      '<p class="tp_h4">1回目のログイン</p><p class="tp_h4">2回目のログイン</p><p class="tp_h4">ワイルドキーパー・レイヴキャンペーン-HQ</p>',
    );
    assert.deepEqual(nonCampaign, [{ name: "ワイルドキーパー・レイヴキャンペーン-HQ" }]);

    assert.equal(isTopicsDetailUrl("https://www.playonline.com/pcd2/topics/ff11/detail/40529/detail.html"), true);
    assert.equal(isTopicsDetailUrl("https://sqex.to/SW3js"), false);
  });

  it("extracts normalized wiki.ffo.jp links regardless of attribute order", () => {
    const sample = `
      <a href="/html/40305.html" title="年末年始はヴァナで冒険三昧！ 育成＆装備強化応援キャンペーン">年末年始はヴァナで冒険三昧！ 育成＆装備強化応援キャンペーン</a>
      <a title="SPダイヤルキャンペーン" href="/html/35462.html">SPダイヤル</a>
      <a href="/html/40055.html" title="6月もたくさん遊ぼう！ 24周年後夜祭キャンペーン">6月もたくさん遊ぼう！ &quot;24周年&quot;後夜祭キャンペーン</a>
    `;
    const map = extractWikiLinksFromHtml(sample);
    assert.equal(
      map.get(normalizeWikiTitle("年末年始はヴァナで冒険三昧！ 育成＆装備強化応援キャンペーン")),
      "https://wiki.ffo.jp/html/40305.html",
    );
    assert.equal(
      map.get(normalizeWikiTitle("SPダイヤルキャンペーン")),
      "https://wiki.ffo.jp/html/35462.html",
    );
    assert.equal(
      map.get(normalizeWikiTitle("6月もたくさん遊ぼう！ 24周年後夜祭キャンペーン")),
      "https://wiki.ffo.jp/html/40055.html",
    );
  });

  it("propagates subCampaigns and wikiUrl into flattened events, preserves them on merge, and includes them in iCal", () => {
    const base = {
      schemaVersion: 1 as const,
      generatedAt: "2026-12-31T08:40:00.000Z",
      timezone: "Asia/Tokyo" as const,
      feeds: [],
      items: [
        {
          id: "topics:40529",
          source: "topics" as const,
          category: "campaign" as const,
          title: "育成＆装備強化応援キャンペーン",
          url: "https://www.playonline.com/pcd2/topics/ff11/detail/40529/detail.html",
          wikiUrl: "https://wiki.ffo.jp/html/40305.html",
          publishedAt: "2026-12-11T17:00:00+09:00",
          subCampaigns: [
            {
              name: "アビセアキャンペーン",
              section: "コンテンツが遊びやすくなります！",
              wikiUrl: "https://wiki.ffo.jp/html/30971.html",
            },
            {
              name: "SPダイヤルキャンペーン",
              section: "報酬が増えます！",
              wikiUrl: "https://wiki.ffo.jp/html/35462.html",
            },
          ],
          schedules: [
            {
              label: "開催期間",
              kind: "range" as const,
              precision: "datetime" as const,
              start: "2026-12-18T17:00:00+09:00",
              end: "2027-01-11T23:59:00+09:00",
              approximate: true,
              raw: "2026年12月18日（金）17:00頃 ～ 2027年1月11日（月）23:59頃",
            },
          ],
          summary: "summary",
        },
      ],
      events: [],
    };

    const incomingWithoutDetails = {
      ...base,
      items: [
        {
          id: base.items[0]!.id,
          source: base.items[0]!.source,
          category: base.items[0]!.category,
          title: base.items[0]!.title,
          url: base.items[0]!.url,
          publishedAt: base.items[0]!.publishedAt,
          schedules: base.items[0]!.schedules,
          summary: base.items[0]!.summary,
        },
      ],
    };

    const merged = mergeScheduleOutputs(base, incomingWithoutDetails);
    assert.equal(merged.items[0]?.wikiUrl, "https://wiki.ffo.jp/html/40305.html");
    assert.equal(merged.events[0]?.wikiUrl, "https://wiki.ffo.jp/html/40305.html");
    assert.equal(merged.items[0]?.subCampaigns?.[0]?.wikiUrl, "https://wiki.ffo.jp/html/30971.html");
    assert.equal(merged.events[0]?.subCampaigns?.[1]?.name, "SPダイヤルキャンペーン");

    const ics = buildIcsCalendar(merged).replace(/\r\n /g, "");
    assert.ok(ics.includes("アビセアキャンペーン"));
    assert.ok(ics.includes("SPダイヤルキャンペーン"));
    assert.ok(ics.includes("https://wiki.ffo.jp/html/40305.html"));
  });
});

describe("Ambuscade parsing and ToDo derivation", () => {
  it("parses the latest Ambuscade row from wiki.ffo.jp/html/35476.html markup", () => {
    const html = `
      <table><tbody>
        <tr><th>2026年11月</th><td><a href="/html/40236.html" title="2026.11.10">2026.11.10</a></td><td></td><td></td><td>Old CH1</td><td>Old CH2</td></tr>
        <tr><th>2026年12月</th><td><a href="/html/40258.html" title="2026.12.10">2026.12.10</a></td><td></td><td></td><td><a href="/html/38002.html" title="Sextuple Razool Ja">Sextuple Razool Ja</a>（<a href="/html/9883.html" title="マムージャ族">マムージャ族</a>）(5)</td><td><a href="/html/36862.html" title="Ibong Adarna">Ibong Adarna</a>（<a href="/html/23911.html" title="ハルペイア族">ハルペイア族</a>）(4)</td></tr>
      </tbody></table>
    `;
    const info = extractLatestAmbuscadeFromHtml(html);
    assert.ok(info);
    assert.equal(info.cycle, "2026-12");
    assert.equal(info.updatedDate, "2026-12-10");
    assert.equal(info.versionUpdateUrl, "https://wiki.ffo.jp/html/40258.html");
    assert.equal(info.chapter1, "Sextuple Razool Ja（マムージャ族）(5)");
    assert.equal(info.chapter2, "Ibong Adarna（ハルペイア族）(4)");
  });

  it("derives Ambuscade play/exchange ToDos, campaign sub-ToDos, and reward deadlines", () => {
    const output = {
      schemaVersion: 1 as const,
      generatedAt: "2026-12-31T09:00:00.000Z",
      timezone: "Asia/Tokyo" as const,
      feeds: [],
      ambuscade: {
        cycle: "2026-12",
        updatedDate: "2026-12-10",
        chapter1: "Sextuple Razool Ja（マムージャ族）(5)",
        chapter2: "Ibong Adarna（ハルペイア族）(4)",
        wikiUrl: "https://wiki.ffo.jp/html/35476.html",
        hallmarkUrl: "https://wiki.ffo.jp/html/35531.html",
        gallantryUrl: "https://wiki.ffo.jp/html/35562.html",
      },
      items: [],
      events: [
        {
          itemId: "topics:40545",
          source: "topics" as const,
          category: "update" as const,
          itemTitle: "次回バージョンアップのお知らせ",
          label: "予定時期",
          url: "https://www.playonline.com/pcd2/topics/ff11/detail/40545/detail.html",
          kind: "approximate" as const,
          precision: "month_part" as const,
          start: null,
          end: null,
          approximate: true,
          approxYear: 2027,
          approxMonth: 1,
          approxPart: "mid" as const,
          raw: "1月中旬予定",
          publishedAt: "2026-12-28T17:00:00+09:00",
        },
        {
          itemId: "topics:40529",
          source: "topics" as const,
          category: "campaign" as const,
          itemTitle: "育成＆装備強化応援キャンペーン",
          label: "開催期間",
          url: "https://www.playonline.com/pcd2/topics/ff11/detail/40529/detail.html",
          kind: "range" as const,
          precision: "datetime" as const,
          start: "2026-12-18T17:00:00+09:00",
          end: "2027-01-11T23:59:00+09:00",
          approximate: true,
          raw: "2026年12月18日（金）17:00頃 ～ 2027年1月11日（月）23:59頃",
          publishedAt: "2026-12-11T17:00:00+09:00",
          subCampaigns: [
            { name: "アビセアキャンペーン", section: "コンテンツが遊びやすくなります！", wikiUrl: "https://wiki.ffo.jp/html/30971.html" },
          ],
        },
      ],
    };

    const todos = deriveTodos(output);
    const ambPlay = todos.find((t) => t.id === "todo:ambuscade:2026-12:play");
    const ambEx = todos.find((t) => t.id === "todo:ambuscade:2026-12:exchange");
    const abyssea = todos.find((t) => t.id === "todo:topics:40529:sub:アビセアキャンペーン");

    assert.ok(ambPlay);
    assert.equal(ambPlay.kind, "monthly");
    assert.equal(ambPlay.start, "2026-12-10");
    assert.equal(ambPlay.approxYear, 2027);
    assert.equal(ambPlay.approxMonth, 1);

    assert.ok(ambEx);
    assert.equal(ambEx.kind, "deadline");
    assert.equal(ambEx.wikiUrl, "https://wiki.ffo.jp/html/35531.html");

    assert.ok(abyssea);
    assert.equal(abyssea.kind, "campaign");
    assert.equal(abyssea.wikiUrl, "https://wiki.ffo.jp/html/30971.html");
  });

  it("extracts standalone schedule windows from detail_40508.html (New Year event + Chacharoon shop) and derives distinct ToDos", async () => {
    const html = await loadFixture("detail_40508.html");
    const detail = extractDetailSchedulesFromHtml(html, {
      source: "topics",
      title: "謹賀新年",
      publishedAt: "2027-01-01T00:00:00+09:00",
    });

    assert.equal(detail.category, "event");
    assert.equal(detail.schedules.length, 2);
    assert.deepEqual(
      detail.schedules.map((s) => ({ label: s.label, start: s.start, end: s.end })),
      [
        {
          label: "開催期間",
          start: "2027-01-01T00:00:00+09:00",
          end: "2027-01-15T23:59:00+09:00",
        },
        {
          label: "Chacharoon 期間限定アイテム販売",
          start: "2027-01-01T00:00:00+09:00",
          end: "2027-01-07T23:00:00+09:00",
        },
      ],
    );

    const enriched = mergeScheduleOutputs(null, {
      schemaVersion: 1,
      generatedAt: "2027-01-01T00:10:00.000Z",
      timezone: "Asia/Tokyo",
      feeds: [],
      items: [
        {
          id: "topics:40508",
          source: "topics",
          category: detail.category,
          title: "謹賀新年",
          url: "https://www.playonline.com/pcd2/topics/ff11/detail/40508/detail.html",
          publishedAt: "2027-01-01T00:00:00+09:00",
          schedules: detail.schedules,
          summary: "謹んで年頭のご挨拶を申し上げます。",
        },
      ],
      events: [],
    });

    assert.equal(enriched.events.length, 2);
    assert.equal(enriched.todos?.length, 2);
    assert.deepEqual(
      enriched.todos?.map((t) => ({ id: t.id, title: t.title, kind: t.kind, end: t.end })),
      [
        {
          id: "todo:topics:40508:event:開催期間",
          title: "謹賀新年",
          kind: "event",
          end: "2027-01-15T23:59:00+09:00",
        },
        {
          id: "todo:topics:40508:event:Chacharoon 期間限定アイテム販売",
          title: "謹賀新年（Chacharoon 期間限定アイテム販売）",
          kind: "event",
          end: "2027-01-07T23:00:00+09:00",
        },
      ],
    );

    // Detail-derived schedules must survive a later merge where RSS incoming has no schedules
    const incomingEmptyRss = {
      ...enriched,
      generatedAt: "2027-01-01T06:10:00.000Z",
      items: [
        {
          ...enriched.items[0]!,
          category: "notice" as const,
          schedules: [],
        },
      ],
      events: [],
    };
    const reMerged = mergeScheduleOutputs(enriched, incomingEmptyRss);
    assert.equal(reMerged.items[0]?.category, "event");
    assert.equal(reMerged.items[0]?.schedules.length, 2);
    assert.equal(reMerged.generatedAt, enriched.generatedAt);
  });
});
