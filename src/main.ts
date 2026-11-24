/** The page's one script: the styles, the analytics, and the studio with
 * the example flight it opens on. */
import { inject } from "@vercel/analytics";
import example from "./data/example.json";
import type { Believed } from "./pico/spoof";
import type { FlightMeta } from "./pico/types";
import { startStudio } from "./reel/studio";
import "./style.css";

// Vercel Web Analytics. Away from Vercel its script is simply not there,
// and nothing is counted.
inject();
startStudio(example as unknown as { meta: FlightMeta; data: Believed; until?: number });
