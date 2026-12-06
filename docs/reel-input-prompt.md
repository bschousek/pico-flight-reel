I want one file that holds everything we have on this flight: every report
heard, and every model run (HYSPLIT or otherwise), from launch until now. A
separate program reads it to make a film of the flight. Please write that
file as described below. Use only what we actually have: copy it, and don't
estimate, interpolate, smooth or fill in anything. Leave out anything we
don't have; the program draws modelled stretches differently from heard
ones, and only from what this file says.

## What to write

A single JSON file, UTF-8, named `<CALLSIGN>-reel-input.json`. All times
are ISO 8601 UTC with a `Z` ("2026-11-27T18:34:00Z"). Longitudes are
-180..180 as the sources give them; don't unwrap them across the date line.
Use `null` for something unknown, never 0 or "".

```json
{
  "format": "pico-flight-reel/flight",
  "version": 1,
  "generated_utc": "2026-12-06T10:00:00Z",
  "generated_by": "a few words: what made this file, from what",

  "flight": {
    "callsign": "W0JH",
    "name": "a short name for the flight, at most 12 characters, or null",
    "tracker": "what the tracker sends, e.g. 'Regular WSPR only, no U4B telemetry, alternates 20m/30m'",
    "launch_utc": "the launch time if known, else null",
    "launch_place": "e.g. 'Minneapolis, MN', or null",
    "launch_lat": null,
    "launch_lon": null,
    "float_m": "the expected float height in metres if known, else null"
  },

  "reports": [
    {
      "utc": "2026-11-27T18:34:00Z",
      "grid": "EN34",
      "lat": 44.5,
      "lon": -93.0,
      "band": "20m",
      "rx_count": 26,
      "power_dbm": 3,
      "altitude_m": null,
      "pre_launch": false,
      "suspect": null,
      "source": "the file or service it came from, e.g. 'traquito:20m_000_W0JH_2026-11-24.csv'"
    }
  ],

  "spots": [
    {
      "utc": "2026-11-27T18:34:00Z",
      "rx_call": "K1ABC",
      "rx_grid": "FN42",
      "rx_lat": 42.5,
      "rx_lon": -71.0,
      "snr_db": -18,
      "distance_km": 1800,
      "band": "20m"
    }
  ],

  "model_runs": [
    {
      "id": "a unique id, e.g. the tdump's file name",
      "purpose": "backfill | forecast | other",
      "model": "HYSPLIT",
      "meteo": "e.g. 'GFS 0.25 deg'",
      "issued_utc": "when the run was made, or null",
      "vertical_motion": "e.g. 'isobaric', 'model vertical velocity'",
      "height_reference": "AGL | MSL",
      "start": {
        "utc": "2026-12-06T04:00:00Z",
        "lat": 40.5,
        "lon": 173.0,
        "height_m": 11000,
        "from_report_utc": "the utc of the report it was started from, or null"
      },
      "points": [
        { "utc": "2026-12-06T04:00:00Z", "lat": 40.5, "lon": 173.0, "height_m": 11000.0, "pressure_hpa": 217.6 }
      ],
      "note": "anything worth knowing about this run, or null"
    }
  ],

  "notes": ["anything else the film maker should know, one point per string"]
}
```

## Rules

**Flight**
- `float_m`: the height the balloon is expected to float at, in metres, as
  the flight's owner states it. For this flight (W0JH) it is **11000**:
  the owner's assumption, not a measurement. Write `"float_m": 11000`, and
  add a note saying it is assumed. Nothing else in the file changes because
  of it: don't put it on any report's `altitude_m`, and don't write a
  climb from launch to float anywhere. The program draws the climb itself.
- `launch_utc`: the best launch time we know. If it is only the first
  report's time, or approximate, say so in `notes`.

**Reports**
- Include every report of the flight's callsign that we have, from every
  band and every export, test transmissions before launch included. Mark a
  report sent before launch (a test on the ground, say) `"pre_launch": true`
  rather than leaving it out.
- One entry per transmission. If the same minute appears in two exports,
  write it once with the larger `rx_count`, and name both sources in
  `source`.
- `grid` is the square exactly as sent (4 or 6 characters). `lat`/`lon` are
  its centre, as the export gives them.
- `altitude_m` only if the tracker itself reported a height for that
  transmission (U4B telemetry); otherwise `null`. Never put a model's
  height here.
- `power_dbm` exactly as sent. Don't interpret it.
- `suspect`: `null`, or a short reason if we judged this report not to be
  where the balloon was (a bad decode, a spoofed GPS fix, a square that
  contradicts its neighbours). Keep such a report in the list, with the
  reason, rather than leaving it out; the program keeps it off the line.
  Only mark the ones we actually judged bad, and say why.
- Sort oldest first.

**Spots**
- One entry per receiver that heard a report. Fill this only if we actually
  have per-receiver data (from wspr.live, for example); otherwise leave it
  `[]`. Don't make spots up from `rx_count`.

**Model runs**
- Include every trajectory run we made: every backfill and every forecast,
  older forecasts included. Don't choose between them; the program does.
- `purpose`:
  - `backfill`: started at a report, to cover a silence (a night, a missed
    day) that we have reports on both sides of.
  - `forecast`: started at or after the last report, projecting ahead.
  - `other`: anything else (a test, a back trajectory, a sensitivity run at
    another height). Explain it in `note`.
- `points`: every output point of the run, exactly as the model wrote it,
  oldest first, its starting point included. Write a backward run's points
  in time order, oldest first, too. Don't trim a run to the silence it
  covers, don't blend it into the next report, and don't correct it in any
  way. If one file holds several trajectories, make each its own run (id
  `file#1`, `file#2`, ...).
- `height_m` is the model's height. Say whether it's above ground level or
  sea level in `height_reference` (HYSPLIT's tdump height is AGL unless it
  was set up otherwise).
- `pressure_hpa` if the run output it, else `null`.
- `from_report_utc`: the report the run was started from, if it was. That's
  normally the last report before a night, for a backfill.
- A run made some other way (your own estimate, or another model): set
  `"model"` to what it was and describe the method in `note`. The program
  draws every run as modelled, never as heard.

## Before you hand it over

Check, and fix anything that fails:
1. It parses as JSON, and `format` and `version` are exactly as above.
2. Every `utc` is ISO 8601 with `Z`; reports and every run's points are
   sorted oldest first, with no duplicate report minutes.
3. Every report's `lat`/`lon` is its grid square's centre.
4. Every `backfill` run's start is within an hour of its
   `from_report_utc`, and there is a later report after it.
5. Nothing in `reports` or `spots` came from a model.
6. Every report marked `suspect` has a reason, and every report we judged
   bad is marked.

Then reply with a short summary:
- the first and last report (pre-launch ones excluded), and how many
  reports there are by band;
- how many runs there are of each `purpose`, and for each backfill the
  night it covers;
- anything you weren't sure about, or left out, and why.
