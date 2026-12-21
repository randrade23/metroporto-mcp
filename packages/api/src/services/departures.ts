/** Departure boards by the timetable. See schedule.ts for how service times become instants. */
import { AppError } from "../lib/errors.js";
import { cmp } from "../lib/text.js";
import { addDays, epochToLisbonIso, lisbonNow, lisbonToEpoch } from "../lib/time.js";
import { callsOnDay, type DatedCall, type FeedForDate, type FeedStore, serviceDays } from "./feed/index.js";
import {
  dayName,
  departureInstant,
  feedIfPublished,
  feedRef,
  isNotPublished,
  lineAtStation,
  lineNotAtStation,
  notRunningReason,
  requireLine,
  requireStation,
  stationRef,
  TIMETABLE_ONLY,
} from "./schedule.js";

export const DEFAULT_LIMIT = 20;
/** How far ahead to look for the next departure when nothing is left. */
const NEXT_SEARCH_DAYS = 14;

export interface BoardOptions {
  after?: string; // "HH:mm"
  line?: string;
  direction?: 0 | 1;
  limit?: number;
  now: number;
}

type Call = DatedCall & { at: number; scheduledTime: string; scheduled: string };

const timed = (c: DatedCall): Call => ({ ...c, ...departureInstant(c.serviceDate, c.trip.departures[c.index]!) });
const order = (a: Call, b: Call) =>
  a.at - b.at || cmp(a.trip.lineId, b.trip.lineId) || a.trip.direction - b.trip.direction || cmp(a.serviceDate, b.serviceDate) || cmp(a.trip.id, b.trip.id) || a.index - b.index;
const departsHere = (c: DatedCall) => c.index < c.trip.stationIds.length - 1;

const row = (c: Call) => ({
  line: c.trip.lineId,
  headsign: c.trip.headsign,
  direction: c.trip.direction,
  scheduledTime: c.scheduledTime,
  scheduled: c.scheduled,
  realtime: false as const,
  tripId: c.trip.id,
  serviceDate: c.serviceDate,
});

export async function departureBoard(feeds: FeedStore, stationId: string, date: string, opts: BoardOptions) {
  const today = lisbonNow(opts.now).date;
  // "Now" is floored to the minute, so a train due this minute is still listed.
  const afterEpoch = opts.after ? lisbonToEpoch(date, opts.after) : date === today ? opts.now - (opts.now % 60_000) : lisbonToEpoch(date, "00:00");

  const days = await serviceDays(feeds, date).catch(async (e: unknown) => {
    throw await withStillRunning(feeds, e, stationId, date, afterEpoch);
  });
  const t = days.current.timetable;
  const p = days.previous?.timetable;
  const station = requireStation(stationId, t, p);
  const line = opts.line === undefined ? undefined : requireLine(opts.line, t, p);
  if (line && ![t, p].some((x) => x && lineAtStation(x, line.id, station.id))) throw lineNotAtStation(line, station);
  const wanted = (c: DatedCall) => (!line || c.trip.lineId === line.id) && (opts.direction === undefined || c.trip.direction === opts.direction);

  const calls = callsOnDay(days, station.id).filter(wanted).map(timed).sort(order);
  const upcoming = calls.filter((c) => c.at >= afterEpoch);
  const departures = upcoming.filter(departsHere);
  const limit = opts.limit ?? DEFAULT_LIMIT;

  // "Last metro": of the date asked for, unless the question is in the small hours while last night's trips still run.
  const nightBefore = (opts.after !== undefined || date === today) && departures.some((c) => c.serviceDate !== date);
  const lastServiceDate = nightBefore ? addDays(date, -1) : date;
  const last = new Map<string, Call>();
  for (const c of calls) {
    // Per headsign too: the last train of a direction may turn back early.
    if (c.serviceDate === lastServiceDate && departsHere(c)) last.set(`${c.trip.lineId}\n${c.trip.direction}\n${c.trip.headsign}`, c);
  }
  const lastDepartures = [...last.values()]
    .sort((a, b) => cmp(a.trip.lineId, b.trip.lineId) || a.trip.direction - b.trip.direction || order(a, b))
    .map((c) => {
      const { realtime: _, ...r } = row(c);
      return r;
    });

  return {
    station: { ...stationRef(t.station(station.id) ? t : p!, station.id), zone: station.zone },
    date,
    after: epochToLisbonIso(afterEpoch),
    ...TIMETABLE_ONLY,
    feed: feedRef(days.current.feed),
    ...(days.previous && days.previous.timetable !== t ? { previousFeed: feedRef(days.previous.feed) } : {}),
    earlyDeparturesMayBeMissing: days.previous === null,
    departures: departures.slice(0, limit).map(row),
    truncated: departures.length > limit,
    arrivalsOnly: upcoming.length - departures.length,
    lastDepartures,
    ...(departures.length ? {} : { nothingLeft: await nothingLeft(feeds, days.current, station.id, date, { line: line?.id, direction: opts.direction, wanted }) }),
  };
}

async function nothingLeft(
  feeds: FeedStore,
  current: FeedForDate,
  stationId: string,
  date: string,
  f: { line?: string; direction?: 0 | 1; wanted: (c: DatedCall) => boolean },
) {
  const t = current.timetable;
  const everDeparts = t.callsAt(stationId).some(
    ({ trip, index }) => index < trip.stationIds.length - 1 && (!f.line || trip.lineId === f.line) && (f.direction === undefined || trip.direction === f.direction),
  );
  if (!everDeparts) return { message: "No trip leaves this station with these filters: trips only end here.", nextDeparture: null };

  const lineIdle = f.line && !t.tripsOn(date).some((x) => x.lineId === f.line) ? ` ${notRunningReason(t, f.line, date).reason}` : "";
  const message = `No departures are left on ${dayName(date)} ${date} for this request.${lineIdle}`;

  for (let i = 1, d = addDays(date, 1); i <= NEXT_SEARCH_DAYS; i++, d = addDays(d, 1)) {
    const day = await feedIfPublished(feeds, d);
    if (!day) {
      return {
        message: `${message} No published timetable covers ${d} yet, so the next departure is unknown. This does not mean there is no service.`,
        nextDeparture: null,
        notPublishedDate: d,
      };
    }
    const first = callsOnDay({ date: d, current: day, previous: null }, stationId)
      .filter((c) => departsHere(c) && f.wanted(c))
      .map(timed)
      .sort(order)[0];
    if (first) return { message, nextDeparture: row(first) };
  }
  return { message: `${message} None in the following ${NEXT_SEARCH_DAYS} days either.`, nextDeparture: null };
}

/**
 * An uncovered date stays an error. But if the night before still has trips to come (1 January, 00:20), say where to
 * find them.
 */
async function withStillRunning(feeds: FeedStore, error: unknown, stationId: string, date: string, afterEpoch: number): Promise<unknown> {
  if (!isNotPublished(error)) return error;
  const e = error as AppError;
  const yesterday = addDays(date, -1);
  const day = await feedIfPublished(feeds, yesterday);
  const running = day && callsOnDay({ date: yesterday, current: day, previous: null }, stationId).some((c) => departsHere(c) && timed(c).at >= afterEpoch);
  if (!running) return e;
  return new AppError(e.status, e.code, `${e.message} Trips of ${yesterday} are still running: ask for date ${yesterday} with after=23:59.`, {
    ...e.details,
    stillRunningServiceDate: yesterday,
  });
}
