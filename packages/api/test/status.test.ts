import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseStatusWidget, plainText, StatusService } from "../src/services/status.js";
import { NOW, standard } from "./helpers.js";
import { type Entry, FEED, fakeFetch, GEOCODER, ICONS, OK_ENTRIES, type Reply, STATUS_PAGE, statusPage, testApp } from "./network-fixtures.js";

let logged: string[];
beforeEach(() => {
  logged = [];
  for (const m of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, m).mockImplementation((...args: unknown[]) => void logged.push(args.join(" ")));
  }
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const status = async (page: Reply) => (await testApp({ [STATUS_PAGE]: page }).get("/status")).body;
const states = (body: any) => Object.fromEntries(body.lines.map((l: any) => [l.line, l.status]));
const ALL_UNKNOWN = { A: "unknown", B: "unknown", Bx: "unknown", D: "unknown", G: "unknown" };

describe("status", () => {
  it("all ok, and unknown for lines the widget does not list", async () => {
    const body = await status(statusPage());
    expect(states(body)).toEqual({ A: "ok", B: "ok", Bx: "unknown", D: "ok", G: "unknown" });
    expect(body.lines[0]).toEqual({ line: "A", name: "Trindade – Senhor de Matosinhos", status: "ok", text: "Ok" });
    expect(body).toMatchObject({ unmatched: [], checkedAt: "2026-12-21T12:00:00+00:00", sourceUrl: STATUS_PAGE, realtime: false, source: "operator status page", feed: { source: "operator" } });
    expect(body.note).toMatch(/by hand/);
    expect(body.reason).toBeUndefined();
  });

  it("returns a notice as plain, capped text", async () => {
    const text = `Circula&ccedil;&atilde;o <strong>interrompida</strong><br/> entre A &amp; B<script>alert(1)</script> \u202e&lt;x&gt; ${"z".repeat(900)}`;
    const body = await status(statusPage([[OK_ENTRIES[0]![0], text, ICONS.A]]));
    const a = body.lines[0];
    expect(a.status).toBe("notice");
    expect(a.text).toMatch(/^Circulação interrompida entre A & B <x> z+…$/);
    expect([...a.text]).toHaveLength(500);
    expect(plainText("Ok&nbsp;&#33; &#x41; &bogus; &#99999999;", 50)).toBe("Ok ! A &bogus; &#99999999;");
  });

  it("an entry with no text is unknown, not ok", async () => {
    expect((await status(statusPage([[OK_ENTRIES[0]![0], "  ", ICONS.A]]))).lines[0]).toMatchObject({ status: "unknown", text: null });
  });

  it("finds the widget by its heading if the id changes, or by its id if the heading does", async () => {
    for (const page of [statusPage(OK_ENTRIES, { id: "links_list_999" }), statusPage(OK_ENTRIES, { heading: "" })]) {
      expect(states(await status(page)).A).toBe("ok");
    }
    expect(parseStatusWidget(statusPage())!.map((e) => e.title)).toHaveLength(3);
  });

  it("a missing widget, an empty one and a broken site give all unknown with a reason", async () => {
    for (const [page, reason] of [
      [statusPage(OK_ENTRIES, { id: "other", heading: "" }), /not found/],
      [statusPage([]), /no readable entries/],
      ["<html><h4>Estado das Linhas</h4></html>", /not found/],
      [500, /could not be read/],
      [new TypeError("fetch failed"), /could not be read/],
      ["x".repeat(1024 * 1024 + 1), /could not be read/],
    ] as const) {
      const { status: code, body } = await testApp({ [STATUS_PAGE]: page }).get("/status");
      expect(code).toBe(200);
      expect(states(body)).toEqual(ALL_UNKNOWN);
      expect(body.reason).toMatch(reason);
    }
  });

  it("a hanging site gives unknown after the timeout", async () => {
    const service = new StatusService(standard(FEED).store(), { fetchImpl: fakeFetch({ [STATUS_PAGE]: "hang" }).fetch, timeoutMs: 20 });
    const body = await service.get();
    expect(body.reason).toMatch(/did not answer in time/);
    expect(body.lines.every((l) => l.status === "unknown")).toBe(true);
  });

  it("returns an entry it cannot place as unmatched, never guessed from its icon", async () => {
    const entries: Entry[] = [
      ["Trindade - Nowhere", "Obras", ICONS.A],
      ["Toda a rede", "Greve"],
      // B and Bx share both ends, so without an icon there is no telling.
      ["Trindade - Póvoa de Varzim", "Ok"],
    ];
    const body = await status(statusPage(entries));
    expect(states(body)).toEqual(ALL_UNKNOWN);
    expect(body.unmatched).toEqual([
      { title: "Toda a rede", status: "notice", text: "Greve" },
      { title: "Trindade - Nowhere", status: "notice", text: "Obras" },
      { title: "Trindade - Póvoa de Varzim", status: "ok", text: "Ok" },
    ]);
  });

  it("matches either direction and half of a double name; an unshared pair needs no icon", async () => {
    const body = await status(statusPage([["Castêlo da Maia – Aeroporto", "Ok"]]));
    expect(states(body).G).toBe("ok");
  });

  it("takes the worst of two entries for one line", async () => {
    const body = await status(statusPage([[OK_ENTRIES[0]![0], "Ok"], [OK_ENTRIES[0]![0], "Atrasos"]]));
    expect(body.lines[0]).toMatchObject({ status: "notice", text: "Ok | Atrasos" });
  });

  it("caches two minutes and never serves an old reading once the site fails", async () => {
    let now = NOW;
    const web = fakeFetch({ [STATUS_PAGE]: statusPage() });
    const service = new StatusService(standard(FEED).store(), { fetchImpl: web.fetch, now: () => now });
    const a = async () => (await service.get()).lines[0]!.status;
    expect(await a()).toBe("ok");
    web.routes[STATUS_PAGE] = 500;
    now += 119_000;
    expect(await a()).toBe("ok");
    expect(web.requests).toHaveLength(1);
    now += 2_000;
    expect(await a()).toBe("unknown");
    web.routes[STATUS_PAGE] = statusPage();
    now += 29_000;
    expect(await a()).toBe("unknown");
    now += 2_000;
    expect(await a()).toBe("ok");
  });

  it("survives hostile markup", () => {
    for (const bad of ["<li".repeat(100_000), "<div".repeat(100_000), "<!--".repeat(100_000), "<h4>".repeat(50_000)]) {
      expect(() => parseStatusWidget(statusPage() + bad)).not.toThrow();
      expect(() => parseStatusWidget(bad)).not.toThrow();
    }
  });
});

describe("logs carry no arguments", () => {
  it("for a failing geocoder, unknown ids and a failing status page", async () => {
    const { get } = testApp({ [GEOCODER]: new TypeError("could not fetch SecretPlace"), [STATUS_PAGE]: 500 });
    for (const path of ["/stations?near=SecretPlace", "/stations?query=SecretPlace", "/stations/SecretId", "/fares?from=SecretId&to=5726", "/lines/SecretLine", "/status"]) {
      await get(path);
    }
    expect(logged.length).toBe(2);
    expect(logged.join("\n")).not.toMatch(/Secret/);
  });
});
