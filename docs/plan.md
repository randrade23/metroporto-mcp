# metroporto-mcp: plan

This is a rolling plan. Update it as phases land or the plan changes. The data we rely on is described in [`data-sources.md`](data-sources.md).

## Shape

Same layout as `cp-mcp` and `unir-mcp`:

```
agent ──MCP/stdio or HTTP──▶ packages/mcp ──HTTP──▶ packages/api ──HTTPS──▶ operator GTFS (CKAN fallback), status widget, geocoder
                             (thin tool layer)      (Hono REST: feed loading,
                                                     indexes, rules)
```

- `packages/api` holds all the logic: discovering and downloading the feed, the in-memory timetable, search indexes, journey planning, fares and line status.
- `packages/mcp`: each tool makes one HTTP call to the API.
- Stack: Node 22, pnpm workspace, TypeScript, Hono, zod, fflate, vitest with fixtures.

**There is no realtime.** Every time given is a timetable time.

## Operations (MCP tools)

All tools are read-only. None is implemented yet.

| Tool | What it answers |
|---|---|
| `find_stations` | Which station is this, and which are near a place. The only tool that searches names; returns ids. Places are geocoded with the TML hub's `/motis/geocode`. |
| `get_lines` | The lines, their ends and their ordered stations. |
| `get_departures` | Next departures from a station, always labelled timetable, never live. |
| `get_line_schedule` | A line's timetable for a day. |
| `get_trip` | One trip, station by station. |
| `plan_trip` | A to B on the Metro, with changes. |
| `get_fare` | The Andante zone fare between two stations. Where the feed lists two fares for a zone pair, both are reported. |
| `get_line_status` | The operator's status text per line, or `"unknown"` if it cannot be read. |

## Rules

- Each date is answered from the newest feed that covers it.
- A date no feed covers returns the error `TIMETABLE_NOT_PUBLISHED`, never an empty list.
- Tools take exact ids. Names are searched only in `find_stations`.
- Sorting is total and deterministic, so the same data gives the same output.
- Lines and stations are never hard-coded (new lines are coming).
- The feed link is discovered from the operator's page, never hard-coded.

## Feed check

A daily CI workflow fails if the feed link breaks, the feed's schema changes, or fewer than 7 days of timetable remain.

## Phases

- [x] **0. Research and scaffold.** Data sources identified. Private GitHub repo, API and MCP skeletons, Docker images, CI.
- [ ] **1. Feed.** Link discovery, download and CKAN fallback, GTFS parsing, per-date feed choice, daily feed check.
- [ ] **2. Stations, lines and timetables.** `find_stations`, `get_lines`, `get_departures`, `get_line_schedule`, `get_trip`.
- [ ] **3. Planning, fares and status.** `plan_trip`, `get_fare`, `get_line_status`.
- [ ] **4. Release.** Fill in the expected tool list, smoke test, measure the API's memory (the image sets `--max-old-space-size=160` for a 256 MiB container, not yet measured), plug into transportai.pt.

## Open questions

- The feed expires on 2026-12-31 and has no 2027 service yet.
- The weekday-holiday `BexDF` / `BexpU` quirk: check the official PDF before correcting anything.
- No exceptions for 24 or 31 December in the feed.
- No licence on either source: ask for permission before a public launch.
