// Publishes a story in the mock news feed, which sends the signed `news.published` webhook that
// re-resolves news widgets and pushes devices. Usage: npm run demo:news [-- "Headline"]
import { loadConfig } from "../src/config.ts";

const { publicApiUrl } = loadConfig();
const title = process.argv[2];

const res = await fetch(`${publicApiUrl}/v1/builder/demo/news`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ title }),
});
const body = await res.json();
console.log(res.status, JSON.stringify(body, null, 2));
if (!res.ok) process.exit(1);
