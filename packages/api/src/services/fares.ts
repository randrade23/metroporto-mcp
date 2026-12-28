import type { FeedStore } from "./feed/index.js";
import { feedRef, requireStation, TIMETABLE_ONLY } from "./schedule.js";

/** The operator's fares page lists the card's price apart from the title prices: see the wiki, "Data sources". */
const PRICE_NOTE = "Price of one Andante title in the operator's timetable feed; the Andante card itself is not included.";
const AMBIGUOUS_NOTE = "The feed lists more than one fare for this zone pair and does not say which applies.";
const NO_FARE_NOTE = "The operator's feed lists no fare for this zone pair.";

export class FareService {
  constructor(private readonly feeds: FeedStore) {}

  async between(fromId: string, toId: string) {
    const { timetable: t, feed } = await this.feeds.current();
    const from = requireStation(fromId, t);
    const to = requireStation(toId, t);
    const fares = from.zone && to.zone ? t.fares(from.zone, to.zone) : [];
    const ambiguous = fares.length > 1;
    const end = (s: typeof from) => ({ id: s.id, name: s.name, zone: s.zone });
    return {
      ...TIMETABLE_ONLY,
      feed: feedRef(feed),
      from: end(from),
      to: end(to),
      fares: fares.map((f) => ({ id: f.id, price: f.price, currency: f.currency })),
      ambiguous,
      note: !fares.length ? NO_FARE_NOTE : ambiguous ? `${AMBIGUOUS_NOTE} ${PRICE_NOTE}` : PRICE_NOTE,
    };
  }
}
