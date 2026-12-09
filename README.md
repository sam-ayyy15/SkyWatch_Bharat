<div align="center">

<a href="https://sky-watch-bharat.vercel.app">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screens/overview-dark.jpg">
    <img src="docs/screens/overview-light.jpg" alt="SkyWatch Bharat overview page: a newspaper-style front page with the day's fire, earthquake and air-pollution figures" width="100%">
  </picture>
</a>

# SkyWatch Bharat

**India's fires, earthquakes, floods, cyclones and air pollution on one page, from five public data sources, updated three times a day.**

[![Open the live dashboard](https://img.shields.io/badge/Open_the_live_dashboard-a64b07?style=for-the-badge)](https://sky-watch-bharat.vercel.app)
[![CI](https://github.com/sam-ayyy15/SkyWatch_Bharat/actions/workflows/ci.yml/badge.svg)](https://github.com/sam-ayyy15/SkyWatch_Bharat/actions/workflows/ci.yml)
[![Ingest](https://github.com/sam-ayyy15/SkyWatch_Bharat/actions/workflows/ingest.yml/badge.svg)](https://github.com/sam-ayyy15/SkyWatch_Bharat/actions/workflows/ingest.yml)

[What it does](#what-it-does) · [How it works](#how-it-works) · [Data pipeline deep dive](docs/data-pipeline.md) · [Tour](#take-the-tour) · [Run it yourself](#run-it-yourself) · [Team](#team) · [Technical details](#technical-details)

</div>

---

## What it does

Disaster and pollution data for India is public but scattered across five agencies, each
with its own format, units and update times. SkyWatch Bharat collects it, checks it,
places every record in an Indian state and district, and lays it out like a daily
newspaper.

| Hazard | Source | What you can do with it |
|---|---|---|
| Fire hotspots | NASA FIRMS (satellite) | See where crop and forest fires burn, day by day, and which states lead |
| Earthquakes | USGS | Find quakes in and near India, with magnitude and a 3D view of their depth |
| Floods and droughts | GDACS, NASA EONET | Follow open disaster alerts and their severity |
| Cyclones | GDACS, NASA EONET | Watch storm tracks drawn across the map |
| Air pollution | OpenAQ | Compare PM2.5 and other pollutants across cities and states |

The data is fetched on a schedule, not in real time; every page shows when it was last
updated. Pollutant readings are concentrations with units, not an AQI.

## How it works

Three free services do all the work. On GitHub you can zoom and pan each diagram.

```mermaid
flowchart TB
  subgraph SRC["① Five public sources"]
    FIRMS["NASA FIRMS<br/>fire hotspots"]
    USGS["USGS<br/>earthquakes"]
    EONET["NASA EONET<br/>natural events"]
    GDACS["GDACS<br/>disaster alerts"]
    OAQ["OpenAQ<br/>air pollution"]
  end

  subgraph GHA["② GitHub Actions"]
    ETL["Python pipeline<br/>runs 3 times a day"]
    HC["Healthchecks.io<br/>emails if a run fails"]
  end

  subgraph SUPA["③ Supabase"]
    DB[("PostgreSQL<br/>events and air readings")]
    BOX[("Private storage<br/>monthly SQLite archives")]
  end

  subgraph VER["④ Vercel"]
    WEB["React dashboard<br/>map, charts, pipeline status"]
  end

  FIRMS & USGS & EONET & GDACS & OAQ --> ETL
  ETL -.->|"after each run"| HC
  ETL -->|"clean rows"| DB
  DB -.->|"archived daily"| BOX
  DB ==>|"read-only key"| WEB
  WEB ==> YOU(("You"))

  classDef clay fill:#a64b07,stroke:#a64b07,color:#ffffff
  classDef paper fill:#f8f5ee,stroke:#191714,color:#191714
  class ETL,WEB clay
  class FIRMS,USGS,EONET,GDACS,OAQ,DB,BOX,HC,YOU paper
  style SRC fill:none,stroke:#a69e92
  style GHA fill:none,stroke:#a69e92
  style SUPA fill:none,stroke:#a69e92
  style VER fill:none,stroke:#a69e92
```

- **Collect:** a Python job on GitHub Actions calls all five APIs three times a day
  (05:47, 13:47 and 21:47 IST). Each request overlaps the last one, so a missed run is
  caught up by the next.
- **Store:** cleaned rows land in Supabase PostgreSQL. Once they pass their retention
  period, a daily job moves them into SQLite archives in private storage, and checks
  each upload before deleting anything.
- **Show:** the dashboard is a static React site on Vercel. It reads the database with
  a public key that row-level security limits to reading, so no secret reaches the
  browser.
- **Watch:** every run is recorded, and Healthchecks.io sends an email when a source
  fails, goes stale or stops running.

> [!TIP]
> **Want the engineering detail?** [The data pipeline deep dive](docs/data-pipeline.md)
> explains the design: the data model, idempotent incremental loads, cross-source
> deduplication, verify-before-delete archiving, orchestration, monitoring, the
> trade-offs, and common interview questions with answers.

### What happens to each record

```mermaid
flowchart LR
  A["Fetch<br/>from the API"] --> B{"Valid?<br/>fields, time,<br/>coordinates"}
  B -->|no| X["Dropped<br/>and logged"]
  B -->|yes| C["Placed in India<br/>state, district,<br/>distance"]
  C --> D["Units converted<br/>to CPCB units"]
  D --> E["Duplicates<br/>linked"]
  E --> F["Saved<br/>idempotent upsert"]
  F --> G["Run recorded<br/>freshness checked"]

  classDef clay fill:#a64b07,stroke:#a64b07,color:#ffffff
  class F clay
```

A record that fails a check is dropped and logged with the reason; the rest of the
batch still loads. Because every record has a fixed ID, running the pipeline twice
changes nothing.

## Take the tour

Click a picture to open that page on the live site.

<table>
  <tr>
    <td width="50%"><a href="https://sky-watch-bharat.vercel.app/map"><img src="docs/screens/map.jpg" alt="The map page: a fire heatmap over India with layer toggles and a timeline"></a></td>
    <td width="50%"><a href="https://sky-watch-bharat.vercel.app/analytics"><img src="docs/screens/analytics.jpg" alt="The analytics page in dark mode: fire hotspots per day and fires by state"></a></td>
  </tr>
  <tr>
    <td><b>Map.</b> Fires as heat, hexagons or points; earthquakes, floods, cyclone tracks and air stations as toggles; a 1 to 30 day window with playback; 3D mode.</td>
    <td><b>Analytics.</b> Fires per day and per state, how often each hazard strikes, earthquake magnitudes and pollutant trends. Every chart has a table view.</td>
  </tr>
  <tr>
    <td><a href="https://sky-watch-bharat.vercel.app/status"><img src="docs/screens/pipeline.jpg" alt="The pipeline page: each source's health, last success and rows written"></a></td>
    <td><a href="https://sky-watch-bharat.vercel.app/"><img src="docs/screens/overview-dark.jpg" alt="The overview page in dark mode"></a></td>
  </tr>
  <tr>
    <td><b>Pipeline.</b> Each source's health, when it last succeeded, how new its data is, and a link to every run's log.</td>
    <td><b>Overview.</b> The day's front page: the lead story, the latest events, figures, the city with the worst air, and a light or dark edition.</td>
  </tr>
</table>

Press <kbd>Ctrl</kbd> + <kbd>K</kbd> (<kbd>⌘</kbd> + <kbd>K</kbd> on a Mac) on any page to
search for states, cities and events.

## Run it yourself

Everything runs on free tiers. You need a Supabase project, a NASA FIRMS map key and an
OpenAQ API key (both free).

<details>
<summary><b>Pipeline (Python)</b></summary>

```bash
cd pipeline
uv sync                                  # Python 3.11 and dependencies
cp .env.example .env                     # add your keys
uv run python pipeline.py --dry-run      # fetch and check, write nothing
uv run python pipeline.py                # fetch and save to Supabase
```

Apply the SQL files in `pipeline/migrations/` to your Supabase project first.

</details>

<details>
<summary><b>Dashboard (React)</b></summary>

```bash
cd frontend
cp .env.example .env.local   # VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY
npm ci
npm run dev                  # http://localhost:5173
```

</details>

<details>
<summary><b>Scheduling (GitHub Actions)</b></summary>

Add `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `FIRMS_MAP_KEY` and `OPENAQ_API_KEY` as
repository secrets; the workflows in `.github/workflows/` do the rest. See
[Scheduling](#scheduling) below for the full list.

</details>

## Team

Built for a hackathon by **Team FullMetal Alchemist**:

| | |
|---|---|
| Samay Shetty | Sherin Das |
| Sumanth L | Srujan BN |

## Built with

**Pipeline:** Python 3.11, requests, supabase-py, SQLite.
**Database:** Supabase PostgreSQL and Storage.
**Dashboard:** React, TypeScript, Vite, Tailwind CSS, shadcn/ui, MapLibre GL JS, deck.gl,
Three.js, Apache ECharts and TanStack Query.
**Hosting and automation:** Vercel, GitHub Actions and Healthchecks.io.

## Technical details

Open a section to read more. For the reasoning behind the pipeline's design, see
[the data pipeline deep dive](docs/data-pipeline.md).

<details>
<summary><b>Build progress</b></summary>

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

</details>
<details>
<summary><b>Data sources</b></summary>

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

</details>
<details>
<summary><b>Pipeline, normalization, backfill and archiving</b></summary>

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

</details>
<details>
<summary><b>Monitoring</b></summary>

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

</details>
<a id="scheduling"></a>
<details>
<summary><b>Scheduling (GitHub Actions)</b></summary>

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

</details>
<details>
<summary><b>Design decisions</b></summary>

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

</details>
<details>
<summary><b>Dashboard</b></summary>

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
Page changes use the View Transitions API: pages turn sideways by page number, and on the way to or from the map the masthead slides away while the sections bar glides to the top. All motion is skipped under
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

</details>

---

<div align="center"><sub>Data: NASA FIRMS, NASA EONET, GDACS, USGS and OpenAQ. Boundaries: geoBoundaries (ODbL). Base map © OpenStreetMap contributors.</sub></div>
