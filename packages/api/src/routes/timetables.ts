/** Departures, line schedules and trips, all by the timetable. */
import { zValidator } from "@hono/zod-validator";
import { type Context, Hono } from "hono";
import { z } from "zod";
import { isTime } from "../lib/time.js";
import { dateParam } from "../lib/validate.js";
import { departureBoard } from "../services/departures.js";
import { lineSchedule } from "../services/schedule.js";
import { tripDetail } from "../services/trips.js";
import type { RouteDeps } from "./types.js";

const CODES: Record<string, string> = { after: "INVALID_TIME", direction: "INVALID_DIRECTION", limit: "INVALID_LIMIT" };

/** Like lib/validate's hook, but the code names the bad parameter. */
const hook = (result: { success: boolean; error?: unknown }, c: Context) => {
  if (!result.success) {
    const issues = (result.error as z.ZodError).issues.map((i) => ({ path: i.path.join("."), message: i.message }));
    return c.json({ error: { code: CODES[issues[0]?.path ?? ""] ?? "INVALID_REQUEST", message: issues[0]?.message ?? "Invalid request.", details: { issues } } }, 400);
  }
};

const date = z.string().optional();
const direction = z
  .enum(["0", "1"], "direction must be 0 or 1")
  .transform((v) => Number(v) as 0 | 1)
  .optional();
const after = z.string().refine(isTime, "after must be HH:mm").optional();
const limit = z
  .string()
  .regex(/^([1-9]\d?|100)$/, "limit must be an integer from 1 to 100")
  .transform(Number)
  .optional();

export function timetableRoutes({ feeds, now }: RouteDeps) {
  const routes = new Hono();

  routes.get("/stations/:id/departures", zValidator("query", z.object({ date, after, line: z.string().optional(), direction, limit }), hook), async (c) => {
    const q = c.req.valid("query");
    const t = now();
    return c.json(
      await departureBoard(feeds, c.req.param("id"), dateParam(q.date, t), { after: q.after, line: q.line, direction: q.direction, limit: q.limit, now: t }),
    );
  });

  routes.get("/lines/:line/schedule", zValidator("query", z.object({ date, direction, station: z.string().optional() }), hook), async (c) => {
    const q = c.req.valid("query");
    return c.json(await lineSchedule(feeds, c.req.param("line"), dateParam(q.date, now()), { direction: q.direction, station: q.station }));
  });

  routes.get("/trips/:tripId", zValidator("query", z.object({ date }), hook), async (c) => {
    const q = c.req.valid("query");
    const t = now();
    return c.json(await tripDetail(feeds, c.req.param("tripId"), dateParam(q.date, t), { now: t, dateGiven: !!q.date }));
  });

  return routes;
}
