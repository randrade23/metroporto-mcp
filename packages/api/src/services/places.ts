/**
 * The text of `near`, `from` or `to`: "lat,lon", a station id, or a station's own name. A trailing ", Porto" is
 * context, not part of the name. Nothing else is understood, and nothing here leaves the process: other place names
 * and addresses are the caller's to resolve.
 */
import { badRequest, conflict, notFound } from "../lib/errors.js";
import { cmp, normalize } from "../lib/text.js";
import type { Station, Timetable } from "./feed/index.js";

const LABEL = String.raw`(?:(lat|lon|lng|long|latitude|longitude)\s*[:=]?\s*)?`;
const HEMISPHERE = String.raw`([NSEWO])?`;
const pairPattern = (number: string, separator: string) => {
  const part = String.raw`${LABEL}${HEMISPHERE}\s*([+-]?${number})(?:\s*[°º])?\s*${HEMISPHERE}`;
  return new RegExp(`^${part}(${separator})${part}$`, "i");
};
/** Decimal points, then decimal commas (three decimals or more, so that the comma cannot be a separator). */
const PAIRS = [
  pairPattern(String.raw`\d+(?:\.\d+)?`, String.raw`\s*[,;/]\s*|\s+`),
  pairPattern(String.raw`\d{1,3},\d{3,}`, String.raw`\s*[;/]\s*|,\s+|\s+`),
];

/** The two numbers of a text written as coordinates, in range or not; null for any other text. */
function readPair(text: string): { latitude: number; longitude: number } | null {
  const trim = (t: string) => t.trim().replace(/[\s,;.]+$/, "");
  const s = trim(trim(text.replace(/−/g, "-").replace(/\s+/g, " ").trim().replace(/^geo:/i, "")).replace(/^[([](.*)[)\]]$/, "$1"));
  for (const pattern of PAIRS) {
    const m = pattern.exec(s);
    if (!m) continue;
    const [, label1, before1, n1, after1, separator, , before2, n2, after2] = m;
    // Two bare integers with only a space between them could be anything.
    if (!separator!.trim() && !(/[.,]/.test(n1!) && /[.,]/.test(n2!))) return null;
    const value = (n: string, hemisphere: string | undefined) => {
      const v = Number(n.replace(",", "."));
      return hemisphere ? (/[swo]/i.test(hemisphere) ? -Math.abs(v) : Math.abs(v)) : v;
    };
    const h1 = before1 ?? after1;
    const first = value(n1!, h1);
    // In "N 41.1 W 8.6" the pattern hands the second letter to the first number.
    const second = value(n2!, before2 ?? after2 ?? (before1 ? after1 : undefined));
    const lonFirst = /^(lon|lng)/i.test(label1 ?? "") || /^[ewo]$/i.test(h1 ?? "");
    return lonFirst ? { latitude: second, longitude: first } : { latitude: first, longitude: second };
  }
  return null;
}

/** Coordinates ("lat,lon" and the other usual ways of writing them), or null for anything else or out of range. */
export function parseLatLon(text: string): { latitude: number; longitude: number } | null {
  const c = readPair(text);
  return c && Math.abs(c.latitude) <= 90 && Math.abs(c.longitude) <= 180 ? c : null;
}

/** Written as coordinates, valid or not: never a place name. */
export const looksLikeCoordinates = (text: string) => readPair(text) !== null;

/** Context that names the metro's whole region, so it restricts nothing. */
const REGION = new Set(["porto", "portugal", "grande porto", "area metropolitana porto"]);
/** A part after a comma as context: normalized, without a postcode. */
const contextOf = (part: string) => normalize(part.replace(/\b\d{4}-\d{3}\b/g, " "));

const commaParts = (text: string) =>
  text
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);

/**
 * "X Porto" without a comma without its "Porto", when "Porto" is unlikely to be part of the name: not after
 * "de", "do" or "da" ("Universidade do Porto"), nor after a short word ("FC Porto").
 */
function bareRegion(text: string): string | null {
  const m = /^(.*\S)\s+(porto|portugal)$/i.exec(text);
  const last = m && normalize(m[1]!.split(/\s+/).at(-1)!);
  // `normalize` leaves nothing of "de", "da" and "do".
  return m && last && last.length > 3 ? m[1]! : null;
}

/** A name such as "NorteShopping I Sete Bicas" is two names for one station. */
export const nameParts = (name: string): string[] => name.split(/\s+[I|]\s+/);

/**
 * Generic words a station's name may be wrapped in, as `normalize` leaves them (it drops "de", "da" and "do", so
 * "estação de metro X" is "estacao metro x"). One prefix or one suffix is removed, never both.
 */
const GENERIC_PREFIXES = ["estacao metro ", "estacao ", "metro "];
const GENERIC_SUFFIXES = [" metro station", " metro", " station"];

/**
 * The stations a text names exactly, ignoring case, accents and punctuation: by their whole name, or else by one half
 * of a double name, possibly inside the generic words above, possibly followed by ", Porto" or the like. Empty if none
 * has the name; more than one if they share it.
 */
export function stationsNamed(text: string, stations: readonly Station[]): Station[] {
  const named = exactlyNamed(text, stations);
  if (named.length) return named;
  // Every station is in the Porto region, so that context is always right.
  const parts = commaParts(text);
  if (parts.length > 1) return parts.slice(1).every((p) => REGION.has(contextOf(p))) ? exactlyNamed(parts[0]!, stations) : [];
  const bare = bareRegion(text.trim());
  return bare ? exactlyNamed(bare, stations) : [];
}

function exactlyNamed(text: string, stations: readonly Station[]): Station[] {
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
      if (named.length) return named.sort((a, b) => cmp(a.id, b.id));
    }
  }
  return [];
}

export type Resolved = { point: { latitude: number; longitude: number } } | { station: Station };

/**
 * What a text stands for. Throws STATION_AMBIGUOUS (with the stations to choose from) for a shared name,
 * STATION_NOT_FOUND for an unknown id, INVALID_REQUEST for coordinates out of range and PLACE_NOT_FOUND for anything
 * else. No error echoes the text.
 */
export function resolvePlace(text: string, t: Timetable): Resolved {
  const query = text.trim();
  const byId = t.station(query);
  if (byId) return { station: byId };
  if (looksLikeCoordinates(query)) {
    const point = parseLatLon(query);
    if (!point) throw badRequest("INVALID_REQUEST", "Those coordinates are out of range.");
    return { point };
  }
  const [station, ...others] = stationsNamed(query, t.stations);
  if (station && !others.length) return { station };
  if (station) {
    throw conflict("STATION_AMBIGUOUS", 'Several stations have this name. Pass the station id of the one meant (see candidates), or "lat,lon".', {
      candidates: [station, ...others].map((s) => ({
        stationId: s.id,
        name: s.name,
        latitude: s.lat,
        longitude: s.lon,
        lines: [...new Set(t.callsAt(s.id).map(({ trip }) => trip.lineId))].sort(cmp),
      })),
    });
  }
  if (/^\d+$/.test(query)) throw notFound("STATION_NOT_FOUND", "No station has this id.", { id: query });
  throw notFound(
    "PLACE_NOT_FOUND",
    'Unknown place. This server accepts an exact station name, a station id or "lat,lon", not other place names or addresses. Search station names with find_stations (query).',
  );
}
