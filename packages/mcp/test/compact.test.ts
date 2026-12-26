import { describe, expect, it } from "vitest";
import { compactDepartures } from "../src/compact.js";

const train = { line: "E", headsign: "Aeroporto", direction: 0, scheduledTime: "09:14", realtime: false, tripId: "EU4" };
const trimmed = { line: "E", headsign: "Aeroporto", scheduledTime: "09:14", tripId: "EU4" };

describe("compactDepartures", () => {
  it("drops each row's direction and false realtime, and keeps the answer's own", () => {
    expect(
      compactDepartures({
        realtime: false,
        departures: [train],
        firstDepartures: [train],
        lastDepartures: [train],
        nothingLeft: { message: "m", nextDeparture: train },
      }),
    ).toEqual({
      realtime: false,
      departures: [trimmed],
      firstDepartures: [trimmed],
      lastDepartures: [trimmed],
      nothingLeft: { message: "m", nextDeparture: trimmed },
    });
  });

  it("leaves absent lists and a missing next departure alone", () => {
    expect(compactDepartures({ departures: [], nothingLeft: { nextDeparture: null } })).toEqual({
      departures: [],
      nothingLeft: { nextDeparture: null },
    });
  });
});
