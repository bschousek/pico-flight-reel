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
  /** The report it starts from, and how far the run's first point is from
   * that report's square centre. */
  fromUtc: string;
  startOffsetKm: number;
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
  reports: Report[];
  /** Reports set aside as before the flight. */
  dropped: Report[];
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
export function sortFiles(files: InputFile[]): { csvs: InputFile[]; tdumps: InputFile[] } {
  const csvs: InputFile[] = [];
  const tdumps: InputFile[] = [];
  for (const f of files) {
    const head = f.text.replace(/^﻿/, "").slice(0, 400);
    if (/DateTimeUtc/.test(head) && /RegGrid/.test(head)) csvs.push(f);
    else if (/^[ \t]*\d+([ \t]+\d+)*[ \t]*\r?\n/.test(head)) tdumps.push(f);
    else throw new Error(`${f.name}: neither a Traquito CSV nor a HYSPLIT tdump`);
  }
  return { csvs, tdumps };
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
 * in two exports is kept once, with the larger receiver count). */
export function mergeReports(lists: Report[][]): Report[] {
  const byUtc = new Map<string, Report>();
  for (const r of lists.flat()) {
    const had = byUtc.get(r.utc);
    if (!had || r.rx_count > had.rx_count) byUtc.set(r.utc, r);
  }
  return [...byUtc.values()].sort((a, b) => (a.utc < b.utc ? -1 : 1));
}

export function importFlight(files: InputFile[], opts: ImportOptions = {}): ImportedFlight {
  const { csvs, tdumps } = sortFiles(files);
  if (!csvs.length) throw new Error("no Traquito CSV among the files: there is nothing heard to make a flight of");
  const all = mergeReports(csvs.map((f) => parseTraquito(f.text, f.name)));
  const runs = tdumps.flatMap((f) => parseTdump(f.text, f.name));
  const callsign = csvs.map((f) => callsignOf(f.text)).find(Boolean) ?? null;
  return assemble(all, runs, opts, callsign);
}

/** The same, from what has already been parsed. */
export function assemble(
  all: Report[], runs: Trajectory[], opts: ImportOptions = {}, callsign: string | null = null,
): ImportedFlight {
  const wakeMs = (opts.wakeGapH ?? 3) * H;
  const matchMs = (opts.matchMin ?? 30) * 60_000;

  // ---- where the flight starts ----
  let reports = all;
  let dropped: Report[] = [];
  if (opts.from) {
    const from = ms(/\d{2}:\d{2}/.test(opts.from) ? opts.from : `${opts.from} 00:00:00`);
    if (!Number.isFinite(from)) throw new Error(`--from ${opts.from} is not a time`);
    dropped = all.filter((r) => ms(r.utc) < from);
    reports = all.filter((r) => ms(r.utc) >= from);
  } else {
    const preMs = (opts.preLaunchGapH ?? 60) * H;
    let k = 0;
    // Only a few reports deep: a test on the ground is a handful of slots.
    for (let i = 0; i < Math.min(5, all.length - 1); i++) {
      if (ms(all[i + 1]!.utc) - ms(all[i]!.utc) > preMs) k = i + 1;
    }
    dropped = all.slice(0, k);
    reports = all.slice(k);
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
  const segments: Segment[] = [];
  const unused: ImportedFlight["unused"] = [];
  const last = reports.at(-1)!;
  const lastMs = ms(last.utc);
  for (const run of runs) {
    const tag = { source: run.source, trajectory: run.index, startUtc: run.points[0]!.utc };
    if (run.direction !== "FORWARD") { unused.push({ ...tag, reason: "a backward run" }); continue; }
    const t0 = ms(run.points[0]!.utc);
    // The report it starts from. A run is started on the hour, the last
    // spot of an evening at any even minute, so the last report before a
    // gap wins over a nearer one earlier in the same window.
    const within = reports.filter((r) => Math.abs(ms(r.utc) - t0) <= matchMs);
    const near: Report | null = within.find((r) => r === last || gaps.some((x) => x.fromUtc === r.utc))
      ?? within.sort((a, b) => Math.abs(ms(a.utc) - t0) - Math.abs(ms(b.utc) - t0))[0] ?? null;
    if (t0 >= lastMs - matchMs && (!near || near === last)) {
      segments.push({
        kind: "forecast", ...src(run), startUtc: run.points[0]!.utc, endUtc: run.points.at(-1)!.utc,
        points: run.points, raw: run.points, fromUtc: last.utc,
        startOffsetKm: km(last, run.points[0]!), missKm: null, reachesNext: false,
      });
      continue;
    }
    if (!near) { unused.push({ ...tag, reason: "starts at no report" }); continue; }
    const g = gaps.findIndex((x) => x.fromUtc === near!.utc);
    if (g < 0) { unused.push({ ...tag, reason: `starts at ${near.utc}, which is not the last report before a gap` }); continue; }
    if (gaps[g]!.segment !== null) { unused.push({ ...tag, reason: "a second run for the same gap" }); continue; }
    const gap = gaps[g]!;
    const next = reports.find((r) => r.utc === gap.toUtc)!;
    const ta = ms(near.utc);
    const tb = ms(next.utc);
    // Clipped to the gap, with the run's position at each end of it.
    const inside = run.points.filter((p) => ms(p.utc) > ta && ms(p.utc) < tb);
    const atStart = runAt(run.points, ta) ?? run.points[0]!;
    const atEnd = runAt(run.points, tb);
    const clipped = [{ ...atStart, utc: near.utc }, ...inside, ...(atEnd ? [atEnd] : [])];
    const tEnd = ms(clipped.at(-1)!.utc);
    // The miss at each end, as a vector, faded in and out across the gap.
    const vs = vec(atStart);
    const offStart: V = sub(vec(near), vs);
    const offEnd: V = atEnd ? sub(vec(next), vec(atEnd)) : [0, 0, 0];
    const points = clipped.map((p) => {
      const f = (ms(p.utc) - ta) / ((atEnd ? tb : tEnd) - ta || 1);
      const v = vec(p);
      const ks = atEnd ? 1 - f : Math.max(0, 1 - f);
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
      points, raw: run.points, fromUtc: near.utc,
      startOffsetKm: km(near, run.points[0]!),
      missKm: atEnd ? km(next, atEnd) : null,
      reachesNext: !!atEnd,
    });
  }

  return {
    callsign, reports, dropped, windows, gaps, segments, unused, spots: [],
    firstUtc: reports[0]!.utc, lastUtc: last.utc,
  };
}

function src(run: Trajectory) { return { source: run.source, trajectory: run.index }; }
function sub(a: V, b: V): V { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
