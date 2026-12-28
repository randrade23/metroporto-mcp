import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { testApp } from "./network-fixtures.js";

beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => {}));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const get = (path: string) => testApp().get(path);

describe("lines", () => {
  it("lists every line, a new one included, with names from where its trips run", async () => {
    const { body } = await get("/lines");
    expect(body).toMatchObject({ realtime: false, source: "timetable", feed: { source: "operator", validUntil: "2026-12-31" }, date: "2026-12-21" });
    expect(body.lines.map((l: any) => [l.id, l.name, l.color, l.runsOnDate, l.tripsOnDate])).toEqual([
      ["A", "Trindade – Senhor de Matosinhos", "#199FDA", true, 2],
      ["B", "Trindade – Póvoa de Varzim", "#C63920", true, 2],
      ["Bx", "Trindade – Póvoa de Varzim", "#C63920", true, 1],
      ["D", "Hospital São João – São Bento / Aliados", "#EBBC14", true, 3],
      ["G", "Aeroporto – Castêlo da Maia", "#FF69B4", false, 0],
    ]);
  });

  it("gives the ordered stations of each pattern, longest first", async () => {
    const { body } = await get("/lines/d");
    expect(body.line.directions).toEqual([
      {
        direction: 0,
        headsigns: ["São Bento", "Aliados"],
        patterns: [
          {
            headsign: "São Bento",
            tripsOnDate: 1,
            stations: [
              { id: "5791", name: "Hospital São João" },
              { id: "5726", name: "Trindade" },
              { id: "5766", name: "Aliados" },
              { id: "5778", name: "São Bento" },
            ],
          },
          expect.objectContaining({ headsign: "Aliados", tripsOnDate: 2 }),
        ],
      },
    ]);
  });

  it("gives every line's colours", async () => {
    const { body } = await get("/line-colors");
    expect(body.lines.map((l: any) => l.line)).toEqual(["A", "B", "Bx", "D", "G"]);
    expect(body.lines.find((l: any) => l.line === "D")).toMatchObject({ color: "#EBBC14" });
    expect(Object.keys(body.lines[0])).toEqual(["line", "color", "textColor"]);
  });

  it("compact=1 lists ends and headsigns without stations", async () => {
    const { body } = await get("/lines?compact=1");
    expect(body.lines.find((l: any) => l.id === "D")).toEqual({
      id: "D",
      name: "Hospital São João – São Bento / Aliados",
      color: "#EBBC14",
      runsOnDate: true,
      tripsOnDate: 3,
      directions: [{ direction: 0, headsigns: ["São Bento", "Aliados"] }],
    });
    expect((await get("/lines?compact=2")).body.error.code).toBe("INVALID_REQUEST");
  });

  it("counts for the date asked, and takes Bx or Bexp", async () => {
    expect((await get("/lines/G?date=2026-12-26")).body).toMatchObject({ date: "2026-12-26", line: { id: "G", runsOnDate: true, tripsOnDate: 1 } });
    for (const id of ["Bx", "Bexp", "bexp"]) expect((await get(`/lines/${id}`)).body.line.id).toBe("Bx");
  });

  it("rejects unknown lines and dates", async () => {
    expect(await get("/lines/Z")).toMatchObject({ status: 404, body: { error: { code: "LINE_NOT_FOUND", details: { lines: ["A", "B", "Bx", "D", "G"] } } } });
    expect(await get("/lines?date=2026-02-30")).toMatchObject({ status: 400, body: { error: { code: "INVALID_DATE" } } });
    expect(await get("/lines/A?date=2027-02-05")).toMatchObject({ status: 422, body: { error: { code: "TIMETABLE_NOT_PUBLISHED" } } });
  });

  it("still lists lines once the timetable has expired, without saying whether they run", async () => {
    const { body } = await testApp({}, undefined, () => Date.parse("2027-02-05T12:00:00Z")).get("/lines/A");
    expect(body.line).toMatchObject({ runsOnDate: null, tripsOnDate: null });
    expect(body.line.directions[0].patterns[0].tripsOnDate).toBeNull();
  });
});

describe("after the timetable expires", () => {
  const later = () => testApp({}, undefined, () => Date.parse("2027-02-05T12:00:00Z"));

  it("still answers stations, lines and fares", async () => {
    for (const path of ["/stations?query=trindade", "/stations/5726", "/lines", "/lines?compact=1", "/fares?from=5726&to=5766"]) {
      expect(await later().get(path), path).toMatchObject({ status: 200, body: { feed: { validUntil: "2026-12-31" } } });
    }
  });
});

describe("fares", () => {
  it("gives the feed's fare and both zones", async () => {
    expect((await get("/fares?from=5726&to=5766")).body).toEqual({
      realtime: false,
      source: "timetable",
      feed: { source: "operator", validFrom: "2026-09-07", validUntil: "2026-12-31" },
      from: { id: "5726", name: "Trindade", zone: "PRT1" },
      to: { id: "5766", name: "Aliados", zone: "PRT1" },
      fares: [{ id: "Z2", price: 1.4, currency: "EUR" }],
      ambiguous: false,
      note: expect.stringContaining("card itself is not included"),
    });
  });

  it.each([
    ["5782", "5754", ["Z2", "Z3"]],
    ["5782", "5756", ["Z2", "Z3"]],
    ["5731", "5754", ["Z3", "Z4"]],
    ["5731", "5756", ["Z3", "Z4"]],
  ])("reports both fares from %s to %s", async (from, to, ids) => {
    const { body } = await get(`/fares?from=${from}&to=${to}`);
    expect(body.ambiguous).toBe(true);
    expect(body.fares.map((f: any) => f.id)).toEqual(ids);
    expect(body.note).toContain("more than one fare");
  });

  it("does not mirror the ambiguity onto the reverse pair", async () => {
    expect((await get("/fares?from=5754&to=5782")).body).toMatchObject({ ambiguous: false, fares: [{ id: "Z2" }] });
  });

  it("says when the feed has no fare, and rejects unknown stations", async () => {
    expect((await get("/fares?from=5723&to=5746")).body).toMatchObject({ fares: [], ambiguous: false, note: expect.stringContaining("no fare") });
    expect(await get("/fares?from=5726&to=Aliados")).toMatchObject({ status: 404, body: { error: { code: "STATION_NOT_FOUND" } } });
    expect((await get("/fares?from=5726")).body.error.code).toBe("INVALID_REQUEST");
  });
});
