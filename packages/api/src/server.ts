import { serve } from "@hono/node-server";
import { createApp } from "./app.js";

const port = Number(process.env.PORT ?? 8789);
const hostname = process.env.HOST ?? "127.0.0.1";
const app = createApp({ apiToken: process.env.METRO_API_TOKEN || undefined });

serve({ fetch: app.fetch, port, hostname }, (info) => {
  console.log(`metroporto api listening on http://${info.address}:${info.port}`);
});
