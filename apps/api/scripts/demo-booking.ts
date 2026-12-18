// Triggers the demo: creates a booking in the mock web app, which sends the signed webhook that
// re-resolves widgets and pushes devices. Usage: npm run demo:booking [-- "Guest Name"]
import { loadConfig } from "../src/config.ts";

const { publicApiUrl } = loadConfig();
const guest = process.argv[2];

const res = await fetch(`${publicApiUrl}/v1/builder/demo/bookings`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ guest }),
});
const body = await res.json();
console.log(res.status, JSON.stringify(body, null, 2));
if (!res.ok) process.exit(1);
