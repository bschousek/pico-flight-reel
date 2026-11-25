/** A link to a flight, given a card of its own.
 *
 * A message or a post shows a pasted link as a card, made from the tags
 * of the page it leads to by something that runs no script. The page is
 * one static file, so every link would show the site's own card. This
 * runs on Vercel before that file is served (Routing Middleware) and,
 * for an address that names a flight, sends the same page with that
 * flight in its title and description (src/reel/card.ts).
 *
 * Any trouble and it steps aside: the page is served as it is, and the
 * link still plays the film. It says why in the logs, since a card that
 * has quietly gone back to the site's own is otherwise found by no one.
 * (On a preview deployment that is every time: the page it asks for is
 * behind Vercel's sign-in there.) Away from Vercel this file does nothing.
 */
// With its ".js": Vercel does not bundle this file. It compiles it and
// what it imports one for one and runs them as Node modules, and Node
// will not guess an ending. Without it, every request to the page fails.
import { flightCard, withCard } from "./src/reel/card.js";

export const config = { matcher: "/" };

export default async function middleware(request: Request): Promise<Response | undefined> {
  const url = new URL(request.url);
  const card = flightCard(url.searchParams);
  if (!card) return undefined;
  try {
    // The page as built, from this same deployment; its own path is not
    // one this runs on.
    const page = await fetch(new URL("/index.html", url), { signal: AbortSignal.timeout(3000) });
    if (!page.ok) return aside(`the page answered ${page.status}`);
    const html = withCard(await page.text(), card, url.origin);
    if (!html) return aside(`what came from ${page.url} has not the tags card.ts rewrites`);
    return new Response(html, {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "public, max-age=0, must-revalidate",
      },
    });
  } catch (err) {
    return aside(String(err));
  }
}

function aside(why: string): undefined {
  console.warn(`card: served the page as it is (${why})`);
  return undefined;
}
