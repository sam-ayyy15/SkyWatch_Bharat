-- 001_initial_schema.sql: events and aqi_readings, with read-only public access.
--
-- Apply in Supabase: Dashboard -> SQL Editor -> paste -> Run. Safe to re-run.
-- The CHECK constraints mirror pipeline/validate.py, so a row that slips past Python validation is still refused.
--
-- Access model:
--   service_role (pipeline, GitHub Actions)  -> full access, bypasses RLS
--   anon / authenticated (dashboard, publishable key) -> SELECT only

-- Shared trigger: keep updated_at current on every UPDATE (an upsert's
-- ON CONFLICT DO UPDATE fires it too; created_at is never in the payload, so it stays).
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- events: one row per natural event (earthquake, fire, flood, cyclone, ...)
-- Grain: one row per source event. id = '<SOURCE>-<external_id>' (deterministic),
-- so re-fetching the same event updates it instead of duplicating it.
-- ---------------------------------------------------------------------------
create table if not exists public.events (
  id              text primary key,
  external_id     text not null,
  source          text not null
                  check (source in ('USGS', 'EONET', 'GDACS', 'FIRMS')),
  category        text not null
                  check (category in ('earthquake', 'fire', 'flood', 'cyclone', 'storm',
                                      'volcano', 'landslide', 'drought', 'other')),
  title           text not null check (title <> ''),
  description     text,
  severity        text not null check (severity in ('low', 'medium', 'high', 'extreme')),
  severity_value  double precision,   -- magnitude, FRP, alert score...
  severity_unit   text,               -- mb, mww, MW, ...
  status          text not null default 'open' check (status in ('open', 'closed')),
  started_at      timestamptz not null,
  closed_at       timestamptz,
  latitude        double precision not null check (latitude between -90 and 90),
  longitude       double precision not null check (longitude between -180 and 180),
  place_name      text,
  geometry        jsonb not null,     -- GeoJSON (Point, or a track for storms)
  source_url      text not null,
  raw             jsonb not null default '{}'::jsonb,  -- source record, for audit/reprocessing
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),

  constraint events_id_is_source_external_id check (id = source || '-' || external_id),
  constraint events_closed_after_started check (closed_at is null or closed_at >= started_at),
  constraint events_geometry_is_geojson check (jsonb_typeof(geometry) = 'object' and geometry ? 'type')
);

comment on table public.events is
  'Natural events near India from USGS, EONET, GDACS (and FIRMS). Fetched periodically, not real-time.';
comment on column public.events.id is 'Deterministic: <source>-<external_id>. Upsert conflict key.';

-- One index per dashboard/pipeline access pattern:
-- recent-events feed and timeline (all categories, newest first)
create index if not exists events_started_at_idx on public.events (started_at desc);
-- map layer toggles and category analytics (category = X, time range)
create index if not exists events_category_started_at_idx on public.events (category, started_at desc);
-- source freshness (max started_at per source) and per-source retention cleanup
create index if not exists events_source_started_at_idx on public.events (source, started_at desc);

drop trigger if exists events_set_updated_at on public.events;
create trigger events_set_updated_at
  before update on public.events
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- aqi_readings: pollutant concentrations from OpenAQ v3 monitoring stations.
-- Grain: one row per station, pollutant and measurement time.
-- These are concentrations, NOT Indian AQI: AQI is derived later (CPCB method)
-- only when enough valid measurements exist.
-- ---------------------------------------------------------------------------
create table if not exists public.aqi_readings (
  id              bigint generated always as identity primary key,
  location_id     text not null,      -- OpenAQ location id
  location_name   text,
  city            text,
  latitude        double precision check (latitude between -90 and 90),
  longitude       double precision check (longitude between -180 and 180),
  parameter       text not null
                  check (parameter in ('pm25', 'pm10', 'no2', 'so2', 'o3', 'co', 'nh3')),
  value           double precision not null check (value >= 0),
  unit            text not null,      -- e.g. µg/m³, ppm
  recorded_at     timestamptz not null,
  created_at      timestamptz not null default now(),

  -- Upsert conflict key; also serves per-station trend queries
  -- (location_id = X and parameter = Y, recorded_at range).
  constraint aqi_readings_location_param_time_key unique (location_id, parameter, recorded_at)
);

comment on table public.aqi_readings is
  'OpenAQ v3 pollutant concentrations (not AQI). Fetched periodically, not real-time.';

-- latest readings for one pollutant across all stations (map layer, city comparison)
create index if not exists aqi_readings_parameter_recorded_at_idx
  on public.aqi_readings (parameter, recorded_at desc);

-- ---------------------------------------------------------------------------
-- Row Level Security: the dashboard's publishable key may read, never write.
-- ---------------------------------------------------------------------------
alter table public.events enable row level security;
alter table public.aqi_readings enable row level security;

drop policy if exists "Public read access" on public.events;
create policy "Public read access" on public.events
  for select to anon, authenticated using (true);

drop policy if exists "Public read access" on public.aqi_readings;
create policy "Public read access" on public.aqi_readings
  for select to anon, authenticated using (true);

-- Defence in depth: RLS already blocks writes (no write policies), but also remove
-- the write privileges Supabase grants public-schema tables by default.
revoke insert, update, delete, truncate on public.events from anon, authenticated;
revoke insert, update, delete, truncate on public.aqi_readings from anon, authenticated;
grant select on public.events to anon, authenticated;
grant select on public.aqi_readings to anon, authenticated;

-- Make the new tables visible to the REST API immediately.
notify pgrst, 'reload schema';
