/** Take the still on the site's link card (public/og.jpg): a frame of
 * the example flight's film, drawn by the film's own renderer in a
 * headless Chrome, as scripts/render.mjs makes a film.
 *
 *   npm run og                 the frame at the second the card uses
 *   npm run og -- 11.5         another second of the film
 *   npm run og -- 11.5 out.jpg somewhere else, to look before choosing
 *
 * A card is wide and the film is upright, so this is not a frame cut
 * from the film. It is the same scene drawn into a frame the card's
 * shape, where the camera puts the balloon in the middle as it does in
 * the film, and without the lettering: that is set for an upright frame,
 * and names the example's flight on a card that every flight's link
 * shows. Needs the system Chrome.
 */
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "vite";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
/** The second of a 20 second film the card shows. */
const AT = 14;
const WIDTH = 1200;
const HEIGHT = 630;
const [at = String(AT), out = "public/og.jpg"] = process.argv.slice(2);
if (!Number.isFinite(Number(at))) {
  console.error("usage: npm run og -- [second of film] [file]");
  process.exit(1);
}

const server = await createServer({ root, logLevel: "warn", server: { port: 4341, host: "127.0.0.1" } });
await server.listen();
const origin = server.resolvedUrls.local[0].replace(/\/$/, "");
const browser = await chromium.launch({
  channel: "chrome", headless: true,
  args: ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=metal"],
});
let failed = false;
try {
  const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT } });
  page.on("pageerror", (e) => console.error(`page error: ${e.message}`));
  // A bare page of this script's own, at the dev server's address so
  // that it can load the film's modules from it.
  await page.route(`${origin}/og-stage`, (route) => route.fulfill({
    contentType: "text/html",
    body: `<!doctype html><style>html, body { margin: 0; background: #03060d; }
      #stage { width: ${WIDTH}px; height: ${HEIGHT}px; }</style><div id="stage"></div>`,
  }));
  await page.goto(`${origin}/og-stage`);
  await page.evaluate(async (second) => {
    const { createReel } = await import("/src/reel/scene.ts");
    const { default: example } = await import("/src/data/example.json");
    const reel = await createReel({
      container: document.getElementById("stage"),
      meta: example.meta,
      track: example.data.track,
      ghosts: example.data.ghosts,
      spoofed: example.data.spoofed,
      units: "imperial",
      seconds: 20,
      // Drawn at twice the card's size and shown at the card's own: the
      // screenshot is of the smooth one.
      pixelRatio: 2,
      lettering: false,
    });
    await reel.lit;
    await reel.seek(second);
  }, Number(at));
  await page.screenshot({ path: resolve(root, out), type: "jpeg", quality: 88 });
  console.log(`wrote ${out}: the film at ${at}s`);
} catch (e) {
  failed = true;
  console.error(e.message);
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
