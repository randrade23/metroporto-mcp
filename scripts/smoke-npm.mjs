import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const packageName = "metroporto-mcp";
const temp = await mkdtemp(join(tmpdir(), packageName + "-"));
const env = { ...process.env, MCP_TRANSPORT: "stdio", METRO_API_URL: "", MCP_READONLY: "1", METRO_FEED_WARMUP: "0" };

async function check(clientEnv, checkTool) {
  const client = new Client({ name: "npm-smoke", version: "1.0.0" });
  try {
    await client.connect(new StdioClientTransport({
      command: process.execPath,
      args: [join(temp, "node_modules", ".bin", packageName)],
      cwd: temp,
      env: { ...env, ...clientEnv },
    }), { timeout: 10_000 });
    const { tools } = await client.listTools();
    assert(tools.some(({ name }) => name === "find_stations"));
    if (checkTool) await checkTool(client);
  } finally {
    await client.close();
  }
}

try {
  const [pack] = JSON.parse(execFileSync("npm", [
    "pack", "--json", "--pack-destination", temp, resolve("npm"),
  ], { encoding: "utf8" }));
  assert.deepEqual(pack.files.map(({ path }) => path).sort(), ["LICENSE", "README.md", "dist/index.js", "package.json"]);
  execFileSync("npm", ["install", "--no-audit", "--no-fund", join(temp, pack.filename)], { cwd: temp, stdio: "inherit" });

  async function findPlaces(client) {
    const result = await client.callTool({ name: "find_stations", arguments: { query: "Trindade" } });
    assert.equal(result.isError ?? false, false, JSON.stringify(result));
    const data = JSON.parse(result.content[0].text);
    assert(data.stations?.some((place) => /Trindade/i.test(place.name)), JSON.stringify(data));
  }
  await check({}, process.argv.includes("--live") ? findPlaces : undefined);

  const fixture = createServer((req, res) => {
    if (req.url?.startsWith("/stations?") && req.headers.authorization === "Bearer smoke-token") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ stations: [{ name: "Trindade" }] }));
    } else {
      res.writeHead(400).end();
    }
  });
  await new Promise((resolve) => fixture.listen(0, "127.0.0.1", resolve));
  try {
    await check({
      METRO_API_URL: `http://127.0.0.1:${fixture.address().port}`,
      METRO_API_TOKEN: "smoke-token",
    }, findPlaces);
  } finally {
    await new Promise((resolve) => fixture.close(resolve));
  }
} finally {
  await rm(temp, { recursive: true, force: true });
}
