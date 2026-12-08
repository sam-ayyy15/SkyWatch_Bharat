-- 004: read-only views and one function for the dashboard. Apply after 003.
-- Safe to re-run.
--
-- The dashboard reads with the publishable key, so everything here is
-- security_invoker (views) or SECURITY INVOKER (function): Row Level Security on the
-- underlying tables still applies. Nothing here can write.
--
-- Days are calendar days in India Standard Time, the dashboard's audience.

-- Events per day, source, category and state (canonical events only: cross-source
-- duplicates are excluded). Feeds the overview counts and event-frequency charts.
create or replace view public.events_daily with (security_invoker = true) as
select
  (started_at at time zone 'Asia/Kolkata')::date                 as day,
  source,
  category,
  coalesce(state, 'Outside India')                               as state,
  count(*)::int                                                  as events,
  count(*) filter (where severity in ('high', 'extreme'))::int   as severe
from public.events_canonical
group by 1, 2, 3, 4;

grant select on public.events_daily to anon, authenticated;

-- The latest reading per station and pollutant, from the last 4 days (OpenAQ
-- readings older than 96 h are not current). Feeds the map's pollution layer and
-- city/state comparisons.
create or replace view public.aqi_latest with (security_invoker = true) as
select distinct on (location_id, parameter)
  location_id, location_name, city, state, district, latitude, longitude,
  parameter, value, unit, recorded_at
from public.aqi_readings
where recorded_at > now() - interval '4 days'
order by location_id, parameter, recorded_at desc;

grant select on public.aqi_latest to anon, authenticated;

-- Daily concentration statistics per city and pollutant. `readings` says how much
-- the day's figures rest on: an official 24-hour average (CPCB) needs at least 16
-- hourly values, and the dashboard only calls a value an AQI input when it has them.
create or replace view public.aqi_city_daily with (security_invoker = true) as
select
  (recorded_at at time zone 'Asia/Kolkata')::date   as day,
  state,
  city,
  parameter,
  unit,
  round(avg(value)::numeric, 2)::float8             as mean,
  round(max(value)::numeric, 2)::float8             as max,
  count(*)::int                                     as readings,
  count(distinct location_id)::int                  as stations
from public.aqi_readings
group by 1, 2, 3, 4, 5;

grant select on public.aqi_city_daily to anon, authenticated;

-- The same per state, for state comparisons (fewer rows to send).
create or replace view public.aqi_state_daily with (security_invoker = true) as
select
  (recorded_at at time zone 'Asia/Kolkata')::date   as day,
  state,
  parameter,
  unit,
  round(avg(value)::numeric, 2)::float8             as mean,
  round(max(value)::numeric, 2)::float8             as max,
  count(*)::int                                     as readings,
  count(distinct location_id)::int                  as stations
from public.aqi_readings
where state is not null
group by 1, 2, 3, 4;

grant select on public.aqi_state_daily to anon, authenticated;

-- Fire hotspots as one compact JSON array: [[lon, lat, frp_mw, epoch_s, state], ...].
-- A week of hotspots is ~10,000 points: one ~300 kB response instead of ten pages of
-- full rows. Capped at 30 days (FIRMS retention).
create or replace function public.fire_points(days integer default 7)
returns json
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(json_agg(json_build_array(
           round(e.longitude::numeric, 4),
           round(e.latitude::numeric, 4),
           e.severity_value,
           extract(epoch from e.started_at)::bigint,
           e.state
         ) order by e.started_at), '[]'::json)
  from public.events e
  where e.source = 'FIRMS'
    and e.started_at > now() - make_interval(days => least(greatest(days, 1), 30));
$$;

revoke all on function public.fire_points(integer) from public;
grant execute on function public.fire_points(integer) to anon, authenticated;

notify pgrst, 'reload schema';
