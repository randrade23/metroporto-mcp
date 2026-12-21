import { cmp } from "../../lib/text.js";
import type { Network } from "./network.js";
import { type Endpoint, type Journey, raptor, type Ride, type SearchOptions } from "./raptor.js";

/** From repeated RAPTOR searches to the options shown: a Pareto set with a fixed choice between equal journeys. */

/** A journey as ranked: when one leaves and arrives, with how many trains. */
export interface Option {
  journey: Journey;
  leave: number;
  arrive: number;
  rides: number;
  /** Metres walked, and how many changes are at a station the feed names for changing. */
  walkM: number;
  atTransferPoints: number;
  signature: string;
}

/** When one must leave the origin: first train departure minus the walk to it. */
export function leaveOf(net: Network, j: Journey): number {
  const first = j.rides[0]!;
  return net.routes[first.route]!.trips[first.trip]!.dep[first.boardPos]! - j.accessS;
}

/** Stations with no more than this much less waiting than the best one count as equally good places to change. */
const SLACK_TOLERANCE_S = 60;

/**
 * Where to change between two trains that share several stations (the trunk many lines use): where there is most time
 * to do it, which avoids riding past a branch and back; among equals, a station the feed names for changing, then the
 * first one along the first train. Never a walk when a shared station works. The trains, and so the times, stay.
 */
export function chooseChanges(net: Network, j: Journey, o: SearchOptions): Journey {
  const rides: Ride[] = j.rides.map((r) => ({ ...r }));
  for (let i = 0; i + 1 < rides.length; i++) {
    const a = rides[i]!;
    const b = rides[i + 1]!;
    const ra = net.routes[a.route]!;
    const rb = net.routes[b.route]!;
    const ta = ra.trips[a.trip]!;
    const tb = rb.trips[b.trip]!;
    const found: { p: number; q: number; slack: number; named: boolean }[] = [];
    for (let p = a.boardPos + 1; p < ra.stops.length; p++) {
      const s = ra.stops[p]!;
      for (let q = 0; q < b.alightPos; q++) {
        if (rb.stops[q] !== s) continue;
        const slack = tb.dep[q]! - ta.arr[p]!;
        if (slack >= o.minChangeSeconds && slack <= o.maxChangeWaitSeconds) found.push({ p, q, slack, named: net.transferPoints.has(s) });
      }
    }
    if (!found.length) continue; // a walking change
    const most = Math.max(...found.map((f) => f.slack));
    const best = found
      .filter((f) => f.slack >= most - SLACK_TOLERANCE_S)
      .sort((x, y) => Number(y.named) - Number(x.named) || x.p - y.p || x.q - y.q)[0]!;
    a.alightPos = best.p;
    b.boardPos = best.q;
  }
  return { ...j, rides };
}

function toOption(net: Network, raw: Journey, o: SearchOptions): Option {
  const journey = chooseChanges(net, raw, o);
  let walkM = journey.accessM + journey.egressM;
  let atTransferPoints = 0;
  journey.rides.forEach((ride, i) => {
    const next = journey.rides[i + 1];
    if (!next) return;
    const off = net.routes[ride.route]!.stops[ride.alightPos]!;
    const on = net.routes[next.route]!.stops[next.boardPos]!;
    if (off !== on) walkM += net.footpaths[off]!.find((w) => w.to === on)!.metres;
    else if (net.transferPoints.has(off)) atTransferPoints++;
  });
  return {
    journey,
    leave: leaveOf(net, journey),
    arrive: journey.arrival,
    rides: journey.rides.length,
    walkM,
    atTransferPoints,
    signature: journey.rides
      .map((r) => {
        const trip = net.routes[r.route]!.trips[r.trip]!;
        return `${trip.line}:${trip.id}:${trip.serviceDate}:${r.boardPos}-${r.alightPos}`;
      })
      .join(" "),
  };
}

/** Which of two options with the same times and number of trains to keep, and the order of the rest. */
const preference = (a: Option, b: Option) => a.walkM - b.walkM || b.atTransferPoints - a.atTransferPoints || cmp(a.signature, b.signature);

export const byTime = (a: Option, b: Option) => a.leave - b.leave || a.arrive - b.arrive || a.rides - b.rides || preference(a, b);

/** Drops options another beats on leaving later, arriving earlier and changing less; sorts the rest. */
export function pareto(options: readonly Option[]): Option[] {
  const uniq = new Map<string, Option>();
  for (const x of [...options].sort(preference)) {
    const k = `${x.leave}|${x.arrive}|${x.rides}`;
    if (!uniq.has(k)) uniq.set(k, x);
  }
  const all = [...uniq.values()];
  return all
    .filter((a) => !all.some((b) => b !== a && b.leave >= a.leave && b.arrive <= a.arrive && b.rides <= a.rides))
    .sort(byTime);
}

export interface Window {
  /** Epoch s: options leave in [from, until]. */
  from: number;
  until: number;
  maxRides: number;
  limit: number;
}

/** Longest run of searches for one request; far more departure times than a window holds. */
const MAX_SEARCHES = 400;

/**
 * The first `limit` Pareto options leaving in the window, for each destination. Each search starts just after the
 * earliest departure the one before found, so every departure time is visited. All destinations still looking share
 * each search, and one drops out once its options can no longer change.
 */
export function search(net: Network, origin: Endpoint, dests: readonly Endpoint[], w: Window, o: SearchOptions): Option[][] {
  const found: Option[][] = dests.map(() => []);
  const results: Option[][] = dests.map(() => []);
  const active = new Set(dests.map((_, i) => i));
  let start = w.from;

  for (let n = 0; n < MAX_SEARCHES && active.size > 0 && start <= w.until + 1; n++) {
    const ids = [...active];
    const batch = raptor(net, origin, ids.map((i) => dests[i]!), start, w.maxRides, o);
    let next = Infinity;
    ids.forEach((i, k) => {
      for (const j of batch[k]!) {
        const x = toOption(net, j, o);
        found[i]!.push(x);
        next = Math.min(next, x.leave);
      }
    });
    // Nothing reached anywhere: try after the next train one could take from the origin.
    if (next === Infinity) next = nextDeparture(net, origin, start);
    if (next === Infinity) break;
    start = Math.max(next, start) + 1;

    ids.forEach((i, k) => {
      // Compared before the window is applied: an option is not shown because what beats it leaves too late to be.
      const set = pareto(found[i]!).filter((x) => x.leave <= w.until);
      results[i] = set.slice(0, w.limit);
      const last = results[i]![w.limit - 1];
      // Final when no later search can reach as early with as few trains, nor add an option before the last one.
      const settled = (x: Option) => !batch[k]!.some((j) => j.rides.length <= x.rides && j.arrival <= x.arrive);
      if (last && last.leave < start && results[i]!.every(settled)) active.delete(i);
    });
  }
  return results;
}

function nextDeparture(net: Network, origin: Endpoint, after: number): number {
  let best = Infinity;
  for (const [s, [walkS]] of origin) {
    for (const [r, pos] of net.stationRoutes[s]!) {
      const route = net.routes[r]!;
      if (pos === route.stops.length - 1) continue;
      const trip = route.trips.find((t) => t.dep[pos]! - walkS >= after);
      if (trip) best = Math.min(best, trip.dep[pos]! - walkS);
    }
  }
  return best;
}
