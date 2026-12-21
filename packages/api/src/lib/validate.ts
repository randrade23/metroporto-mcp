import type { Context } from "hono";
import type { z } from "zod";
import { badRequest } from "./errors.js";
import { resolveDate } from "./time.js";

/** Hook for `zValidator`, so invalid input gets our error shape: `zValidator("query", schema, validationHook)`. */
export const validationHook = (result: { success: boolean; error?: unknown }, c: Context) => {
  if (!result.success) {
    const issues = (result.error as z.ZodError).issues.map((i) => ({ path: i.path.join("."), message: i.message }));
    return c.json({ error: { code: "VALIDATION_ERROR", message: "Invalid request.", details: { issues } } }, 400);
  }
};

/** `resolveDate` for request parameters: a bad date is a 400, not a 500. */
export function dateParam(input: string | undefined, now: number): string {
  try {
    return resolveDate(input, now);
  } catch (e) {
    throw badRequest("INVALID_DATE", (e as Error).message);
  }
}
