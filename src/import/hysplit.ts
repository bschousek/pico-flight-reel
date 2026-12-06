/** Trajectories from a HYSPLIT trajectory dump ("tdump").
 *
 * The file is: a line with the number of meteorological grids, a line per
 * grid; a line with the number of trajectories, the direction and the
 * vertical motion; a line per trajectory start; a line naming the extra
 * variables (usually PRESSURE); then one row per trajectory per hour:
 *
 *   traj grid yy mm dd hh mi fcst_hr age lat lon height_m [extras...]
 *
 * Years are two digits. Longitudes are -180..180, so a run across the
 * date line jumps; nothing here unwraps them.
 */

export interface ModelPoint {
  utc: string;
  lat: number;
  lon: number;
  /** Above ground level, as HYSPLIT reports it. */
  height_m: number;
  pressure_hpa: number | null;
}

export interface Trajectory {
  /** Which file it came from, and its number within that file. */
  source: string;
  index: number;
  direction: "FORWARD" | "BACKWARD";
  /** "ISOBARIC", "OMEGA", ... as the file says. */
  motion: string;
  /** Oldest first, whichever way it was run. */
  points: ModelPoint[];
  /** From a reel input file (reelinput.ts): what it was made as, the
   * report it was started from, when it was made, and anything noted. */
  purpose?: "backfill" | "forecast" | "other";
  fromReportUtc?: string | null;
  issuedUtc?: string | null;
  note?: string | null;
  model?: string;
  heightReference?: "AGL" | "MSL" | null;
}

const pad = (n: number) => String(n).padStart(2, "0");
const year = (yy: number) => (yy < 100 ? 2000 + yy : yy);

export function parseTdump(text: string, source = ""): Trajectory[] {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let at = 0;
  const words = (i: number) => lines[i]!.split(/\s+/);
  const grids = Number(words(at++)[0]);
  if (!Number.isInteger(grids) || grids < 1) throw new Error(`${source || "the tdump"} is not a HYSPLIT trajectory file`);
  at += grids;
  const [nStr, dir, motion] = words(at++);
  const n = Number(nStr);
  if (!Number.isInteger(n) || n < 1) throw new Error(`${source || "the tdump"}: no trajectory count`);
  at += n; // starting points
  const extras = words(at++);
  const nExtra = Number(extras[0]) || 0;
  const pIdx = extras.slice(1).findIndex((w) => w.toUpperCase() === "PRESSURE");

  const runs: ModelPoint[][] = Array.from({ length: n }, () => []);
  for (; at < lines.length; at++) {
    const w = words(at).map(Number);
    if (w.length < 12 || w.some((x) => !Number.isFinite(x))) continue;
    const [traj, , yy, mm, dd, hh, mi, , , lat, lon, h] = w as number[];
    const run = runs[traj! - 1];
    if (!run) continue;
    run.push({
      utc: `${year(yy!)}-${pad(mm!)}-${pad(dd!)} ${pad(hh!)}:${pad(mi!)}:00`,
      lat: lat!, lon: lon!, height_m: h!,
      pressure_hpa: pIdx >= 0 && pIdx < nExtra ? w[12 + pIdx] ?? null : null,
    });
  }
  const direction = dir?.toUpperCase() === "BACKWARD" ? "BACKWARD" : "FORWARD";
  return runs
    .map((points, i) => ({
      source, index: i + 1, direction, motion: motion ?? "",
      points: points.sort((a, b) => (a.utc < b.utc ? -1 : 1)),
    } as Trajectory))
    .filter((t) => t.points.length >= 2);
}
