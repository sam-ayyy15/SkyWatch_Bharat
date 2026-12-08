-- 002_normalization.sql: place, scope, CPCB units and duplicate links.
--
-- Apply in Supabase: SQL Editor -> paste -> Run. Safe to re-run.
-- Then: uv run python -m tools.renormalize --apply   (normalizes rows loaded before 002)
--
-- events:        state, district, india_distance_km (normalize.py),
--                duplicate_of (dedupe.py), and the events_canonical view.
-- aqi_readings:  value/unit become CPCB units (CO mg/m³, others µg/m³);
--                source_value/source_unit keep what OpenAQ reported; state, district.

-- ---------------------------------------------------------------------------
-- events
-- ---------------------------------------------------------------------------
alter table public.events
  add column if not exists state              text,
  add column if not exists district           text,
  add column if not exists india_distance_km  double precision,
  add column if not exists duplicate_of       text;

comment on column public.events.state is 'Indian state/UT containing the event (geoBoundaries, official boundary); null outside India.';
comment on column public.events.india_distance_km is '0 inside India; otherwise km to the nearest point of India''s boundary.';
comment on column public.events.duplicate_of is 'Set by the pipeline when another source''s row is the same event; that row is canonical.';

alter table public.events drop constraint if exists events_india_distance_nonneg;
alter table public.events add constraint events_india_distance_nonneg
  check (india_distance_km is null or india_distance_km >= 0);

alter table public.events drop constraint if exists events_duplicate_of_fkey;
alter table public.events add constraint events_duplicate_of_fkey
  foreign key (duplicate_of) references public.events (id) on delete set null;

alter table public.events drop constraint if exists events_not_own_duplicate;
alter table public.events add constraint events_not_own_duplicate
  check (duplicate_of is null or duplicate_of <> id);

-- state comparisons and state filters on the map (state = X, time range)
create index if not exists events_state_started_at_idx on public.events (state, started_at desc);

-- What the dashboard reads: one row per real-world event, without the bulky `raw`.
-- security_invoker: the view applies the caller's RLS, not the owner's.
create or replace view public.events_canonical
with (security_invoker = true) as
select id, external_id, source, category, title, description, severity, severity_value,
       severity_unit, status, started_at, closed_at, latitude, longitude, place_name,
       state, district, india_distance_km, geometry, source_url, created_at, updated_at
from public.events
where duplicate_of is null;

comment on view public.events_canonical is
  'Events with cross-source duplicates removed (duplicate_of is null), without raw.';

grant select on public.events_canonical to anon, authenticated;

-- ---------------------------------------------------------------------------
-- aqi_readings
-- ---------------------------------------------------------------------------
alter table public.aqi_readings
  add column if not exists source_value  double precision,
  add column if not exists source_unit   text,
  add column if not exists state         text,
  add column if not exists district      text;

comment on column public.aqi_readings.value is 'Concentration in CPCB units: mg/m³ for co, µg/m³ otherwise (gases converted at 25 °C, 1 atm).';
comment on column public.aqi_readings.source_value is 'Value as OpenAQ reported it, in source_unit.';

-- NOT VALID: enforced for every new or updated row now; rows loaded before 002 are
-- in source units until tools/renormalize.py rewrites them. Validate afterwards with:
--   alter table public.aqi_readings validate constraint aqi_readings_cpcb_unit;
alter table public.aqi_readings drop constraint if exists aqi_readings_cpcb_unit;
alter table public.aqi_readings add constraint aqi_readings_cpcb_unit
  check ((parameter = 'co' and unit = 'mg/m³') or (parameter <> 'co' and unit = 'µg/m³'))
  not valid;

notify pgrst, 'reload schema';
