/** A flight as one file: "pico-flight-reel/flight", version 1.
 *
 * Written by whatever has been following the flight (the prompt that asks
 * for it is docs/reel-input-prompt.md): every report heard and
 * every model run made, copied, not judged. The judging is done here and
 * in flight.ts, the same way every time: which reports start the flight,
 * which run fills which silence, how a run is blended into the reports.
 *
 * The file may say a report is not to be believed (`suspect`: why); such a
 * report never goes on the line.
 */
import type { FlightAbout } from "./flight";
import type { ModelPoint, Trajectory } from "./hysplit";
import { grid4Centre, type Report } from "./traquito";

export const FORMAT = "pico-flight-reel/flight";

export interface ReelInput {
  callsign: string | null;
  about: FlightAbout;
  reports: Report[];
  runs: Trajectory[];
  /** Receivers, as the file has them. Carried, not used yet. */
  spots: unknown[];
  generatedUtc: string | null;
}

/** True for text that is a reel input file. */
export function isReelInput(text: string): boolean {
  return /^\s*\{/.test(text) && text.slice(0, 2000).includes(FORMAT);
}

const utcOf = (v: unknown, what: string): string => {
  const m = typeof v === "string" ? /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(:\d{2})?(\.\d+)?(Z|[+-]00:?00)?$/.exec(v.trim()) : null;
  if (!m) throw new Error(`${what}: "${String(v)}" is not a UTC time`);
  return `${m[1]} ${m[2]}${m[3] ?? ":00"}`;
};
const numOr = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const strOr = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const byUtc = <T extends { utc: string }>(a: T, b: T) => (a.utc < b.utc ? -1 : a.utc > b.utc ? 1 : 0);

export function parseReelInput(text: string, source = "reel input"): ReelInput {
  let j: Record<string, unknown>;
  try {
    j = JSON.parse(text.replace(/^﻿/, "")) as Record<string, unknown>;
  } catch (err) {
    throw new Error(`${source} is not JSON: ${(err as Error).message}`);
  }
  if (j.format !== FORMAT) throw new Error(`${source}: format is not "${FORMAT}"`);
  if (j.version !== 1) throw new Error(`${source}: version ${String(j.version)}; this reads version 1`);
  const f = (j.flight ?? {}) as Record<string, unknown>;
  const callsign = strOr(f.callsign)?.toUpperCase() ?? null;

  const reports: Report[] = [];
  for (const [i, raw] of ((j.reports ?? []) as Record<string, unknown>[]).entries()) {
    const what = `${source}: reports[${i}]`;
    const grid = strOr(raw.grid)?.toUpperCase() ?? "";
    const centre = grid4Centre(grid);
    const lat = numOr(raw.lat) ?? centre?.lat;
    const lon = numOr(raw.lon) ?? centre?.lon;
    if (lat == null || lon == null) throw new Error(`${what}: no position`);
    reports.push({
      utc: utcOf(raw.utc, what),
      lat, lon,
      grid4: grid.slice(0, 4),
      band: strOr(raw.band)?.toLowerCase() ?? null,
      rx_count: numOr(raw.rx_count) ?? 0,
      power_dbm: numOr(raw.power_dbm),
      pre_launch: raw.pre_launch === true,
      suspect: strOr(raw.suspect) ?? (raw.suspect === true ? "marked suspect" : null),
    });
  }
  reports.sort(byUtc);

  const runs: Trajectory[] = [];
  for (const [i, raw] of ((j.model_runs ?? []) as Record<string, unknown>[]).entries()) {
    const id = strOr(raw.id) ?? `model_runs[${i}]`;
    const what = `${source}: run ${id}`;
    const points: ModelPoint[] = ((raw.points ?? []) as Record<string, unknown>[]).map((p, k) => {
      const lat = numOr(p.lat);
      const lon = numOr(p.lon);
      if (lat == null || lon == null) throw new Error(`${what}: point ${k} has no position`);
      return {
        utc: utcOf(p.utc, `${what}, point ${k}`), lat, lon,
        height_m: numOr(p.height_m) ?? NaN,
        pressure_hpa: numOr(p.pressure_hpa),
      };
    }).sort(byUtc);
    if (points.length < 2) continue;
    const start = (raw.start ?? {}) as Record<string, unknown>;
    const purpose = raw.purpose === "backfill" || raw.purpose === "forecast" || raw.purpose === "other"
      ? raw.purpose : undefined;
    const ref = raw.height_reference === "AGL" || raw.height_reference === "MSL" ? raw.height_reference : null;
    runs.push({
      source: id, index: 1, direction: "FORWARD",
      motion: strOr(raw.vertical_motion) ?? "",
      points,
      purpose,
      fromReportUtc: start.from_report_utc ? utcOf(start.from_report_utc, `${what}, from_report_utc`) : null,
      issuedUtc: raw.issued_utc ? utcOf(raw.issued_utc, `${what}, issued_utc`) : null,
      note: strOr(raw.note),
      model: strOr(raw.model) ?? undefined,
      heightReference: ref,
    });
  }

  return {
    callsign,
    about: {
      name: strOr(f.name),
      tracker: strOr(f.tracker),
      launchUtc: f.launch_utc ? utcOf(f.launch_utc, `${source}: launch_utc`) : null,
      launchPlace: strOr(f.launch_place),
      launchLat: numOr(f.launch_lat),
      launchLon: numOr(f.launch_lon),
      floatM: numOr(f.float_m),
      notes: Array.isArray(j.notes) ? j.notes.filter((n): n is string => typeof n === "string") : [],
    },
    reports,
    runs,
    spots: Array.isArray(j.spots) ? j.spots : [],
    generatedUtc: j.generated_utc ? utcOf(j.generated_utc, `${source}: generated_utc`) : null,
  };
}
