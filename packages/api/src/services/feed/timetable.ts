import { cmp, normalize } from "../../lib/text.js";
import { isRemoved } from "../notices.js";
import type { ServiceCalendar } from "./calendar.js";
import { standInDay } from "./stand-in.js";
import type { Call, Fare, IsoDate, Line, Pattern, Station, Transfer, Trip } from "./types.js";

export interface TimetableData {
  stations: Station[];
  lines: Line[];
  patterns: Pattern[];
  /** (origin zone, destination zone) -> fares, keyed by `fareKey`. */
  fares: Map<string, Fare[]>;
  transfers: Transfer[];
  shapes: Map<string, readonly (readonly [number, number])[]>;
  calendar: ServiceCalendar;
  validFrom: IsoDate;
  validUntil: IsoDate;
  version: string | null;
  warnings: string[];
}

export const fareKey = (from: string, to: string) => `${from}\n${to}`;

/**
 * The indexed contents of one GTFS feed. Every list is sorted totally (same feed, same order).
 *
 * To answer for a date, get the Timetable through `FeedStore.forDate` / `FeedStore.serviceDays`, which picks the
 * feed; don't keep a Timetable across requests.
 */
export class Timetable {
  readonly validFrom: IsoDate;
  readonly validUntil: IsoDate;
  readonly version: string | null;
  readonly warnings: readonly string[];
  /** Sorted by name, then id. */
  readonly stations: readonly Station[];
  /** Sorted by id. */
  readonly lines: readonly Line[];
  /** Sorted by line, direction, then longest first. */
  readonly patterns: readonly Pattern[];
  /** Sorted by line, direction, first departure, id. */
  readonly trips: readonly Trip[];
  readonly transfers: readonly Transfer[];
  /** shape_id -> [lat, lon] points in order; empty if the feed has no shapes. */
  readonly shapes: ReadonlyMap<string, readonly (readonly [number, number])[]>;

  private readonly stationById = new Map<string, Station>();
  private readonly lineByKey = new Map<string, Line>();
  private readonly patternById = new Map<string, Pattern>();
  private readonly tripById = new Map<string, Trip>();
  private readonly calls = new Map<string, Call[]>();
  private readonly fareTable: Map<string, Fare[]>;
  private readonly calendar: ServiceCalendar;
  private readonly servicesByDate = new Map<IsoDate, ReadonlySet<string>>();

  constructor(d: TimetableData) {
    this.validFrom = d.validFrom;
    this.validUntil = d.validUntil;
    this.version = d.version;
    this.warnings = d.warnings;
    this.calendar = d.calendar;
    this.fareTable = d.fares;
    this.shapes = d.shapes;
    this.stations = [...d.stations].sort((a, b) => cmp(normalize(a.name), normalize(b.name)) || cmp(a.id, b.id));
    this.lines = [...d.lines].sort((a, b) => cmp(a.id, b.id));
    const n = (p: Pattern) => Number(p.id.slice(p.id.lastIndexOf(":") + 1));
    this.patterns = [...d.patterns].sort((a, b) => cmp(a.lineId, b.lineId) || a.direction - b.direction || n(a) - n(b));
    this.trips = this.patterns
      .flatMap((p) => p.trips)
      .sort((a, b) => cmp(a.lineId, b.lineId) || a.direction - b.direction || a.departures[0]! - b.departures[0]! || cmp(a.id, b.id));
    this.transfers = [...d.transfers].sort((a, b) => cmp(a.fromStationId, b.fromStationId) || cmp(a.toStationId, b.toStationId) || a.type - b.type);

    for (const s of this.stations) this.stationById.set(s.id, s);
    // Line ids win over route ids, whatever order they are added in.
    for (const l of this.lines) for (const r of l.routeIds) this.lineByKey.set(r.toLowerCase(), l);
    for (const l of this.lines) this.lineByKey.set(l.id.toLowerCase(), l);
    for (const p of this.patterns) this.patternById.set(p.id, p);
    for (const t of this.trips) {
      this.tripById.set(t.id, t);
      t.stationIds.forEach((id, index) => {
        let list = this.calls.get(id);
        if (!list) this.calls.set(id, (list = []));
        list.push({ trip: t, index });
      });
    }
    for (const list of this.calls.values()) {
      list.sort(
        (a, b) =>
          a.trip.departures[a.index]! - b.trip.departures[b.index]! ||
          cmp(a.trip.lineId, b.trip.lineId) ||
          a.trip.direction - b.trip.direction ||
          cmp(a.trip.id, b.trip.id) ||
          a.index - b.index,
      );
    }
  }

  station(id: string): Station | undefined {
    return this.stationById.get(id);
  }

  /** By line id ("Bx") or route_id ("Bexp"), case-insensitive. */
  line(idOrRouteId: string): Line | undefined {
    return this.lineByKey.get(idOrRouteId.toLowerCase());
  }

  pattern(id: string): Pattern | undefined {
    return this.patternById.get(id);
  }

  trip(id: string): Trip | undefined {
    return this.tripById.get(id);
  }

  /** Every trip's call at a station (all services), sorted by departure, line, direction, trip id. */
  callsAt(stationId: string): readonly Call[] {
    return this.calls.get(stationId) ?? [];
  }

  /**
   * Fares from one zone to another, cheapest first. The feed lists TWO fares for a few zone pairs: report all of
   * them, never pick one silently. Empty if the feed has no rule for the pair.
   */
  fares(fromZone: string, toZone: string): readonly Fare[] {
    return this.fareTable.get(fareKey(fromZone, toZone)) ?? [];
  }

  /** Whether `date` is inside this feed's validity range. */
  covers(date: IsoDate): boolean {
    return date >= this.validFrom && date <= this.validUntil;
  }

  /** The day of this timetable that stands in for a date after its end (see stand-in.ts), if there is one. */
  standInFor(date: IsoDate): IsoDate | null {
    return date > this.validUntil ? standInDay(date, this.validFrom, this.validUntil, (d) => this.calendar.on(d).services) : null;
  }

  /**
   * Service ids running on a date (with the holiday rule applied, see calendar.ts). After the timetable's end: those of the day that
   * stands in for it (see stand-in.ts), which only `FeedStore.standIn` may answer with. Empty before its start.
   */
  servicesOn(date: IsoDate): ReadonlySet<string> {
    let s = this.servicesByDate.get(date);
    if (!s) {
      const day = this.covers(date) ? date : this.standInFor(date);
      s = day ? this.calendar.on(day).services : new Set();
      if (this.servicesByDate.size >= 32) this.servicesByDate.delete(this.servicesByDate.keys().next().value!);
      this.servicesByDate.set(date, s);
    }
    return s;
  }

  /**
   * Whether a trip runs on a service date: its service does, and no service notice cancels it (see ../notices.ts).
   * Ask this, never `servicesOn`, about a trip.
   */
  runsOn(trip: Trip, date: IsoDate): boolean {
    return this.servicesOn(date).has(trip.serviceId) && !isRemoved(trip, date);
  }

  /** The trips of one service date, in `trips` order. */
  tripsOn(date: IsoDate): Trip[] {
    return this.trips.filter((t) => this.runsOn(t, date));
  }
}
