-- 003: run history for monitoring, alerts and the dashboard's pipeline status page.
-- Apply in the Supabase SQL editor after 002. Safe to re-run.
--
-- One row per source (plus the dedupe, freshness and archive stages) per run, written
-- by the pipeline with the service key. The public key can read it: the dashboard
-- shows last run, last success and freshness per source. Error text is redacted of
-- every configured secret and truncated before it is written.

create table if not exists public.pipeline_runs (
  id            bigint generated always as identity primary key,
  run_id        text        not null,  -- gh-<run id>-<attempt>, or local-<random>
  job           text        not null,
  source        text        not null,  -- USGS, EONET, GDACS, FIRMS, OpenAQ, dedupe, freshness, archive
  status        text        not null,
  started_at    timestamptz not null,
  finished_at   timestamptz not null,
  fetched       integer     not null default 0,
  invalid       integer     not null default 0,
  out_of_scope  integer     not null default 0,
  duplicates    integer     not null default 0,
  written       integer     not null default 0,
  error         text,
  trigger       text        not null,
  run_url       text,
  created_at    timestamptz not null default now(),
  constraint pipeline_runs_job check (job in ('ingest', 'archive')),
  constraint pipeline_runs_status check (status in ('ok', 'failed')),
  constraint pipeline_runs_trigger check (trigger in ('schedule', 'manual', 'local')),
  constraint pipeline_runs_counts_nonneg check (
    fetched >= 0 and invalid >= 0 and out_of_scope >= 0 and duplicates >= 0 and written >= 0
  ),
  constraint pipeline_runs_finished_after_started check (finished_at >= started_at),
  constraint pipeline_runs_error_length check (char_length(error) <= 500),
  constraint pipeline_runs_one_row_per_source unique (run_id, job, source)
);

-- Serves "latest run per source" (alerts, source_status) and retention deletes.
create index if not exists pipeline_runs_source_finished_idx
  on public.pipeline_runs (source, finished_at desc);

alter table public.pipeline_runs enable row level security;

drop policy if exists "Public read access" on public.pipeline_runs;
create policy "Public read access" on public.pipeline_runs
  for select to anon, authenticated using (true);

revoke insert, update, delete, truncate on public.pipeline_runs from anon, authenticated;
grant select on public.pipeline_runs to anon, authenticated;

-- Per source: the latest run, the latest successful run, and the newest data held.
-- security_invoker: the view runs with the caller's rights, so RLS still applies.
create or replace view public.source_status with (security_invoker = true) as
select
  s.source,
  last_run.status        as last_status,
  last_run.finished_at   as last_run_at,
  last_run.error         as last_error,
  last_run.run_url       as last_run_url,
  last_ok.finished_at    as last_success_at,
  last_ok.written        as last_success_written,
  case
    when s.source = 'OpenAQ' then (select max(recorded_at) from public.aqi_readings)
    else (select max(e.started_at) from public.events e where e.source = s.source)
  end                    as newest_data_at
from (select distinct source from public.pipeline_runs) s
left join lateral (
  select r.status, r.finished_at, r.error, r.run_url
  from public.pipeline_runs r
  where r.source = s.source
  order by r.finished_at desc
  limit 1
) last_run on true
left join lateral (
  select r.finished_at, r.written
  from public.pipeline_runs r
  where r.source = s.source and r.status = 'ok'
  order by r.finished_at desc
  limit 1
) last_ok on true;

grant select on public.source_status to anon, authenticated;

-- aqi_readings has no index starting with recorded_at alone; max(recorded_at) above
-- and archive.py's retention scan both use one.
create index if not exists aqi_readings_recorded_at_idx
  on public.aqi_readings (recorded_at desc);

notify pgrst, 'reload schema';
