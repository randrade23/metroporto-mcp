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

All tools are read-only and each makes one API call (parameters: see the README).

| Tool | What it answers |
|---|---|
| `find_stations` | Which station is this, and which are near a place. The only tool that searches names; returns ids. Places are geocoded with the TML hub's `/motis/geocode`. |
| `get_lines` | The lines and their ends; with a line, its ordered stations. |
| `get_departures` | Next departures from a station, always labelled timetable, never live. |
| `get_line_schedule` | A line's timetable for a day. |
| `get_trip` | One trip, station by station. |
| `plan_trip` | A to B on the Metro, with changes. |
| `plan_trips` | The same from one origin to 1 to 12 destinations. |
| `get_fare` | The Andante zone fare between two stations. Where the feed lists two fares for a zone pair, both are reported. |
| `get_line_status` | The operator's status text per line, or `"unknown"` if it cannot be read. |

## Rules

- Each date is answered from the newest feed that covers it. "Newest" is the later, in order, of: the newest file timestamp inside the zip, the start of validity, the end of validity, the source (operator, then extra URL, then portal), the content hash. A file that a source has replaced loses to that source's current file on any date the current one covers, and is kept only for the dates nothing else covers.
- A feed's validity is the range of its calendar (with added dates), narrowed by `feed_info.txt` when present.
- A request a loaded feed can answer never waits for a source: due refreshes run in the background.
- A date no feed covers returns an error, never an empty list: `TIMETABLE_NOT_PUBLISHED` when the operator was read and no source that could cover the date failed, else `TIMETABLE_UNAVAILABLE` (503), because we do not know. The portal lags the operator, so its failure only matters for dates before the operator's current file starts.
- With `METRO_DATA_DIR`, the held zips survive restarts (`services/feed/disk.ts`): validated like a download when loaded, ranked by the same rules, never fatal.
- Tools take exact ids. Names are searched only in `find_stations`; the planner and `near` also resolve an exact station name (below).
- Answers stay small enough for a model to read: `/lines?compact=1` leaves out station lists and `/lines/:line/schedule?compact=1` lists bare times.
- Sorting is total and deterministic, so the same data gives the same output.
- Lines and stations are never hard-coded (new lines are coming).
- The feed link is discovered from the operator's page, never hard-coded.

## Departures, schedules and trips

- A departure board for date D includes D-1's trips still running after midnight, and continues past D's midnight. A line schedule and a trip are one service date.
- A service time counts from noon of the service date minus 12 h (GTFS), so durations stay true on the two clock-change nights; on those the time shown can differ by an hour from the one printed.
- A date other than today starts at 04:00 when no `after` is given (`DAY_START`, `lib/time.ts`); the planner then looks 4 hours ahead instead of 2.
- First and last trains are grouped by headsign; `to=` asks for a destination and gives one first and one last.
- Service notices (announced special days) remove or flag trips: see `data-sources.md`.
- `expectedByTimetable` on a trip is arithmetic on the timetable, never a position.

## Feed check

A daily workflow (`.github/workflows/feed-check.yml`, `pnpm feed-check`) fails if the operator's link or an extra URL breaks, the feed's schema changes, or fewer than 7 days of timetable remain over all available feeds. A portal failure alone is reported but does not fail it.

The same workflow runs a **news check** (`services/news.ts`): the operator announces holiday hours, strikes and closures only as news, which the feed does not include. It lists the items linked from the home page and the first page of the news index (`/pages/862`) and fails, with title and link, on one that matches a service keyword and is unreviewed (neither the `sourceUrl` of a notice in `services/notices-data.ts` nor in `scripts/reviewed-news.json`), and on a page it cannot understand. It changes no answer: read the item, and either add a notice (which marks it reviewed) or, if it needs none, add its id to `scripts/reviewed-news.json`.

## Journey planner

`GET /plan?from=&to=&date=&after=&maxTransfers=&maxWalk=&limit=` and `GET /plan-many?from=&to=&to=…` (1 to 12 destinations). Code: `services/planner/`, `routes/plan.ts`. Each end is a station id or name, `lat,lon`, or a place name (`services/places.ts`). Answers carry `realtime: false`, `source: "timetable"` and `feed`.

- A station's name (case, accents and punctuation aside), or a half of a double name that only one station has, is that station, here and in `/stations?near=`: the geocoder is not asked, so no `otherPlaces` are given. It may be wrapped in "estação [de/da/do]", "metro [de/da/do]" or "estação de metro" before it, or "metro", "station" or "metro station" after it. Partial and shared names are geocoded. A station named like a town wins over the town.
- A part after a comma says where a place is, and is not part of its name, when it is "Porto", "Portugal", a municipality of the metro, or an area of some geocoder answer. It chooses between places of one name; `partialMatch` is set if the answer is not there. With only "Porto"/"Portugal" the geocoder is sent the name alone. A final "Porto" without a comma counts the same only where the name does not need it (not "Universidade do Porto"). A station's name with "Porto" is the station; with a municipality, it is if geocoder answers beside the station lie there.
- Coordinates may also be written with spaces, `;` or `/`, brackets, degree signs, N/S/E/W or decimal commas. Other text made only of numbers and punctuation (postcodes too), or holding two precise numbers, is `INVALID_REQUEST` and is never sent to the geocoder.
- A town outside the metro's surroundings (e.g. "Espinho") is not found, unless something inside them has exactly that name.
- Geocoder answers are re-ranked (`placeFit`): a settlement named by the query first (by the geocoder's `category`), so a bare town name is the town when the geocoder returns it; then exact names, whole words, and words only begun, shorter names first. Short of the exact name, a place in the given municipality or parish comes first. Ties keep the geocoder's order.
- RAPTOR over the timetable of the date, the day before (trains past midnight) and the day after. No realtime.
- Options are those no other beats on leaving later, arriving earlier and changing less.
- Walking is 1.2 m/s over 1.3 × the straight line: up to `maxWalk` (800 m) at either end, up to 400 m between stations. Walking all the way is offered when the ends are within `maxWalk`, and trains slower than that are not.
- At a place or `lat,lon` end, nobody walks further to save a trivial time when the train they are on goes closer: the first train is boarded, and the last one left, at its station with the shortest walk, if that means leaving at most 3 minutes earlier or arriving at most 3 minutes later and saves at least 50 m. Options are compared after this. Station id ends are not moved.
- A change takes at least 2 minutes and waits at most 60.
- Where two trains share several stations, the change is where there is most time for it; stations within a minute of that are equal, and among them one named in `transfers.txt` wins, then the first along the first train. So a branch is never passed and ridden back, and on the trunk the direct train is preferred outright.
- Between journeys with the same times and changes: less walking, then more changes at named stations, then line and trip id.
- Only options leaving within 2 hours are listed (4 from the default start of another date). With none, `itineraries` is empty, `note` says why and `nextJourney` is the first one after that, if the timetable covers it.
- Unlike `unir-mcp` there are no `backups`: with no live times and frequent trains, the next options say the same.

## Code layout

- `packages/api/src/services/feed/`: the feed layer; import from its `index.ts`.
- `packages/api/src/routes/`: one route module per area, mounted by one line in `app.ts`.

## Phases

- [x] **0. Research and scaffold.** Data sources identified. Private GitHub repo, API and MCP skeletons, Docker images, CI.
- [x] **1. Feed.** Link discovery, download and CKAN fallback, GTFS parsing, per-date feed choice, daily feed check (`packages/api/src/services/feed/`). Measured with the real feed: about 4.4 MB of heap per loaded feed.
- [x] **2. Stations, lines and timetables.** `find_stations`, `get_lines`, `get_departures`, `get_line_schedule`, `get_trip`.
- [x] **3. Planning, fares and status.** `plan_trip`, `plan_trips`, `get_fare`, `get_line_status`.
- [ ] **4. Release.** Done: the nine MCP tools, smoke test, end-to-end run on live data, memory measured (README). Left: plug into transportai.pt, ask for permission to use the data, and get a 2027 timetable.

## Open questions

- The feed expires on 2026-12-31 and has no 2027 service yet.
- The feed-check workflow fails once fewer than 7 days remain (from 2026-12-26 unless a 2027 feed is published).
- No exceptions for 24 or 31 December in the feed: announced changes are service notices, added by hand. The daily check raises an alarm on an unreviewed news item about service; a person still adds the notice.
- No licence on either source: ask for permission before a public launch.
