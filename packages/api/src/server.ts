import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import { feedOptionsFromEnv, FeedStore } from "./services/feed/index.js";

const port = Number(process.env.PORT ?? 8789);
const hostname = process.env.HOST ?? "127.0.0.1";
const feeds = new FeedStore(feedOptionsFromEnv());
const app = createApp({ apiToken: process.env.METRO_API_TOKEN || undefined, feeds });

// Load early and keep checking, so the current timetable is already held if the operator replaces it with one that
// starts later. `refresh` never throws and does nothing for a source that is not due.
if (process.env.METRO_FEED_WARMUP !== "0") {
  void feeds.refresh();
  setInterval(() => void feeds.refresh(), 15 * 60 * 1000).unref();
}

serve({ fetch: app.fetch, port, hostname }, (info) => {
  console.log(`metroporto api listening on http://${info.address}:${info.port}`);
});
