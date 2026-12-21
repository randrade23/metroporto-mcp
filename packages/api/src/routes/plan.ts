import { zValidator } from "@hono/zod-validator";
import { type Context, Hono } from "hono";
import { z } from "zod";
import { isTime } from "../lib/time.js";
import { dateParam } from "../lib/validate.js";
import { PlaceService } from "../services/places.js";
import { PlannerService } from "../services/planner/service.js";
import type { RouteDeps } from "./types.js";

const end = z.string().min(1).max(200);
const options = {
  from: end,
  date: z.string().optional(),
  after: z.string().refine(isTime, "Expected HH:mm").optional(),
  maxTransfers: z.coerce.number().int().min(0).max(3).optional(),
  maxWalk: z.coerce.number().int().min(0).max(2000).optional(),
  limit: z.coerce.number().int().min(1).max(10).optional(),
};

const CODES: Record<string, string> = { after: "INVALID_TIME", date: "INVALID_DATE", limit: "INVALID_LIMIT" };

/** Like `validationHook`, with a code that names the parameter. */
const invalid = (result: { success: boolean; error?: unknown }, c: Context) => {
  if (!result.success) {
    const issues = (result.error as z.ZodError).issues.map((i) => ({ path: i.path.join("."), message: i.message }));
    const code = CODES[issues[0]?.path ?? ""] ?? "INVALID_REQUEST";
    return c.json({ error: { code, message: issues[0]?.message ?? "Invalid request.", details: { issues } } }, 400);
  }
};

export function planRoutes({ feeds, now }: RouteDeps): Hono {
  const planner = new PlannerService(feeds, now, new PlaceService(feeds, { now }));
  const routes = new Hono();

  routes.get("/plan", zValidator("query", z.object({ ...options, to: end }), invalid), async (c) => {
    const { date, maxWalk, ...q } = c.req.valid("query");
    return c.json(await planner.plan({ ...q, date: dateParam(date, now()), maxWalkM: maxWalk }));
  });

  routes.get(
    "/plan-many",
    zValidator(
      "query",
      // Repeated `to` parameters, one per destination.
      z.object({ ...options, to: z.union([end, z.array(end)]).transform((v) => (Array.isArray(v) ? v : [v])) }),
      invalid,
    ),
    async (c) => {
      const { date, maxWalk, ...q } = c.req.valid("query");
      return c.json(await planner.planMany({ ...q, date: dateParam(date, now()), maxWalkM: maxWalk }));
    },
  );

  return routes;
}
