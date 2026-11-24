/** Which way the camera faces through a film.
 *
 * The camera rides behind the balloon, so it faces the way the balloon is
 * going, and a balloon does not always go one way. It meets a change in
 * the wind and doubles back; it sits in slack air and wanders. Followed
 * faithfully, a reversal is the whole world swinging through half a turn
 * in a few frames, which is not something a camera does and not something
 * an eye can follow.
 *
 * So the camera's bearing is worked out for the whole film before any of
 * it is shown, and held to a turn rate a camera operator would use. It
 * starts into a turn before the balloon does and finishes after, by the
 * same amount: the limit is applied running forwards and running
 * backwards and the two are averaged, so the camera neither trails the
 * balloon nor leads it. Through a turn the balloon is still in the middle
 * of the frame, since the camera looks at it wherever it stands; only the
 * trail leaves the side of the frame it was on, and comes back.
 */
import { cross, dot, norm, type Vec3 } from "./flightpath";

/** The fastest the camera turns, in degrees a second of film: half a turn
 * in four seconds. */
export const MAX_TURN_DEG_S = 45;

/** Compass bearing, in radians, of a direction along the ground at a
 * place. */
export function bearingOf(pos: Vec3, heading: Vec3): number {
  const east = norm(cross([0, 0, 1], pos));
  const north = cross(pos, east);
  return Math.atan2(dot(heading, east), dot(heading, north));
}

/** The direction along the ground at a place for a compass bearing. */
export function alongBearing(pos: Vec3, bearing: number): Vec3 {
  const east = norm(cross([0, 0, 1], pos));
  const north = cross(pos, east);
  return [
    north[0] * Math.cos(bearing) + east[0] * Math.sin(bearing),
    north[1] * Math.cos(bearing) + east[1] * Math.sin(bearing),
    north[2] * Math.cos(bearing) + east[2] * Math.sin(bearing),
  ];
}

function blurred(values: number[], sigma: number): number[] {
  const reach = Math.ceil(sigma * 3);
  return values.map((_, i) => {
    let sum = 0;
    let weight = 0;
    for (let k = -reach; k <= reach; k++) {
      // Past either end the film holds its first or last bearing.
      const v = values[Math.min(values.length - 1, Math.max(0, i + k))]!;
      const w = Math.exp(-(k * k) / (2 * sigma * sigma));
      sum += v * w;
      weight += w;
    }
    return sum / weight;
  });
}

/** `values` with no step between neighbours larger than `step`: each held
 * back to within reach of the one before it, front to back and then back
 * to front, or the other way about. */
function limited(values: number[], step: number, forwardFirst: boolean): number[] {
  const out = [...values];
  const clamp = (i: number, to: number) => {
    out[i] = Math.min(out[to]! + step, Math.max(out[to]! - step, out[i]!));
  };
  const forward = () => { for (let i = 1; i < out.length; i++) clamp(i, i - 1); };
  const backward = () => { for (let i = out.length - 2; i >= 0; i--) clamp(i, i + 1); };
  if (forwardFirst) { forward(); backward(); } else { backward(); forward(); }
  return out;
}

/** The camera's bearing at each of a film's frames, `hz` of them a second,
 * from the balloon's own bearing at each: in radians, and unwrapped, so
 * that one frame's is never more than a step from the next and a turn
 * past north does not jump. */
export function cameraBearings(balloon: number[], hz: number): number[] {
  // Unwrapped first: the short way round from each bearing to the next.
  const unwrapped: number[] = [];
  for (const b of balloon) {
    const before = unwrapped.at(-1);
    unwrapped.push(before === undefined ? b
      : before + Math.atan2(Math.sin(b - before), Math.cos(b - before)));
  }
  // The corners off, so a turn is a sweep and not a snap; then no faster
  // than the limit; then the corners the limit itself leaves.
  const eased = blurred(unwrapped, 0.5 * hz);
  const step = MAX_TURN_DEG_S * Math.PI / 180 / hz;
  const ahead = limited(eased, step, true);
  const behind = limited(eased, step, false);
  return blurred(ahead.map((v, i) => (v + behind[i]!) / 2), 0.3 * hz);
}
