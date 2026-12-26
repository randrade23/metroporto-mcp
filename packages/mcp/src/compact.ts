/**
 * Compact departures: the reader is a language model, which pays for every character. A row leaves out its direction
 * number (its headsign says it) and `realtime: false` (the whole answer says there is no live data).
 */

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

function row(r: unknown): unknown {
  if (!isObject(r)) return r;
  return Object.fromEntries(Object.entries(r).filter(([k, v]) => k !== "direction" && v !== null && !(k === "realtime" && v === false)));
}

const rows = (v: unknown) => (Array.isArray(v) ? v.map(row) : v);

/** `GET /stations/:id/departures`. */
export function compactDepartures(board: unknown): unknown {
  if (!isObject(board)) return board;
  const out: Json = { ...board };
  for (const key of ["departures", "firstDepartures", "lastDepartures"]) if (key in out) out[key] = rows(out[key]);
  if (isObject(out.nothingLeft) && "nextDeparture" in out.nothingLeft)
    out.nothingLeft = { ...out.nothingLeft, nextDeparture: row(out.nothingLeft.nextDeparture) };
  return out;
}
