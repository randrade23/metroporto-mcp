# metroporto-mcp

An unofficial MCP server for **Metro do Porto**.

Metro do Porto publishes its timetable as a data file. This server reads it so that an AI assistant can look up departures, plan journeys and tell you the fare.

You can ask things like:

- "When is the last metro from Trindade to the airport tonight?"
- "How do I get from Póvoa de Varzim to São Bento, and what does it cost?"
- "Which metro stations are near me?"
- "Is line D running normally?"

**What it does well**

- Finds the first, next and last trains at a station, including after midnight.
- Plans journeys with changes, and gives the Andante zone fare between two stations.
- Shows notices for announced strikes and early closings. We add these by hand.

**What it doesn't do**

- Live times, delays or train positions. Every time comes from the timetable.
- Street addresses and landmarks. It takes a station name, a station id or coordinates.
- Other operators. See [stcp-mcp](https://github.com/randrade23/stcp-mcp) for STCP and [unir-mcp](https://github.com/randrade23/unir-mcp) for UNIR, or [cp-mcp](https://github.com/randrade23/cp-mcp) for CP trains. Each server plans journeys on its own network only.
- Hosting. You run it on your own computer or server.

> [!WARNING]
> **This project is unofficial.** It is not affiliated with or endorsed by Metro do Porto, Transportes Metropolitanos do Porto or the Câmara Municipal do Porto. It comes as is, without warranty.

## How it works

The MCP server gives your assistant the tools. A custom-built API behind it fetches the data, applies the rules and plans the journeys. The same question on the same data always gets the same answer, and the model doesn't spend tokens working out timetables.

The [wiki](https://github.com/randrade23/metroporto-mcp/wiki) has the architecture, every setting and the details of each tool.

## Run

You need Git and [Docker](https://docs.docker.com/get-started/get-docker/).

```bash
git clone https://github.com/randrade23/metroporto-mcp
cd metroporto-mcp
docker compose up -d --build
```

The MCP server is now at `http://localhost:8796/mcp`. To stop it, run `docker compose down`.

You can also [run it with Node](https://github.com/randrade23/metroporto-mcp/wiki/Running-and-configuration), without Docker.

## Connect your assistant

**Claude Code**

```bash
claude mcp add --transport http metroporto http://localhost:8796/mcp
```

**Codex**

```bash
codex mcp add metroporto --url http://localhost:8796/mcp
```

**Cursor**, in `~/.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "metroporto": { "url": "http://localhost:8796/mcp" }
  }
}
```

**Claude Desktop** starts the MCP server itself, so it needs [the Node setup](https://github.com/randrade23/metroporto-mcp/wiki/Running-and-configuration#claude-desktop).

For any other assistant that supports MCP over HTTP, use the same address.

## Tools

All the tools only read data.

| Tool | What it does |
|---|---|
| `find_stations` | Finds stations by name or id, or near a point. |
| `get_lines` | Lists the lines, or one line's stations in order. |
| `get_departures` | Lists the next departures from a station, plus the first and last trains. |
| `get_line_schedule` | Gives a line's timetable for one day. |
| `get_trip` | Follows one trip station by station. |
| `plan_trip` | Plans a journey on the Metro, with changes and walking. |
| `plan_trips` | Plans journeys from one place to as many as 12 destinations. |
| `get_fare` | Gives the Andante fare between two stations. |
| `get_line_status` | Gives the operator's status message for each line. |
| `list_line_colors` | Gives each line's colours, for apps that draw them. |

## Data sources

| Data | Source | Licence |
|---|---|---|
| Timetable, stations, lines and fares | [Metro do Porto's timetable file](https://www.metrodoporto.pt/pages/337), with Porto's open-data portal as a backup | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), as listed on Portugal's [National Access Point](https://nap-portugal.imt-ip.pt/nap/multimodalsupplydetail/189) |
| Line status and news | [Metro do Porto's website](https://www.metrodoporto.pt/) | None stated |

**Timetable data: © Metro do Porto, CC BY 4.0.** This project corrects some errors in it and adds its own notices. If you show the data to other people, credit Metro do Porto too.

**EU open data rules.** [Regulation (EU) 2017/1926](https://eur-lex.europa.eu/eli/reg_del/2017/1926/oj/eng), [updated in 2024](https://eur-lex.europa.eu/eli/reg_del/2024/490/oj/eng), requires transport operators to share timetables and fares, and in stages live delays and cancellations, for others to reuse. Licence terms may restrict that reuse as little as possible. In Portugal, this data is shared through the [National Access Point](https://nap-portugal.imt-ip.pt/nap/home). Metro do Porto's timetable is listed there under CC BY 4.0.

## Licence

The code is under the [MIT licence](LICENSE). The data keeps the licences listed above.
