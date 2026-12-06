/** The words and numbers on a reel, painted on its canvas.
 *
 * They were HTML laid over the picture, which a browser lays out better
 * than this does. But a film is made of pixels, and a page that is to hand
 * its visitor a video file has to be able to put every frame, lettering
 * and all, into one canvas (export.ts). So the lettering is drawn: each
 * piece at a fixed place in a frame a hundred units wide, with the letter
 * spacing and the fixed-width figures done by hand, since a canvas offers
 * neither everywhere.
 *
 * The frame is 9:16 and laid out for where a phone puts its own controls
 * over a video: nothing in the top eighth, nothing that matters in the
 * bottom sixth.
 */

const MONO = 'ui-monospace, "SF Mono", "Cascadia Mono", Menlo, Consolas, monospace';
const SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
const INK = "#e8eefb";
const DIM = "#9fb0d6";
const ACCENT = "#7dd3fc";
const LIVE = "#34d399";
const GOLD = "#fbbf24";
const NIGHT = "3, 6, 13";
/** The longest thing the status beside the callsign ever says (scene.ts). */
const WIDEST_STATUS = "LAST HEARD NOV 30";

export interface HudStat { label: string; value: string; unit: string; quiet: boolean }

/** What a stretch of a flight from files rests on (importpath.ts). */
export type TimelineKind = "heard" | "modelled" | "guessed" | "forecast";

/** The colour each kind is drawn in, on the bar and in its legend. */
export const KIND_COLOUR: Record<TimelineKind, string> = {
  heard: "#bae6fd",
  modelled: "#6b9bc0",
  guessed: "#46536f",
  forecast: GOLD,
};

export interface HudState {
  callsign: string;
  /** The flight's own name beside the callsign, if it has one. */
  flight: string;
  sub: string;
  status: string;
  /** False greys the status and its lamp: not heard, or over. */
  heard: boolean;
  stats: HudStat[];
  /** What the balloon is over, beside the drop line. */
  over: { name: string; detail: string | null; side: "left" | "right"; show: number } | null;
  /** The closing card. */
  end: {
    show: number; figure: string; unit: string;
    lines: { text: string; tone: "plain" | "gold" | "accent" }[];
    cta: string;
  };
  credit: string;
  /** A thin bar under the numbers: the whole film's time, stretch by
   * stretch, as fractions of it, and where it is now. For a flight from
   * files only. */
  timeline: { parts: { from: number; to: number; kind: TimelineKind }[]; at: number; show: number } | null;
}

type Ctx = CanvasRenderingContext2D;

/** The width of text set with extra space after each letter. */
function spacedWidth(ctx: Ctx, text: string, spacing: number): number {
  let w = 0;
  for (const ch of text) w += ctx.measureText(ch).width + spacing;
  return w - (text ? spacing : 0);
}

/** Text with letter spacing, from `x` rightwards, or leftwards from it,
 * or about it. */
function spaced(
  ctx: Ctx, text: string, x: number, y: number, spacing: number,
  align: "left" | "right" | "center" = "left",
): number {
  const width = spacedWidth(ctx, text, spacing);
  let at = align === "left" ? x : align === "right" ? x - width : x - width / 2;
  ctx.textAlign = "left";
  for (const ch of text) {
    ctx.fillText(ch, at, y);
    at += ctx.measureText(ch).width + spacing;
  }
  return width;
}

/** A number whose digits each take the same room, so that it does not
 * shiver as it counts. */
function figureWidth(ctx: Ctx, text: string): number {
  const digit = ctx.measureText("0").width;
  let w = 0;
  for (const ch of text) w += ch >= "0" && ch <= "9" ? digit : ctx.measureText(ch).width;
  return w;
}
function figure(ctx: Ctx, text: string, x: number, y: number): number {
  const digit = ctx.measureText("0").width;
  let at = x;
  ctx.textAlign = "center";
  for (const ch of text) {
    const w = ch >= "0" && ch <= "9" ? digit : ctx.measureText(ch).width;
    ctx.fillText(ch, at + w / 2, y);
    at += w;
  }
  ctx.textAlign = "left";
  return at - x;
}

/** A name on one line if it fits `max`, else on the two most even. */
function wrapped(ctx: Ctx, text: string, max: number): string[] {
  if (ctx.measureText(text).width <= max) return [text];
  const words = text.split(" ");
  let best: string[] = [text];
  let widest = Infinity;
  for (let i = 1; i < words.length; i++) {
    const pair = [words.slice(0, i).join(" "), words.slice(i).join(" ")];
    const w = Math.max(...pair.map((l) => ctx.measureText(l).width));
    if (w < widest) { widest = w; best = pair; }
  }
  return best;
}

/** Paint the lettering for one frame. `ctx` is scaled so that the frame is
 * `W` by `H`; `dpr` is that scale, which a canvas shadow needs telling. */
export function paintHud(ctx: Ctx, W: number, H: number, dpr: number, s: HudState): void {
  const u = W / 100;
  ctx.save();
  ctx.textBaseline = "alphabetic";

  // A little dark behind the heading, for the frames where the planet
  // comes up behind it.
  const shade = ctx.createLinearGradient(0, 0, 0, 0.31 * H);
  shade.addColorStop(0, `rgba(${NIGHT}, 0.3)`);
  shade.addColorStop(0.7, `rgba(${NIGHT}, 0.22)`);
  shade.addColorStop(1, `rgba(${NIGHT}, 0)`);
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, W, 0.31 * H);

  // ---- the heading ----
  const left = 6.5 * u;
  const right = W - 6.5 * u;
  // The callsign and the flight's name share their line with the status,
  // so a long name is set smaller, to stop short of it. Room is kept for
  // the longest status there is, whichever is showing: the name is one
  // size from the first frame to the last.
  ctx.font = `600 ${2.35 * u}px ${MONO}`;
  const room = right - left - spacedWidth(ctx, WIDEST_STATUS, 0.282 * u) - 5.3 * u;
  ctx.font = `700 ${5.6 * u}px ${MONO}`;
  const title = s.flight ? `${s.callsign} · ${s.flight}` : s.callsign;
  const k = Math.min(1, room / spacedWidth(ctx, title, 0.448 * u));
  ctx.font = `700 ${5.6 * u * k}px ${MONO}`;
  ctx.fillStyle = INK;
  const callWidth = spaced(ctx, s.callsign, left, 28.7 * u, 0.448 * u * k);
  if (s.flight) {
    ctx.fillStyle = ACCENT;
    spaced(ctx, ` · ${s.flight}`, left + callWidth + 0.448 * u * k, 28.7 * u, 0.448 * u * k);
  }
  ctx.font = `600 ${2.35 * u}px ${MONO}`;
  ctx.fillStyle = "#b9c6e6";
  const statusWidth = spaced(ctx, s.status, right, 28.7 * u, 0.282 * u, "right");
  ctx.save();
  ctx.beginPath();
  ctx.arc(right - statusWidth - 2.0 * u, 27.9 * u, 0.73 * u, 0, Math.PI * 2);
  ctx.fillStyle = s.heard ? LIVE : "#8d9ac0";
  if (s.heard) { ctx.shadowColor = LIVE; ctx.shadowBlur = 1.6 * u * dpr; }
  ctx.fill();
  ctx.restore();

  ctx.font = `400 ${2.3 * u}px ${MONO}`;
  ctx.fillStyle = DIM;
  spaced(ctx, s.sub.toUpperCase(), left, 33.3 * u, 0.368 * u);
  ctx.fillStyle = "rgba(159, 176, 214, 0.32)";
  ctx.fillRect(left, 36.6 * u, right - left, 0.12 * u);

  // ---- the numbers ----
  const columns = [6.5, 23.8, 49.38, 70.6];
  s.stats.forEach((stat, i) => {
    const x = columns[i]! * u;
    ctx.font = `400 ${1.95 * u}px ${MONO}`;
    ctx.fillStyle = DIM;
    spaced(ctx, stat.label, x, 40.1 * u, 0.312 * u);
    ctx.font = `650 ${5.2 * u}px ${SANS}`;
    ctx.fillStyle = stat.quiet ? "#7f8cb0" : INK;
    const w = figure(ctx, stat.value, x, 45.8 * u);
    ctx.font = `500 ${2.39 * u}px ${SANS}`;
    ctx.fillStyle = DIM;
    ctx.fillText(stat.unit, x + w + 0.67 * u, 45.8 * u);
  });

  // ---- what the film rests on, and when ----
  if (s.timeline && s.timeline.show > 0.004) {
    const tl = s.timeline;
    const y = 48.7 * u;
    const h = 0.55 * u;
    const span = right - left;
    ctx.save();
    ctx.globalAlpha = tl.show;
    ctx.fillStyle = "rgba(159, 176, 214, 0.18)";
    ctx.fillRect(left, y, span, h);
    for (const p of tl.parts) {
      ctx.fillStyle = KIND_COLOUR[p.kind];
      ctx.fillRect(left + p.from * span, y, Math.max(0.15 * u, (p.to - p.from) * span), h);
    }
    // Now: a bright tick through the bar.
    const x = left + Math.min(1, Math.max(0, tl.at)) * span;
    ctx.fillStyle = "#ffffff";
    ctx.shadowColor = "rgba(255, 255, 255, 0.9)";
    ctx.shadowBlur = 0.8 * u * dpr;
    ctx.fillRect(x - 0.18 * u, y - 0.75 * u, 0.36 * u, h + 1.5 * u);
    ctx.shadowBlur = 0;
    // Its legend: only the kinds the film has.
    ctx.font = `400 ${1.5 * u}px ${MONO}`;
    const words: [TimelineKind, string][] = [
      ["heard", "HEARD"], ["modelled", "HYSPLIT"], ["guessed", "GUESSED"], ["forecast", "FORECAST"],
    ];
    let at = left;
    for (const [kind, word] of words) {
      if (!tl.parts.some((p) => p.kind === kind)) continue;
      ctx.fillStyle = KIND_COLOUR[kind];
      ctx.fillRect(at, y + h + 1.15 * u, 1.3 * u, 0.5 * u);
      ctx.fillStyle = DIM;
      at += 1.9 * u + spaced(ctx, word, at + 1.9 * u, y + h + 1.95 * u, 0.2 * u) + 2.6 * u;
    }
    ctx.restore();
  }

  // ---- what it is over ----
  if (s.over && s.over.show > 0.004) {
    const o = s.over;
    const dir = o.side === "left" ? -1 : 1;
    const edge = (o.side === "left" ? 44.5 : 55.5) * u;
    const text = edge + dir * 1.72 * u;
    const align = o.side === "left" ? "right" : "left";
    const top = 0.672 * H + (1 - o.show) * 0.8 * u;
    ctx.save();
    ctx.globalAlpha = o.show;
    ctx.shadowColor = `rgba(${NIGHT}, 0.95)`;
    ctx.shadowBlur = 0.5 * u * dpr;
    ctx.font = `400 ${1.9 * u}px ${MONO}`;
    ctx.fillStyle = ACCENT;
    spaced(ctx, "OVER", text, top + 2.1 * u, 0.38 * u, align);
    ctx.font = `650 ${4.3 * u}px ${SANS}`;
    ctx.fillStyle = INK;
    ctx.textAlign = align;
    let y = top + 2.6 * u;
    for (const line of wrapped(ctx, o.name, 34 * u)) {
      y += 4.64 * u;
      // Twice: a canvas shadow is one soft pass, and the name has to hold
      // against a desert at noon.
      ctx.fillText(line, text, y - 1.0 * u);
      ctx.fillText(line, text, y - 1.0 * u);
    }
    if (o.detail) {
      ctx.font = `400 ${2.1 * u}px ${MONO}`;
      ctx.fillStyle = "#cfd9f2";
      y += 2.75 * u;
      spaced(ctx, o.detail.toUpperCase(), text, y - 0.55 * u, 0.252 * u, align);
    }
    ctx.shadowBlur = 0;
    ctx.fillStyle = ACCENT;
    ctx.fillRect(edge - 0.11 * u, top, 0.22 * u, y - top + 0.6 * u);
    ctx.restore();
  }

  // ---- the closing card ----
  if (s.end.show > 0.004) {
    const e = s.end;
    const mid = W / 2;
    let y = 125 * u + (1 - e.show) * 1.5 * u + 9.1 * u;
    ctx.save();
    ctx.globalAlpha = e.show;
    ctx.shadowColor = `rgba(${NIGHT}, 0.85)`;
    ctx.shadowBlur = 1.6 * u * dpr;
    ctx.font = `700 ${10.6 * u}px ${SANS}`;
    const wide = figureWidth(ctx, e.figure);
    ctx.font = `600 ${4.45 * u}px ${SANS}`;
    const unitWide = ctx.measureText(e.unit).width;
    const from = mid - (wide + 1.34 * u + unitWide) / 2;
    ctx.font = `700 ${10.6 * u}px ${SANS}`;
    ctx.fillStyle = INK;
    figure(ctx, e.figure, from, y);
    ctx.font = `600 ${4.45 * u}px ${SANS}`;
    ctx.fillStyle = ACCENT;
    ctx.fillText(e.unit, from + wide + 1.34 * u, y);
    ctx.font = `400 ${2.7 * u}px ${MONO}`;
    y += 1.5 * u + 2.43 * u + 2.6 * u;
    for (const line of e.lines) {
      if (!line.text) continue;
      ctx.fillStyle = line.tone === "gold" ? GOLD : line.tone === "accent" ? ACCENT : "#cfd9f2";
      spaced(ctx, line.text.toUpperCase(), mid, y, 0.378 * u, "center");
      y += 4.6 * u;
    }
    if (e.cta) {
      ctx.font = `400 ${2.5 * u}px ${MONO}`;
      ctx.fillStyle = ACCENT;
      spaced(ctx, e.cta, mid, y + 1.2 * u, 0.2 * u, "center");
    }
    ctx.restore();
  }

  // ---- whose pictures these are ----
  ctx.font = `400 ${1.45 * u}px ${SANS}`;
  ctx.fillStyle = "rgba(207, 217, 242, 0.5)";
  spaced(ctx, s.credit, W / 2, H - 2.0 * u, 0.058 * u, "center");
  ctx.restore();
}
