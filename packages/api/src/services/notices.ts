/**
 * Service notices, of two kinds (one notice can be both):
 * - `period`: anything announced from one instant to another (a strike, a closure). Answers about a service day it
 *   touches carry the text, until it ends: then it disappears by itself. The same shape in every operator's server.
 * - `rules`: corrections of the timetable for dates announced as special. A rule only ever REMOVES trips or marks calls
 *   as uncertain, never adds or moves one, so it stays harmless if the feed is later fixed.
 *
 * The rules are applied in `Timetable.runsOn`, which every answer goes through.
 */
import { addDays, DAY_START, isLisbonDateTime, lisbonToEpoch, serviceDayStart } from "../lib/time.js";
import { NOTICES } from "./notices-data.js";
import type { FeedForDate } from "./feed/store.js";
import type { IsoDate, Trip } from "./feed/types.js";

/** Times are "HH:mm" of the service date ("24:30" is 00:30 the next day). "Start" is a trip leaving its first station. */
export interface NoticeRule {
  serviceDate: IsoDate;
  /** Trips starting after this do not run. */
  lastStart?: string;
  /** Trips starting before this do not run. */
  firstStart?: string;
  /** Replaces the two above for trips starting at that station id. */
  stations?: Readonly<Record<string, { firstStart?: string; lastStart?: string }>>;
  uncertain?: {
    /** Trips that do run but start at or after this may not. */
    startFrom?: string;
    /** Trips that do run but start before this may not. */
    startBefore?: string;
    /** Calls later than this may not happen. */
    callsAfter?: string;
  };
}

/** Lisbon wall-clock times, "YYYY-MM-DDTHH:mm": from `from` up to, not including, `until`. */
export interface NoticePeriod {
  from: string;
  until: string;
  /** Calls inside the period may not happen: marks them uncertain. Leave it out to only inform. */
  uncertain?: true;
  /** Only these line ids are marked uncertain; all of them without it. */
  lines?: readonly string[];
}

export interface Notice {
  id: string;
  sourceUrl: string;
  publishedAt: IsoDate;
  /** Portuguese, in our own words. */
  text: string;
  /** At least one of the two. */
  period?: NoticePeriod;
  rules?: readonly NoticeRule[];
}

/** What answers carry. Our own remark on the timetable has no source. */
export type NoticeRef = Pick<Notice, "text"> & Partial<Pick<Notice, "sourceUrl" | "publishedAt">>;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([0-3]\d|4[0-7]):[0-5]\d$/;
const seconds = (hhmm: string) => Number(hhmm.slice(0, 2)) * 3600 + Number(hhmm.slice(3)) * 60;

/** Throws on anything malformed, unknown keys included: a typo must not silently switch a rule off. */
export function validateNotices(list: readonly Notice[]): void {
  const ids = new Set<string>();
  const check = (ok: unknown, what: string) => {
    if (!ok) throw new Error(`Invalid service notice: ${what}`);
  };
  const keys = (o: object, allowed: string[], where: string) => {
    for (const k of Object.keys(o)) check(allowed.includes(k), `unknown key "${k}" in ${where}`);
  };
  const isDate = (d: string) => DATE.test(d) && new Date(`${d}T00:00:00Z`).toJSON()?.startsWith(d);
  const times = (o: object, where: string) => {
    for (const [k, v] of Object.entries(o)) check(typeof v === "string" && TIME.test(v), `${where}.${k} is not HH:mm`);
  };
  for (const n of list) {
    keys(n, ["id", "sourceUrl", "publishedAt", "text", "period", "rules"], n.id);
    check(n.id && !ids.has(n.id), `missing or repeated id "${n.id}"`);
    ids.add(n.id);
    check(URL.canParse(n.sourceUrl) && n.sourceUrl.startsWith("https://"), `${n.id}: sourceUrl`);
    check(isDate(n.publishedAt), `${n.id}: publishedAt`);
    check(n.text.trim(), `${n.id}: text`);
    check(n.period || n.rules?.length, `${n.id}: neither a period nor rules`);
    if (n.period) {
      const { from, until, uncertain, lines } = n.period;
      keys(n.period, ["from", "until", "uncertain", "lines"], `${n.id} period`);
      check(isLisbonDateTime(from) && isLisbonDateTime(until) && from < until, `${n.id}: period`);
      check(uncertain === undefined || uncertain === true, `${n.id}: period.uncertain`);
      check(lines === undefined || (uncertain && lines.length), `${n.id}: period.lines`);
    }
    for (const { serviceDate, stations, uncertain, ...bounds } of n.rules ?? []) {
      const where = `${n.id} ${serviceDate}`;
      check(isDate(serviceDate), `${where}: serviceDate`);
      keys(bounds, ["firstStart", "lastStart"], where);
      times(bounds, where);
      for (const [station, o] of Object.entries(stations ?? {})) {
        keys(o, ["firstStart", "lastStart"], `${where} station ${station}`);
        times(o, `${where} station ${station}`);
      }
      keys(uncertain ?? {}, ["startFrom", "startBefore", "callsAfter"], `${where} uncertain`);
      times(uncertain ?? {}, `${where} uncertain`);
    }
  }
}

validateNotices(NOTICES);

const rulesByDate = new Map<IsoDate, NoticeRule[]>();
for (const n of NOTICES) for (const r of n.rules ?? []) rulesByDate.set(r.serviceDate, [...(rulesByDate.get(r.serviceDate) ?? []), r]);

const epoch = (local: string) => lisbonToEpoch(local.slice(0, 10), local.slice(11));
const PERIODS = NOTICES.flatMap((n) => (n.period ? [{ notice: n, ...n.period, fromMs: epoch(n.period.from), untilMs: epoch(n.period.until) }] : []));

/** Whether a period touches a service date, which goes from DAY_START to DAY_START. */
const touches = (p: { fromMs: number; untilMs: number }, date: IsoDate) =>
  p.fromMs < lisbonToEpoch(addDays(date, 1), DAY_START) && p.untilMs > lisbonToEpoch(date, DAY_START);

interface UncertainWindow {
  /** Seconds of the service date, as in the timetable. */
  from: number;
  until: number;
  lines?: readonly string[];
}
const windows = new Map<IsoDate, UncertainWindow[]>();
/** The uncertain periods in a service date's own time. Kept: every trip of the day asks. */
function uncertainOn(date: IsoDate): UncertainWindow[] {
  let found = windows.get(date);
  if (!found) {
    if (windows.size >= 64) windows.clear();
    const day = serviceDayStart(date);
    found = PERIODS.filter((p) => p.uncertain).map((p) => ({ from: (p.fromMs - day) / 1000, until: (p.untilMs - day) / 1000, lines: p.lines }));
    windows.set(date, found);
  }
  return found;
}

/** Whether a notice cancels this trip on this service date. */
export function isRemoved(trip: Trip, serviceDate: IsoDate): boolean {
  const rules = rulesByDate.get(serviceDate);
  if (!rules) return false;
  const start = trip.departures[0]!;
  return rules.some((r) => {
    const own = r.stations?.[trip.stationIds[0]!];
    const first = own?.firstStart ?? r.firstStart;
    const last = own?.lastStart ?? r.lastStart;
    return (first !== undefined && start < seconds(first)) || (last !== undefined && start > seconds(last));
  });
}

/** The words of the notice whose rules cancel trips on one of these service dates. */
export const cancellation = (dates: readonly IsoDate[]): string => NOTICES.find((n) => n.rules?.some((r) => dates.includes(r.serviceDate)))?.text ?? "";

/** The first call of a running trip that is uncertain: 0 for all of it, `stationIds.length` for none. */
export function uncertainFrom(trip: Trip, serviceDate: IsoDate): number {
  let from = trip.stationIds.length;
  const start = trip.departures[0]!;
  for (const { uncertain: u } of rulesByDate.get(serviceDate) ?? []) {
    if (!u) continue;
    if ((u.startFrom && start >= seconds(u.startFrom)) || (u.startBefore && start < seconds(u.startBefore))) return 0;
    if (u.callsAfter) {
      const i = trip.departures.findIndex((t) => t > seconds(u.callsAfter!));
      if (i >= 0 && i < from) from = i;
    }
  }
  for (const p of uncertainOn(serviceDate)) {
    if (p.lines && !p.lines.includes(trip.lineId)) continue;
    const i = trip.departures.findIndex((t) => t >= p.from && t < p.until);
    if (i >= 0 && i < from) from = i;
  }
  return from;
}

/** `{uncertain: true}` when the call at `index` is, else nothing: spread it into a row. */
export const uncertainFlag = (trip: Trip, serviceDate: IsoDate, index: number): { uncertain?: true } =>
  index >= uncertainFrom(trip, serviceDate) ? { uncertain: true } : {};

/** The notices with a rule for any of these service dates, or a period that touches one and is not over at `now`. */
export function noticesFor(dates: Iterable<IsoDate>, now: number): NoticeRef[] {
  const set = new Set(dates);
  const current = new Set(PERIODS.filter((p) => p.untilMs > now && [...set].some((d) => touches(p, d))).map((p) => p.notice));
  return NOTICES.filter((n) => current.has(n) || n.rules?.some((r) => set.has(r.serviceDate))).map(({ text, sourceUrl, publishedAt }) => ({ text, sourceUrl, publishedAt }));
}

/** Said when the last timetable stands in for one that is not out: `FeedStore.standIn`. Our words, not the operator's. */
const unconfirmed = (validUntil: IsoDate) =>
  `Ainda não encontrámos um horário do Metro do Porto para este dia. As horas indicadas são do último horário publicado, válido até ${LONG_DATE.format(new Date(validUntil))}, e não estão confirmadas.`;
const LONG_DATE = new Intl.DateTimeFormat("pt-PT", { dateStyle: "long", timeZone: "UTC" });

/**
 * `{notices: [...]}` when there is one, else nothing: spread it into an answer. `days` are the timetables the answer may
 * rest on: when one of these dates has only an unconfirmed one, the notices say so, last.
 */
export function noticeField(dates: readonly IsoDate[], now: number, days: readonly FeedForDate[] = []): { notices?: NoticeRef[] } {
  const standIn = days.find((d) => d.feed.confirmed === false && dates.includes(d.date));
  const notices = [...noticesFor(dates, now), ...(standIn ? [{ text: unconfirmed(standIn.feed.validUntil) }] : [])];
  return notices.length ? { notices } : {};
}
