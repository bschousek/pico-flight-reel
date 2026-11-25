/** Check that a link to a flight still gets a card of its own.
 *
 * middleware.ts writes a flight's title and description into the page's
 * tags, and steps aside without a word if the tags are not as it expects.
 * So a tidy-up of index.html could quietly turn every card back into the
 * site's own. This runs the middleware against the page as it is, and is
 * part of `npm run build`.
 */
import { readFileSync } from "node:fs";
import middleware from "../middleware";

const page = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const served: string[] = [];
globalThis.fetch = (async (input: RequestInfo | URL) => {
  served.push(String(input));
  return new Response(page, { headers: { "content-type": "text/html" } });
}) as typeof fetch;

const fail = (why: string): never => {
  console.error(`card-check: ${why}`);
  process.exit(1);
};

// Vercel runs the middleware and what it imports as plain Node modules,
// unbundled: an import with no ".js" on it loads here and in the page,
// and takes the whole site down there (it did, once).
for (const file of ["../middleware.ts", "../src/reel/card.ts"]) {
  const source = readFileSync(new URL(file, import.meta.url), "utf8");
  for (const [, path] of source.matchAll(/^\s*(?:import|export)\b[^"']*["'](\.[^"']*)["']/gm)) {
    if (!path!.endsWith(".js")) fail(`${file} imports "${path}": it needs its ".js" to load on Vercel`);
  }
}
const ask = (query: string) => middleware(new Request(`https://reel.example/${query}`));

// The page itself, and an address that names no flight, are left alone.
for (const query of ["", "?notrack=1", "?cs=KR4OGH", "?cs=KR4OGH&ch=178&from=yesterday"]) {
  if (await ask(query)) fail(`"${query}" was rewritten, and names no flight`);
}

// A flight's link carries the flight, and nothing a link could smuggle in.
const sent = await ask("?cs=kr4ogh&ch=178&from=2026-11-11&name=%22%3E%3Cb%3EPT02&s=30&junk=1");
if (!sent) fail("a flight's link was served the page as it is: do index.html's tags still match card.ts?");
const html = await sent!.text();
if (served.at(-1) !== "https://reel.example/index.html") fail(`the page was fetched from ${served.at(-1)}`);
const tag = (pattern: RegExp) => pattern.exec(html)?.[1] ?? fail(`no ${pattern} in the page sent`);
const title = tag(/<title>([^<]*)<\/title>/);
const ogTitle = tag(/property="og:title" content="([^"]*)"/);
const about = tag(/property="og:description" content="([^"]*)"/);
const url = tag(/property="og:url" content="([^"]*)"/);
if (title !== ogTitle || !title.startsWith("KR4OGH ")) fail(`the title is "${title}", the card's "${ogTitle}"`);
if (!about.includes("Launched Nov 11, 2026")) fail(`the description is "${about}"`);
if (html.includes("<b>PT02") || /content="[^"]*"[^ />]/.test(html)) fail("a name got into the page unescaped");
if (!url.startsWith("https://reel.example/?cs=KR4OGH&#38;ch=178") || url.includes("junk")) fail(`the address is "${url}"`);
if (html.length < page.length) fail("the page sent is shorter than the page");

console.log(`card-check: ok. "${title.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))}"`);
