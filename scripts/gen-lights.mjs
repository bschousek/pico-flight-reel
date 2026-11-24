// Write public/night-lights.jpg: the Earth at night, for the towns on the
// dark side of a reel (src/reel/sky.ts). One picture of the whole planet
// from NASA's Black Marble, which NASA draws to order, slowly; it does not
// change, so it is fetched once and committed. Run this only to change
// its size or its source (src/reel/sources.ts):  npm run gen:lights
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const text = await (await import("node:fs/promises")).readFile(join(here, "../src/reel/sources.ts"), "utf8");
// The address is three string pieces joined with +; read them as written.
const pieces = /LIGHTS_SOURCE = ((?:\s*\+?\s*"[^"]*")+)/.exec(text)?.[1].match(/"[^"]*"/g);
if (!pieces) throw new Error("no LIGHTS_SOURCE in src/reel/sources.ts");
const url = pieces.map((p) => JSON.parse(p)).join("");
console.log("asking NASA GIBS (about twenty seconds)...");
const res = await fetch(url, { signal: AbortSignal.timeout(180000) });
if (!res.ok || !res.headers.get("content-type")?.startsWith("image/")) {
  throw new Error(`NASA GIBS answered ${res.status} ${res.headers.get("content-type")}`);
}
const out = join(here, "../public/night-lights.jpg");
const body = Buffer.from(await res.arrayBuffer());
writeFileSync(out, body);
console.log(`wrote ${out}, ${Math.round(body.length / 1024)} kB`);
