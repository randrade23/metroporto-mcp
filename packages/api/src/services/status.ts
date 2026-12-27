/**
 * Line status from the hand-written "Estado das Linhas" widget on the operator's home page.
 *
 * The operator's text is untrusted: it is returned as plain, length-capped data and nothing else is done with it.
 * Nothing here ever turns a failure into "ok": a page that cannot be read or understood gives "unknown".
 */
import { UpstreamError } from "../lib/errors.js";
import { logFeedError } from "../lib/log.js";
import { cmp } from "../lib/text.js";
import { epochToLisbonIso, lisbonNow } from "../lib/time.js";
import { safeGet } from "./feed/http.js";
import type { FeedStore, Timetable } from "./feed/index.js";
import { lineName } from "./lines.js";
import { noticeField } from "./notices.js";
import { feedRef } from "./schedule.js";
import { nameParts } from "./stations.js";

export const STATUS_PAGE_URL = "https://www.metrodoporto.pt/";
const WIDGET_HEADING = "estado das linhas";
const WIDGET_ID = "links_list_20";
export const STATUS_TTL_MS = 2 * 60 * 1000;
/** A failed read is remembered only this long, so that a slow site is not asked by every caller. */
export const STATUS_RETRY_MS = 30 * 1000;
const MAX_PAGE_BYTES = 1024 * 1024;
const MAX_TEXT = 500;
const MAX_TITLE = 120;
const MAX_ENTRIES = 40;
/** Far more headings than the page has; together with the bounded tag lengths below this keeps parsing linear. */
const MAX_HEADINGS = 500;

const NOTE = "The operator writes this status text by hand, so it may be late or incomplete. It is not live train data.";

export type LineStatus = "ok" | "notice" | "unknown";

export interface WidgetEntry {
  title: string;
  text: string;
  /** The line letter in the icon's file name, if it has one. Only used to choose between lines with the same ends. */
  icon: string | null;
}

/** Drops every `<name …>…</name>` block (or comment), in one pass. */
function without(html: string, open: string, close: string): string {
  const lower = html.toLowerCase();
  let out = "";
  let at = 0;
  for (;;) {
    const i = lower.indexOf(open, at);
    if (i < 0) return out + html.slice(at);
    out += html.slice(at, i);
    const j = lower.indexOf(close, i + open.length);
    if (j < 0) return out;
    at = j + close.length;
  }
}

const ACCENTS: Record<string, string> = { acute: "́", grave: "̀", circ: "̂", tilde: "̃", uml: "̈", cedil: "̧" };
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…", ordm: "º", ordf: "ª", euro: "€", laquo: "«", raquo: "»" };

/** HTML fragment -> one line of plain text, at most `max` characters. */
export function plainText(html: string, max: number): string {
  const text = html
    .replace(/<[^<>]*>/g, " ")
    .replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (all, e: string) => {
      if (e[0] === "#") {
        const code = e[1]?.toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1));
        return code <= 0x10ffff ? String.fromCodePoint(code) : " ";
      }
      const accented = /^([a-z])(acute|grave|circ|tilde|uml|cedil)$/i.exec(e);
      if (accented) return (accented[1]! + ACCENTS[accented[2]!.toLowerCase()]!).normalize("NFC");
      return NAMED[e.toLowerCase()] ?? all;
    })
    // Control and formatting characters (including bidirectional overrides) have no place in a status line.
    .replace(/[\p{Cc}\p{Cf}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cap(text, max);
}

function cap(text: string, max: number): string {
  const chars = [...text];
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : text;
}

/** The `<div>` that holds the widget: the first list after its heading, else the one with the known id. */
function widgetHtml(page: string): string | null {
  // Bounded: an unclosed tag full of "links_list" would otherwise be rescanned from every occurrence.
  const list = /<div\b[^<>]{0,500}?\bclass\s{0,20}=\s{0,20}["'][^"'<>]{0,500}?\blinks_list\b[^<>]{0,500}>/gi;
  let start = -1;
  let headings = 0;
  for (const h of page.matchAll(/<h[1-6]\b[^<>]*>/gi)) {
    if (++headings > MAX_HEADINGS) break;
    const after = page.slice(h.index + h[0].length, h.index + h[0].length + 300);
    const heading = plainText(after.split(/<\/h[1-6]/i)[0]!, 80).toLowerCase();
    if (heading !== WIDGET_HEADING) continue;
    list.lastIndex = h.index;
    start = list.exec(page)?.index ?? -1;
    break;
  }
  if (start < 0) start = new RegExp(`<div\\b[^<>]*\\bid\\s*=\\s*["']${WIDGET_ID}["']`, "i").exec(page)?.index ?? -1;
  if (start < 0) return null;
  const tags = /<(\/?)div\b[^<>]*>/gi;
  tags.lastIndex = start;
  let depth = 0;
  for (let m = tags.exec(page); m; m = tags.exec(page)) {
    depth += m[1] ? -1 : 1;
    if (depth === 0) return page.slice(start, m.index);
  }
  return page.slice(start);
}

/** The widget's entries, or null if the page has no such widget. */
export function parseStatusWidget(html: string): WidgetEntry[] | null {
  const widget = widgetHtml(without(without(without(html, "<!--", "-->"), "<script", "</script>"), "<style", "</style>"));
  if (widget === null) return null;
  return widget
    .split(/<li\b[^<>]*>/i)
    .slice(1, MAX_ENTRIES + 1)
    .flatMap((part) => {
      const li = part.split(/<\/li/i)[0]!;
      const title = plainText(li.split(/<h4\b[^<>]*>/i)[1]?.split(/<\/h4/i)[0] ?? "", MAX_TITLE);
      if (!title) return [];
      const paragraphs = li
        .split(/<p\b[^<>]*>/i)
        .slice(1)
        .map((p) => p.split(/<\/p/i)[0]!);
      const icon = /<img\b[^<>]*\bsrc\s*=\s*["'][^"'<>]*\/lin(?:h)?a[_-]([a-z0-9]+)-[^"'<>/]*["']/i.exec(li)?.[1] ?? null;
      return [{ title, text: plainText(paragraphs.join(" "), MAX_TEXT), icon }];
    });
}

export const classify = (text: string): LineStatus => (!text ? "unknown" : /^ok\s*[.!]?$/i.test(text) ? "ok" : "notice");

/** Words without accents or "de", "da"…; a trailing "." is kept to mark an abbreviation. */
function words(name: string): string[] {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\./g, ". ")
    .split(/[^a-z0-9.]+/)
    .filter((w) => w && !/^(de|da|do|das|dos|e)$/.test(w));
}

/** "s." stands for a word starting with "s"; "sr." for one starting with "s" that has an "r" later ("senhor"). */
function sameWord(written: string, full: string): boolean {
  if (!written.endsWith(".")) return written === full;
  const short = written.slice(0, -1);
  if (!short || short[0] !== full[0]) return false;
  let at = 0;
  for (const c of short) {
    at = full.indexOf(c, at) + 1;
    if (!at) return false;
  }
  return true;
}

function stationsCalled(t: Timetable, written: string): Set<string> {
  const w = words(written);
  const same = (name: string) => {
    const full = words(name);
    return w.length > 0 && full.length === w.length && w.every((x, i) => sameWord(x, full[i]!));
  };
  return new Set(t.stations.filter((s) => [s.name, ...nameParts(s.name)].some(same)).map((s) => s.id));
}

/**
 * The line an entry is about: the one with a pattern running between the two stations in its title. When two lines
 * share both ends (B and its express) the icon decides, and only among those. Otherwise null: never guessed.
 */
export function matchLine(t: Timetable, e: WidgetEntry): string | null {
  const ends = e.title.split(/\s+[-–—]\s+/);
  if (ends.length !== 2) return null;
  const [a, b] = ends.map((end) => stationsCalled(t, end)) as [Set<string>, Set<string>];
  const lines = new Set(
    t.patterns
      .filter((p) => {
        const first = p.stationIds[0]!;
        const last = p.stationIds.at(-1)!;
        return (a.has(first) && b.has(last)) || (b.has(first) && a.has(last));
      })
      .map((p) => p.lineId),
  );
  if (lines.size === 1) return [...lines][0]!;
  return [...lines].find((l) => l.toLowerCase() === e.icon?.toLowerCase()) ?? null;
}

interface Reading {
  at: number;
  entries: WidgetEntry[];
  reason?: string;
}

export interface StatusServiceOptions {
  fetchImpl?: typeof fetch;
  now?: () => number;
  url?: string;
  timeoutMs?: number;
}

export class StatusService {
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly url: string;
  private readonly timeoutMs: number;
  private last?: Reading;
  private inflight?: Promise<Reading>;

  constructor(
    private readonly feeds: FeedStore,
    o: StatusServiceOptions = {},
  ) {
    this.fetchImpl = o.fetchImpl ?? ((input, init) => fetch(input, init));
    this.now = o.now ?? Date.now;
    this.url = o.url ?? STATUS_PAGE_URL;
    this.timeoutMs = o.timeoutMs ?? 8_000;
  }

  async get() {
    const [{ timetable: t, feed }, reading] = await Promise.all([this.feeds.current(), this.reading()]);
    const matched = new Map<string, WidgetEntry[]>();
    const unmatched: { title: string; status: LineStatus; text: string | null }[] = [];
    for (const e of reading.entries) {
      const line = matchLine(t, e);
      if (line === null) unmatched.push({ title: e.title, status: classify(e.text), text: e.text || null });
      else matched.set(line, [...(matched.get(line) ?? []), e]);
    }
    const lines = t.lines.map((l) => {
      const entries = matched.get(l.id) ?? [];
      const states = entries.map((e) => classify(e.text));
      // The worst of them, should the widget have two entries for one line.
      const status: LineStatus = states.includes("notice") ? "notice" : states.length && states.every((s) => s === "ok") ? "ok" : "unknown";
      const text = cap([...new Set(entries.map((e) => e.text).filter(Boolean))].join(" | "), MAX_TEXT);
      return { line: l.id, name: lineName(t, t.patterns.filter((p) => p.lineId === l.id)), status, text: text || null };
    });
    return {
      realtime: false,
      source: "operator status page",
      // The timetable the line ids and names come from.
      feed: feedRef(feed),
      checkedAt: epochToLisbonIso(reading.at),
      sourceUrl: this.url,
      note: NOTE,
      // The widget may not mention a strike or a closure announced for today.
      ...noticeField([lisbonNow(this.now()).date], this.now()),
      ...(reading.reason ? { reason: reading.reason } : {}),
      lines,
      unmatched: unmatched.sort((x, y) => cmp(x.title, y.title) || cmp(x.text ?? "", y.text ?? "")),
    };
  }

  /** The widget as read within the last two minutes; an older reading is never served, whatever happens. */
  private reading(): Promise<Reading> {
    if (this.last && this.now() - this.last.at < (this.last.reason ? STATUS_RETRY_MS : STATUS_TTL_MS)) return Promise.resolve(this.last);
    this.inflight ??= this.read()
      .then((r) => (this.last = r))
      .finally(() => (this.inflight = undefined));
    return this.inflight;
  }

  private async read(): Promise<Reading> {
    let html: string;
    try {
      const res = await safeGet(this.url, { fetchImpl: this.fetchImpl, domains: ["metrodoporto.pt"], maxBytes: MAX_PAGE_BYTES, timeoutMs: this.timeoutMs });
      if (res.notModified) throw new UpstreamError("Unexpected answer.");
      html = new TextDecoder().decode(res.body);
    } catch (e) {
      logFeedError("status", e);
      const slow = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
      return { at: this.now(), entries: [], reason: slow ? "The operator's site did not answer in time." : "The operator's site could not be read." };
    }
    const entries = parseStatusWidget(html);
    if (entries?.length) return { at: this.now(), entries };
    logFeedError("status", new UpstreamError("Widget not found."));
    const reason = entries ? "The line status widget on the operator's page has no readable entries." : "The line status widget was not found on the operator's page.";
    return { at: this.now(), entries: [], reason };
  }
}
