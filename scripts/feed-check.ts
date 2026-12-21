/**
 * Daily health check of the data sources, using the API's own code. Run with `pnpm feed-check`.
 * Exit code 1 with a one-line reason when discovery or parsing breaks or too little timetable remains.
 */
import { appendFileSync } from "node:fs";
import { checkFeeds, feedOptionsFromEnv } from "../packages/api/src/services/feed/index.js";

const result = await checkFeeds(feedOptionsFromEnv());
console.log(result.summary);
console.log(result.reason);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, result.summary);
if (!result.ok) {
  if (process.env.GITHUB_ACTIONS) console.log(`::error title=Feed check::${result.reason}`);
  process.exitCode = 1;
}
