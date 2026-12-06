/** Check every band's channels against Traquito's own arithmetic.
 *
 * src/reel/bands.ts makes another band's channel from the 20 m table by a
 * shift. A wrong shift would not fail loudly: it would look in the wrong
 * minute and find nothing, or another operator's flight. So this builds
 * the whole channel map the way traquito.github.io/js/WSPR.js does
 * (GetChannelDetails, GetMinuteListForBand), from nothing shared with
 * bands.ts, and holds all 600 channels of each band to it. Part of
 * `npm run build`; it asks no network anything.
 */
import { BANDS, channelFor, type Band } from "../src/reel/bands";

// Traquito's list of bands, in its order: a band's place in it sets how
// far its start minutes are turned round.
const DIAL: [string, number][] = [
  ["2190m", 136000], ["630m", 474200], ["160m", 1836600], ["80m", 3568600],
  ["60m", 5287200], ["40m", 7038600], ["30m", 10138700], ["20m", 14095600],
  ["17m", 18104600], ["15m", 21094600], ["12m", 24924600], ["10m", 28124600],
  ["6m", 50293000], ["4m", 70091000], ["2m", 144489000], ["70cm", 432300000],
  ["23cm", 1296500000],
];

function traquito(band: string): Map<number, { id13: string; minute: number; hz: number }> {
  const idx = DIAL.findIndex(([name]) => name === band);
  if (idx < 0) throw new Error(`no such band: ${band}`);
  const minutes = [8, 0, 2, 4, 6];
  for (let turn = [4, 2, 0, 3, 1][idx % 5]!; turn > 0; turn--) minutes.unshift(minutes.pop()!);
  const low = DIAL[idx]![1] + 1500 - 100;
  const map = new Map<number, { id13: string; minute: number; hz: number }>();
  let row = 0;
  for (const lane of [1, 2, 4, 5]) {
    for (const minute of minutes) {
      for (const [id1, offset] of [["0", 0], ["1", 200], ["Q", 400]] as const) {
        for (let col = 0; col < 10; col++) {
          map.set(offset + col * 20 + row, { id13: `${id1}${col}`, minute, hz: low + (lane - 1) * 40 + 20 });
        }
      }
      row++;
    }
  }
  return map;
}

let failed = 0;
for (const band of Object.keys(BANDS) as Band[]) {
  const want = traquito(band);
  if (want.size !== 600) throw new Error(`${band}: ${want.size} channels, not 600`);
  for (const [n, w] of want) {
    const got = channelFor(band, n);
    const same = got.id13 === w.id13 && got.startMinute === w.minute && got.frequencyHz === w.hz
      && got.telemetryMinute === (w.minute + 2) % 10;
    if (!same && failed++ < 5) {
      console.error(`channel-check: ${band} channel ${n} is ${got.id13}/${got.startMinute}/${got.frequencyHz}, `
        + `Traquito's is ${w.id13}/${w.minute}/${w.hz}`);
    }
  }
}
if (failed) {
  console.error(`channel-check: ${failed} channels differ`);
  process.exit(1);
}
console.log(`channel-check: ok. ${Object.keys(BANDS).join(", ")}, 600 channels each`);
