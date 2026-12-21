import { badRequest, notFound } from "../lib/errors.js";
import { haversineMeters } from "../lib/geo.js";
import { cmp, normalize, scoreText } from "../lib/text.js";
import type { FeedMeta, FeedStore, Station, Timetable } from "./feed/index.js";
import { looksLikeCoordinates, nameParts, parseLatLon, type PlaceResolver, type ResolvedPlace } from "./places.js";

export { nameParts };

export const DEFAULT_RADIUS_M = 1000;
export const DEFAULT_LIMIT = 10;

/** What an answer resting on a timetable says about it. */
export const feedRef = (f: FeedMeta) => ({ source: f.source, validFrom: f.validFrom, validUntil: f.validUntil });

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
  constructor(
    private readonly feeds: FeedStore,
    private readonly places: PlaceResolver,
  ) {}

  async search(p: StationSearch) {
    const query = p.query?.trim() || undefined;
    const near = p.near?.trim() || undefined;
    if (!query && !near) throw badRequest("MISSING_QUERY", 'Pass a query (station name or id), near ("lat,lon" or a place), or both.');
    if (near && looksLikeCoordinates(near) && !parseLatLon(near)) throw badRequest("INVALID_NEAR", "Those coordinates are out of range.");
    const { timetable: t, feed } = await this.feeds.current();

    let place: ResolvedPlace | undefined;
    let otherPlaces: ResolvedPlace[] | undefined;
    if (near) {
      const found = await this.places.locate(near);
      if (!found) throw notFound("PLACE_NOT_FOUND", 'No such place was found around the metro. Try another name or pass "lat,lon".');
      place = found.place;
      otherPlaces = found.otherPlaces.length ? found.otherPlaces : undefined;
    }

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
      ...feedRef(feed),
      ...(place ? { place } : {}),
      ...(otherPlaces ? { otherPlaces } : {}),
      stations: hits.slice(0, limit).map(({ s, distanceM }) => ({ ...stationView(t, s), ...(distanceM === undefined ? {} : { distanceM }) })),
      truncated: hits.length > limit,
    };
  }

  async get(id: string) {
    const { timetable: t, feed } = await this.feeds.current();
    return { ...feedRef(feed), station: stationView(t, requireStation(t, id)) };
  }
}

/** By exact id only: names are searched in `StationService.search`. */
export function requireStation(t: Timetable, id: string): Station {
  const s = t.station(id);
  if (!s) throw notFound("STATION_NOT_FOUND", "No station has that id. Search by name with /stations?query=.", { id });
  return s;
}
