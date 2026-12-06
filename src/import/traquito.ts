/** A flight's reports from a Traquito export (CSV).
 *
 * Traquito's "download as CSV" writes UTF-8 with a byte-order mark, every
 * field quoted, newest row first, and numbers with thousands separators
 * ("5,166"). A tracker that sends no U4B telemetry is all Regular
 * messages: the callsign, a 4-character square and the power, and nothing
 * of height, speed or battery. That is all a report here is.
 */

export interface Report {
  /** "YYYY-MM-DD HH:MM:SS", UTC: the form the rest of the reel uses. */
  utc: string;
  /** The centre of the square. */
  lat: number;
  lon: number;
  grid4: string;
  /** "20m", "30m", ... from the file's name, or null if it does not say. */
  band: string | null;
  rx_count: number;
  /** As sent. Not interpreted. */
  power_dbm: number | null;
  /** From a reel input file (reelinput.ts): sent before launch, and why
   * the report is not to be believed, if it is not. */
  pre_launch?: boolean;
  suspect?: string | null;
}

/** Split CSV text into rows of fields, honouring quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const s = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((f) => f !== "")) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f !== "")) rows.push(row);
  return rows;
}

const num = (v: string | undefined): number | null => {
  if (v === undefined) return null;
  const t = v.replace(/,/g, "").trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};

/** The band a Traquito export's file name starts with ("20m_000_W0JH_...") */
export function bandFromName(name: string): string | null {
  return /(?:^|[\\/])(\d{1,3}m)_/i.exec(name)?.[1]?.toLowerCase() ?? null;
}

/** Centre of a 4-character Maidenhead square. */
export function grid4Centre(grid: string): { lat: number; lon: number } | null {
  const g = grid.toUpperCase();
  if (!/^[A-R]{2}\d{2}/.test(g)) return null;
  const lon = (g.charCodeAt(0) - 65) * 20 - 180 + Number(g[2]) * 2 + 1;
  const lat = (g.charCodeAt(1) - 65) * 10 - 90 + Number(g[3]) + 0.5;
  return { lat, lon };
}

/** The callsign the export's rows carry (RegCall), or null. */
export function callsignOf(text: string): string | null {
  const [head, row] = parseCsv(text.slice(0, 2000));
  const i = head?.map((h) => h.trim()).indexOf("RegCall") ?? -1;
  const call = i >= 0 ? row?.[i]?.trim().toUpperCase() : "";
  return call && /^[A-Z0-9/]{3,12}$/.test(call) ? call : null;
}

/** The reports in one export, oldest first. `name` is the file's name,
 * for its band. Rows with no time or no square are skipped. */
export function parseTraquito(text: string, name = ""): Report[] {
  const rows = parseCsv(text);
  const head = rows.shift()?.map((h) => h.trim()) ?? [];
  const col = (n: string) => head.indexOf(n);
  const iUtc = col("DateTimeUtc");
  const iGrid = col("RegGrid");
  if (iUtc < 0 || iGrid < 0) {
    throw new Error(`${name || "the CSV"} is not a Traquito export (no DateTimeUtc or RegGrid column)`);
  }
  const iLat = col("Lat");
  const iLng = col("Lng");
  const iRx = col("RxCount");
  const iPow = col("RegPower");
  const band = bandFromName(name);
  const out: Report[] = [];
  for (const r of rows) {
    const when = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(:\d{2})?/.exec(r[iUtc]?.trim() ?? "");
    const grid4 = (r[iGrid] ?? "").trim().toUpperCase().slice(0, 4);
    if (!when || grid4.length !== 4) continue;
    const centre = grid4Centre(grid4);
    const lat = num(r[iLat]) ?? centre?.lat;
    const lon = num(r[iLng]) ?? centre?.lon;
    if (lat == null || lon == null) continue;
    out.push({
      utc: `${when[1]} ${when[2]}${when[3] ?? ":00"}`,
      lat, lon, grid4, band,
      rx_count: num(r[iRx]) ?? 0,
      power_dbm: num(r[iPow]),
    });
  }
  return out.sort((a, b) => (a.utc < b.utc ? -1 : a.utc > b.utc ? 1 : 0));
}
