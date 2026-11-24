/** What a link to a flight says of itself: in a browser's tab, and in the
 * card a message or a post makes of a pasted link.
 *
 * The card is read from the page's tags by something that runs no
 * script, so on the site the tags are written into the page before it is
 * sent (middleware.ts). Both that and the page itself (studio.ts) take
 * their words from here.
 */

export interface FlightCard {
  /** The flight as it is headed on the film: "KR4OGH PT02". */
  id: string;
  title: string;
  description: string;
  /** The address's own part of the link, with only what names the film. */
  query: string;
}

/** The parts of an address that name a film: the flight, and the length
 * and units it was made at. */
const NAMES = ["cs", "ch", "from", "to", "name", "s", "u"];
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The card for an address that names a flight; null for one that does
 * not, which is the page as it is. */
export function flightCard(params: URLSearchParams): FlightCard | null {
  const cs = (params.get("cs") ?? "").trim().toUpperCase();
  const from = params.get("from") ?? "";
  if (!/^[A-Z0-9/]{3,10}$/.test(cs) || !/^\d{1,3}$/.test(params.get("ch") ?? "") || !DAY.test(from)) {
    return null;
  }
  const name = (params.get("name") ?? "").trim().slice(0, 12);
  const id = name ? `${cs} ${name}` : cs;
  const day = new Date(`${from}T00:00:00Z`);
  const launched = Number.isNaN(day.getTime()) ? "" : ` Launched ${day.toLocaleDateString("en-US", {
    month: "short", day: "numeric", year: "numeric", timeZone: "UTC",
  })}.`;
  const query = new URLSearchParams();
  for (const key of NAMES) {
    const value = params.get(key);
    if (value) query.set(key, key === "cs" ? cs : value.slice(0, 12));
  }
  return {
    id,
    title: `${id}: a pico balloon’s flight, as a film`,
    description: `Watch ${id} fly, from just behind the balloon: the real ground, `
      + `the real daylight, at the speed it flew.${launched}`,
    query: query.toString(),
  };
}

const escaped = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The page with a flight's card in its tags, for a link to `origin`.
 * Null if the page is not the one this knows, so that a changed page is
 * sent as it is and not half rewritten. */
export function withCard(html: string, card: FlightCard, origin: string): string | null {
  let found = 0;
  const set = (tag: RegExp, value: string) => {
    html = html.replace(tag, (_, before: string, after: string) => {
      found++;
      return before + escaped(value) + after;
    });
  };
  set(/(<title>)[^<]*(<\/title>)/, card.title);
  set(/(<meta name="description" content=")[^"]*(")/, card.description);
  set(/(<meta property="og:title" content=")[^"]*(")/, card.title);
  set(/(<meta property="og:description" content=")[^"]*(")/, card.description);
  set(/(<meta property="og:url" content=")[^"]*(")/, `${origin}/?${card.query}`);
  return found === 5 ? html : null;
}
