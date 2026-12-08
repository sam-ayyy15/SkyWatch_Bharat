# SkyWatch Bharat

India-focused environmental and natural-disaster monitoring: fire hotspots, earthquakes,
floods, cyclones and air pollution from five public sources, cleaned by a Python ETL
pipeline into Supabase and shown on a React + Vite dashboard (`frontend/`). Data is fetched
periodically, not in real time.

Live dashboard: https://sky-watch-bharat.vercel.app

## Build progress

| # | Step | Status |
|---|------|--------|
| 1 | Fetch from one REST API (USGS) | Done: `pipeline/fetchers/usgs.py` |
| 2 | Python ETL pipeline | Done: `pipeline/pipeline.py` (extract, validate, normalize, dedupe, load) |
| 3 | Supabase SQL schema | Done: `pipeline/migrations/001_initial_schema.sql`, verified by `tools/verify_db.py` |
| 4 | All five sources (FIRMS, EONET, GDACS, OpenAQ) | Done: `pipeline/fetchers/` |
| 5 | Normalization and deduplication | Done: `normalize.py`, `geo.py`, `dedupe.py`, migration 002 |
| 6 | Historical backfill | Done: `backfill.py`; FIRMS gap catch-up in `pipeline.py` |
| 7 | Archiving and retention | Done: `archive.py` (SQLite in a private Supabase Storage bucket) |
| 8 | Failure monitoring and alerts | Done: `monitor.py`, migration 003 |
| 9 | Scheduling and deployment (GitHub Actions) | Done: `.github/workflows/` (ingest 3x daily, archive daily, backfill, CI) |
| 10 | Dashboard and analytics | Done: `frontend/` (React + Vite), migration 004 views; live at https://sky-watch-bharat.vercel.app |

## Data sources

| Source | Table | What | Window per run | Key |
|--------|-------|------|----------------|-----|
| [USGS](https://earthquake.usgs.gov/fdsnws/event/1/) | `events` | Earthquakes M4.0+ | last 90 days | none |
| [NASA EONET](https://eonet.gsfc.nasa.gov/docs/v3) | `events` | Wildfires, floods, storm tracks, volcanoes | last 90 days | none |
| [GDACS](https://www.gdacs.org/) | `events` | Cyclone, flood, drought, volcano alerts affecting India | last 90 days | none |
| [NASA FIRMS](https://firms.modaps.eosdis.nasa.gov/api/) | `events` | VIIRS NOAA-20 fire hotspots (nominal/high confidence) | last 2 days | `FIRMS_MAP_KEY` |
| [OpenAQ v3](https://docs.openaq.org/) | `aqi_readings` | Pollutant concentrations from reference monitors | latest per station (≤96 h old) | `OPENAQ_API_KEY` |

Every window overlaps the previous run's, so a missed run is recovered by the next one,
and upserts on deterministic keys make the overlap harmless. FIRMS's 2-day window is
widened automatically after missed runs: the run fetches from the newest stored
hotspot's day, in 5-day requests. OpenAQ serves only the latest value per station, so
a missed OpenAQ run is not recoverable. OpenAQ values are pollutant concentrations,
not AQI.

## Pipeline

Requires [uv](https://docs.astral.sh/uv/) (it installs Python 3.11 for you).

```bash
cd pipeline
uv sync                                  # create .venv from uv.lock
cp .env.example .env                     # then fill in keys
uv run python pipeline.py --dry-run      # fetch + validate, write nothing
uv run python pipeline.py                # write to Supabase
uv run python pipeline.py --source usgs  # one source

uv run python -m tools.verify_db         # live DB: tables exist, public key read-only

uv run pytest                            # tests (no network)
uv run ruff check . && uv run mypy .     # lint, strict types
```

Each run, per source: **fetch**, then **validate** against the `events` contract
(`validate.py`; bad rows are dropped and logged, never stored), **dedupe** on the
conflict key, then **upsert** in 500-row batches. IDs are deterministic
(`USGS-<usgs id>`), so reruns are idempotent. One failing source never stops the others,
and the exit code is non-zero if any source failed. Logs go to the console and to
`pipeline/logs/pipeline.log` (rotating, 5 MB x 7).

### Normalization and deduplication

- **Place and scope.** Every row gets `state`, `district` and `india_distance_km` from
  India's official boundaries (`pipeline/data/`, geoBoundaries, ODbL). Fires and air
  monitors must be inside India; earthquakes and EONET events within 100 km; storms
  within 300 km of their track's nearest point; GDACS alerts (already filtered to
  India) at any distance. Out-of-scope rows are dropped and counted.
- **Units.** Pollutants are converted to CPCB units (CO in mg/m³, others in µg/m³; gases
  at 25 °C, 1 atm). The source value and unit are kept in `source_value`/`source_unit`.
  OpenAQ labels CPCB's CO (mg/m³) as "ppb"; values below a physical floor are read as
  mg/m³.
- **Cross-source duplicates** are linked, not deleted: `duplicate_of` points EONET
  copies of GDACS floods and cyclones (and superseded USGS ids) at the canonical row.
  The `events_canonical` view hides them.

`tools/renormalize.py [--apply]` re-runs normalization over stored rows after a rule
change.

### Backfill

```bash
uv run python backfill.py --dry-run          # all sources, back to retention
uv run python backfill.py --source usgs --days 120
```

Windows go through the same validate, normalize and upsert path as scheduled runs, so
reruns are safe. OpenAQ has no backfill (per-sensor history at 60 requests/minute is
hours of requests); its history builds up from scheduled runs.

### Archiving and retention

| Source | Kept in Supabase |
|--------|------------------|
| USGS, EONET, GDACS | 365 days |
| FIRMS | 30 days |
| OpenAQ | 30 days |
| `pipeline_runs` | 180 days (deleted, not archived) |

`archive.py` moves older rows into monthly SQLite files (`events/2026-11.sqlite.gz`)
in the private `archives` Storage bucket. It restores a month's file before adding to
it, uploads it, downloads it again to compare, and only then deletes those rows by
id. Ongoing events are kept whatever their age. `python archive.py --fetch
events/2026-11` downloads one file for inspection.

## Monitoring

Each run writes one `pipeline_runs` row per source; the `source_status` view gives the
dashboard each source's last run, last success and newest data. After every run,
`monitor.py`:

- checks freshness: no successful run for 18 h, or FIRMS data older than 48 h, or
  OpenAQ data older than 24 h;
- logs changes: a source failed, recovered, or went stale;
- annotates the GitHub Actions run and writes a summary table;
- pings Healthchecks.io if configured, at `/fail` when a source failed or data is
  stale. Healthchecks.io emails when a job goes down and when it recovers, and also
  when runs stop arriving at all (for example, GitHub disables schedules on inactive
  repositories), which the pipeline cannot notice itself.

All channels are optional, and monitoring never changes a run's exit code.

## Scheduling (GitHub Actions)

| Workflow | When | What |
|----------|------|------|
| `ingest.yml` | 05:47, 13:47, 21:47 IST, and manually (source, dry run) | `pipeline.py` |
| `archive.yml` | 01:15 IST daily, and manually | `archive.py` |
| `backfill.yml` | manual only (source, days, dry run) | `backfill.py` |
| `ci.yml` | every push and pull request touching `pipeline/` or `frontend/` | ruff, mypy, pytest; frontend lint, types and build |

Ingest, archive and backfill share one concurrency group, so they never overlap: a
run that starts while another is going waits for it. A failing scheduled ingest or
archive opens one `pipeline-failure` issue, which closes itself when a later scheduled
run succeeds.

Repository secrets (Settings -> Secrets and variables -> Actions):

| Secret | Needed by | Required |
|--------|-----------|----------|
| `SUPABASE_URL` | ingest, archive, backfill | yes |
| `SUPABASE_SERVICE_KEY` | ingest, archive, backfill | yes |
| `FIRMS_MAP_KEY` | ingest, backfill | yes |
| `OPENAQ_API_KEY` | ingest | yes |
| `HEALTHCHECKS_URL_INGEST` | ingest | no (check period 8 h, grace 2 h) |
| `HEALTHCHECKS_URL_ARCHIVE` | archive | no (period 1 day, grace 3 h) |

GitHub disables scheduled workflows after 60 days without repository activity; the
Healthchecks.io check is what notices that.

## Design decisions

Choices that shape what the data includes, with the reason for each. The values live
in `pipeline/config.py` unless noted.

| Decision | Value | Why |
|----------|-------|-----|
| India's bounding box | 68.1-97.5 E, **6.5-37.1 N** | The southern edge at 6.5 N takes in the Nicobar Islands (Indira Point is 6.75 N); the box only narrows the source queries, and the official boundary decides what is kept. |
| Validation at landing | `pipeline/validate.py` | Every record is checked (required fields, coordinates inside the box, timestamps with a zone and not in the future, known categories, units and severities) before it is stored. A bad row is dropped and logged with its reason; the rest of the batch still loads. |
| What counts as "in India" | Point-in-polygon on the district boundaries, plus distance limits | Fires and air-quality stations must lie inside India (2 km coastal tolerance). Earthquakes and EONET events are kept within **100 km** of the border, since they are felt across it. Cyclones and storms are kept if their track came within **300 km**, since rain, wind and surge reach far inland. GDACS alerts already list India among the affected countries, so they need no distance limit. |
| Air-quality stations | OpenAQ reference monitors only, up to **500** | Only fixed, reference-grade monitors (CPCB and state boards) reporting in the last 96 hours; low-cost and mobile sensors are left out. About 475 qualify today, so the cap leaves headroom while bounding the requests per run. |
| GDACS alert levels | Green = **medium**, Orange = high, Red = extreme | GDACS only raises an alert for an event with potential impact, so even its lowest level is not "low". `low` stays for minor earthquakes and events. |
| Retention in Supabase | Earthquakes, EONET, GDACS **365 days**; FIRMS and air quality **30 days**; run history 180 days | Events are few (a few hundred a year), so a year of history costs little. FIRMS brings ~45,000 hotspots a month at the October-November crop-burning peak, so 30 days keeps the database inside Supabase's free 500 MB; 30 days of air quality gives a month of pollutant trends. Older rows are archived to monthly SQLite files in private storage, never just deleted. |

## Dashboard

`frontend/` is a static single-page app (React, TypeScript, Vite, Tailwind CSS, shadcn/ui)
that reads Supabase directly with the publishable key; Row Level Security makes that key
read-only. Nothing secret reaches the browser.

| Page | What it shows |
|------|---------------|
| Overview | Hero map, headline counts, latest events, PM2.5 by city, source freshness |
| Map | MapLibre + deck.gl on a base map recoloured to the site's palette: fire heatmap / hexbins / points, earthquakes, floods, cyclone tracks, air-quality stations; 3D mode, 1-30 day window, timeline playback, event details, shareable URLs. Selecting an earthquake sends out rings sized by magnitude; selecting a cyclone draws its observed track. Clicking a state offers its profile |
| State profile (`/state/<name>`) | One state or union territory: framed map, fire, earthquake and alert counts, 30-day fire chart, the year's events, air pollution by city |
| Analytics | Fires per day and by state, small multiples of fires per state (shared or own scale), weekly event frequency, earthquake magnitudes, pollutant trends by city, state comparison, per-station CPCB AQI check (every chart has a table view) |
| Pipeline | Per-source health, freshness, last success, recent runs |
| Sources | Data sources, licences and how to read the data |

Search (Ctrl/⌘ K or `/`) finds pages, states, cities and events. An earthquake's details
include a 3D cutaway (Three.js, loaded only when an earthquake is opened) showing how
deep it started against a typical 35 km crust. Cyclone tracks come from NASA EONET's
copy of the storm, which the pipeline links to the GDACS record (`duplicate_of`).
Page changes crossfade with the View Transitions API. All motion is skipped under
`prefers-reduced-motion`.

The dashboard is laid out like a newspaper: a masthead with the IST date and an issue
number (the day of the year), numbered sections, ruled columns, drop caps and
pull-quotes, in cream newsprint with a clay accent and a dark "night edition". Type is
Playfair Display for headlines, Oswald for labels and Source Serif 4 for text (all SIL
Open Font License, self-hosted through Fontsource). Hazard colours are kept for data only.
A ticker of the day's figures runs across the top, as on news sites (it pauses on hover,
focus or its button). Below it, the masthead follows print: a folio line with the date,
issue number and a countdown to the next scheduled update, the nameplate between two
"ears" that tease a figure from inside, and a ruled tagline. The footer is the back page:
the edition, contents and the nameplate in reverse print. Pages turn sideways by page
number when you move between them. The layout works from phones to wide screens.

Pollutant values are concentrations with units. A CPCB AQI is shown only when a
station has 24-hour averages from at least 16 hourly values for three or more
pollutants (one of them PM2.5 or PM10); with readings fetched three times a day that
is not yet the case, and the dashboard says so. All times are IST.

The dashboard's views and the `fire_points` function are in
`pipeline/migrations/004_dashboard_views.sql`. India's boundaries
(`frontend/public/data/`) are simplified from `pipeline/data/` (geoBoundaries, ODbL).

```bash
cd frontend
cp .env.example .env.local   # VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY
npm ci
npm run dev                  # http://localhost:5173
npm run build                # static site in dist/
```

Hosting: Vercel (free tier) with the project root set to `frontend/`; `vercel.json`
handles SPA routing and caching. Set the two `VITE_` variables in the Vercel project.

Share links (`/share/event/<id>`, `/share/state/<name>`) go through two small Vercel
functions in `frontend/api/`, because chat apps and social sites read link previews
without running JavaScript. `share.ts` returns the preview tags and forwards people to
the page; `og.ts` draws the 1200×630 preview picture with satori and resvg. Both only
read, with the same publishable key. `api/_assets/` holds the fonts, Bricolage Grotesque
and Inter (SIL Open Font License), and resvg's WebAssembly build (MPL-2.0). These links
work on Vercel, not under
`npm run dev`.
