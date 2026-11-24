/** Write src/data/example.json: the flight the page opens on, playing,
 * before a visitor has asked for anything.
 *
 * It is fetched and decoded by the page's own code (src/reel/fetch.ts),
 * so the example is exactly what the form would have made of the same
 * flight on the day this was run, kept so that opening the page costs
 * wspr.live nothing. Run it again to bring the example up to date, or to
 * change which flight it is:
 *
 *   npm run gen:example -- KR4OGH 178 2026-11-11 PT02 "Summit Point, WV"
 *
 * callsign, channel, launch day, and optionally a name for the flight and
 * for where it was launched from. With no arguments, the same flight as
 * the example there now.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fetchFlight, metaFor, type FlightQuery } from "../src/reel/fetch";

const out = new URL("../src/data/example.json", import.meta.url);
let was: { asked?: string[] } = {};
try {
  was = JSON.parse(readFileSync(out, "utf8"));
} catch {
  // No example yet: the arguments have to say which.
}
const args = process.argv.length > 2 ? process.argv.slice(2) : was.asked ?? [];
const [callsign, channel, from, name = "", place = ""] = args;
if (!callsign || !channel || !from) {
  throw new Error("usage: npm run gen:example -- <callsign> <channel> <launch day> [name] [launch site]");
}
const q: FlightQuery = { callsign: callsign.toUpperCase(), channel: Number(channel), band: "20m", from };
const data = await fetchFlight(q, (p) => console.log(`  through ${p.through}: ${p.fixes} reports`));
if (data.track.length < 2) throw new Error(`nothing decoded for ${q.callsign} on channel ${q.channel} from ${from}`);
if (data.short) throw new Error(`the fetch stopped short at ${data.through} (${data.short})`);
const meta = metaFor(q, data, name);
// The launch site's name rides where the dashboard's flights carry it.
if (place) meta.tracker = { Launched: `${meta.launch_utc?.slice(0, 16)} UTC · ${place}` };
// `until` is when this was read: the page needs it to tell a balloon
// gone silent from an example that is merely some days old.
const { track, ghosts, spoofed, until } = data;
writeFileSync(out, JSON.stringify({ asked: args, meta, until, data: { track, ghosts, spoofed } }) + "\n");
console.log(`wrote src/data/example.json: ${q.callsign} ${name}, ${track.length} reports to ${track.at(-1)!.utc} UTC`);
