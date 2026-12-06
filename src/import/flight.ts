/** One flight from files: a tracker's reports (Traquito CSVs, one per band)
 * and any number of HYSPLIT runs (tdumps), normalized.
 *
 * What was heard and what was modelled are kept apart all the way through.
 * The reports are the only evidence of where the balloon was; a HYSPLIT
 * run is the weather model's guess at where the air took it, and is only
 * ever used where nothing was heard:
 *
 *  - backfill: a run that starts at a report and lies in the silence after
 *    it (a night, or a day missed). The model rarely lands exactly on the
 *    next report, so the miss is spread across the silence, the line meets
 *    the report, and how far it missed is kept so it can be said.
 *  - forecast: a run that starts at or after the last report. Projection
 *    only; never joined to anything heard after it.
 *
 * Pure: text in, data out. Nothing here touches a page or a file.
 */
import { haversineKm, parseUtc } from "../pico/format";
import { parseTdump, type ModelPoint, type Trajectory } from "./hysplit";
import { isReelInput, parseReelInput } from "./reelinput";
import { callsignOf, parseTraquito, type Report } from "./traquito";

export type { Report } from "./traquito";
export type { ModelPoint, Trajectory } from "./hysplit";

export interface ImportOptions {
  /** The flight starts here (UTC, "YYYY-MM-DD" or "YYYY-MM-DD HH:MM");
   * reports before it are set aside. Without it, leading reports
   * separated from the rest by more than `preLaunchGapH` are taken to be
   * tests on the ground and set aside. */
  from?: string;
  /** Default 60 h: longer than a whole missed day (~44 h). */
  preLaunchGapH?: number;
  /** Reports closer than this are one awake window. Default 3 h. */
  wakeGapH?: number;
  /** How close in time a run's start must be to a report to be taken as
   * starting from it. Default 30 min. */
  matchMin?: number;
  /** Reports to leave off the line, by time: bad decodes, spoofed GPS. */
  exclude?: string[];
}

/** What a file says about the flight beyond its reports. */
export interface FlightAbout {
  name?: string | null;
  tracker?: string | null;
  launchUtc?: string | null;
  launchPlace?: string | null;
  launchLat?: number | null;
  launchLon?: number | null;
  floatM?: number | null;
  notes?: string[];
}

export interface AwakeWindow {
  startUtc: string;
  endUtc: string;
  hours: number;
  reports: number;
  firstGrid: string;
  lastGrid: string;
}

/** The silence between two awake windows. */
export interface Gap {
  fromUtc: string;
  toUtc: string;
  hours: number;
  fromGrid: string;
  toGrid: string;
  km: number;
  /** Index into `segments` of the backfill that fills it, if any. */
  segment: number | null;
}

export interface Segment {
  kind: "backfill" | "forecast";
  source: string;
  trajectory: number;
  startUtc: string;
  endUtc: string;
  /** As used: clipped to the gap and, for backfill, blended to meet the
   * reports either end. Longitudes -180..180. */
  points: ModelPoint[];
  /** The run as HYSPLIT gave it. */
  raw: ModelPoint[];
  /** The report it was started from, and how far the run's first point is
   * from that report's square centre. */
  fromUtc: string;
  startOffsetKm: number;
  /** The report the silence starts at: `fromUtc`, or a later one in the
   * same window. */
  gapFromUtc: string;
  /** How far the run was from that report at that report's time, before
   * blending: what it had drifted by if it was started earlier. */
  missInKm: number;
  /** Backfill only: how far from the next report the run was at that
   * report's time, before blending. Null when the run ends before it. */
  missKm: number | null;
  /** Backfill only: true if the run reaches the next report's time. When
   * it does not, the rest of the gap has no model. */
  reachesNext: boolean;
}

/** A receiver that heard a report. Not filled yet: a Traquito export
 * carries only how many there were (Report.rx_count). */
export interface Spot {
  utc: string;
  rx_call: string;
  rx_grid: string;
  rx_lat: number;
  rx_lon: number;
  snr_db: number | null;
  distance_km: number | null;
}

export interface ImportedFlight {
  callsign: string | null;
  about: FlightAbout;
  reports: Report[];
  /** Reports set aside as before the flight. */
  dropped: Report[];
  /** Reports not believed, each with why: never on the line. */
  suspect: Report[];
  windows: AwakeWindow[];
  gaps: Gap[];
  segments: Segment[];
  /** Runs read and not used, and why. */
  unused: { source: string; trajectory: number; startUtc: string; reason: string }[];
  spots: Spot[];
  firstUtc: string;
  lastUtc: string;
}

export interface InputFile { name: string; text: string }

const H = 3600_000;
const ms = (utc: string) => parseUtc(utc).getTime();
const utcOf = (t: number) => new Date(t).toISOString().slice(0, 19).replace("T", " ");
const km = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) =>
  haversineKm(a.lat, a.lon, b.lat, b.lon);

type V = [number, number, number];
const RAD = Math.PI / 180;
const vec = (p: { lat: number; lon: number }): V => [
  Math.cos(p.lat * RAD) * Math.cos(p.lon * RAD),
  Math.cos(p.lat * RAD) * Math.sin(p.lon * RAD),
  Math.sin(p.lat * RAD),
];
const latLon = (v: V) => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return { lat: Math.asin(v[2] / l) / RAD, lon: Math.atan2(v[1], v[0]) / RAD };
};

/** Tell the files apart by what is in them: a CSV with Traquito's header,
 * or a tdump. */
export function sortFiles(files: InputFile[]): { csvs: InputFile[]; tdumps: InputFile[]; inputs: InputFile[] } {
  const csvs: InputFile[] = [];
  const tdumps: InputFile[] = [];
  const inputs: InputFile[] = [];
  for (const f of files) {
    const head = f.text.replace(/^﻿/, "").slice(0, 400);
    if (isReelInput(f.text)) inputs.push(f);
    else if (/DateTimeUtc/.test(head) && /RegGrid/.test(head)) csvs.push(f);
    else if (/^[ \t]*\d+([ \t]+\d+)*[ \t]*\r?\n/.test(head)) tdumps.push(f);
    else throw new Error(`${f.name}: not a reel input file, a Traquito CSV or a HYSPLIT tdump`);
  }
  return { csvs, tdumps, inputs };
}

/** Where a run is at an instant, by straight interpolation between its
 * hourly points (across the date line too); null outside it. */
function runAt(points: ModelPoint[], t: number): ModelPoint | null {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const ta = ms(a.utc);
    const tb = ms(b.utc);
    if (t < ta || t > tb) continue;
    const f = tb > ta ? (t - ta) / (tb - ta) : 0;
    const va = vec(a);
    const vb = vec(b);
    const p = latLon([va[0] + (vb[0] - va[0]) * f, va[1] + (vb[1] - va[1]) * f, va[2] + (vb[2] - va[2]) * f]);
    return {
      utc: utcOf(t), ...p,
      height_m: a.height_m + (b.height_m - a.height_m) * f,
      pressure_hpa: a.pressure_hpa != null && b.pressure_hpa != null
        ? a.pressure_hpa + (b.pressure_hpa - a.pressure_hpa) * f : a.pressure_hpa,
    };
  }
  return null;
}

/** Merge reports from several files: one per minute (the same slot heard
 * in two exports is kept once, with the larger receiver count). What any
 * copy says of it (before launch, not to be believed) is kept. */
export function mergeReports(lists: Report[][]): Report[] {
  const byUtc = new Map<string, Report>();
  for (const r of lists.flat()) {
    const had = byUtc.get(r.utc);
    if (!had) { byUtc.set(r.utc, r); continue; }
    const keep = r.rx_count > had.rx_count ? r : had;
    byUtc.set(r.utc, {
      ...keep,
      pre_launch: r.pre_launch ?? had.pre_launch,
      suspect: r.suspect ?? had.suspect,
    });
  }
  return [...byUtc.values()].sort((a, b) => (a.utc < b.utc ? -1 : 1));
}

/** A flight from files: a reel input file (reelinput.ts), Traquito CSVs
 * and HYSPLIT tdumps, any mix of them. */
export function importFlight(files: InputFile[], opts: ImportOptions = {}): ImportedFlight {
  const { csvs, tdumps, inputs } = sortFiles(files);
  const parsed = inputs.map((f) => parseReelInput(f.text, f.name));
  const lists = [...parsed.map((p) => p.reports), ...csvs.map((f) => parseTraquito(f.text, f.name))];
  if (!lists.some((l) => l.length)) {
    throw new Error("no reports among the files: there is nothing heard to make a flight of");
  }
  const all = mergeReports(lists);
  const runs = [...parsed.flatMap((p) => p.runs), ...tdumps.flatMap((f) => parseTdump(f.text, f.name))];
  const callsign = parsed.map((p) => p.callsign).find(Boolean)
    ?? csvs.map((f) => callsignOf(f.text)).find(Boolean) ?? null;
  return assemble(all, runs, opts, callsign, parsed[0]?.about ?? {});
}

/** The same, from what has already been parsed. */
export function assemble(
  all: Report[], runs: Trajectory[], opts: ImportOptions = {}, callsign: string | null = null,
  about: FlightAbout = {},
): ImportedFlight {
  const wakeMs = (opts.wakeGapH ?? 3) * H;
  const matchMs = (opts.matchMin ?? 30) * 60_000;

  // ---- reports not to be believed ----
  // Marked in the file (`suspect`), or named by hand (`exclude`). Off the
  // line entirely: a square from a bad decode or a spoofed GPS is not
  // where the balloon was.
  const excluded = new Set((opts.exclude ?? []).map(normUtc));
  const suspect: Report[] = [];
  const believed: Report[] = [];
  for (const r of all) {
    const why = r.suspect ?? (excluded.has(r.utc) ? "excluded by hand" : null);
    if (why) suspect.push({ ...r, suspect: why }); else believed.push(r);
  }

  // ---- where the flight starts ----
  let reports = believed;
  let dropped: Report[] = [];
  if (opts.from) {
    const from = ms(/\d{2}:\d{2}/.test(opts.from) ? opts.from : `${opts.from} 00:00:00`);
    if (!Number.isFinite(from)) throw new Error(`--from ${opts.from} is not a time`);
    dropped = believed.filter((r) => ms(r.utc) < from);
    reports = believed.filter((r) => ms(r.utc) >= from);
  } else if (believed.some((r) => r.pre_launch !== undefined)) {
    // The file says which were before launch.
    dropped = believed.filter((r) => r.pre_launch);
    reports = believed.filter((r) => !r.pre_launch);
  } else {
    const preMs = (opts.preLaunchGapH ?? 60) * H;
    let k = 0;
    // Only a few reports deep: a test on the ground is a handful of slots.
    for (let i = 0; i < Math.min(5, believed.length - 1); i++) {
      if (ms(believed[i + 1]!.utc) - ms(believed[i]!.utc) > preMs) k = i + 1;
    }
    dropped = believed.slice(0, k);
    reports = believed.slice(k);
  }
  if (reports.length < 2) throw new Error("fewer than two reports in the flight");

  // ---- awake windows and the gaps between ----
  const windows: AwakeWindow[] = [];
  const gaps: Gap[] = [];
  let first = 0;
  for (let i = 1; i <= reports.length; i++) {
    const end = i === reports.length || ms(reports[i]!.utc) - ms(reports[i - 1]!.utc) >= wakeMs;
    if (!end) continue;
    const a = reports[first]!;
    const b = reports[i - 1]!;
    windows.push({
      startUtc: a.utc, endUtc: b.utc, hours: (ms(b.utc) - ms(a.utc)) / H,
      reports: i - first, firstGrid: a.grid4, lastGrid: b.grid4,
    });
    if (i < reports.length) {
      const c = reports[i]!;
      gaps.push({
        fromUtc: b.utc, toUtc: c.utc, hours: (ms(c.utc) - ms(b.utc)) / H,
        fromGrid: b.grid4, toGrid: c.grid4, km: km(b, c), segment: null,
      });
    }
    first = i;
  }

  // ---- the model runs ----
  // A run is used for what its start says it can be, whatever it was made
  // as: one started from a report models the first silence after that
  // report, and one started from the last report is a forecast. Its start
  // has to be that report: within `matchMs` of it in time and inside its
  // square in place.
  const last = reports.at(-1)!;
  const lastMs = ms(last.utc);
  const unused: ImportedFlight["unused"] = [];
  type Candidate = { run: Trajectory; from: Report; gap: number | null };
  const candidates: Candidate[] = [];
  for (const run of runs) {
    const p0 = run.points[0]!;
    const t0 = ms(p0.utc);
    const tag = { source: run.source, trajectory: run.index, startUtc: p0.utc };
    const no = (reason: string) => { unused.push({ ...tag, reason }); };
    if (run.direction !== "FORWARD") { no("a backward run"); continue; }
    if (run.purpose === "other") { no(`marked "other"${run.note ? `: ${run.note}` : ""}`); continue; }
    const inSquare = (r: Report) => km(r, p0) <= START_KM;
    let from: Report | null = null;
    if (run.fromReportUtc) {
      const u = normUtc(run.fromReportUtc);
      const named = reports.find((r) => r.utc === u);
      const bad = suspect.find((r) => r.utc === u);
      if (bad) { no(`starts from a suspect report (${u}: ${bad.suspect})`); continue; }
      if (!named) { no(`starts from ${u}, which is not a report of the flight`); continue; }
      if (Math.abs(t0 - ms(u)) > matchMs) {
        no(`starts ${Math.round(Math.abs(t0 - ms(u)) / 60000)} min from its report at ${u}`); continue;
      }
      if (!inSquare(named)) { no(`starts ${km(named, p0).toFixed(0)} km from its report at ${u}`); continue; }
      from = named;
    } else {
      // The report it starts from, found: the last before a gap, or the
      // last of all, wins over a nearer one in the same window, since a
      // run is started on the hour and a report is at any even minute.
      const near = reports.filter((r) => Math.abs(ms(r.utc) - t0) <= matchMs && inSquare(r));
      from = near.find((r) => r === last || gaps.some((g) => g.fromUtc === r.utc))
        ?? near.sort((a, b) => Math.abs(ms(a.utc) - t0) - Math.abs(ms(b.utc) - t0))[0] ?? null;
      if (!from) {
        const bad = suspect.find((r) => Math.abs(ms(r.utc) - t0) <= matchMs && inSquare(r));
        no(bad ? `starts from a suspect report (${bad.utc}: ${bad.suspect})`
          : "starts at no report of the flight, in time and place");
        continue;
      }
    }
    if (from === last) { candidates.push({ run, from, gap: null }); continue; }
    const g = gaps.findIndex((x) => x.fromUtc >= from!.utc);
    if (g < 0 || ms(run.points.at(-1)!.utc) <= ms(gaps[g]!.fromUtc)) {
      no(`ends before the silence after ${from.utc}`); continue;
    }
    candidates.push({ run, from, gap: g });
  }
  // One run per silence, and one forecast: the one started nearest it,
  // then the newest made, then the last in the file.
  const better = (a: Candidate, b: Candidate) =>
    a.from.utc !== b.from.utc ? a.from.utc > b.from.utc
      : (a.run.issuedUtc ?? "") !== (b.run.issuedUtc ?? "") ? (a.run.issuedUtc ?? "") > (b.run.issuedUtc ?? "")
      : runs.indexOf(a.run) > runs.indexOf(b.run);
  const chosen = new Map<number | null, Candidate>();
  for (const c of candidates) {
    const had = chosen.get(c.gap);
    if (!had || better(c, had)) chosen.set(c.gap, c);
  }
  for (const c of candidates) {
    const won = chosen.get(c.gap)!;
    if (won === c) continue;
    unused.push({
      source: c.run.source, trajectory: c.run.index, startUtc: c.run.points[0]!.utc,
      reason: c.gap === null
        ? `an older forecast: ${won.run.source} is used`
        : `${won.run.source} starts nearer the silence after ${gaps[c.gap]!.fromUtc}`,
    });
  }

  const segments: Segment[] = [];
  for (const [g, { run, from }] of [...chosen].sort((a, b) => (a[0] ?? Infinity) - (b[0] ?? Infinity))) {
    const p0 = run.points[0]!;
    if (g === null) {
      segments.push({
        kind: "forecast", ...src(run), startUtc: p0.utc, endUtc: run.points.at(-1)!.utc,
        points: run.points, raw: run.points, fromUtc: from.utc, gapFromUtc: from.utc,
        startOffsetKm: km(from, p0), missInKm: 0, missKm: null, reachesNext: false,
      });
      continue;
    }
    const gap = gaps[g]!;
    const a = reports.find((r) => r.utc === gap.fromUtc)!;
    const next = reports.find((r) => r.utc === gap.toUtc)!;
    const ta = ms(a.utc);
    const tb = ms(next.utc);
    // Clipped to the silence, with the run's position at each end of it.
    // A run started earlier in the window has drifted from the last report
    // by the time the silence begins: that is the miss going in.
    const inside = run.points.filter((p) => ms(p.utc) > ta && ms(p.utc) < tb);
    const atStart = runAt(run.points, ta) ?? p0;
    const atEnd = runAt(run.points, tb);
    const clipped = [{ ...atStart, utc: a.utc }, ...inside, ...(atEnd ? [atEnd] : [])];
    const tEnd = ms(clipped.at(-1)!.utc);
    // The miss at each end, as a vector, faded out and in across the gap.
    const offStart: V = sub(vec(a), vec(atStart));
    const offEnd: V = atEnd ? sub(vec(next), vec(atEnd)) : [0, 0, 0];
    const points = clipped.map((p) => {
      const f = (ms(p.utc) - ta) / ((atEnd ? tb : tEnd) - ta || 1);
      const v = vec(p);
      const ks = 1 - f;
      const ke = atEnd ? f : 0;
      return { ...p, ...latLon([
        v[0] + offStart[0] * ks + offEnd[0] * ke,
        v[1] + offStart[1] * ks + offEnd[1] * ke,
        v[2] + offStart[2] * ks + offEnd[2] * ke,
      ]) };
    });
    gap.segment = segments.length;
    segments.push({
      kind: "backfill", ...src(run), startUtc: points[0]!.utc, endUtc: points.at(-1)!.utc,
      points, raw: run.points, fromUtc: from.utc, gapFromUtc: a.utc,
      startOffsetKm: km(from, p0),
      missInKm: km(a, atStart),
      missKm: atEnd ? km(next, atEnd) : null,
      reachesNext: !!atEnd,
    });
  }

  return {
    callsign, about, reports, dropped, suspect, windows, gaps, segments, unused, spots: [],
    firstUtc: reports[0]!.utc, lastUtc: last.utc,
  };
}

/** How far a run's first point may be from the report it starts from:
 * inside the report's square, which is some 110 by 150 km. */
const START_KM = 100;

/** "2026-11-27T18:34:00Z" and the like, in the form the reports use. */
export function normUtc(utc: string): string {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(:\d{2})?/.exec(utc.trim());
  return m ? `${m[1]} ${m[2]}${m[3] ?? ":00"}` : utc;
}

function src(run: Trajectory) { return { source: run.source, trajectory: run.index }; }
function sub(a: V, b: V): V { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
