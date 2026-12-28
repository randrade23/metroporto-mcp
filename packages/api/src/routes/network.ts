/** Stations, lines, fares and line status. */
import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { z } from "zod";
import { dateParam, validationHook } from "../lib/validate.js";
import { FareService } from "../services/fares.js";
import { LineService } from "../services/lines.js";
import { StationService } from "../services/stations.js";
import { StatusService } from "../services/status.js";
import type { RouteDeps } from "./types.js";

const text = z.string().max(200);
const stationsQuery = z.object({
  query: text.optional(),
  near: text.optional(),
  radius: z.coerce.number().int().min(50).max(5000).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});
const dateQuery = z.object({ date: z.string().optional() });
// "1": lines with their ends and headsigns only, without the station lists.
const linesQuery = dateQuery.extend({ compact: z.enum(["0", "1"]).optional() });
const faresQuery = z.object({ from: text.min(1), to: text.min(1) });

export function networkRoutes({ feeds, now }: RouteDeps): Hono {
  const stations = new StationService(feeds);
  const lines = new LineService(feeds, now);
  const fares = new FareService(feeds);
  const status = new StatusService(feeds, { now });
  // Without a date the answer must outlive the timetable, so "no date" is not turned into today here.
  const date = (input: string | undefined) => (input ? dateParam(input, now()) : undefined);

  const routes = new Hono();
  routes.get("/stations", zValidator("query", stationsQuery, validationHook), async (c) => {
    const q = c.req.valid("query");
    return c.json(await stations.search({ query: q.query, near: q.near, radiusM: q.radius, limit: q.limit }));
  });
  routes.get("/stations/:id", async (c) => c.json(await stations.get(c.req.param("id"))));
  routes.get("/lines", zValidator("query", linesQuery, validationHook), async (c) => {
    const q = c.req.valid("query");
    return c.json(await lines.list(date(q.date), { compact: q.compact === "1" }));
  });
  routes.get("/line-colors", async (c) => c.json(await lines.colors()));
  routes.get("/lines/:line", zValidator("query", dateQuery, validationHook), async (c) =>
    c.json(await lines.get(c.req.param("line"), date(c.req.valid("query").date))),
  );
  routes.get("/fares", zValidator("query", faresQuery, validationHook), async (c) => {
    const q = c.req.valid("query");
    return c.json(await fares.between(q.from, q.to));
  });
  routes.get("/status", async (c) => c.json(await status.get()));
  return routes;
}
