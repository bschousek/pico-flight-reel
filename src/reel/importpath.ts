/** A flight read from files (src/import/) as a function of time, for the
 * reel: the same FlightPath that flightpath.ts makes from wspr.live fixes,
 * with each instant saying what it rests on.
 *
 *  - heard: inside an awake window. The line goes through the reports'
 *    squares, smoothed; a square is 1° by 2°, so this is a wider smoothing
 *    than a fix's.
 *  - modelled: a silence a HYSPLIT backfill run covers. The line is the
 *    run, already blended to meet the reports either side (flight.ts).
 *  - guessed: a silence with no run. The bent great circle the map draws
 *    across a night (pico/basemap.ts, flightLegs).
 *  - forecast: after the last report, the forecast run, if asked for.
 *
 * Height: the reports carry none. Where a run gives one it is used, and
 * marked as modelled; elsewhere the balloon is drawn at an assumed float
 * height, reached by a steady climb from the ground over the first hours
 * after launch, and marked as assumed wherever it is shown.
 */
import type { ImportedFlight, ModelPoint } from "../import/flight";
import { flightLegs, unwrapLons } from "../pico/basemap";
import { eastAtlanticLon, type CrossingKey } from "../pico/records";
import { parseUtc } from "../pico/format";
import {
  add, cross, dot, EARTH_KM, len, norm, scale, slerp, sub, unit,
  type FlightPath, type Sample, type Vec3,
} from "./flightpath";

export type Kind = "heard" | "modelled" | "guessed" | "forecast";

export interface Stretch { fromMs: number; toMs: number; kind: Kind }

export interface ImportedPath extends FlightPath {
  /** What a step of the line rests on. */
  kind(i: number): Kind;
  /** Every report's time, for a post under the line at each. */
  reportMs: number[];
  /** The film's time line, stretch by stretch, for the timeline bar. */
  stretches: Stretch[];
  /** The last report: where "heard" ends, and the forecast, if any, starts. */
  lastReportMs: number;
  /** The height drawn where none is known. */
  assumedFloatM: number;
  /** Distance along the line to the last report: what was flown, without
   * the forecast. */
  heardKm: number;
  /** The crossings the line makes up to the last report (the dashboard's
   * three: pico/records.ts), each when it was made. Estimates, always: the
   * line is through grid squares and across modelled and guessed nights. */
  crossings: { key: CrossingKey; ms: number }[];
}

export interface ImportedPathOptions {
  /** Hours of the forecast to show after the last report; none without. */
  forecastH?: number;
  /** The height to draw the balloon at where nothing gives one. Without,
   * the median of the HYSPLIT heights, or 11 km with no runs at all. */
  floatM?: number;
  /** When it was launched, "YYYY-MM-DD HH:MM:SS"; the first report without. */
  launchUtc?: string | null;
  /** Hours from launch to float, climbing steadily from the ground. Default
   * 4; 0 starts the balloon at float. */
  ascentH?: number;
  /** The ground at the launch site, metres. Default 0. */
  groundM?: number;
}

const ms = (utc: string) => parseUtc(utc).getTime();
const KM_PER_NM = 1.852;
const H = 3600_000;

export function buildImportedPath(f: ImportedFlight, o: ImportedPathOptions = {}): ImportedPath {
  const reports = f.reports;
  const repMs = reports.map((r) => ms(r.utc));
  const lastReportMs = repMs.at(-1)!;
  const heights = f.segments.flatMap((s) => s.points.map((p) => p.height_m)).sort((a, b) => a - b);
  const assumedFloatM = o.floatM ?? (heights.length ? heights[Math.floor(heights.length / 2)]! : 11000);

  // ---- the line, as timed points ----
  // Report to report, the map's line; each leg crossed at a steady speed.
  const legs = flightLegs(reports, unwrapLons(reports));
  const backfill = new Map(f.gaps.filter((g) => g.segment !== null)
    .map((g) => [g.fromUtc, f.segments[g.segment!]!]));
  type Timed = { t: number; v: Vec3; h: number | null };
  const line: Timed[] = [{ t: repMs[0]!, v: unit(reports[0]!.lon, reports[0]!.lat), h: null }];
  const modelled: Stretch[] = [];
  for (let i = 0; i < legs.length; i++) {
    const leg = legs[i]!;
    const t0 = repMs[i]!;
    const t1 = repMs[i + 1]!;
    const seg = backfill.get(reports[i]!.utc);
    if (seg) {
      // The run's own times; where it stops short, the rest of the way to
      // the report is a straight leg, and not modelled.
      for (const p of seg.points.slice(1)) {
        const t = ms(p.utc);
        if (t > t0 && t < t1) line.push({ t, v: unit(p.lon, p.lat), h: p.height_m });
      }
      modelled.push({ fromMs: t0, toMs: seg.reachesNext ? t1 : ms(seg.endUtc), kind: "modelled" });
    } else {
      const pts = leg.pts.map(([lon, lat]) => unit(lon!, lat!));
      const cum = [0];
      for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1]! + Math.acos(Math.min(1, dot(pts[k - 1]!, pts[k]!))));
      const total = cum.at(-1)!;
      for (let k = 1; k < pts.length - 1; k++) {
        line.push({ t: t0 + (t1 - t0) * (total > 0 ? cum[k]! / total : k / (pts.length - 1)), v: pts[k]!, h: null });
      }
    }
    line.push({ t: t1, v: unit(reports[i + 1]!.lon, reports[i + 1]!.lat), h: null });
  }
  // The forecast, faded in from wherever the run starts to the last report.
  const forecast = f.segments.find((s) => s.kind === "forecast");
  let endMs = lastReportMs;
  if (forecast && (o.forecastH ?? 0) > 0) {
    const until = lastReportMs + o.forecastH! * H;
    const last = line.at(-1)!.v;
    const first = unit(forecast.points[0]!.lon, forecast.points[0]!.lat);
    const off = sub(last, first);
    const t0 = ms(forecast.points[0]!.utc);
    for (const p of forecast.points as ModelPoint[]) {
      const t = ms(p.utc);
      if (t <= lastReportMs || t > until) continue;
      const k = Math.max(0, 1 - (t - t0) / (6 * H));
      line.push({ t, v: norm(add(unit(p.lon, p.lat), scale(off, k))), h: p.height_m });
      endMs = t;
    }
  }
  const startMs = repMs[0]!;
  const span = endMs - startMs;
  if (!(span > 0)) throw new Error("the flight's reports span no time");

  // ---- what each instant rests on ----
  const stretches: Stretch[] = [];
  for (const w of f.windows) stretches.push({ fromMs: ms(w.startUtc), toMs: ms(w.endUtc), kind: "heard" });
  stretches.push(...modelled);
  for (const g of f.gaps) {
    const from = ms(g.fromUtc);
    const to = ms(g.toUtc);
    const m = modelled.find((s) => s.fromMs === from);
    if (!m) stretches.push({ fromMs: from, toMs: to, kind: "guessed" });
    else if (m.toMs < to) stretches.push({ fromMs: m.toMs, toMs: to, kind: "guessed" });
  }
  if (endMs > lastReportMs) stretches.push({ fromMs: lastReportMs, toMs: endMs, kind: "forecast" });
  stretches.sort((a, b) => a.fromMs - b.fromMs);
  const kindAt = (t: number): Kind => {
    if (t > lastReportMs) return "forecast";
    // A report's own instant is heard, whichever stretch it ends or starts.
    for (const s of stretches) if (s.kind === "heard" && t >= s.fromMs && t <= s.toMs) return "heard";
    for (const s of stretches) if (t >= s.fromMs && t <= s.toMs) return s.kind;
    return "guessed";
  };

  // ---- sampled at a steady step ----
  let li = 0;
  const rawPos = (t: number): Vec3 => {
    while (li < line.length - 2 && t > line[li + 1]!.t) li++;
    while (li > 0 && t < line[li]!.t) li--;
    const a = line[li]!;
    const b = line[li + 1] ?? a;
    const f = b.t > a.t ? Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t))) : 0;
    return slerp(a.v, b.v, f);
  };
  // Height: the run's where there is one; elsewhere the assumed float,
  // climbed to from the ground in a straight line after launch.
  const runs: { ms: number[]; h: number[] }[] = [];
  {
    let cur: { ms: number[]; h: number[] } | null = null;
    for (const p of line) {
      if (p.h === null || !Number.isFinite(p.h)) { cur = null; continue; }
      if (!cur) runs.push(cur = { ms: [], h: [] });
      cur.ms.push(p.t);
      cur.h.push(p.h);
    }
  }
  const launchMs = o.launchUtc ? ms(o.launchUtc) : repMs[0]!;
  const ascentMs = (o.ascentH ?? 4) * H;
  const groundM = o.groundM ?? 0;
  const assumedAt = (t: number) => (ascentMs > 0 && t < launchMs + ascentMs
    ? groundM + (assumedFloatM - groundM) * Math.max(0, t - launchMs) / ascentMs
    : assumedFloatM);
  const altAt = (t: number, kind: Kind): number => {
    if (kind === "modelled" || kind === "forecast") {
      const r = runs.find((x) => t >= x.ms[0]! - 2 * H && t <= x.ms.at(-1)! + 2 * H);
      if (r) return interp(r.ms, r.h, t);
    }
    return assumedAt(t);
  };

  const count = Math.max(600, Math.min(6000, Math.round(span / (4 * 60 * 1000))));
  const step = span / (count - 1);
  const raw: Vec3[] = [];
  const rawAlt: number[] = [];
  const kinds: Kind[] = [];
  for (let i = 0; i < count; i++) {
    const t = startMs + i * step;
    raw.push(rawPos(t));
    const k = kindAt(t);
    kinds.push(k);
    rawAlt.push(altAt(t, k));
  }

  // A square's centre is up to 80 km from the balloon, so the line through
  // them staggers far more than through fixes: an hour of smoothing, and
  // more on a long flight so it is smooth at the speed the reel plays.
  const sigma = Math.max(H, span * 0.004) / step;
  const pos = smooth(raw, mixVec, sigma);
  pos[0] = raw[0]!;
  pos[count - 1] = raw[count - 1]!;
  // Smoothed, but not through the climb, which is to start on the ground.
  const alt = smooth(rawAlt, mixNum, sigma / 2).map((a, i) =>
    (startMs + i * step < launchMs + ascentMs + 0.5 * H ? rawAlt[i]! : a));

  // Distance along the line drawn, and speed from it over an hour.
  const cumKm = [0];
  for (let i = 1; i < count; i++) {
    cumKm.push(cumKm[i - 1]! + Math.acos(Math.min(1, dot(pos[i - 1]!, pos[i]!))) * EARTH_KM);
  }
  const half = Math.max(1, Math.round(0.5 * H / step));
  const rawSpeed = pos.map((_, i) => {
    const a = Math.max(0, i - half);
    const b = Math.min(count - 1, i + half);
    return b > a ? (cumKm[b]! - cumKm[a]!) / ((b - a) * step / H) / KM_PER_NM : 0;
  });
  const speed = smooth(rawSpeed, mixNum, sigma);

  // Heading, as flightpath.ts reads it.
  const reach = Math.max(2, Math.round(sigma * 2));
  const heading: (Vec3 | null)[] = pos.map((p, i) => {
    const t = sub(pos[Math.min(count - 1, i + reach)]!, pos[Math.max(0, i - reach)]!);
    const tangent = sub(t, scale(p, dot(p, t)));
    return len(tangent) * EARTH_KM > 3 ? norm(tangent) : null;
  });
  let last: Vec3 | null = heading.find((h) => h) ?? null;
  const headingAt = pos.map((p, i) => {
    if (heading[i]) last = heading[i]!;
    const h = last ?? norm(cross([0, 0, 1], p));
    return norm(sub(h, scale(p, dot(p, h))));
  });

  const index = (t: number) => Math.min(count - 1, Math.max(0, (t - startMs) / step));
  const lerpAt = (xs: number[], f: number) => {
    const i = Math.min(count - 2, Math.floor(f));
    return xs[i]! + (xs[i + 1]! - xs[i]!) * (f - i);
  };
  const sortedSpeed = [...speed].sort((a, b) => a - b);

  // The crossings, on the line as drawn, up to the last report: longitude
  // unwrapped along it, so the date line is crossed and not jumped.
  const lastI = Math.round(index(lastReportMs));
  const lons: number[] = [];
  const lats: number[] = [];
  for (let i = 0; i <= lastI; i++) {
    const v = pos[i]!;
    let lon = Math.atan2(v[1], v[0]) * 180 / Math.PI;
    if (i > 0) { while (lon - lons[i - 1]! > 180) lon -= 360; while (lon - lons[i - 1]! < -180) lon += 360; }
    lons.push(lon);
    lats.push(Math.asin(Math.max(-1, Math.min(1, v[2]))) * 180 / Math.PI);
  }
  const lon0 = lons[0]!;
  const lines: [CrossingKey, (lon: number, lat: number) => number][] = [
    ["half", (lon) => Math.abs(lon - lon0) - 180],
    ["around", (lon) => Math.abs(lon - lon0) - 360],
  ];
  // As the dashboard has it: an Atlantic crossing only for a flight from
  // west of 50W, finished at the far shore.
  if (lon0 < -50) lines.unshift(["atlantic", (lon, lat) => lon - eastAtlanticLon(lat)]);
  const crossings: ImportedPath["crossings"] = [];
  for (const [key, past] of lines) {
    const i = lons.findIndex((lon, k) => past(lon, lats[k]!) >= 0);
    if (i > 0) crossings.push({ key, ms: startMs + i * step });
  }

  return {
    startMs,
    endMs,
    totalKm: cumKm.at(-1)!,
    cruiseKt: sortedSpeed[Math.floor(count / 2)]!,
    peakAltitudeM: Math.max(...alt),
    count,
    pos: (i) => pos[i]!,
    alt: (i) => alt[i]!,
    index,
    kind: (i) => kinds[Math.min(count - 1, Math.max(0, Math.round(i)))]!,
    reportMs: repMs,
    stretches,
    lastReportMs,
    assumedFloatM,
    heardKm: lerpAt(cumKm, index(lastReportMs)),
    crossings,
    at(t): Sample {
      const fi = index(t);
      const i = Math.min(count - 2, Math.floor(fi));
      const p = norm(add(scale(pos[i]!, 1 - (fi - i)), scale(pos[i + 1]!, fi - i)));
      const h = add(scale(headingAt[i]!, 1 - (fi - i)), scale(headingAt[i + 1]!, fi - i));
      const kind = kindAt(t);
      return {
        pos: p,
        heading: norm(sub(h, scale(p, dot(p, h)))),
        altitudeM: lerpAt(alt, fi),
        speedKt: lerpAt(speed, fi),
        distanceKm: lerpAt(cumKm, fi),
        heard: kind === "heard",
        temperatureC: NaN,
        kind,
        altitudeSource: (kind === "modelled" || kind === "forecast") && runs.some((x) => t >= x.ms[0]! && t <= x.ms.at(-1)!)
          ? "modelled" : "assumed",
      };
    },
  };
}

function interp(xs: number[], ys: number[], x: number): number {
  if (x <= xs[0]!) return ys[0]!;
  if (x >= xs.at(-1)!) return ys.at(-1)!;
  let lo = 0;
  let hi = xs.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (xs[mid]! <= x) lo = mid; else hi = mid;
  }
  const span = xs[hi]! - xs[lo]!;
  return ys[lo]! + (ys[hi]! - ys[lo]!) * (span > 0 ? (x - xs[lo]!) / span : 0);
}

function smooth<T>(src: T[], mix: (items: T[], weights: number[]) => T, s: number): T[] {
  const r = Math.ceil(s * 3);
  const kernel: number[] = [];
  for (let k = -r; k <= r; k++) kernel.push(Math.exp(-(k * k) / (2 * s * s)));
  return src.map((_, i) => {
    const items: T[] = [];
    const weights: number[] = [];
    for (let k = -r; k <= r; k++) {
      const j = i + k;
      if (j < 0 || j >= src.length) continue;
      items.push(src[j]!);
      weights.push(kernel[k + r]!);
    }
    return mix(items, weights);
  });
}
function mixVec(items: Vec3[], w: number[]): Vec3 {
  const r: Vec3 = [0, 0, 0];
  for (let i = 0; i < items.length; i++) {
    r[0] += items[i]![0] * w[i]!; r[1] += items[i]![1] * w[i]!; r[2] += items[i]![2] * w[i]!;
  }
  return norm(r);
}
function mixNum(items: number[], w: number[]): number {
  let s = 0;
  let t = 0;
  for (let i = 0; i < items.length; i++) { s += items[i]! * w[i]!; t += w[i]!; }
  return s / t;
}
