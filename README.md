# metroporto-mcp

An unofficial MCP server for **Metro do Porto**. It is meant to answer questions like these:

- which station is this, and which stations are near a place
- when the next trains leave a station, by the timetable
- how to get from A to B on the Metro, and what it costs
- whether a line is reported as running normally

> [!NOTE]
> **Early stage: no tools are implemented yet.** The API can find, load and index the timetable, and the servers authenticate and answer health checks. See [docs/plan.md](docs/plan.md).

```
agent ──MCP/stdio or HTTP──▶ packages/mcp ──HTTP──▶ packages/api ──HTTPS──▶ Metro do Porto GTFS (CKAN fallback)
```

- [`docs/data-sources.md`](docs/data-sources.md): where the data comes from and its quirks.
- [`docs/plan.md`](docs/plan.md): the tools we plan to provide and the phases to get there.

> [!WARNING]
> **This project is unofficial.** It is not affiliated with or endorsed by Metro do Porto, Transportes Metropolitanos do Porto or the Câmara Municipal do Porto. Neither data source states a licence. Provided as is, without warranty (see [LICENSE](LICENSE)).

> [!IMPORTANT]
> **There is no realtime data.** Times are timetable times, never live: no delays, no vehicle positions.

## Run

```bash
pnpm install
pnpm dev:api            # http://127.0.0.1:8789
pnpm test
pnpm feed-check         # reads the real sources: do discovery and parsing work, are 7+ days left?
```

MCP client config (e.g. Claude Desktop / Claude Code):

```json
{
  "mcpServers": {
    "metroporto": {
      "command": "npx",
      "args": ["tsx", "/ABS/PATH/metroporto-mcp/packages/mcp/src/index.ts"],
      "env": { "METRO_API_URL": "http://127.0.0.1:8789" }
    }
  }
}
```

### HTTP mode and Docker

By default the MCP server speaks stdio. Set `MCP_TRANSPORT=http` to serve MCP Streamable HTTP instead (stateless: a fresh server per request):

```bash
METRO_API_URL=http://127.0.0.1:8789 MCP_TRANSPORT=http pnpm --filter @metroporto-mcp/mcp dev
node scripts/smoke.mjs http://127.0.0.1:8796/mcp     # asserts the tool list in scripts/expected-tools.json, calls none
```

- `POST /mcp` is the MCP endpoint (GET and DELETE answer 405). `GET /healthz` returns `{"ok":true}` and never touches a data source.
- With `MCP_HTTP_TOKEN` set, `/mcp` requires `Authorization: Bearer <token>` (401 otherwise); `/healthz` stays open.
- With `MCP_READONLY=1`, only tools marked read-only are registered.
- The API also answers `GET /healthz` (and `/health`) without the bearer token.

```bash
docker compose up -d --build   # api (internal) + server on http://localhost:8796/mcp
docker compose down
```

The `Dockerfile` has two targets, built on distroless `nodejs22-debian12:nonroot`: `api` (port 8789, `HOST=0.0.0.0`) and `server` (port 8796, `MCP_TRANSPORT=http MCP_READONLY=1`, needs `METRO_API_URL`). CI builds, runs and smoke-tests both; on pushes to `main` and `v*` tags it publishes multi-arch (amd64, arm64) images:

- `ghcr.io/randrade23/metroporto-mcp-api`
- `ghcr.io/randrade23/metroporto-mcp-server`

Tags: `sha-<short>`, `latest` (main), and semver on `v*` tags. The packages are private: grant other repositories read access in each package's settings.

### Env

| Var | Where | Default |
|---|---|---|
| `PORT`, `HOST` | api | `8789`, `127.0.0.1` |
| `METRO_API_TOKEN` | api + mcp | unset; when set, the API requires `Authorization: Bearer …` |
| `NODE_OPTIONS` | api image | `--max-old-space-size=160`, for a 256 MiB container (about 4.4 MB of heap per loaded feed) |
| `METRO_PAGE_URL` | api | `https://www.metrodoporto.pt/pages/337`, the operator page that links the GTFS zip |
| `METRO_CKAN_URL` | api | `https://dadosabertos.cm-porto.pt`, the open-data portal (fallback) |
| `METRO_EXTRA_FEED_URLS` | api | unset; comma-separated https URLs of extra GTFS zips to consider |
| `METRO_FEED_WARMUP` | api | on; `0` stops the server loading the timetable at start and checking it every 15 minutes |
| `METRO_API_URL` | mcp | `http://127.0.0.1:8789` |
| `MCP_TRANSPORT` | mcp | `stdio` (or `http`) |
| `MCP_HTTP_HOST`, `MCP_HTTP_PORT` | mcp, http only | `127.0.0.1`, `8796` |
| `MCP_HTTP_TOKEN` | mcp, http only | unset; when set, `/mcp` requires `Authorization: Bearer …` |
| `MCP_READONLY` | mcp | unset; `1` registers only read-only tools |

## Stations, lines, fares and status (REST)

| Endpoint | Answers |
|---|---|
| `GET /stations?query=&near=&radius=&limit=` | Stations by name or id (accents and case ignored), or near `lat,lon` or a place (straight-line `distanceM`; radius 1000 m by default). One of `query` and `near` is needed. |
| `GET /stations/:id` | One station: zone, lines and the directions departing from it. |
| `GET /lines?date=`, `GET /lines/:line?date=` | Lines with the ordered stations of each pattern, and whether they run on the date. `Bx` and `Bexp` both work. |
| `GET /fares?from=&to=` | The feed's fares between two station ids; `ambiguous: true` when it lists more than one. |
| `GET /status` | The operator's hand-written status per line: `ok`, `notice` or `unknown`. |

## Departures, schedules and trips (REST)

| Endpoint | Answers |
|---|---|
| `GET /stations/:id/departures?date=&after=HH:mm&line=&direction=&limit=` | Next departures (default: today from now, 20 rows, at most 100), and the last one of the day per line, direction and destination. |
| `GET /lines/:line/schedule?date=&direction=&station=` | One service date's departures per direction, from each trip's first station or from a given one. |
| `GET /trips/:tripId?date=` | One trip, station by station. Trip ids are only stable within one timetable version. |

Every answer has `realtime: false`, `source: "timetable"` and `feed: {source, validFrom, validUntil}`. Trips that terminate at a station are not departures there (`arrivalsOnly` counts them), so a board can list fewer trains than the operator's printed column for that station.

## Errors and logging

API errors look like `{error:{code,message,details}}`.

Logs carry metadata only: error name and code, route pattern or MCP tool name, status and duration (JSON lines on stderr). Tool arguments, query strings, request bodies and error messages are never logged, because arguments can contain a user's coordinates. See `packages/api/src/lib/log.ts` and `packages/mcp/src/log.ts`.

## License

[MIT](LICENSE) covers the code only, not Metro do Porto's data.
