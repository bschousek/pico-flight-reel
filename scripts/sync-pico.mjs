// Bring src/pico/ up to date with the dashboard it comes from.
//
// The reel reads a flight with the same queries and the same decoder as
// the KR4OGH pico balloon dashboard (github.com/ryanmio/kr4ogh-pico), which
// is where that code is written, tested against its Python twin, and
// fixed. Rather than a second copy to drift from it, src/pico/ is those
// files exactly, as of one commit, and this fetches them:
//
//   npm run sync:pico              the commit src/pico/SOURCE.json names
//   npm run sync:pico -- <commit>  a newer one, which it then names
//
// Nothing under src/pico/ is edited here. A change it needs is made in the
// dashboard and synced.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const dir = join(here, "../src/pico");
const sourceFile = join(dir, "SOURCE.json");
const source = JSON.parse(readFileSync(sourceFile, "utf8"));
const commit = process.argv[2] ?? source.commit;

for (const file of source.files) {
  const url = `https://raw.githubusercontent.com/${source.repo}/${commit}/src/lib/${file}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${file}: ${res.status} from ${url}`);
  const out = join(dir, file);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, await res.text());
  console.log(`  ${file}`);
}
writeFileSync(sourceFile, JSON.stringify({ ...source, commit }, null, 2) + "\n");
console.log(`src/pico/ is ${source.repo} at ${commit}`);
