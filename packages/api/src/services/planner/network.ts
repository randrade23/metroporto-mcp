import { haversineMeters } from "../../lib/geo.js";
import { cmp } from "../../lib/text.js";
import { addDays, lisbonToEpoch } from "../../lib/time.js";
import { DAY_SECONDS, type FeedForDate, type Station, type Trip } from "../feed/index.js";

/** The routing network of one query date: everything in it is indexed in a fixed order, so searches are deterministic. */

export interface RTrip {
  id: string;
  line: string;
  headsign: string;
  serviceDate: string;
  /** Epoch seconds at each position of the route. */
  arr: number[];
  dep: number[];
}

export interface Route {
  stops: number[];
  /** FIFO: no trip overtakes another, so the earliest catchable trip can be found by binary search. */
  trips: RTrip[];
}

export interface Walk {
  to: number;
  seconds: number;
  metres: number;
}

export interface Network {
  stations: Station[];
  stationIndex: Map<string, number>;
  routes: Route[];
  /** station -> [route, position] */
  stationRoutes: [number, number][][];
  footpaths: Walk[][];
  /** Stations the feed's transfers.txt names as places to change. */
  transferPoints: Set<number>;
}

export interface WalkModel {
  walkSpeedMps: number;
  /** Straight-line distance x this = walking distance. */
  detourFactor: number;
  /** A change may walk to another station up to this far (straight line). */
  transferRadiusM: number;
}

export const walkMetres = (straightM: number, m: WalkModel) => Math.round(straightM * m.detourFactor);
export const walkSeconds = (straightM: number, m: WalkModel) => Math.round((straightM * m.detourFactor) / m.walkSpeedMps);

/** Epoch seconds of a service-day time, memoised per hour; same result as serviceTimeToEpoch. */
function serviceClock(serviceDate: string): (seconds: number) => number {
  const memo = new Map<number, number>();
  return (secs) => {
    const h = Math.floor(secs / 3600);
    let base = memo.get(h);
    if (base === undefined) {
      const day = addDays(serviceDate, Math.floor(h / 24));
      base = lisbonToEpoch(day, `${String(h % 24).padStart(2, "0")}:00`) / 1000;
      memo.set(h, base);
    }
    return base + (secs - h * 3600);
  };
}

/** The feeds behind one query date D: D-1 (trips running past midnight), D, and D+1 (the next morning). */
export interface NetworkFeeds {
  previous: FeedForDate | null;
  current: FeedForDate;
  next: FeedForDate | null;
}

export function buildNetwork({ previous, current, next }: NetworkFeeds, model: WalkModel): Network {
  const days = [previous, current, next].filter((d) => d !== null);
  const byId = new Map<string, Station>();
  // The query date's feed last, so its names and coordinates win.
  for (const d of [...days.filter((d) => d !== current), current]) for (const s of d.timetable.stations) byId.set(s.id, s);
  const stations = [...byId.values()].sort((a, b) => cmp(a.id, b.id));
  const stationIndex = new Map(stations.map((s, i) => [s.id, i]));

  // Trips grouped by exact station sequence.
  const groups = new Map<string, { stops: number[]; trips: RTrip[] }>();
  for (const day of days) {
    const clock = serviceClock(day.date);
    for (const trip of day.timetable.tripsOn(day.date)) {
      // Of the day before, only what is still running after midnight.
      if (trip.stationIds.length < 2 || (day === previous && trip.arrivals.at(-1)! < DAY_SECONDS)) continue;
      add(groups, stationIndex, trip, day.date, clock);
    }
  }
  const routes: Route[] = [];
  for (const key of [...groups.keys()].sort(cmp)) {
    const g = groups.get(key)!;
    for (const trips of splitFifo(g.trips)) routes.push({ stops: g.stops, trips });
  }

  const stationRoutes: [number, number][][] = stations.map(() => []);
  routes.forEach((r, ri) => r.stops.forEach((s, pos) => stationRoutes[s]!.push([ri, pos])));

  const footpaths = stations.map((a, i) => {
    const out: Walk[] = [];
    stations.forEach((b, j) => {
      if (i === j) return;
      const d = haversineMeters(a.lat, a.lon, b.lat, b.lon);
      if (d <= model.transferRadiusM) out.push({ to: j, seconds: walkSeconds(d, model), metres: walkMetres(d, model) });
    });
    return out;
  });

  const transferPoints = new Set<number>();
  for (const t of current.timetable.transfers) {
    // Type 3 means no transfer is possible.
    const s = t.type === 3 ? undefined : stationIndex.get(t.fromStationId);
    if (s !== undefined && t.fromStationId === t.toStationId) transferPoints.add(s);
  }
  return { stations, stationIndex, routes, stationRoutes, footpaths, transferPoints };
}

function add(
  groups: Map<string, { stops: number[]; trips: RTrip[] }>,
  stationIndex: Map<string, number>,
  trip: Trip,
  serviceDate: string,
  clock: (s: number) => number,
): void {
  const key = trip.stationIds.join(">");
  let g = groups.get(key);
  if (!g) groups.set(key, (g = { stops: trip.stationIds.map((s) => stationIndex.get(s)!), trips: [] }));
  g.trips.push({
    id: trip.id,
    line: trip.lineId,
    headsign: trip.headsign,
    serviceDate,
    arr: Array.from(trip.arrivals, clock),
    dep: Array.from(trip.departures, clock),
  });
}

/** Orders the trips of one station sequence and splits them so that no trip of a group overtakes another. */
function splitFifo(trips: RTrip[]): RTrip[][] {
  const sorted = [...trips].sort((a, b) => a.dep[0]! - b.dep[0]! || cmp(a.id, b.id) || cmp(a.serviceDate, b.serviceDate));
  const subs: RTrip[][] = [];
  for (const r of sorted) {
    const fits = subs.find((sub) => {
      const last = sub[sub.length - 1]!;
      return r.dep.every((x, i) => x >= last.dep[i]! && r.arr[i]! >= last.arr[i]!);
    });
    if (fits) fits.push(r);
    else subs.push([r]);
  }
  return subs;
}
