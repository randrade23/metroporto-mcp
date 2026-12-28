# Metro do Porto data sources

Facts below were checked on **2026-12-21**. Re-check them before relying on them: feeds and pages change.

The GTFS, portal and fare facts were **re-verified on 2026-12-21** against fresh downloads while building the feed layer (`METRO_LIVE=1` test and `pnpm feed-check`). The line-status widget, realtime and network-change sections were not re-checked then.

## Summary

- Timetable: the operator's GTFS zip, with the Porto open-data portal as a fallback.
- Line status: a hand-written widget on the operator's home page.
- **There is no realtime data.** No GTFS-RT feed and no vehicle positions were found, so every departure time this project gives is a timetable time.

## Primary GTFS: the operator

- Page: <https://www.metrodoporto.pt/pages/337>, the link labelled "GTFS Horários (para aplicações)".
- On 2026-12-21 it pointed to `/metrodoporto/uploads/document/file/794/google_transit.zip` (378,715 bytes, `Last-Modified` 2026-10-26, has an `ETag`, no authentication).
- The numeric path and the filename change between versions, so **the link must be discovered from the page**, never hard-coded.

## Fallback: CKAN (Porto open data)

- Package `horarios-paragens-e-rotas-metro-porto`, found with <https://dadosabertos.cm-porto.pt/api/3/action/package_search?q=metro>.
- The newest zip, "07-09-2026", has a calendar ending 2026-10-25, so it lags behind the operator.
- Resource order and `last_modified` are not chronological (old files were uploaded together), so files are ordered by the date in their name.
- Some download URLs end in `___`, not `.zip`, and one `url`-format resource points back to the operator's page.
- The newest zip has no `feed_info.txt`, and its `calendar_dates.txt` also names an undefined service `CDFF` (besides `BexDF`).

## Feed content (the operator's zip)

| Item | Count / value |
|---|---|
| stops | 85 (one per station; no `parent_station`, no `location_type` column; names unique; ids like `5726` = Trindade) |
| routes | 7: A, B, Bexp (short name `Bx`), C, D, E, F; `route_long_name` is just `" - "` |
| trips | 2,941 |
| stop_times | 64,317 |
| shape points | 366 |
| services | 19 |
| calendar_dates rows | 95 |
| `feed_info` range | 2026-09-01 to 2026-12-31 |
| calendar range | 2026-09-07 to 2026-12-31 |

**The feed expires on 2026-12-31: there is no 2027 service yet.**

### Format details

- `agency_id` is empty.
- Times are not zero-padded (`6:01:00`) and go up to `25:41` (168 trips pass 24:00). The earliest departure is `05:44`.
- `stop_sequence` starts at 0. `fare_rules.txt` starts with a BOM.
- `arrival_time` equals `departure_time` everywhere. `pickup_type` and `drop_off_type` are empty.
- `trip_headsign` always equals the name of the trip's last stop.
- No duplicate trips and no orphan references.
- `transfers.txt` lists only Trindade (`5726`), Senhora da Hora (`5724`) and Fonte do Cuco (`5737`), all type 0.

### Line patterns

| Line | Ends (stations) | Notes |
|---|---|---|
| A | Estádio do Dragão – Senhor de Matosinhos (23) | |
| B | Estádio do Dragão – Póvoa de Varzim (36) | |
| Bx | Estádio do Dragão – Póvoa de Varzim (21) | express, weekdays only |
| C | Campanhã – ISMAI (24) or Fórum Maia (20) | |
| D | Hospital São João – Santo Ovídio (16) or Vila d'Este (19) | |
| E | Aeroporto – Estádio do Dragão (21) or Trindade (16) | |
| F | Fânzeres – Senhora da Hora (24) | |

### Holiday quirk

`calendar_dates.txt` adds a service `BexDF` on five dates (2026-10-05, 11-01, 12-01, 12-08 and 12-25), but `BexDF` exists in no calendar or trip, and `BexpU` (the weekday express) is never removed. So on weekday holidays the raw feed runs the `Bx` express on top of the holiday timetable (25 December: 924 trips including 54 of `BexpU`). 11-01 is a Sunday, so only the other four dates are affected.

**Checked against the official timetable: it is a feed error.** The operator's frequency sheet (`frequencias_setembro_26.pdf`, valid from 7 September 2026, linked on `/pages/337`) has a `Bx` column whose "Domingos e Feriados / Sunday & Holidays" table reads `06 - 01 > ---` (no service), as does Saturday's. The full timetable (`horarios_setembro_26.pdf`) marks the express only on the weekday pages of line B.

The API therefore ignores a service on a date when all of these hold (`services/feed/calendar.ts`, no dates or ids built in):

1. the date is Monday to Friday;
2. `calendar_dates.txt` adds a Sunday-only service and removes a Monday-to-Friday one (the feed itself treats it as a holiday);
3. the service is Monday-to-Friday only and survived the exceptions;
4. none of its lines has any trip in a Sunday-only service.

The affected service and dates are listed in the feed's warnings.

The feed has no exceptions for 24 or 31 December. The calendar is taken as published; what the operator announces outside the feed is added as a service notice.

### Service notices

The operator announces special service days as news on its site, not in the feed (first case: <https://www.metrodoporto.pt/pages/630?news_id=665>, 21 December 2026, Christmas 2026). They are kept, reviewed by hand, in `packages/api/src/services/notices-data.ts`.

News items are at `/pages/630?news_id=N`, linked from the home page and the news index `/pages/862`. No New Year notice was listed on 2026-12-22.

The daily feed check raises an alarm (title and link) on a news item about service that nobody has reviewed; a person still reads it and adds the notice. A notice's `sourceUrl` marks its item as reviewed. An item that needs no notice goes in `scripts/reviewed-news.json` instead.

Every notice needs an entry with a `period`, `rules`, or both. Use a `period` for anything that lasts from one moment to another (a strike, a closure, works); use `rules` when the announcement says which trips are cut. `period` takes the same `from` and `until` in cp-mcp, unir-mcp, metroporto-mcp and stcp-mcp (`uncertain` and `lines` only here and in stcp-mcp).

```ts
{
  id: "greve-exemplo",
  sourceUrl: "https://…",
  publishedAt: "2026-12-18",
  text: "Greve … das 04h00 de … às 04h00 de …",
  period: { from: "2026-12-31T04:00", until: "2027-01-02T04:00", uncertain: true },
}
```

- `from`, `until`: Lisbon wall-clock time. Answers about a service day (04:00 to 04:00) the period touches carry the notice, also when no timetable is published for that day. At `until` it expires: no answer shows it any more, and nothing has to be deployed to remove it.
- `uncertain: true` (optional): calls inside the period are marked as ones that may not happen. Without it the notice only informs.
- `lines` (optional, with `uncertain`): only these line ids are marked.
- Keep `text` under 500 characters: transportai cuts longer ones.

To add one with rules:

1. Read the official page. Add an entry with a unique `id`, `sourceUrl`, `publishedAt` and a short Portuguese `text` **in your own words** (do not copy the page).
2. Add one rule per affected service date. All times are `"HH:mm"` of that service date (`"24:30"` is 00:30 the next day), and "start" means a trip leaving its first station:
   - `lastStart`, `firstStart`: trips starting after / before this do not run;
   - `stations`: `{"<station id>": {firstStart, lastStart}}` replaces them for trips starting there;
   - `uncertain`: `startFrom` / `startBefore` (running trips that start from / before then may not run) and `callsAfter` (calls later than this may not happen).
3. `pnpm test`: the data is validated (unknown keys and bad times are refused). Add a test for the new dates.

Rules only remove trips or mark them uncertain, never add or move one, so they stay harmless if the operator later fixes the feed. A later small hour belongs to the previous service date: a rule for the 24th also cuts what would run after midnight that night. They are applied in `Timetable.runsOn`, which boards, schedules, trips, line counts and the planner all use. Answers that involve an affected date carry `notices: [{text, sourceUrl, publishedAt}]`.

For Christmas 2026 the announced first departures (08:36 from Póvoa de Varzim, 09:10 from Aeroporto) are not in the feed's holiday timetable, nor in the printed one: the first trains kept there leave at 08:47 and 09:19. Nothing is added; the notice says the two may differ.

Delete an entry once its dates are past and no longer of interest.

### Fares

- `fare_attributes`: Z2 1.40, Z3 1.85, Z4 2.30, Z5 2.80, Z6 3.25, Z7 3.70 EUR.
- `fare_rules` are by origin and destination zone and cover all 13×13 zone pairs.
- Four pairs list **two** fares: `VCD8`→`MAI1` and `VCD8`→`MAI2` {Z2, Z3}, `VCD3`→`MAI1` and `VCD3`→`MAI2` {Z3, Z4}. The reverse directions list only the lower one. Never pick one silently.
- Aeroporto is in zone `VCD8`, Trindade in `PRT1`.

**Checked against the operator's fares page** (<https://www.metrodoporto.pt/pages/287>, "Tarifário em vigor a partir do dia 1 de Janeiro de 2026", read on 2026-12-21), single "Andante Azul" title:

| Fare | Z2 | Z3 | Z4 | Z5 | Z6 | Z7 | Z8 | Z9 |
|---|---|---|---|---|---|---|---|---|
| Operator's page | 1.40 | 1.85 | 2.30 | 2.80 | 3.25 | **3.75** | 4.20 | 4.65 |
| Feed | 1.40 | 1.85 | 2.30 | 2.80 | 3.25 | **3.70** | | |

**Z7 differs.** `/fares` reports the feed's price and says so. In the feed only the pair `PV_VC`–`VNG2` is Z7. The page lists the card (0,60 EUR) separately from the title prices.

## Line status

The "Estado das Linhas" widget on <https://www.metrodoporto.pt/> is plain HTML (`#links_list_20`): for each line, an `<h4>` with the end stations and a `<p>` with hand-written text (`Ok` / `OK`). It has six entries, lines A to F; `Bx` is not listed.

- The `<h4>` abbreviates ("Sr. de Matosinhos", "Hospital S. João"), and names one pair of ends per line.
- "Estádio do Dragão - Póvoa de Varzim" fits both `B` and `Bx`. The icon's file name (`linha_b-01…`, also spelt `lina_`) settles it; without it the entry is reported unmatched.
- `/status` finds the widget by its heading "Estado das Linhas", else by its id, and caches a reading for 2 minutes (a failure for 30 seconds).

## Realtime

No GTFS-RT feed was found. Places checked: the operator's site, the CKAN portal, the Transitland atlas, the TML hub's organizations (Metro do Porto is not one) and the Porto FIWARE broker (the `Vehicle` entities sampled were STCP buses).

## Licence

- **Timetable (GTFS): CC BY 4.0.** Metro do Porto lists it on Portugal's National Access Point, [record 189](https://nap-portugal.imt-ip.pt/nap/multimodalsupplydetail/189), as "Licença e grátis" and "CC BY 4.0 (Creative Commons Attribution 4.0)" (read on 2026-12-28). It can be reused, also publicly, with credit to Metro do Porto, a link to the licence and a note of changes.
- Not checked: that the record's access URL is the very file linked on `/pages/337`. The files on the Porto open-data portal, our fallback, state no licence of their own.
- **Line status and news: no licence stated.** They come from the operator's website, which says all rights reserved, and the National Access Point record does not cover them.

## Network changes

Linha Rosa (São Bento – Casa da Música) was announced to open by March 2027, so lines and stations must never be hard-coded.
