const HTML_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

export interface TextLine {
  text: string;
  /** First http(s) URL referenced inside an anchor tag on this line, if any */
  href?: string;
}

export function decodeHtmlEntities(input: string): string {
  return input.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (full, entity: string) => {
    if (entity.startsWith("#x") || entity.startsWith("#X")) {
      const code = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : full;
    }
    if (entity.startsWith("#")) {
      const code = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : full;
    }
    return HTML_ENTITIES[entity.toLowerCase()] ?? full;
  });
}

/**
 * Normalize whitespace variants seen in PlayOnline feeds:
 * narrow no-break spaces (\u202F), nbsp (\u00A0), full-width spaces (\u3000), tabs.
 */
export function normalizeSpaces(input: string): string {
  return input
    .replace(/[\u00A0\u200B\u202F\uFEFF]/g, " ")
    .replace(/[\t\r\f\v]+/g, " ")
    .replace(/\u3000/g, " ")
    .replace(/ {2,}/g, " ")
    .trim();
}

/** Convert RSS CDATA HTML description into structured lines with anchor href metadata. */
export function htmlToLines(html: string): TextLine[] {
  const withBreaks = html
    .replace(/\r\n?/g, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, "\n");

  const rawLines = withBreaks.split("\n");
  const lines: TextLine[] = [];

  for (const rawLine of rawLines) {
    const hrefMatch = rawLine.match(/<a\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>/i);
    const href = hrefMatch?.[1] ? decodeHtmlEntities(hrefMatch[1].trim()) : undefined;
    const stripped = rawLine.replace(/<[^>]*>/g, "");
    const decoded = decodeHtmlEntities(stripped);
    const normalized = normalizeSpaces(decoded);
    if (normalized.length === 0) {
      continue;
    }
    if (href && /^https?:\/\//i.test(href)) {
      lines.push({ text: normalized, href });
    } else {
      lines.push({ text: normalized });
    }
  }

  return lines;
}

/** Produce a compact single-string plain text summary from HTML. */
export function toSummary(lines: TextLine[], maxLength = 240): string {
  const filtered = lines
    .map((line) => line.text)
    .filter((text) => !/^=+$/.test(text))
    .join(" ")
    .replace(/ {2,}/g, " ")
    .trim();

  if (filtered.length <= maxLength) {
    return filtered;
  }
  return `${filtered.slice(0, maxLength - 1)}…`;
}

/** Extract YYYY-MM-DD and time parts in JST (+09:00) from an RFC 2822 / ISO dc:date string. */
export function parsePublishedAt(raw: string | null): {
  iso: string | null;
  year: number | null;
  month: number | null;
  day: number | null;
} {
  if (!raw) {
    return { iso: null, year: null, month: null, day: null };
  }
  const normalized = raw.trim().replace(/\bJST\b$/i, "+0900");
  const ms = Date.parse(normalized);
  if (Number.isNaN(ms)) {
    return { iso: null, year: null, month: null, day: null };
  }

  const jstMs = ms + 9 * 60 * 60 * 1000;
  const d = new Date(jstMs);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  const hour = d.getUTCHours();
  const minute = d.getUTCMinutes();
  const second = d.getUTCSeconds();

  const iso = `${pad4(year)}-${pad2(month)}-${pad2(day)}T${pad2(hour)}:${pad2(minute)}:${pad2(second)}+09:00`;
  return { iso, year, month, day };
}

export function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function pad4(n: number): string {
  return String(n).padStart(4, "0");
}

export function formatJstDate(year: number, month: number, day: number): string {
  return `${pad4(year)}-${pad2(month)}-${pad2(day)}`;
}

export function formatJstDateTime(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
): string {
  return `${pad4(year)}-${pad2(month)}-${pad2(day)}T${pad2(hour)}:${pad2(minute)}:00+09:00`;
}
