/** How a film leaves its flight: what its closing frames may say about
 * the balloon now.
 *
 * A film ends on the flight's last report, and the page cannot know what
 * happened after it. So the closing words are chosen by what was looked
 * for and what was found, and claim no more than that:
 *
 * - "flying": heard within the last day. "Still flying", "now over".
 * - "silent": looked for, for a day or more past its last report, and not
 *   heard. "Last heard", with the day and the place. Not "ended": a
 *   balloon out of every receiver's earshot is silent too, and some come
 *   back.
 * - "cut": the film stops while the balloon was still being heard, and
 *   that is not now: a flight longer than is read, a fetch that failed
 *   part way, a tracker link with an end date, an example saved some days
 *   ago. "In its first 12 days", and nothing about where it is.
 */
import { parseUtc } from "../pico/format";

export type Ending = "flying" | "silent" | "cut";

/** How long after its last report a balloon is still said to be flying.
 * A day covers a night asleep; a second day unheard is news. */
export const QUIET_MS = 24 * 60 * 60 * 1000;

interface Heard { track: { utc: string }[]; ghosts: { utc: string }[] }

/** When the flight was last heard: its last fix, or a later report that
 * only placed it roughly. */
export function lastHeardMs(flight: Heard): number {
  return Math.max(...[flight.track.at(-1)?.utc, flight.ghosts.at(-1)?.utc]
    .map((utc) => (utc ? parseUtc(utc).getTime() : -Infinity)));
}

/** The ending for a flight that was read as far as `until`; `short` if
 * the reading stopped before it meant to. */
export function endingOf(flight: Heard, until: number, short: boolean, now = Date.now()): Ending {
  const heard = lastHeardMs(flight);
  if (short) return "cut";
  if (until - heard >= QUIET_MS) return "silent";
  return now - heard < QUIET_MS ? "flying" : "cut";
}
