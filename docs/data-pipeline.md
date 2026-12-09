<div align="center">

# SkyWatch Bharat: the data pipeline

**How five public APIs become one clean, deduplicated, monitored dataset on free-tier infrastructure.**

[← Back to the main README](../README.md) · [Live dashboard](https://sky-watch-bharat.vercel.app) · [Pipeline status page](https://sky-watch-bharat.vercel.app/status)

[In 30 seconds](#in-30-seconds) · [Architecture](#architecture) · [Sources](#the-sources) · [Stages](#the-stages-of-one-run) · [Data model](#data-model) · [Incremental loads](#incremental-loading-and-idempotency) · [Archiving](#retention-and-archiving) · [Orchestration](#orchestration) · [Monitoring](#monitoring) · [Quality](#data-quality-and-testing) · [Trade-offs](#trade-offs-and-what-changes-at-scale) · [Interview questions](#questions-an-interviewer-might-ask)

</div>

---

## In 30 seconds

> A **batch ELT-style pipeline in Python**, run by **GitHub Actions three times a day**. It
> extracts from five public APIs (NASA FIRMS, USGS, NASA EONET, GDACS, OpenAQ), validates
> every record against a typed contract, enriches it with an Indian state and district
> using a spatial index, converts units, removes duplicates within and across sources,
> and **upserts on deterministic keys** into **Supabase PostgreSQL**. Every fetch window
> overlaps the previous run's, so missed runs heal themselves and reruns change nothing.
> A daily job **archives rows past retention to SQLite files in private object storage,
> verifies the upload, and only then deletes**. Every run writes a row to a run-history
> table that drives freshness checks, alerts and a public status page.

| | |
|---|---|
| **Pattern** | Scheduled batch, extract → validate → transform → load, then cross-source linking |
| **Volume** | ~1,000–2,600 fire hotspots a day (peak ~45,000 a month), ~475 air-quality stations, up to 6 pollutants each, per run, a few hundred events a year |
| **Latency** | 8 hours between runs (data is periodic, never presented as real-time) |
| **Storage** | Supabase PostgreSQL (hot, ≤ 500 MB free tier) + gzipped SQLite in private Storage (cold) |
| **Cost** | Nothing: GitHub Actions, Supabase and Vercel free tiers |
| **Code** | `pipeline/`, Python 3.11, 116 tests, ruff and strict mypy in CI |

---

## Architecture

```mermaid
flowchart LR
  subgraph EXT["Extract: 5 APIs"]
    FIRMS["NASA FIRMS<br/>CSV, key"]
    USGS["USGS<br/>GeoJSON"]
    EONET["NASA EONET<br/>JSON"]
    GDACS["GDACS<br/>GeoJSON"]
    OAQ["OpenAQ v3<br/>JSON, key"]
  end

  ETL["pipeline.py<br/>on GitHub Actions<br/><br/>validate → normalize →<br/>dedupe → upsert →<br/>link → monitor"]

  subgraph HOT["Supabase PostgreSQL"]
    E[("events")]
    A[("aqi_readings")]
    R[("pipeline_runs")]
  end

  VW["SQL views<br/>and functions"]
  WEB["Dashboard<br/>read-only key"]
  COLD[("Private Storage<br/>SQLite archives")]
  HC["Healthchecks.io"]

  FIRMS & USGS & EONET & GDACS & OAQ --> ETL
  ETL --> E & A & R
  ETL -.-> HC
  E -.->|"archive.py<br/>daily"| COLD
  A -.-> COLD
  E & A & R --> VW --> WEB

  classDef clay fill:#a64b07,stroke:#a64b07,color:#ffffff
  classDef paper fill:#f8f5ee,stroke:#191714,color:#191714
  class ETL,WEB clay
  class FIRMS,USGS,EONET,GDACS,OAQ,E,A,R,VW,COLD,HC paper
  style EXT fill:none,stroke:#a69e92
  style HOT fill:none,stroke:#a69e92
```

**Why this shape?**

- **No server to run.** GitHub Actions gives scheduled compute for free, with secrets,
  logs and concurrency control built in. The ETL is a short batch job (about 10 minutes),
  which fits a CI runner well.
- **Postgres as the serving layer.** Supabase exposes tables and views over a REST API
  (PostgREST), so the static dashboard reads the database directly. Row Level Security
  makes the public key read-only, so no API server is needed either.
- **Hot and cold storage.** The free tier allows 500 MB. Recent data stays in Postgres for
  queries; older rows move to compressed SQLite files in object storage, which costs far
  less space and can still be queried after a download.

---

## The sources

| Source | What | Format and auth | Window per run | Quirks the pipeline handles |
|---|---|---|---|---|
| **USGS** | Earthquakes M4.0+ | GeoJSON, no key | last 90 days | Events change their preferred id; old ids are kept in `ids` and linked |
| **NASA EONET** | Wildfires, floods, storms, volcanoes | JSON, no key | last 90 days | Re-publishes GDACS alerts; storm geometry is a track of points |
| **GDACS** | Flood, cyclone, drought alerts | GeoJSON, no key | last 90 days | Slow uncached searches (up to 70 s); sometimes HTTP 400 after ~30 s, then fast on retry |
| **NASA FIRMS** | VIIRS NOAA-20 fire hotspots | CSV, key in URL | last 2 days, widened after gaps | Max 5 days per request; key must be redacted from logs; low-confidence pixels dropped |
| **OpenAQ v3** | Pollutant concentrations | JSON, key in header | latest value per station (≤ 96 h old) | 60 requests a minute; one request per station; CO labelled "ppb" but sent in mg/m³; no ammonia (NH₃) sensors in India, so the schema allows it but the dashboard does not offer it |

All sources are queried with India's bounding box (68.1–97.5° E, 6.5–37.1° N), and then
each row is placed exactly against India's official boundary.

---

## The stages of one run

```mermaid
flowchart TB
  S([Scheduled run starts]) --> F["Fetch one source<br/>timeouts, retries with backoff"]
  F -->|error| FAIL["Mark the source failed<br/>other sources carry on"]
  F --> VAL{"Valid?<br/>required fields, coordinates in box,<br/>timezone-aware time not in the future,<br/>known category, unit, severity"}
  VAL -->|no| DROP["Drop the row<br/>log the reason, count it"]
  VAL -->|yes| GEO{"In scope?<br/>point-in-polygon against<br/>India's districts + distance limit"}
  GEO -->|no| OOS["Drop as out of scope<br/>count it"]
  GEO -->|yes| UNIT["Add state, district, distance<br/>convert to CPCB units<br/>keep source value and unit"]
  UNIT --> DD["Dedupe on the conflict key<br/>keep the freshest copy"]
  DD --> UP["Upsert in 500-row batches<br/>INSERT ... ON CONFLICT DO UPDATE"]
  UP --> NEXT{"More sources?"}
  FAIL --> NEXT
  NEXT -->|yes| F
  NEXT -->|no| RETRY["Retry failed fast sources once<br/>(slow APIs have warmed their cache)"]
  RETRY --> LINK["Link cross-source duplicates<br/>set duplicate_of, delete nothing"]
  LINK --> MON["Write pipeline_runs rows<br/>check freshness, ping Healthchecks.io"]
  MON --> END([Exit 0, or 1 if any source failed])
```

### 1. Extract (`fetchers/`)

- One module per source, each returning rows in the shape of the target table
  (`models.py` defines `EventRow` and `AqiRow` as `TypedDict`s: the **data contract**).
- `fetchers/http.py` wraps every request: a User-Agent, a timeout, and **retries with
  backoff (5 s, 15 s) on timeouts and connection errors only**. HTTP 4xx/5xx are not
  retried blindly; the caller decides.
- GDACS gets a longer read timeout and its own retry waits (30, 60, 90 s), because its
  slow searches finish and cache on the server even when the first answer fails.
- **Source isolation:** each source runs inside its own `try`. One failing API never stops
  the others; the run's exit code is 1 if any failed, so the GitHub run shows red.
- **Late retry:** a failed USGS, EONET, GDACS or FIRMS fetch is tried once more after
  all the others. OpenAQ is not, because one pass takes ~8 minutes.
- The source's original record is kept in a `raw` JSONB column, for audit and
  reprocessing.

### 2. Validate (`validate.py`)

Every row is checked **before** it can reach the database: required fields present,
coordinates inside the bounding box, timestamps timezone-aware and not in the future,
category, severity, unit and pollutant from known sets, values non-negative. A bad row
is **dropped and logged with its reason**; the rest of the batch still loads. The
database repeats the important checks as `CHECK` constraints, as a second line of
defence.

### 3. Normalize (`normalize.py`, `geo.py`)

- **Geographic placement:** India's district polygons (geoBoundaries, ODbL) are loaded
  into a **Shapely `STRtree` spatial index**, so each point-in-polygon lookup checks only
  nearby districts. Each row gets `state`, `district` and `india_distance_km`.
- **Scope rules** per source: fires and air stations must be inside India (2 km coastal
  tolerance); earthquakes and EONET events within 100 km; cyclone and storm tracks
  within 300 km; GDACS alerts at any distance (GDACS already lists India as affected).
- **Units:** pollutants are converted to CPCB units (CO in mg/m³, other gases in µg/m³
  at 25 °C and 1 atm, molar volume 24.45 L/mol). The original value and unit are kept in
  `source_value` and `source_unit`, so the conversion is auditable and reversible.
- **Data fix with a rule, not a guess:** OpenAQ labels CPCB's CO as "ppb", but the values
  are mg/m³. Ambient CO never falls below ~50 ppb, so a "ppb" CO value under that floor
  is read as mg/m³.
- `tools/renormalize.py` re-runs normalization over stored rows after a rule changes:
  a **reprocessing path**, made possible by keeping `raw`.

### 4. Dedupe and load (`pipeline.py`, `db.py`)

- **Within a batch:** rows are made unique on the conflict key, keeping the last copy.
  Postgres rejects an `INSERT ... ON CONFLICT` that touches the same row twice.
- **Load:** `upsert` in batches of 500 on the conflict key:
  `events` on `id`; `aqi_readings` on `(location_id, parameter, recorded_at)`.
- Writes use the **service-role key**, which exists only in GitHub Secrets.

### 5. Link duplicates across sources (`dedupe.py`)

The same real-world event can arrive from two agencies under different ids. Rows are
**linked, never deleted**: the secondary row's `duplicate_of` points at the canonical
row, and the dashboard reads the `events_canonical` view (`where duplicate_of is null`).

| Case | How it is matched | Canonical row |
|---|---|---|
| EONET re-publishing a GDACS flood or cyclone | EONET's source link contains the GDACS event id | GDACS (it carries the alert level) |
| Same cyclone, different names ("Tropical Cyclone Akvan" vs "AKVAN-26") | Starts within 2 days, and the names match or the track passes within 300 km | GDACS; the EONET row keeps the full track for the map |
| USGS changing an event's preferred id | The old id appears in the new record's `ids` list | The most recently refreshed row |

Links are recomputed every run over a 120-day window, so they **self-correct** if a
source changes its mind.

---

## Data model

```mermaid
erDiagram
  events {
    text id PK "SOURCE-external_id, deterministic"
    text external_id
    text source "USGS, EONET, GDACS, FIRMS"
    text category "earthquake, fire, flood, cyclone..."
    text severity "low, medium, high, extreme"
    float severity_value "magnitude, FRP, alert score"
    text status "open, closed"
    timestamptz started_at
    timestamptz closed_at
    float latitude
    float longitude
    jsonb geometry "GeoJSON point or track"
    text state
    text district
    float india_distance_km
    text duplicate_of FK "canonical event"
    jsonb raw "original source record"
  }
  aqi_readings {
    bigint id PK
    text location_id "unique with parameter, recorded_at"
    text city
    text parameter "pm25, pm10, no2, so2, o3, co, nh3"
    float value "CPCB units"
    text unit
    float source_value "as reported"
    text source_unit
    timestamptz recorded_at
    text state
    text district
  }
  pipeline_runs {
    bigint id PK
    text run_id "unique with job, source"
    text job "ingest, archive"
    text source
    text status "ok, failed"
    int fetched
    int invalid
    int out_of_scope
    int duplicates
    int written
    text error "redacted, max 500 chars"
    text run_url
  }
  events ||--o| events : "duplicate_of"
```

Design points worth saying out loud:

- **One `events` table for four sources**, with a shared category, severity and status
  vocabulary, instead of a table per source. The dashboard asks "what happened near India
  this week", not "what did USGS say".
- **Deterministic primary keys** (`id = source || '-' || external_id`, enforced by a
  `CHECK`) make the load idempotent without a lookup.
- **Indexes match the queries:** `(started_at desc)`, `(category, started_at desc)`,
  `(source, started_at desc)`, `(state, started_at desc)`; for air,
  `(parameter, recorded_at desc)` and `(recorded_at desc)`.
- **Constraints as documentation:** allowed values, coordinate ranges, `closed_at >=
  started_at`, non-negative values, CPCB units per pollutant, a row cannot duplicate itself.
- **Serving layer in SQL** (`migrations/004`): views such as `events_daily`,
  `aqi_latest`, `aqi_city_daily` and `aqi_state_daily`, all `security_invoker` so RLS
  still applies. `fire_points(days)` returns a week of hotspots (~10,000) as **one
  compact JSON array** (`[lon, lat, frp, epoch, state]`): one ~300 kB response instead
  of ten pages of full rows.
- **Security:** RLS on every table; the public role gets `SELECT` only, and inserts,
  updates and deletes are revoked. `tools/verify_db.py` proves the public key cannot write.

---

## Incremental loading and idempotency

The pipeline never asks "what changed since last time?" from a stored cursor. Instead,
**every run re-reads a window that overlaps the previous run**, and the **upsert on a
deterministic key** makes re-reading harmless.

| Source | Each run reads | Why it is safe |
|---|---|---|
| USGS, EONET, GDACS | the last 90 days | Events are few; re-reading also picks up updates (a quake's magnitude revised, a flood closed) |
| FIRMS | the last 2 days, **or from the newest stored hotspot's day** if runs were missed | A **high-water mark** read from the table itself, capped at retention, fetched in 5-day requests |
| OpenAQ | the latest reading per station, up to 96 h old | CPCB feeds reach OpenAQ in batches that can lag 48–72 h, so late readings are still caught |

What this buys:

- **Self-healing:** a skipped or failed run is covered by the next one's window.
- **Late-arriving data** is absorbed by the overlap (OpenAQ's 96 h, the 90-day event windows).
- **Updates in place:** a revised magnitude or a closed flood overwrites the old values.
- **Reruns and backfills are safe:** running the same window twice produces the same table.

The one honest gap: OpenAQ serves only the latest value per station, so a missed OpenAQ
run cannot be recovered. Its history builds up from the scheduled runs.

**Backfill** (`backfill.py`) loads history in windows each API accepts (USGS 30 days,
EONET and GDACS 90, FIRMS 5) through **the exact same validate → normalize → upsert
path**, so a backfilled row is identical to a live one. It goes back only as far as
retention; older rows would just be archived again.

---

## Retention and archiving

| Data | Kept in Postgres | Reason |
|---|---|---|
| USGS, EONET, GDACS events | 365 days | A few hundred rows a year: cheap |
| FIRMS hotspots | 30 days | ~45,000 a month at the crop-burning peak; keeps the database under 500 MB |
| Air readings | 30 days | A month of trends for the charts |
| `pipeline_runs` | 180 days | Ops data: deleted, not archived |

Ongoing events are never archived, whatever their age. `archive.py` runs daily:

```mermaid
sequenceDiagram
  autonumber
  participant J as archive.py
  participant DB as Supabase PostgreSQL
  participant S as Private Storage
  J->>DB: select rows past retention
  J->>J: group by table and month
  loop each month touched
    J->>S: download events/2026-11.sqlite.gz (if it exists)
    J->>J: merge rows (INSERT OR REPLACE), gzip
    J->>S: upload the new file
    J->>S: download it again
    J->>J: compare byte for byte
    alt identical
      J->>DB: delete exactly those rows, by id
    else different or failed
      J->>J: stop, delete nothing
    end
  end
```

- **Restore before update:** the runner's disk is temporary, so each month's file is
  downloaded and merged into, not overwritten.
- **Verify before delete:** rows are deleted only after the uploaded file has been read
  back and matched.
- **Delete by id, not by date:** a row that arrives while the archive runs is never
  deleted unarchived.
- **Idempotent:** `INSERT OR REPLACE` means a rerun after a crash is harmless.

---

## Orchestration

| Workflow | Trigger | Job |
|---|---|---|
| `ingest.yml` | cron `17 0,8,16 * * *` (05:47, 13:47, 21:47 IST) and manual | `pipeline.py` (choice of source, dry run) |
| `archive.yml` | daily 01:15 IST and manual | `archive.py` |
| `backfill.yml` | manual only | `backfill.py` (source, days, dry run) |
| `ci.yml` | every push and pull request | ruff, mypy, pytest; frontend lint, types, build |

- **No overlapping writers:** ingest, archive and backfill share the concurrency group
  `skywatch-database` with `cancel-in-progress: false`, so a second run waits rather
  than racing the first or being cancelled.
- **Reproducible environment:** `uv sync --locked` installs from `uv.lock`; a 30-minute
  job timeout bounds a hung run.
- **Off-the-hour schedule** (`:17`), because GitHub's scheduler is busiest on the hour.
  Scheduled runs can still start late or be skipped; the overlapping windows cover that.
- **Least privilege:** the workflow token can only read code and open issues.
- **Failure issue:** a failing scheduled run opens one `pipeline-failure` issue, which
  closes itself when a later scheduled run succeeds.

---

## Monitoring

```mermaid
flowchart LR
  RUN["Every run"] --> PR[("pipeline_runs<br/>one row per source")]
  PR --> SS["source_status view<br/>last run, last success,<br/>newest data"]
  SS --> PAGE["Public status page"]
  RUN --> FR{"Fresh?"}
  FR -->|"no success for 18 h<br/>FIRMS data > 48 h old<br/>OpenAQ data > 24 h old"| STALE["Stale"]
  RUN --> HC["Healthchecks.io ping<br/>/fail if failed or stale"]
  HC -->|"down, recovered,<br/>or no ping at all"| MAIL["Email"]
  RUN --> GH["GitHub annotations<br/>and job summary table"]
```

- **Run history as data:** every run writes per-source counts (fetched, invalid, out of
  scope, duplicates, written), duration, status, a redacted error and the run's URL.
- **Freshness SLOs:** 18 h without a successful run (two missed runs), or data older than
  48 h (FIRMS) or 24 h (OpenAQ). The second rule catches a source that answers but sends
  nothing new.
- **Dead-man's switch:** Healthchecks.io expects a ping every 8 hours (2 h grace). It
  alerts when runs **stop happening at all**, for example when GitHub disables schedules
  on an inactive repository, which the pipeline itself could never report.
- **Monitoring never breaks the run:** an alert channel that fails is logged, not fatal,
  and never changes the exit code.
- **Secrets never leak into logs or the database:** errors are redacted of every
  configured secret and cut to 500 characters before they are stored.

---

## Data quality and testing

- **Contract first:** `models.py` types, `validate.py` rules and the SQL `CHECK`s describe
  the same contract. `tests/test_schema_contract.py` checks that the Python contract and
  the migrations agree, so a schema change cannot silently drift.
- **116 tests, no network:** fetchers are tested against sample API responses and an
  in-memory database fake (`tests/fakes.py`), covering parsing, retries, scope rules, unit conversion, cross-source
  linking, the FIRMS catch-up, the archive's verify-before-delete and the monitor's alerts.
- **Static checks:** ruff (lint and format) and **strict mypy** run in CI on every push.
- **Observable quality:** invalid and out-of-scope counts are stored per run, so a sudden
  jump (an API changing its format) shows up on the status page.
- **Dry runs:** `--dry-run` runs everything except the write, locally or from the Actions UI.

---

## Trade-offs and what changes at scale

| Decision here | Why it fits this project | At larger scale |
|---|---|---|
| Batch every 8 h | Sources update hourly at best; free compute | Shorter intervals, or streaming (Kafka) for sources that push |
| GitHub Actions cron | Free, no server, secrets and logs included | Airflow, Dagster or Prefect for dependencies, backfills, SLAs and lineage |
| Overlapping windows + upsert | Simple, self-healing, no cursor state to lose | Per-source watermarks or CDC; partition-level overwrite in a lakehouse |
| Shapely in Python | ~10,000 points per run is instant | PostGIS spatial joins in the database |
| One `events` table | A handful of sources with a shared shape | Raw, staging and mart layers (for example with dbt), with per-source raw tables |
| SQLite archives in Storage | Tiny, portable, queryable after download | Parquet in S3 or GCS, partitioned by month, queried with DuckDB, Athena or BigQuery |
| Postgres as warehouse and serving layer | Free, and the dashboard reads it directly | A warehouse for analytics, with Postgres or a cache serving the app |
| Time-based retention | Keeps under 500 MB | Native table partitioning by month, dropping old partitions |

---

## Questions an interviewer might ask

Click a question to see the answer.

<details>
<summary><b>How do you make the pipeline idempotent?</b></summary>

Every row has a deterministic key: `events.id` is `SOURCE-external_id`, and air readings
are unique on `(location_id, parameter, recorded_at)`. Loads are `INSERT ... ON CONFLICT
DO UPDATE` on that key, and each batch is deduplicated first. Running the same window
twice leaves the table unchanged, so retries, reruns and backfills are all safe. The
archive is idempotent too (`INSERT OR REPLACE` into the month file, delete by id).

</details>

<details>
<summary><b>What happens if a scheduled run is missed?</b></summary>

The next run covers it. USGS, EONET and GDACS re-read 90 days each run. FIRMS normally
reads 2 days, but first reads the newest hotspot it already holds and fetches from that
day (a high-water mark taken from the table itself), in 5-day requests, capped at
retention. OpenAQ is the exception: it only serves the latest value, so that gap is lost.
If runs stop entirely, Healthchecks.io notices the missing pings and emails.

</details>

<details>
<summary><b>How do you handle late-arriving or updated data?</b></summary>

With overlapping windows and upserts. CPCB readings can reach OpenAQ 48–72 hours late, so
a reading counts as current for 96 hours. A quake's magnitude can be revised, or a flood
closed, within the 90-day window, and the upsert overwrites the old values.
`updated_at` is maintained by a trigger.

</details>

<details>
<summary><b>How do you deduplicate across sources?</b></summary>

Within a source, the deterministic key does it. Across sources, a separate stage links
rows without deleting them: EONET's GDACS copies are found by the GDACS id in EONET's
source link; cyclones are matched by start time within 2 days plus a matching name or a
track within 300 km; USGS id changes are found through the `ids` alias list. The
secondary row gets `duplicate_of`, and the dashboard reads a view that hides those.
Links are recomputed every run, so they correct themselves.

</details>

<details>
<summary><b>How do you guarantee you never lose data when archiving?</b></summary>

Restore, merge, upload, verify, then delete. The month's existing archive is downloaded
first, the rows are merged in, the file is uploaded, downloaded again and compared byte
for byte. Only if it matches are exactly those rows deleted, by id. A crash at any step
leaves the rows in Postgres, and the next run repeats safely.

</details>

<details>
<summary><b>How do you validate data quality?</b></summary>

Three layers: a typed contract (`TypedDict`), a validation step that drops and logs bad
rows with reasons before load, and `CHECK` constraints in Postgres. Invalid and
out-of-scope counts are stored per run, so a format change at a source shows up as a jump
on the status page. A test asserts that the Python contract and the SQL schema agree.

</details>

<details>
<summary><b>What happens when one API is down?</b></summary>

That source is marked failed and the others carry on, since each runs in isolation.
Timeouts and connection errors are retried with backoff; fast sources get one more try at
the end of the run. The run exits 1 so GitHub shows it red, a failure issue opens, the
status page shows the source as failing, and Healthchecks.io emails. The next successful
run fills the gap.

</details>

<details>
<summary><b>How do you keep secrets safe?</b></summary>

API keys and the database service key live only in GitHub Secrets and a git-ignored local
`.env`. The browser gets only the publishable key, and Row Level Security plus revoked
grants make it read-only (checked by `tools/verify_db.py`). FIRMS puts its key in the
URL, so it is redacted from every log line and stored error.

</details>

<details>
<summary><b>Why Postgres and not a data warehouse?</b></summary>

The data is small (tens of thousands of rows a month), the dashboard needs low-latency
reads, and Supabase gives Postgres, a REST API, row-level security and storage on a free
tier. Analytical shapes are SQL views. With more data or more analysts, I would land raw
data in object storage as Parquet, model it with dbt in a warehouse, and keep Postgres
for serving.

</details>

<details>
<summary><b>Why not Airflow?</b></summary>

One DAG with five independent tasks, three times a day, does not justify running a
scheduler. GitHub Actions supplies cron, secrets, logs, manual triggers with inputs, and
a concurrency lock. With dependencies between datasets, SLAs, or many pipelines, I would
move to Airflow or Dagster.

</details>

<details>
<summary><b>How would you scale this to all of Asia, or hourly runs?</b></summary>

Partition the tables by month and drop old partitions instead of deleting rows; move the
spatial join into PostGIS; run sources in parallel (OpenAQ is the long pole at 60
requests a minute, so it would need its own schedule or a bulk export); land raw
responses in object storage first so any transform can be replayed; and move to an
orchestrator with per-source watermarks and backfill tooling.

</details>

<details>
<summary><b>What would you improve next?</b></summary>

Land raw responses in object storage before transforming them (replayable raw layer);
store per-source watermarks explicitly; parallelise the fast sources; add row-count
anomaly alerts on top of the freshness checks; and archive to Parquet so the cold data
can be queried without downloading it.

</details>

---

<div align="center">

[← Back to the main README](../README.md)

<sub>Built for a hackathon by Team FullMetal Alchemist: Samay Shetty, Sherin Das, Sumanth L and Srujan BN.</sub>

</div>
