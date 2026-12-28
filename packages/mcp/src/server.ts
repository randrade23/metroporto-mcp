import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import type { ApiClient } from "./api-client.js";
import { type Register, type RegisterTools, registerTools } from "./tools.js";

/**
 * Every tool this server offers that only reads. Read-only mode (`MCP_READONLY=1`) registers only the tools in this set, so
 * a tool that changes anything must stay out of it.
 */
export const READ_ONLY_TOOLS: ReadonlySet<string> = new Set([
  "find_stations",
  "get_lines",
  "get_departures",
  "get_line_schedule",
  "get_trip",
  "plan_trip",
  "plan_trips",
  "get_fare",
  "get_line_status",
  "list_line_colors",
]);

export interface ServerOptions {
  /** Register only the read-only tools. */
  readOnly?: boolean;
  /** Tools allowed in read-only mode. Defaults to READ_ONLY_TOOLS; overridable for tests. */
  readOnlyTools?: ReadonlySet<string>;
  /** The tools to register. Defaults to registerTools (tools.ts); overridable for tests. */
  tools?: RegisterTools;
}

export function createServer(api: ApiClient, options: ServerOptions = {}): McpServer {
  const server = new McpServer(
    { name: "metroporto", version: "0.1.0" },
    {
      instructions:
        "Unofficial tools for Metro do Porto, the light rail network of the Porto metropolitan area, from its published GTFS " +
        "timetable. Stations have ids (digits, e.g. \"5726\"): use find_stations (query) to get them from names, then pass ids on. " +
        "plan_trip, plan_trips and find_stations' near also take an exact station name or \"lat,lon\"; no addresses or other " +
        "place names. Lines are " +
        "letters (\"A\", \"D\", \"Bx\"). There is no realtime data: every time is a timetable time in Portugal local time, never " +
        "live. Answers may carry notices (the operator's announcements, e.g. early closing on a holiday): they override what the " +
        "usual timetable would suggest, so tell the user. feed.confirmed: false means the last timetable has ended and stands in for one not published yet: say the times are not " +
        "confirmed. TIMETABLE_NOT_PUBLISHED (none published for that date) and " +
        "TIMETABLE_UNAVAILABLE (could not be fetched, try later) do not mean there is no service.",
    },
  );

  let registered = 0;
  const register = ((name: string, ...rest: unknown[]) => {
    if (options.readOnly && !(options.readOnlyTools ?? READ_ONLY_TOOLS).has(name)) return undefined;
    registered++;
    return (server.registerTool as (...a: unknown[]) => unknown).call(server, name, ...rest);
  }) as Register;

  (options.tools ?? registerTools)(register, api);

  // McpServer only answers tools/list once a tool is registered; with none, answer with an empty list.
  if (registered === 0) {
    server.server.registerCapabilities({ tools: {} });
    server.server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: [] }));
  }

  return server;
}
