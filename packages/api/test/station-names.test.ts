/** What a text stands for: a station's name or id. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Station } from "../src/services/feed/index.js";
import { resolvePlace, stationsNamed } from "../src/services/places.js";
import { feedZip, standard } from "./helpers.js";
import { FEED, STATIONS, testApp } from "./network-fixtures.js";
import { api, type Json } from "./planner-helpers.js";

beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => {}));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const station = (id: string, name: string): Station => ({ id, name, lat: 41, lon: -8, zone: null });
const list = [
  station("1", "Trindade"),
  station("2", "Senhora da Hora"),
  station("3", "NorteShopping I Sete Bicas"),
  station("4", "Modivas I Centro"),
  station("5", "Modivas I Sul"),
  station("6", "Vila d'Este"),
  station("7", "Parque"),
  station("8", "Parque"),
  station("9", "Sul"),
];
const named = (text: string) => stationsNamed(text, list).map((s) => s.id);

describe("stationsNamed", () => {
  it("ignores case, accents and punctuation", () => {
    for (const text of ["Trindade", "TRINDADE", "  tríndade. "]) expect(named(text)).toEqual(["1"]);
    expect(named("senhora hora")).toEqual(["2"]);
    expect(named("vila d’este")).toEqual(["6"]);
  });

  it("takes either half of a double name, or both without the bar", () => {
    for (const text of ["NorteShopping", "Sete Bicas", "NorteShopping I Sete Bicas", "norteshopping sete bicas", "Centro"]) {
      expect(named(text)).toEqual(text === "Centro" ? ["4"] : ["3"]);
    }
  });

  it("gives every station of a shared name, and lets a whole name win over a half", () => {
    expect(named("Modivas")).toEqual(["4", "5"]);
    expect(named("Parque")).toEqual(["7", "8"]);
    expect(named("Sul")).toEqual(["9"]);
  });

  it("takes the listed generic words around a name, and nothing else", () => {
    const wrapped = ["estação X", "estação de X", "Estação da X", "estacao do X", "metro X", "metro de X", "metro da X", "metro do X", "estação de metro X", "estação do metro de X", "X metro", "X station", "X metro station"];
    for (const text of wrapped) expect(named(text.replace("X", "Trindade")), text).toEqual(["1"]);
    for (const text of ["parque de estacionamento da Trindade", "hotel Trindade", "Trindade hotel", "metro Trindade station", "metro", "estação"]) {
      expect(named(text), text).toEqual([]);
    }
  });

  it("takes the region after the name, and no other context", () => {
    for (const text of ["Trindade, Porto", "Trindade, Porto, Portugal", "Trindade Porto"]) expect(named(text), text).toEqual(["1"]);
    for (const text of ["Trindade, Gaia", "Trindade do Porto", "Trindade, Braga"]) expect(named(text), text).toEqual([]);
  });

  it("knows nothing of partial and near names", () => {
    for (const text of ["Trind", "Hora", "Norte Shopping", "Vila", "Trindade Braga", "", "e"]) expect(named(text), text).toEqual([]);
  });
});

describe("resolvePlace", () => {
  const timetable = async () => (await standard(FEED).store().current()).timetable;

  it("takes a station's own name, id or coordinates", async () => {
    const t = await timetable();
    for (const [id, name] of STATIONS) {
      for (const text of [id, name]) expect(resolvePlace(text, t), text).toMatchObject({ station: { id } });
    }
    expect(resolvePlace("estacao de sete bicas", t)).toMatchObject({ station: { id: "5725" } });
    expect(resolvePlace("41.1496,-8.6109", t)).toEqual({ point: { latitude: 41.1496, longitude: -8.6109 } });
  });

  it("throws for anything else", async () => {
    const t = await timetable();
    expect(() => resolvePlace("Capela Secreta", t)).toThrow(expect.objectContaining({ status: 404, code: "PLACE_NOT_FOUND" }));
  });
});

describe("/stations?near= with a station's name", () => {
  it("puts that station first at 0 m and says where the place came from", async () => {
    const { get, web } = testApp();
    const { status, body } = await get("/stations?near=aliados");
    expect(status).toBe(200);
    expect(body.place).toEqual({ name: "Aliados", latitude: 41.1486, longitude: -8.6109, source: "station", stationId: "5766" });
    expect(body.stations.slice(0, 2).map((s: Json) => [s.id, s.distanceM])).toEqual([
      ["5766", 0],
      ["5778", 346],
    ]);
    expect(web.requests).toEqual([]);
  });
});

// Two stations of one name, kilometres apart.
const twins = feedZip({
  from: "2026-09-07",
  until: "2026-12-31",
  files: {
    "stops.txt": "stop_id,stop_name,stop_lat,stop_lon,zone_id\nTA,Twin,41.1,-8.6,Z\nTB,Twin,41.3,-8.6,Z\nTC,Other,41.2,-8.6,Z\n",
    "routes.txt": "route_id,route_short_name\nD,D\n",
    "trips.txt": "route_id,service_id,trip_id,direction_id\nD,ALL,n,0\n",
    "stop_times.txt": "trip_id,arrival_time,departure_time,stop_id,stop_sequence\nn,08:00:00,08:00:00,TA,0\nn,08:02:00,08:02:00,TC,1\nn,08:10:00,08:10:00,TB,2\n",
    "calendar.txt": "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nALL,1,1,1,1,1,1,1,20260907,20261231\n",
    "calendar_dates.txt": null,
    "transfers.txt": null,
    "shapes.txt": null,
  },
});

describe("planner ends given by station name", () => {
  const q = "&date=2026-12-21&after=07:55&limit=2";

  it("answers as for the id", async () => {
    const get = api();
    const byId = (await get(`/plan?from=W1&to=T4${q}`)).body;
    const byName = await get(`/plan?from=station%20w1&to=esta%C3%A7%C3%A3o%20de%20Station%20T4${q}`);
    expect(byName.status).toBe(200);
    expect(byName.body).toEqual(byId);
    expect(byName.body.to).toMatchObject({ type: "stop", id: "T4", name: "Station T4" });
  });

  it("sees the same station by name, or by name and id", async () => {
    const get = api();
    for (const [from, to] of [["Station T4", "station t4"], ["Station T4", "T4"], ["T4", "metro Station T4"]]) {
      expect((await get(`/plan?from=${from}&to=${to}${q}`)).body.error.code).toBe("SAME_STATION");
    }
    const many = (await get(`/plan-many?from=Station%20W1&to=W1&to=Station%20T4${q}`)).body;
    expect(many.results.map((r: Json) => [r.to, r.error?.code ?? r.destination.id])).toEqual([
      ["W1", "SAME_STATION"],
      ["Station T4", "T4"],
    ]);
  });

  it("lists the candidates for a shared name, never picking one", async () => {
    const requests: string[] = [];
    const get = api({ requests, zip: twins });
    for (const path of [`from=Twin&to=TC`, `from=TC&to=Twin`]) {
      const { status, body } = await get(`/plan?${path}${q}`);
      expect(status).toBe(409);
      expect(body.error.code).toBe("STATION_AMBIGUOUS");
      expect(body.error.details.candidates.map((c: Json) => c.stationId)).toEqual(["TA", "TB"]);
    }
    expect(requests).toEqual([]);
  });
});
