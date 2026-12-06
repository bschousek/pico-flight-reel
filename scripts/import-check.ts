/** Import a flight from files and say what was found.
 *
 *   npm run import-check -- infiles/                     every CSV and tdump in a folder
 *   npm run import-check -- a.csv b.csv tdump.txt         or named files
 *   npm run import-check -- infiles/ --from 2026-11-27 --wake 3
 *   npm run import-check -- infiles/W0JH-reel-input.json  a reel input file
 *   npm run import-check -- x.json --exclude 2026-12-01T10:28Z,2026-12-03T12:18Z
 *   npm run import-check -- infiles/ --expect-w0jh        and check the W0JH facts
 *
 * Prints the awake windows, the gaps between them and the HYSPLIT
 * segments. Always runs a synthetic backfill through the blend and fails
 * if the line does not meet the reports at both ends.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { assemble, importFlight, type InputFile } from "../src/import/flight";
import type { Report } from "../src/import/traquito";
import { haversineKm } from "../src/pico/format";

const args = process.argv.slice(2);
const option = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const flags = new Set(["--from", "--wake", "--exclude"]);
const paths = args.filter((a, i) => !a.startsWith("--") && !flags.has(args[i - 1] ?? ""));

let failed = 0;
const check = (ok: boolean, what: string) => {
  console.log(`  ${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failed++;
};

// ---- a synthetic backfill: the blend must land on both reports ----
{
  const rep = (utc: string, lat: number, lon: number): Report =>
    ({ utc, lat, lon, grid4: "XX00", band: "20m", rx_count: 1, power_dbm: null });
  const reports = [
    rep("2026-01-01 20:00:00", 40.5, 179), rep("2026-01-01 20:10:00", 40.5, 179),
    rep("2026-01-02 14:00:00", 41.5, -161), rep("2026-01-02 14:10:00", 41.5, -161),
  ];
  // Hourly, from 30 km off the first report to ~300 km off the second,
  // across the date line.
  const points = Array.from({ length: 20 }, (_, h) => ({
    utc: `2026-01-0${h < 4 ? 1 : 2} ${String((20 + h) % 24).padStart(2, "0")}:00:00`,
    lat: 40.7 + h * 0.2, lon: ((179.2 + h * 1.0 + 180) % 360) - 180, height_m: 11000, pressure_hpa: 217,
  }));
  const f = assemble(reports, [{ source: "synthetic", index: 1, direction: "FORWARD", motion: "ISOBARIC", points }]);
  const s = f.segments[0];
  console.log("synthetic backfill");
  check(f.gaps.length === 1 && f.gaps[0]!.segment === 0 && s?.kind === "backfill", "one gap, filled by a backfill");
  if (s) {
    const a = s.points[0]!;
    const b = s.points.at(-1)!;
    check(haversineKm(a.lat, a.lon, 40.5, 179) < 0.01, `starts on the report (${haversineKm(a.lat, a.lon, 40.5, 179).toFixed(3)} km)`);
    check(haversineKm(b.lat, b.lon, 41.5, -161) < 0.01, `ends on the next report (${haversineKm(b.lat, b.lon, 41.5, -161).toFixed(3)} km)`);
    check(b.utc === "2026-01-02 14:00:00", "ends at the next report's time");
    check(s.missKm !== null && s.missKm > 100, `miss recorded: ${s.missKm?.toFixed(0)} km`);
  }
}

if (!paths.length) {
  console.log("\nno files given; synthetic test only");
  process.exit(failed ? 1 : 0);
}

// A folder: its reel input files if it has any, which hold the rest; else
// its CSVs and tdumps.
const inFolder = (p: string) => {
  const names = readdirSync(p);
  const json = names.filter((n) => /\.json$/i.test(n));
  return (json.length ? json : names.filter((n) => /\.(csv|txt)$/i.test(n))).map((n) => join(p, n));
};
const files: InputFile[] = paths.flatMap((p) => statSync(p).isDirectory() ? inFolder(p) : [p])
  .map((p) => ({ name: basename(p), text: readFileSync(p, "utf8") }));

const flight = importFlight(files, {
  from: option("from"),
  wakeGapH: option("wake") ? Number(option("wake")) : undefined,
  exclude: option("exclude")?.split(","),
});

const hm = (h: number) => `${Math.floor(h)}h${String(Math.round((h % 1) * 60)).padStart(2, "0")}`;
const short = (utc: string) => utc.slice(5, 16);
console.log(`\n${flight.callsign ?? "?"}: ${flight.reports.length} reports, ${short(flight.firstUtc)} → ${short(flight.lastUtc)} UTC`);
const bands = new Map<string, number>();
for (const r of flight.reports) bands.set(r.band ?? "?", (bands.get(r.band ?? "?") ?? 0) + 1);
console.log(`bands: ${[...bands].map(([b, n]) => `${b} ${n}`).join(", ")}`);
const a = flight.about;
if (a.name || a.launchPlace) console.log(`"${a.name ?? ""}", launched ${a.launchUtc ?? "?"} at ${a.launchPlace ?? "?"}`);
for (const d of flight.dropped) console.log(`set aside before the flight: ${d.utc} ${d.grid4} (${d.band})`);
for (const d of flight.suspect) console.log(`not believed, off the line: ${d.utc} ${d.grid4} (${d.band}): ${d.suspect}`);

console.log("\nawake windows and the gaps between them");
flight.windows.forEach((w, i) => {
  console.log(`  ${String(i + 1).padStart(2)}. awake ${short(w.startUtc)} → ${short(w.endUtc)}  ${hm(w.hours).padStart(5)}  ${String(w.reports).padStart(3)} reports  ${w.firstGrid}→${w.lastGrid}`);
  const g = flight.gaps[i];
  if (g) {
    const seg = g.segment !== null ? flight.segments[g.segment]! : null;
    const fill = seg
      ? `${seg.source}: in ${seg.missInKm.toFixed(0)} km off, out ${seg.missKm?.toFixed(0) ?? "?"} km off${seg.reachesNext ? "" : " (ends early)"}`
      : "no model";
    console.log(`      gap ${hm(g.hours).padStart(6)}  ${g.fromGrid}→${g.toGrid} ${g.km.toFixed(0).padStart(5)} km   ${fill}`);
  }
});

console.log("\nmodel segments");
for (const s of flight.segments) {
  const hts = s.points.map((p) => p.height_m);
  console.log(`  ${s.kind.padEnd(8)} ${s.source}#${s.trajectory}  ${short(s.startUtc)} → ${short(s.endUtc)}  ${s.points.length} pts  `
    + `${Math.min(...hts).toFixed(0)}–${Math.max(...hts).toFixed(0)} m  started at report ${short(s.fromUtc)} (${s.startOffsetKm.toFixed(0)} km off)`
    + (s.kind === "backfill" ? `; silence ${short(s.gapFromUtc)}, ${s.missInKm.toFixed(0)} km off going in, ${s.missKm?.toFixed(0) ?? "—"} km coming out` : ""));
}
for (const u of flight.unused) console.log(`  unused   ${u.source} ${short(u.startUtc)}: ${u.reason.slice(0, 140)}`);
if (!flight.segments.length && !flight.unused.length) console.log("  none");
console.log(`\nspots: ${flight.spots.length} (receivers not read yet)`);

if (args.includes("--expect-w0jh")) {
  console.log("\nW0JH facts");
  const long = flight.gaps.filter((g) => g.hours > 40);
  const nights = flight.gaps.filter((g) => g.hours <= 40);
  check(flight.dropped.length === 1 && flight.dropped[0]!.utc === "2026-11-24 22:30:00", "the 11-24 22:30 EN35 test is set aside");
  check(flight.firstUtc === "2026-11-27 18:34:00" && flight.reports[0]!.grid4 === "EN34", "flight starts 11-27 18:34 at EN34");
  check(flight.lastUtc === "2026-12-06 03:50:00" && flight.reports.at(-1)!.grid4 === "RN60", "last report 12-06 03:50 at RN60");
  // The brief said ten windows and two ~44 h gaps; the files have nine and
  // one. 12-04 03:46–07:02 is a short window of five spots, each heard by a
  // single receiver, so Dec 3–5 is two ordinary nights, not a missed day.
  check(flight.windows.length === 9, `nine awake windows (${flight.windows.length})`);
  check(flight.windows.every((w) => w.hours >= 1.5 && w.hours <= 8.5), "each window 2–8 h");
  check(long.length === 1 && long[0]!.fromUtc.startsWith("2026-11-29") && long[0]!.hours > 42 && long[0]!.hours < 46,
    `one ~42 h gap, 11-29 → 12-01 (${long.map((g) => hm(g.hours)).join(", ")})`);
  check(nights.every((g) => g.hours >= 14 && g.hours <= 21), `the rest 15–20 h (${nights.map((g) => hm(g.hours)).join(", ")})`);
  check(flight.reports.every((r) => Number(r.utc.slice(15, 16)) % 2 === 0), "every report on an even minute");
  const f = flight.segments.filter((s) => s.kind === "forecast");
  // Ages 0 to 200 h: 201 hourly points.
  check(f.length === 1 && f[0]!.points.length === 201 && f[0]!.startUtc === "2026-12-06 04:00:00"
    && f[0]!.endUtc === "2026-12-14 12:00:00",
    `one forecast 12-06 04:00 → 12-14 12:00, 201 points (${f[0]?.points.length}, to ${f[0]?.endUtc})`);
}

console.log(failed ? `\n${failed} check(s) failed` : "\nall checks passed");
process.exit(failed ? 1 : 0);
