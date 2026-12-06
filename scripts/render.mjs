/** Make a reel from the terminal: the page, driven by a headless Chrome,
 * doing exactly what a visitor's browser does and saving the file it
 * makes.
 *
 *   npm run render -- KR4OGH 178 2026-11-11            callsign, channel, launch day
 *   npm run render -- KR4OGH 178 2026-11-11 PT02       with a name for the flight
 *   npm run render -- KR4OGH 178 2026-11-11 --seconds 30 --units km
 *   npm run render -- ZS1ERZ 24 2025-12-16 --band 10m   a flight not on 20 m
 *   npm run render -- --input infiles/                  a flight from files: Traquito
 *                                                        CSVs and HYSPLIT tdumps
 *   npm run render -- --input infiles/W0JH-reel-input.json   a reel input file
 *   npm run render -- --input x.json --forecast 48 --ascent 4   with 48 h of forecast,
 *                                                        and a 4 h climb (the default)
 *   npm run render -- --input infiles/ --from 2026-11-27 --wake 3 --exclude 2026-12-01T10:28Z
 *
 * Writes renders/<callsign>[-<name>]-flight-reel-<length>s.mp4. Needs the system
 * Chrome. There is no second renderer here: a film from this is the film
 * the page would have handed over.
 */
import { existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "vite";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const option = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const plain = args.filter((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--"));
const input = option("input");
const [callsign, channel, from, name] = plain;
if (!input && (!callsign || !channel || !from)) {
  console.error("usage: npm run render -- <callsign> <channel> <launch day> [name] [--seconds 15|20|30|60|90|120] [--units mi|km] [--zoom 1.6]");
  console.error("       npm run render -- --input <folder or file,file> [--from YYYY-MM-DD] [--wake hours] [--exclude utc,utc] [--forecast hours] [--ascent hours] [--zoom 1|1.6|2.5] [--hold-start s] [--hold-end s] [--seconds ..] [--units ..]");
  process.exit(1);
}
/** The files to load: every CSV and .txt in a folder, or a list. */
const inputFiles = !input ? [] : input.split(",").flatMap((p) => statSync(p).isDirectory()
  ? inFolder(p) : [resolve(p)]);
/** A folder's files: its reel input files if it has any, which hold the
 * rest; else its CSVs and tdumps. */
function inFolder(p) {
  const names = readdirSync(p);
  const json = names.filter((n) => /\.json$/i.test(n));
  return (json.length ? json : names.filter((n) => /\.(csv|txt)$/i.test(n))).map((n) => resolve(p, n));
}
if (input && !inputFiles.length) {
  console.error(`no .csv or .txt files in ${input}`);
  process.exit(1);
}
const query = input ? new URLSearchParams() : new URLSearchParams({ cs: callsign, ch: channel, from });
if (name && !input) query.set("name", name);
if (option("band")) query.set("band", option("band"));
if (option("seconds")) query.set("s", option("seconds"));
if (option("units")) query.set("u", option("units"));
if (option("zoom")) query.set("z", option("zoom"));
if (option("hold-start")) query.set("hs", option("hold-start"));
if (option("hold-end")) query.set("he", option("hold-end"));

const server = await createServer({ root, logLevel: "warn", server: { port: 4340, host: "127.0.0.1",
  // What is written to renders/ is no change to the page; on Windows,
  // watching a file while it is written fails (EBUSY) and takes Vite down.
  watch: { ignored: ["**/renders/**"] } } });
await server.listen();
const origin = server.resolvedUrls.local[0].replace(/\/$/, "");
// The system Chrome, or on a machine without it, Edge, which is the same
// engine and is on every Windows.
const launch = (channel) => chromium.launch({
  channel, headless: true,
  args: ["--ignore-gpu-blocklist", "--enable-gpu",
    `--use-angle=${process.platform === "darwin" ? "metal" : process.platform === "win32" ? "d3d11" : "default"}`],
});
const browser = await launch("chrome").catch(() => launch("msedge"));
let failed = false;
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  page.on("pageerror", (e) => console.error(`page error: ${e.message}`));
  await page.goto(`${origin}/?${query}`);
  if (input) {
    // As a visitor would: the files given to the page's picker.
    await page.$eval("#f-files", (el, o) => {
      if (o.from) el.dataset.from = o.from;
      if (o.wake) el.dataset.wake = o.wake;
      if (o.exclude) el.dataset.exclude = o.exclude;
      if (o.ascent) el.dataset.ascent = o.ascent;
      if (o.forecast) {
        el.dataset.forecast = o.forecast;
        document.getElementById("f-forecast").checked = true;
      }
    }, { from: option("from"), wake: option("wake"), exclude: option("exclude"),
      ascent: option("ascent"), forecast: option("forecast") });
    await page.setInputFiles("#f-files", inputFiles);
  }
  const visible = (id) => page.waitForFunction((i) => !document.getElementById(i).hidden, id, { timeout: 600000 });
  // Made, or refused with a reason on the veil.
  await Promise.race([visible("tools"), visible("veil-back")]);
  if (await page.isHidden("#tools")) throw new Error(await page.textContent("#veil-text"));
  console.log(await page.textContent("#caption"));
  await page.click("#save");
  const progress = setInterval(async () => {
    const text = await page.textContent("#saving-text").catch(() => "");
    if (text) process.stdout.write(`\r${text}          `);
  }, 2000);
  try {
    await Promise.race([visible("saved"), page.waitForFunction(
      () => document.getElementById("saving").hidden && document.getElementById("saved").hidden,
      null, { timeout: 1800000, polling: 1000 })]);
  } finally {
    clearInterval(progress);
  }
  if (await page.isHidden("#saved")) throw new Error(await page.textContent("#save-note"));
  const [download] = await Promise.all([page.waitForEvent("download"), page.click("#download")]);
  const dir = join(root, "renders");
  mkdirSync(dir, { recursive: true });
  // A film of the same name still open in a player is locked on
  // Windows: the new one is saved beside it, numbered, instead.
  // Named with its length, so films of one flight at different lengths
  // sit side by side. A film of the same name still open in a player is
  // locked on Windows: the new one then goes beside it, under the first
  // numbered name not already taken, so nothing else is overwritten.
  const secs = (/·\s*(\d+)s/.exec(await page.textContent("#saved-size")) ?? [])[1];
  const name = download.suggestedFilename().replace(/\.mp4$/, secs ? `-${secs}s.mp4` : ".mp4");
  let out = join(dir, name);
  for (let n = 2; ; n++) {
    try {
      await download.saveAs(out);
      break;
    } catch (err) {
      if (!/EBUSY|EPERM/.test(err.message) || n > 50) throw err;
      while (existsSync(out = join(dir, name.replace(/\.mp4$/, `-${n}.mp4`)))) n++;
    }
  }
  console.log(`\rwrote ${out} (${await page.textContent("#saved-size")})`);
} catch (e) {
  failed = true;
  console.error(`\n${e.message}`);
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
