import { defineConfig } from "vite";

/** Where the site is served, for the two tags in index.html that cannot
 * be relative: a share card's image and address. Vercel names the
 * production host for every build; SITE_URL says it anywhere else. With
 * neither, as on a laptop, the tags are left empty. */
const site = process.env.SITE_URL
  ?? (process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "");

export default defineConfig({
  // Found on first use otherwise, which reloads the page under the film.
  optimizeDeps: { include: ["maplibre-gl", "mp4-muxer"] },
  plugins: [{
    name: "site-url",
    transformIndexHtml: (html) => html.replaceAll("__SITE_URL__", site),
  }],
});
