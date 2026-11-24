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
 * link still plays the film. Away from Vercel this file does nothing.
 */
import { flightCard, withCard } from "./src/reel/card";

export const config = { matcher: "/" };

export default async function middleware(request: Request): Promise<Response | undefined> {
  const url = new URL(request.url);
  const card = flightCard(url.searchParams);
  if (!card) return undefined;
  try {
    // The page as built, from this same deployment; its own path is not
    // one this runs on.
    const page = await fetch(new URL("/index.html", url), { signal: AbortSignal.timeout(3000) });
    if (!page.ok) return undefined;
    const html = withCard(await page.text(), card, url.origin);
    if (!html) return undefined;
    return new Response(html, {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "public, max-age=0, must-revalidate",
      },
    });
  } catch {
    return undefined;
  }
}
