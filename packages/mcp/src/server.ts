import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import type { ApiClient } from "./api-client.js";
import { type Register, type RegisterTools, registerTools } from "./tools.js";

/**
 * Every tool this server offers that only reads. Read-only mode (`MCP_READONLY=1`) registers only the tools in this set, so
 * a tool that changes anything must stay out of it.
 */
export const READ_ONLY_TOOLS: ReadonlySet<string> = new Set([]);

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
        "timetable. There is no realtime data: departure times are timetable times, never live. Times are Portugal local time.",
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
