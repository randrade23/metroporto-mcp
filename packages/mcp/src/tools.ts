/**
 * The MCP tools. Each one is a `register(...)` call in `registerTools` that makes one HTTP call to the API, e.g.
 *
 *   register(
 *     "find_stations",
 *     { title: "...", description: "...", inputSchema: { query: z.string() }, annotations: { readOnlyHint: true, openWorldHint: true } },
 *     (a) => run(() => api.get("/stations", { query: a.query })),
 *   );
 *
 * A new tool also goes in READ_ONLY_TOOLS (server.ts, only if it changes nothing) and in scripts/expected-tools.json.
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { type ApiClient, ApiError } from "./api-client.js";

export type Register = McpServer["registerTool"];
export type RegisterTools = (register: Register, api: ApiClient) => void;

function ok(data: unknown): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(data) }] };
}

function fail(err: unknown): CallToolResult {
  if (err instanceof ApiError) {
    const details = err.details ? `\n${JSON.stringify(err.details)}` : "";
    return { isError: true, content: [{ type: "text", text: `${err.code}: ${err.message}${details}` }] };
  }
  return { isError: true, content: [{ type: "text", text: `ERROR: ${err instanceof Error ? err.message : String(err)}` }] };
}

/** Wraps a tool handler: API data becomes a JSON text result, API errors become `isError` results. */
export async function run(fn: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    return ok(await fn());
  } catch (err) {
    return fail(err);
  }
}

/** No tools yet: see docs/plan.md for the planned ones. */
export const registerTools: RegisterTools = (_register, _api) => {};
