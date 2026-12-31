import { formatJstDate, formatJstDateTime, type TextLine } from "./text.ts";
import type { EventCategory, MonthPart, ScheduleWindow } from "./types.ts";

export interface ReferenceDate {
  year: number | null;
  month: number | null;
  day: number | null;
}

const WEEKDAY_PART = `(?:\\s*[（(]\\s*[日月火水木金土]\\s*[)）])?`;
const TIME_PART = `(?:\\s*(?<h>\\d{1,2})\\s*[:：]\\s*(?<min>\\d{2})(?:\\s*(?<approx>頃))?)?`;

const RANGE_SEP = `\\s*(?:[～〜~]|−|－|–|—|から|より)\\s*`;

const START_TOKEN =
  `(?:(?<sy>\\d{4})\\s*年\\s*)?(?<sm>\\d{1,2})\\s*月\\s*(?<sd>\\d{1,2})\\s*日${WEEKDAY_PART}` +
  `(?:\\s*(?<sh>\\d{1,2})\\s*[:：]\\s*(?<smin>\\d{2})(?:\\s*(?<sapprox>頃))?)?`;

const END_DATE_TOKEN =
  `(?:(?:(?<ey>\\d{4})\\s*年\\s*)?(?<em>\\d{1,2})\\s*月\\s*)?(?<ed>\\d{1,2})\\s*日${WEEKDAY_PART}` +
  `(?:\\s*(?<eh1>\\d{1,2})\\s*[:：]\\s*(?<emin1>\\d{2})(?:\\s*(?<eapprox1>頃))?)?`;

const END_TIME_ONLY_TOKEN =
  `(?<eh2>\\d{1,2})\\s*[:：]\\s*(?<emin2>\\d{2})(?:\\s*(?<eapprox2>頃))?`;

const RANGE_RE = new RegExp(
  `${START_TOKEN}(?:\\s*頃)?${RANGE_SEP}(?:${END_DATE_TOKEN}|${END_TIME_ONLY_TOKEN})(?:\\s*(?<eapproxTail>頃))?(?:\\s*まで)?`,
);

const POINT_RE = new RegExp(
  `(?:(?<sy>\\d{4})\\s*年\\s*)?(?<sm>\\d{1,2})\\s*月\\s*(?<sd>\\d{1,2})\\s*日${WEEKDAY_PART}` +
    TIME_PART.replace("(?<h>", "(?<sh>")
      .replace("(?<min>", "(?<smin>")
      .replace("(?<approx>", "(?<sapprox>"),
);

const APPROX_MONTH_PART_RE =
  /(?:(?<year>\d{4})\s*年\s*)?(?<month>\d{1,2})\s*月\s*(?<part>上旬|中旬|下旬)(?:\s*頃)?\s*(?:に)?\s*(?:予定|実施予定|開催予定|公開予定)/;

const MONTH_PART_MAP: Record<string, MonthPart> = {
  上旬: "early",
  中旬: "mid",
  下旬: "late",
};

const TRAILING_RANGE_CONNECTOR_RE = /(?:[～〜~]|−|－|–|—|から|より)$/;

const KNOWN_POINT_LABEL_RE = /^(?:日時|実施日時|開催日時|予定日時|メンテナンス日時|作業日時)$/;

const STANDALONE_SCHEDULE_LABEL_RE =
  /^(?:開催期間|実施期間|受け渡し期間|販売期間|配布期間|交換期間|ポイント付与期間|ポイント交換期間|イベント期間|キャンペーン期間|日時|実施日時|開催日時|予定日時|メンテナンス日時|作業日時)$/;

const GENERIC_SCHEDULE_LABEL_RE = /^(?:開催期間|実施期間|日時)$/;

function resolveDuplicateGenericLabel(
  baseLabel: string,
  contextText: string | null,
  existing: ScheduleWindow[],
): string {
  if (!GENERIC_SCHEDULE_LABEL_RE.test(baseLabel)) {
    return baseLabel;
  }
  const sameCount = existing.filter((s) => s.label === baseLabel).length;
  if (sameCount === 0) {
    return baseLabel;
  }

  if (contextText) {
    const npcMatch = contextText.match(/NPC\s*[”"「]?([A-Za-z][A-Za-z0-9_'\- ]{1,30})[”"」]?/);
    const npcName = npcMatch?.[1]?.trim();
    if (/期間限定アイテム/.test(contextText)) {
      return npcName ? `${npcName} 期間限定アイテム販売` : "期間限定アイテム販売";
    }
    if (npcName && /販売/.test(contextText)) {
      return `${npcName} アイテム販売`;
    }
    const quotedMatch = contextText.match(/「([^」]{2,30})」/);
    if (quotedMatch?.[1]) {
      return quotedMatch[1].trim();
    }
  }

  return `${baseLabel} (${sameCount + 1})`;
}

function isValidMonthDay(month: number, day: number): boolean {
  return month >= 1 && month <= 12 && day >= 1 && day <= 31;
}

function isValidHourMinute(hour: number, minute: number): boolean {
  return hour >= 0 && hour <= 29 && minute >= 0 && minute <= 59;
}

/**
 * Resolve hour >= 24 (rare Japanese notation like 24:00) into next day.
 */
function buildDateTime(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
): string {
  if (hour < 24) {
    return formatJstDateTime(year, month, day, hour, minute);
  }
  const extraDays = Math.floor(hour / 24);
  const remHour = hour % 24;
  const d = new Date(Date.UTC(year, month - 1, day + extraDays));
  return formatJstDateTime(
    d.getUTCFullYear(),
    d.getUTCMonth() + 1,
    d.getUTCDate(),
    remHour,
    minute,
  );
}

function inferStartYear(month: number, ref: ReferenceDate): number | null {
  if (!ref.year) {
    return null;
  }
  // If an item published in Nov/Dec announces an event in Jan/Feb without a year, roll forward.
  if (ref.month !== null && ref.month >= 11 && month <= 2) {
    return ref.year + 1;
  }
  return ref.year;
}

function normalizeLabel(raw: string): string {
  return raw
    .replace(/^■\s*/, "")
    .replace(/^日\s+時$/, "日時")
    .trim();
}

function parseLabelValueLine(line: string): { label: string; value: string } | null {
  // Ignore URLs like "https://..."
  if (/^https?:\/\//i.test(line)) {
    return null;
  }
  const match = line.match(/^([^:：]{1,60})[:：]\s*(.*)$/);
  if (!match) {
    return null;
  }
  const labelRaw = match[1]?.trim() ?? "";
  const value = match[2]?.trim() ?? "";
  if (!labelRaw) {
    return null;
  }
  // Do not treat time colons (e.g. "2026年12月23日（水）17:00頃") as label separators
  const sep = line[match[1]?.length ?? 0];
  if (sep === ":" && /\d$/.test(labelRaw) && /^\d/.test(value)) {
    return null;
  }
  // Exclude common non-label sentences that happen to contain a colon (e.g. URLs, dates, notes)
  if (
    /^※/.test(labelRaw) ||
    /https?:\/\//i.test(labelRaw) ||
    /^(?:\d{4}\s*年\s*)?\d{1,2}\s*月\s*\d{1,2}\s*日/.test(labelRaw)
  ) {
    return null;
  }
  return { label: normalizeLabel(labelRaw), value };
}

function parseRangeText(
  text: string,
  label: string | null,
  ref: ReferenceDate,
): ScheduleWindow | null {
  const match = text.match(RANGE_RE);
  if (!match?.groups) {
    return null;
  }
  const g = match.groups;

  const sm = Number.parseInt(g["sm"] ?? "", 10);
  const sd = Number.parseInt(g["sd"] ?? "", 10);
  if (!isValidMonthDay(sm, sd)) {
    return null;
  }

  const sy = g["sy"] ? Number.parseInt(g["sy"], 10) : inferStartYear(sm, ref);
  if (!sy) {
    return null;
  }

  const hasStartTime = g["sh"] !== undefined && g["smin"] !== undefined;
  const sh = hasStartTime ? Number.parseInt(g["sh"] ?? "", 10) : 0;
  const smin = hasStartTime ? Number.parseInt(g["smin"] ?? "", 10) : 0;
  if (hasStartTime && !isValidHourMinute(sh, smin)) {
    return null;
  }

  let em: number;
  let ed: number;
  let ey: number;
  let hasEndTime: boolean;
  let eh: number;
  let emin: number;

  if (g["ed"] !== undefined) {
    ed = Number.parseInt(g["ed"], 10);
    em = g["em"] !== undefined ? Number.parseInt(g["em"], 10) : sm;
    if (!isValidMonthDay(em, ed)) {
      return null;
    }
    if (g["ey"] !== undefined) {
      ey = Number.parseInt(g["ey"], 10);
    } else if (g["em"] !== undefined && em < sm) {
      ey = sy + 1;
    } else {
      ey = sy;
    }
    hasEndTime = g["eh1"] !== undefined && g["emin1"] !== undefined;
    eh = hasEndTime ? Number.parseInt(g["eh1"] ?? "", 10) : 0;
    emin = hasEndTime ? Number.parseInt(g["emin1"] ?? "", 10) : 0;
  } else if (g["eh2"] !== undefined && g["emin2"] !== undefined) {
    ey = sy;
    em = sm;
    ed = sd;
    hasEndTime = true;
    eh = Number.parseInt(g["eh2"], 10);
    emin = Number.parseInt(g["emin2"], 10);
  } else {
    return null;
  }

  if (hasEndTime && !isValidHourMinute(eh, emin)) {
    return null;
  }

  const precision = hasStartTime || hasEndTime ? "datetime" : "date";
  const start =
    precision === "datetime"
      ? buildDateTime(sy, sm, sd, sh, smin)
      : formatJstDate(sy, sm, sd);
  const end =
    precision === "datetime"
      ? buildDateTime(ey, em, ed, eh, emin)
      : formatJstDate(ey, em, ed);

  const approximate = Boolean(
    g["sapprox"] || g["eapprox1"] || g["eapprox2"] || g["eapproxTail"] || /頃/.test(match[0]),
  );

  return {
    label,
    kind: "range",
    precision,
    start,
    end,
    approximate,
    raw: match[0].trim(),
  };
}

function parsePointText(
  text: string,
  label: string | null,
  ref: ReferenceDate,
): ScheduleWindow | null {
  const match = text.match(POINT_RE);
  if (!match?.groups) {
    return null;
  }
  const g = match.groups;

  const sm = Number.parseInt(g["sm"] ?? "", 10);
  const sd = Number.parseInt(g["sd"] ?? "", 10);
  if (!isValidMonthDay(sm, sd)) {
    return null;
  }

  const sy = g["sy"] ? Number.parseInt(g["sy"], 10) : inferStartYear(sm, ref);
  if (!sy) {
    return null;
  }

  const hasTime = g["sh"] !== undefined && g["smin"] !== undefined;
  const sh = hasTime ? Number.parseInt(g["sh"] ?? "", 10) : 0;
  const smin = hasTime ? Number.parseInt(g["smin"] ?? "", 10) : 0;
  if (hasTime && !isValidHourMinute(sh, smin)) {
    return null;
  }

  const precision = hasTime ? "datetime" : "date";
  const start =
    precision === "datetime"
      ? buildDateTime(sy, sm, sd, sh, smin)
      : formatJstDate(sy, sm, sd);

  return {
    label,
    kind: "point",
    precision,
    start,
    end: null,
    approximate: Boolean(g["sapprox"]),
    raw: match[0].trim(),
  };
}

function parseApproxMonthPart(text: string, ref: ReferenceDate): ScheduleWindow | null {
  const match = text.match(APPROX_MONTH_PART_RE);
  if (!match?.groups) {
    return null;
  }
  const month = Number.parseInt(match.groups["month"] ?? "", 10);
  const partStr = match.groups["part"] ?? "";
  const part = MONTH_PART_MAP[partStr];
  if (month < 1 || month > 12 || !part) {
    return null;
  }

  let year: number | null = match.groups["year"]
    ? Number.parseInt(match.groups["year"], 10)
    : null;
  if (!year && ref.year) {
    year = ref.month !== null && month < ref.month ? ref.year + 1 : ref.year;
  }

  const window: ScheduleWindow = {
    label: "予定時期",
    kind: "approximate",
    precision: "month_part",
    start: null,
    end: null,
    approximate: true,
    approxMonth: month,
    approxPart: part,
    raw: match[0].trim(),
  };
  if (year !== null) {
    window.approxYear = year;
  }
  return window;
}

/**
 * Extract structured schedule windows from normalized description lines.
 * Focuses on labeled schedules (e.g. "開催期間：", "日 時：", digest entries)
 * to avoid false positives from dates mentioned casually in prose.
 */
export function extractSchedules(
  lines: TextLine[],
  category: EventCategory,
  ref: ReferenceDate,
): ScheduleWindow[] {
  const schedules: ScheduleWindow[] = [];
  let pendingLabel: string | null = null;
  let pendingLabelHref: string | undefined;
  let pendingContext: string | null = null;
  let lastContextText: string | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line) {
      continue;
    }

    // Delimiter lines like "======" reset any pending label
    if (/^=+$/.test(line.text)) {
      pendingLabel = null;
      pendingLabelHref = undefined;
      pendingContext = null;
      continue;
    }

    const kv = parseLabelValueLine(line.text);
    const normalizedStandalone = normalizeLabel(line.text);
    if (!kv && STANDALONE_SCHEDULE_LABEL_RE.test(normalizedStandalone)) {
      pendingLabel = normalizedStandalone;
      pendingLabelHref = line.href;
      pendingContext = lastContextText;
      continue;
    }

    let candidateText = line.text;
    let label: string | null = pendingLabel;
    let labelHref: string | undefined = pendingLabelHref;
    let contextForLabel: string | null = pendingContext;
    let isKnownPointLabel = label !== null && KNOWN_POINT_LABEL_RE.test(label);
    let consumedLines = 1;

    if (kv) {
      label = kv.label;
      labelHref = line.href;
      contextForLabel = lastContextText;
      isKnownPointLabel = KNOWN_POINT_LABEL_RE.test(label);

      if (kv.value.length === 0) {
        pendingLabel = label;
        pendingLabelHref = labelHref;
        pendingContext = contextForLabel;
        continue;
      }
      candidateText = kv.value;
    }

    // Join split two-line ranges like "2026年12月31日(木) 23:50頃より\n2027年1月1日(金) 2:00頃まで"
    const nextLine = lines[i + 1];
    if (nextLine && TRAILING_RANGE_CONNECTOR_RE.test(candidateText)) {
      candidateText = `${candidateText} ${nextLine.text}`;
      consumedLines = 2;
    }

    // Only parse date ranges if associated with a label (or explicit range line).
    // This prevents extracting stray prose mentions like "2026年10月2日～18日に実施したアンケート".
    let parsed: ScheduleWindow | null = null;
    if (label !== null) {
      const resolvedLabel = resolveDuplicateGenericLabel(label, contextForLabel, schedules);
      parsed = parseRangeText(candidateText, resolvedLabel, ref);
      if (!parsed && isKnownPointLabel) {
        parsed = parsePointText(candidateText, resolvedLabel, ref);
      }
    }

    if (parsed) {
      // Attach URL from either the label anchor or a bare URL line immediately following
      const afterLine = lines[i + consumedLines];
      const followUrl =
        afterLine && /^https?:\/\/\S+$/i.test(afterLine.text)
          ? afterLine.text
          : undefined;
      const attachedUrl = labelHref ?? followUrl;
      if (attachedUrl) {
        parsed.url = attachedUrl;
      }

      schedules.push(parsed);
      pendingLabel = null;
      pendingLabelHref = undefined;
      pendingContext = null;
      i += consumedLines - 1;
      continue;
    }

    // If a labeled line did not itself contain a date (e.g. "※注記：" or prose), clear pending label
    if (kv) {
      pendingLabel = null;
      pendingLabelHref = undefined;
      pendingContext = null;
    } else if (!/^※/.test(line.text) && !/^https?:\/\//i.test(line.text)) {
      // Clear stale pending label on intervening prose lines
      pendingLabel = null;
      pendingLabelHref = undefined;
      pendingContext = null;
      lastContextText = line.text;
    }
  }

  // Fallback for update/maintenance/campaign/event items without exact labeled dates
  // (e.g. "次回のバージョンアップは、1月中旬予定です。")
  if (schedules.length === 0 && category !== "notice") {
    for (const line of lines) {
      const approx = parseApproxMonthPart(line.text, ref);
      if (approx) {
        schedules.push(approx);
        break;
      }
    }
  }

  return schedules;
}
