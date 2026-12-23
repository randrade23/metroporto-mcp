import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLatLon } from "../src/services/places.js";
import { testApp } from "./network-fixtures.js";

beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => {}));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const names = (body: any) => body.stations.map((s: any) => s.name);

describe("station search", () => {
  const search = async (query: string) => names((await testApp().get(`/stations?query=${encodeURIComponent(query)}`)).body);

  it("ignores accents and case, and ranks exact, prefix, all words, partial", async () => {
    expect(await search("SAO BENTO")).toEqual(["São Bento"]);
    expect(await search("povoa varzim")).toEqual(["Póvoa de Varzim"]);
    expect(await search("sao")).toEqual(["São Bento", "Hospital São João"]); // prefix, then a word of the name
    expect(await search("indade")).toEqual(["Trindade"]); // partial
    expect(await search("joao hosp")).toEqual(["Hospital São João"]); // all words
    expect(await search("ar")).toEqual(["Araújo", "Árvore", "Póvoa de Varzim"]); // prefixes before the partial one
  });

  it("matches either half of a double name", async () => {
    for (const q of ["Sete Bicas", "NorteShopping", "norte shopping", "bicas"]) expect(await search(q)).toEqual(["NorteShopping I Sete Bicas"]);
  });

  it("takes an id, and finds nothing for nonsense", async () => {
    expect(await search("5726")).toEqual(["Trindade"]);
    expect(await search("572")).toEqual([]);
    expect(await search("zzz")).toEqual([]);
    expect(await search("de")).toEqual([]);
  });

  it("gives each station its zone, lines and departing directions", async () => {
    const { status, body } = await testApp().get("/stations/5778");
    expect(status).toBe(200);
    expect(body).toEqual({
      realtime: false,
      source: "timetable",
      feed: { source: "operator", validFrom: "2026-09-07", validUntil: "2026-12-31" },
      station: { id: "5778", name: "São Bento", latitude: 41.1455, longitude: -8.6105, zone: "PRT1", lines: ["D"], directions: [] },
    });
    const aliados = (await testApp().get("/stations/5766")).body.station;
    expect(aliados.directions).toEqual([{ line: "D", headsign: "São Bento" }]); // not the trips ending here
  });

  it("answers STATION_NOT_FOUND for anything but an exact id, and validates", async () => {
    for (const id of ["Trindade", "57260"]) {
      expect(await testApp().get(`/stations/${id}`)).toMatchObject({ status: 404, body: { error: { code: "STATION_NOT_FOUND" } } });
    }
    expect((await testApp().get("/stations")).body.error.code).toBe("INVALID_REQUEST");
    for (const bad of ["radius=1", "radius=9000", "limit=0"]) {
      expect((await testApp().get(`/stations?query=a&${bad}`)).body.error.code).toBe(bad.startsWith("limit") ? "INVALID_LIMIT" : "INVALID_REQUEST");
    }
  });

  it("limits and says it truncated", async () => {
    const { body } = await testApp().get("/stations?query=sao&limit=1");
    expect(body.truncated).toBe(true);
    expect(body.stations).toHaveLength(1);
  });
});

describe("near", () => {
  it("coordinates: within the radius, nearest first, never sent anywhere", async () => {
    const { get, web } = testApp();
    const { body } = await get("/stations?near=41.1484,-8.6109&radius=500");
    expect(body.place).toEqual({ name: "41.1484,-8.6109", latitude: 41.1484, longitude: -8.6109 });
    expect(body.stations.map((s: any) => [s.name, s.distanceM])).toEqual([
      ["Aliados", 22],
      ["São Bento", 324],
      ["Trindade", 454],
    ]);
    // With a query as well, still nearest first.
    // "Aliados" is the better match for "a", but "Trindade" is nearer.
    expect(names((await get("/stations?near=41.152,-8.609&query=a")).body)).toEqual(["Trindade", "Aliados", "São Bento"]);
    expect(web.requests).toEqual([]);
  });

  it("refuses impossible coordinates", async () => {
    const { get, web } = testApp();
    expect(await get("/stations?near=141.1,-8.6")).toMatchObject({ status: 400, body: { error: { code: "INVALID_REQUEST" } } });
    expect(web.requests).toEqual([]);
  });

  it("a station id is that station", async () => {
    const { get, web } = testApp();
    const { body } = await get("/stations?near=5766&radius=50");
    expect(body.place).toEqual({ name: "Aliados", latitude: 41.1486, longitude: -8.6109, source: "station", stationId: "5766" });
    expect(names(body)).toEqual(["Aliados"]);
    expect((await get("/stations?near=999999")).body.error.code).toBe("STATION_NOT_FOUND");
    expect(web.requests).toEqual([]);
  });

  it("any other text is refused, without repeating it, and asks nobody", async () => {
    const { get, web } = testApp();
    for (const text of ["Capela Secreta", "Rua 5 de Outubro, 100", "Trindade, Gaia", "41.1496", "4000-285", "I am at 41.1496, -8.6109"]) {
      const { status, body } = await get(`/stations?near=${encodeURIComponent(text)}`);
      expect(status, text).toBe(404);
      expect(body.error, text).toEqual({
        code: "PLACE_NOT_FOUND",
        message:
          'Unknown place. This server accepts an exact station name, a station id or "lat,lon", not other place names or addresses. Search station names with find_stations (query).',
      });
    }
    expect(web.requests).toEqual([]);
  });

  it("parses coordinates", () => {
    expect(parseLatLon(" 41.15, -8.61 ")).toEqual({ latitude: 41.15, longitude: -8.61 });
    expect(parseLatLon("Trindade")).toBeNull();
  });
});
