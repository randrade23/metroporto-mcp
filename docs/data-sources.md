# Metro do Porto data sources

Facts below were checked on **2026-12-21**. Re-check them before relying on them: feeds and pages change.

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
- Times are not zero-padded (`6:01:00`) and go up to `25:41` (168 trips pass 24:00). None start before 04:00.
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

`calendar_dates.txt` adds a service `BexDF` on five dates (2026-10-05, 11-01, 12-01, 12-08 and 12-25), but `BexDF` exists in no calendar or trip, and `BexpU` (the weekday express) is never removed. So on weekday holidays the feed runs the `Bx` express on top of the holiday timetable (25 December: 924 trips including `BexpU`).

This is probably a feed error. It must be checked against the official PDF timetable before any correction is made.

The feed has no exceptions for 24 or 31 December.

### Fares

- `fare_attributes`: Z2 1.40, Z3 1.85, Z4 2.30, Z5 2.80, Z6 3.25, Z7 3.70 EUR.
- `fare_rules` are by origin and destination zone and cover all 13×13 zone pairs.
- Four pairs list **two** fares: `VCD8`→`MAI1` and `VCD8`→`MAI2` {Z2, Z3}, `VCD3`→`MAI1` and `VCD3`→`MAI2` {Z3, Z4}. The reverse directions list only the lower one. Never pick one silently.
- Aeroporto is in zone `VCD8`, Trindade in `PRT1`.

## Line status

The "Estado das Linhas" widget on <https://www.metrodoporto.pt/> is plain HTML (`#links_list_20`): for each line, an `<h4>` with the end stations and a `<p>` with hand-written text (`Ok` / `OK`). It has six entries, lines A to F; `Bx` is not listed.

## Realtime

No GTFS-RT feed was found. Places checked: the operator's site, the CKAN portal, the Transitland atlas, the TML hub's organizations (Metro do Porto is not one) and the Porto FIWARE broker (the `Vehicle` entities sampled were STCP buses).

## Licence

Neither source states a licence, and the operator's site says all rights reserved. **Ask for permission before any public launch.** Until then this repository and its images stay private.

## Network changes

Linha Rosa (São Bento – Casa da Música) was announced to open by March 2027, so lines and stations must never be hard-coded.

## Geocoding

For place names, the TML hub's `/motis/geocode` works for Porto (see the `unir-mcp` repository).
