import { badRequest, notFound } from "../lib/errors.js";
import { haversineMeters } from "../lib/geo.js";
import { cmp, normalize, scoreText } from "../lib/text.js";
import type { FeedStore, Station, Timetable } from "./feed/index.js";
import { nameParts, resolvePlace } from "./places.js";
import { feedRef, requireStation, TIMETABLE_ONLY } from "./schedule.js";

export { nameParts };

export const DEFAULT_RADIUS_M = 1000;
export const DEFAULT_LIMIT = 10;

export interface StationView {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  zone: string | null;
  lines: string[];
  /** The (line, headsign) pairs departing from here: none for a trip that ends here. */
  directions: { line: string; headsign: string }[];
  /** Straight line from `place`. */
  distanceM?: number;
}

export interface StationSearch {
  query?: string;
  near?: string;
  radiusM?: number;
  limit?: number;
}

/** Where `near` is: the point given, or the station it names. */
export interface NearPlace {
  name: string;
  latitude: number;
  longitude: number;
  source?: "station";
  stationId?: string;
}

function nearPlace(text: string, t: Timetable): NearPlace {
  const found = resolvePlace(text, t);
  if ("point" in found) return { name: text, ...found.point };
  const { id, name, lat, lon } = found.station;
  return { name, latitude: lat, longitude: lon, source: "station", stationId: id };
}

export function stationView(t: Timetable, s: Station): StationView {
  const lines = new Set<string>();
  const directions = new Map<string, { line: string; headsign: string }>();
  for (const { trip, index } of t.callsAt(s.id)) {
    lines.add(trip.lineId);
    if (index < trip.stationIds.length - 1) directions.set(`${trip.lineId}\n${trip.headsign}`, { line: trip.lineId, headsign: trip.headsign });
  }
  return {
    id: s.id,
    name: s.name,
    latitude: s.lat,
    longitude: s.lon,
    zone: s.zone,
    lines: [...lines].sort(cmp),
    directions: [...directions.values()].sort((a, b) => cmp(a.line, b.line) || cmp(a.headsign, b.headsign)),
  };
}

/**
 * How well a station matches an already-normalized query (0 = not at all): id 200, then exact name, prefix, all
 * words, partial (see `scoreText`). A match on one half of a double name counts just under one on the whole name.
 */
export function scoreStation(s: Pick<Station, "id" | "name">, q: string): number {
  if (q === normalize(s.id)) return 200;
  const parts = nameParts(s.name);
  const best = Math.max(scoreText(s.name, q), ...(parts.length > 1 ? parts.map((p) => scoreText(p, q) - 1) : []));
  if (best > 0) return best;
  // "norte shopping" for "NorteShopping".
  const squeezed = q.replaceAll(" ", "");
  return squeezed.length >= 4 && normalize(s.name).replaceAll(" ", "").includes(squeezed) ? 40 : 0;
}

export class StationService {
  constructor(private readonly feeds: FeedStore) {}

  async search(p: StationSearch) {
    const query = p.query?.trim() || undefined;
    const near = p.near?.trim() || undefined;
    if (!query && !near) throw badRequest("INVALID_REQUEST", 'Pass a query (station name or id), near (a station name, station id or "lat,lon"), or both.');
    const { timetable: t, feed } = await this.feeds.current();
    const place = near ? nearPlace(near, t) : undefined;

    const q = query === undefined ? undefined : normalize(query);
    const radiusM = p.radiusM ?? DEFAULT_RADIUS_M;
    const limit = p.limit ?? DEFAULT_LIMIT;
    const hits = t.stations
      .map((s) => ({
        s,
        score: q === undefined ? 0 : scoreStation(s, q),
        distanceM: place ? Math.round(haversineMeters(place.latitude, place.longitude, s.lat, s.lon)) : undefined,
      }))
      .filter((x) => (q === undefined || x.score > 0) && (x.distanceM === undefined || x.distanceM <= radiusM))
      // Near a place, nearest first (the station it names, if it names one, before any other); otherwise the best name
      // first. `t.stations` is already in name order.
      .sort((a, b) => Number(b.s.id === place?.stationId) - Number(a.s.id === place?.stationId) || (a.distanceM ?? 0) - (b.distanceM ?? 0) || b.score - a.score);

    return {
      ...TIMETABLE_ONLY,
      feed: feedRef(feed),
      ...(place ? { place } : {}),
      stations: hits.slice(0, limit).map(({ s, distanceM }) => ({ ...stationView(t, s), ...(distanceM === undefined ? {} : { distanceM }) })),
      truncated: hits.length > limit,
    };
  }

  async get(id: string) {
    const { timetable: t, feed } = await this.feeds.current();
    return { ...TIMETABLE_ONLY, feed: feedRef(feed), station: stationView(t, requireStation(id, t)) };
  }
}
