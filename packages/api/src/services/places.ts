/**
 * Place names to coordinates. A station's own name is answered from the station list (`stationNamed`); everything else
 * goes to the TML hub's geocoder, whose answers are re-ranked (`placeFit`, grown from unir-mcp's).
 *
 * Privacy: the geocoder gets the place text and constants derived from the station list, nothing else, and the text is
 * never logged (errors carry our own messages only). "lat,lon" and station names never leave the process.
 */
import { restoreAccents } from "../lib/accents.js";
import { UpstreamError } from "../lib/errors.js";
import { haversineMeters, parseLatLon as parseCoords } from "../lib/geo.js";
import { normalize } from "../lib/text.js";
import type { FeedStore, Station } from "./feed/index.js";
import { safeGet } from "./feed/http.js";

export const DEFAULT_GEOCODER_URL = "https://go.tmlmobilidade.pt/hub/api/v1/motis/geocode";
/** Degrees added around the outermost stations, about 5 km: what counts as the metro's surroundings. */
const AREA_MARGIN = 0.05;
const CACHE_MS = 10 * 60 * 1000;
const CACHE_MAX = 200;
/** A name from the geocoder borrows accents from data this close to the hit. */
const ACCENT_RADIUS_M = 300;

export interface ResolvedPlace {
  name: string;
  area?: string;
  latitude: number;
  longitude: number;
  /** No answer had every word of the query (in its name or area): the place may be the wrong one. */
  partialMatch?: true;
  /** "station": the text named a station, so this is that station and nothing was geocoded. Absent otherwise. */
  source?: "station";
  stationId?: string;
}

export interface PlaceResolver {
  locate(text: string): Promise<{ place: ResolvedPlace; otherPlaces: ResolvedPlace[] } | null>;
}

/** "lat,lon", or null for anything else (it may be a place name). */
export function parseLatLon(text: string): { latitude: number; longitude: number } | null {
  const c = parseCoords(text);
  return c && { latitude: c.lat, longitude: c.lon };
}

/** Two numbers with a comma, valid or not: never a place name. */
export const looksLikeCoordinates = (text: string) => /^\s*-?\d+(\.\d+)?\s*,\s*-?\d+(\.\d+)?\s*$/.test(text);

/** A name such as "NorteShopping I Sete Bicas" is two names for one station. */
export const nameParts = (name: string): string[] => name.split(/\s+[I|]\s+/);

/**
 * Generic words a station's name may be wrapped in, as `normalize` leaves them (it drops "de", "da" and "do", so
 * "estação de metro X" is "estacao metro x"). One prefix or one suffix is removed, never both.
 */
const GENERIC_PREFIXES = ["estacao metro ", "estacao ", "metro "];
const GENERIC_SUFFIXES = [" metro station", " metro", " station"];

/**
 * The station a text names exactly, ignoring case, accents and punctuation: its whole name, or else one half of a
 * double name, possibly inside the generic words above. Null if no station, or more than one, has that name: a
 * partial or shared name is never guessed.
 */
export function stationNamed(text: string, stations: readonly Station[]): Station | null {
  const q = normalize(text);
  const candidates = [
    q,
    ...GENERIC_PREFIXES.filter((p) => q.startsWith(p)).map((p) => q.slice(p.length)),
    ...GENERIC_SUFFIXES.filter((s) => q.endsWith(s)).map((s) => q.slice(0, -s.length)),
  ];
  const whole = (s: Station) => [s.name, nameParts(s.name).join(" ")];
  for (const candidate of candidates) {
    if (!candidate) continue;
    for (const names of [whole, (s: Station) => nameParts(s.name)]) {
      const named = stations.filter((s) => names(s).some((n) => normalize(n) === candidate));
      if (named.length) return named.length === 1 ? named[0]! : null;
    }
  }
  return null;
}

interface Hit {
  name: string;
  lat: number;
  lon: number;
  areas: { name: string; default?: boolean }[];
  /** The geocoder's map-icon name: for a settlement "place_6", "place_capital_8", "suburb", "hamlet" and so on. */
  category?: string;
}

export interface PlaceServiceOptions {
  fetchImpl?: typeof fetch;
  now?: () => number;
  url?: string;
  timeoutMs?: number;
}

export class PlaceService implements PlaceResolver {
  private readonly cache = new Map<string, { at: number; hits: Promise<Hit[]> }>();
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly url: string;
  private readonly timeoutMs: number;

  constructor(
    private readonly feeds: FeedStore,
    o: PlaceServiceOptions = {},
  ) {
    this.fetchImpl = o.fetchImpl ?? ((input, init) => fetch(input, init));
    this.now = o.now ?? Date.now;
    this.url = o.url ?? DEFAULT_GEOCODER_URL;
    this.timeoutMs = o.timeoutMs ?? 10_000;
  }

  /**
   * "lat,lon" is answered as given, and a station's name with that station (with no other places: asking the geocoder
   * for them would add its delay and failures to an answer that needs neither). Anything else is geocoded and kept to
   * the metro's surroundings. Null if nothing there matches. Throws UpstreamError (or a timeout) if the geocoder fails.
   */
  async locate(text: string): Promise<{ place: ResolvedPlace; otherPlaces: ResolvedPlace[] } | null> {
    const query = text.trim();
    if (looksLikeCoordinates(query)) {
      const c = parseLatLon(query);
      return c && { place: { name: query, ...c }, otherPlaces: [] };
    }
    const q = normalize(query);
    if (!q) return null;

    const { stations } = (await this.feeds.current()).timetable;
    const station = stationNamed(query, stations);
    if (station) {
      const { id, name, lat, lon } = station;
      return { place: { name, latitude: lat, longitude: lon, source: "station", stationId: id }, otherPlaces: [] };
    }
    const area = surroundings(stations);
    const results = await this.geocode(query, area);
    const inArea = results.filter((r) => r.lat >= area.minLat && r.lat <= area.maxLat && r.lon >= area.minLon && r.lon <= area.maxLon);
    const ranked = inArea
      .map((hit, i) => {
        const areaName = hit.areas.find((a) => a.default)?.name;
        return { hit, i, areaName, fit: placeFit({ name: hit.name, area: areaName, category: hit.category }, q) };
      })
      .sort((a, b) => b.fit - a.fit || a.i - b.i)
      .slice(0, 5);
    const places = ranked.map(
      ({ hit, areaName }): ResolvedPlace => ({
        name: restoreAccents(hit.name, accentSources(hit, results, stations)),
        ...(areaName ? { area: areaName } : {}),
        latitude: hit.lat,
        longitude: hit.lon,
      }),
    );
    const [first, ...otherPlaces] = places;
    if (!first) return null;
    return { place: ranked[0]!.fit > 0 ? first : { ...first, partialMatch: true }, otherPlaces };
  }

  /** One call per distinct text within the TTL; concurrent callers share it, and a failure is not kept. */
  private geocode(text: string, area: Area): Promise<Hit[]> {
    const cached = this.cache.get(text);
    if (cached && this.now() - cached.at < CACHE_MS) return cached.hits;
    this.cache.delete(text);
    if (this.cache.size >= CACHE_MAX) this.cache.delete(this.cache.keys().next().value!);
    const entry = { at: this.now(), hits: this.fetchHits(text, area) };
    this.cache.set(text, entry);
    entry.hits.catch(() => {
      if (this.cache.get(text) === entry) this.cache.delete(text);
    });
    return entry.hits;
  }

  private async fetchHits(text: string, area: Area): Promise<Hit[]> {
    const url = new URL(this.url);
    url.search = new URLSearchParams({ text, numResults: "20", place: area.center, placeBias: "5" }).toString();
    let body: unknown;
    try {
      const res = await safeGet(url.toString(), { fetchImpl: this.fetchImpl, domains: [url.hostname], maxBytes: 1024 * 1024, timeoutMs: this.timeoutMs });
      if (res.notModified) throw new UpstreamError("Unexpected answer.");
      body = JSON.parse(Buffer.from(res.body).toString());
    } catch (e) {
      if (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError")) throw e;
      throw new UpstreamError('The place search service failed. Pass "lat,lon" instead.', e instanceof UpstreamError ? e.upstreamStatus : undefined);
    }
    const env = body as { data?: unknown; error?: unknown } | null;
    if (!env || env.error || !Array.isArray(env.data)) throw new UpstreamError('The place search service failed. Pass "lat,lon" instead.');
    return env.data.flatMap((r: Partial<Hit> | null): Hit[] =>
      r && typeof r.name === "string" && Number.isFinite(r.lat) && Number.isFinite(r.lon)
        ? [
            {
              name: r.name,
              lat: r.lat!,
              lon: r.lon!,
              areas: Array.isArray(r.areas) ? r.areas.filter((a) => typeof a?.name === "string") : [],
              ...(typeof r.category === "string" ? { category: r.category } : {}),
            },
          ]
        : [],
    );
  }
}

interface Area {
  minLat: number;
  maxLat: number;
  minLon: number;
  maxLon: number;
  /** "lat,lon" of the middle, the geocoder's bias. */
  center: string;
}

function surroundings(stations: readonly Station[]): Area {
  const lats = stations.map((s) => s.lat);
  const lons = stations.map((s) => s.lon);
  const [s, n, w, e] = [Math.min(...lats), Math.max(...lats), Math.min(...lons), Math.max(...lons)];
  return {
    minLat: s - AREA_MARGIN,
    maxLat: n + AREA_MARGIN,
    minLon: w - AREA_MARGIN,
    maxLon: e + AREA_MARGIN,
    center: `${((s + n) / 2).toFixed(4)},${((w + e) / 2).toFixed(4)}`,
  };
}

/** Texts that may spell a geocoded name's words with their accents: its areas, answers nearby and stations nearby. */
function accentSources(hit: Hit, results: Hit[], stations: readonly Station[]): string[] {
  const near = (lat: number, lon: number) => haversineMeters(hit.lat, hit.lon, lat, lon) <= ACCENT_RADIUS_M;
  return [
    ...hit.areas.map((a) => a.name),
    ...results.filter((r) => r !== hit && near(r.lat, r.lon)).map((r) => r.name),
    ...stations.filter((s) => near(s.lat, s.lon)).map((s) => s.name),
  ];
}

/** Cities and towns: "place_6" and the like (the smaller the number, the bigger the place). Parishes are 8. */
const CITY = /^(city|town|place_(capital_)?[2-7])$/;
/** Anything else people live in: parishes, parts of a city, villages. */
const SETTLEMENT = /^(place_(capital_)?\d+|village|suburb|quarter|neighbourhood|hamlet|locality)$/;

/**
 * How well a geocoded place accounts for the query, to re-rank the geocoder's fuzzy answers (higher is better).
 * Ties keep the geocoder's order. When every query word is in the name, or begins a word of it:
 *
 *  600  a city or town of exactly that name
 *  500  another settlement (parish, quarter, village...) of exactly that name
 *  400  a city or town with all those words in its name: "Vila Nova de Gaia" for "Gaia"
 *  350  another settlement whose name begins with those words: "Baixa do Porto" for "Baixa"
 *  300  anything of exactly that name
 *  200  the words are whole words of a longer name
 *  100  some are only the start of a word, as when typing
 *
 * In the last two, a name that begins with the words gets 20, any other 10, less one for each word it has beyond them
 * (at most 9): the shorter name is more likely the thing itself.
 *
 * Otherwise 0 when some query word is in neither the name nor the area; else 1 to 99, lower the less of the area the
 * query names.
 */
export function placeFit(p: { name: string; area?: string; category?: string }, q: string): number {
  const words = q.split(" ").filter(Boolean);
  if (!words.length) return 0;
  const name = normalize(p.name).split(" ");
  const area = p.area ? normalize(p.area).split(" ") : [];
  const has = (ws: string[], w: string) => ws.some((x) => x.startsWith(w));
  const fromArea = words.filter((w) => !has(name, w));
  if (!fromArea.every((w) => has(area, w))) return 0;
  if (fromArea.length) {
    const unnamed = area.filter((a) => !words.some((w) => a.startsWith(w))).length;
    return 99 - Math.min(unnamed, 98);
  }
  const whole = words.every((w) => name.includes(w));
  const exact = name.join(" ") === words.join(" ");
  const city = CITY.test(p.category ?? "");
  const settlement = SETTLEMENT.test(p.category ?? "");
  if (exact && city) return 600;
  if (exact && settlement) return 500;
  if (whole && city) return 400;
  const begins = words.every((w, i) => (whole ? name[i] === w : name[i]?.startsWith(w)));
  if (whole && begins && settlement) return 350;
  if (exact) return 300;
  return (whole ? 200 : 100) + (begins ? 20 : 10) - Math.min(name.length - words.length, 9);
}
