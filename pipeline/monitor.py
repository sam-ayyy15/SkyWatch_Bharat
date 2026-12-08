"""Run history, freshness checks and alerts.

After every run, `report()`:

1. checks freshness (ingest runs): a source whose last successful run is older than
   STALE_RUN_HOURS (two missed runs), or whose newest data is older than
   STALE_DATA_HOURS (FIRMS, OpenAQ: the source answers but sends nothing new);
2. writes one `pipeline_runs` row per source, plus a `freshness` row;
3. logs changes: a source that was fine and now failed (or became stale), and one
   that recovered;
4. adds GitHub Actions annotations and a job summary table (in Actions), and pings
   the job's Healthchecks.io check, at /fail if any source failed or data is stale.
   Healthchecks.io emails on the change from up to down and back, and when pings stop
   arriving at all (a dead-man's switch: runs that never start cannot report).

Healthchecks.io is optional: set HEALTHCHECKS_URL_INGEST / HEALTHCHECKS_URL_ARCHIVE.

Monitoring never changes the run's exit code and never raises: a broken alert
channel is logged, not fatal.
"""

from __future__ import annotations

import logging
import os
import secrets
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Any, Literal, Protocol

import requests

import config
from fetchers.common import to_utc

logger = logging.getLogger("monitor")

Job = Literal["ingest", "archive"]

STALE_RUN_HOURS = 18  # runs are 8 h apart: two missed runs
STALE_DATA_HOURS = {"FIRMS": 48, "OpenAQ": 24}  # the others can be quiet for weeks
EXPECTED_SOURCES = ("USGS", "EONET", "GDACS", "FIRMS", "OpenAQ")
ERROR_MAX = 500
TIMEOUT = 10


class Result(Protocol):
    """What a run reports per source (pipeline.SourceResult has these fields)."""

    @property
    def source(self) -> str: ...
    @property
    def status(self) -> str: ...
    @property
    def fetched(self) -> int: ...
    @property
    def invalid(self) -> int: ...
    @property
    def out_of_scope(self) -> int: ...
    @property
    def duplicates(self) -> int: ...
    @property
    def written(self) -> int: ...
    @property
    def duration_s(self) -> float: ...
    @property
    def error(self) -> str | None: ...


@dataclass(slots=True)
class StageResult:
    """A Result built here: the freshness check, or an archive run's total."""

    source: str
    status: Literal["ok", "failed"] = "ok"
    fetched: int = 0
    invalid: int = 0
    out_of_scope: int = 0
    duplicates: int = 0
    written: int = 0
    duration_s: float = 0.0
    error: str | None = None


@dataclass(frozen=True, slots=True)
class RunContext:
    run_id: str
    job: Job
    trigger: Literal["schedule", "manual", "local"]
    run_url: str | None
    in_actions: bool

    @classmethod
    def from_env(cls, job: Job, env: Mapping[str, str] | None = None) -> RunContext:
        env = os.environ if env is None else env
        if env.get("GITHUB_ACTIONS") == "true" and env.get("GITHUB_RUN_ID"):
            run = env["GITHUB_RUN_ID"]
            url = f"{env.get('GITHUB_SERVER_URL', 'https://github.com')}/" + (
                f"{env.get('GITHUB_REPOSITORY', '')}/actions/runs/{run}"
            )
            trigger: Literal["schedule", "manual"] = (
                "schedule" if env.get("GITHUB_EVENT_NAME") == "schedule" else "manual"
            )
            run_id = f"gh-{run}-{env.get('GITHUB_RUN_ATTEMPT', '1')}"
            return cls(run_id, job, trigger, url, True)
        return cls(f"local-{secrets.token_hex(6)}", job, "local", None, False)


# ---------------------------------------------------------------------------
# Secrets never leave in an error message
# ---------------------------------------------------------------------------
def _secret_values() -> list[str]:
    values = [
        config.FIRMS_MAP_KEY, config.OPENAQ_API_KEY, config.SUPABASE_SERVICE_KEY,
        os.getenv("HEALTHCHECKS_URL_INGEST"), os.getenv("HEALTHCHECKS_URL_ARCHIVE"),
    ]  # fmt: skip
    return [v for v in values if v and len(v) >= 8]


def clean_error(text: str | None) -> str | None:
    if not text:
        return None
    for secret in _secret_values():
        text = text.replace(secret, "<redacted>")
    return text if len(text) <= ERROR_MAX else text[: ERROR_MAX - 1] + "…"


# ---------------------------------------------------------------------------
# Freshness
# ---------------------------------------------------------------------------
def freshness(
    status_rows: Iterable[Mapping[str, Any]], now: datetime, ok_now: Iterable[str] = ()
) -> StageResult:
    """The freshness stage from `source_status` rows, which predate this run's record;
    `ok_now` are the sources that succeeded in this run."""
    by_source = {row["source"]: row for row in status_rows}
    ok_now = set(ok_now)
    stale: list[str] = []
    for source in EXPECTED_SOURCES:
        row = by_source.get(source, {})
        last_ok = now if source in ok_now else to_utc(row.get("last_success_at"))
        if last_ok is not None and now - last_ok > timedelta(hours=STALE_RUN_HOURS):
            stale.append(f"{source}: no successful run for {_hours(now - last_ok)}")
        newest = to_utc(row.get("newest_data_at"))
        limit = STALE_DATA_HOURS.get(source)
        if limit and newest is not None and now - newest > timedelta(hours=limit):
            stale.append(f"{source}: newest data is {_hours(now - newest)} old")
    result = StageResult("freshness")
    if stale:
        result.status, result.error = "failed", "; ".join(stale)
    return result


def _hours(delta: timedelta) -> str:
    hours = delta.total_seconds() / 3600
    return f"{hours:.0f} h" if hours < 72 else f"{hours / 24:.1f} days"


# ---------------------------------------------------------------------------
# Change detection
# ---------------------------------------------------------------------------
def changes(previous: Mapping[str, str], results: Sequence[Result]) -> list[str]:
    """Lines for sources whose status changed since their last recorded run.

    A first-ever failure counts as a change; a first-ever success does not.
    """
    lines = []
    for r in results:
        before = previous.get(r.source)
        if r.status == "failed" and before != "failed":
            what = "is stale" if r.source == "freshness" else "failed"
            lines.append(f"❌ {r.source} {what}: {clean_error(r.error)}")
        elif r.status == "ok" and before == "failed":
            what = "data is fresh again" if r.source == "freshness" else "recovered"
            lines.append(f"✅ {r.source} {what}")
    return lines


# ---------------------------------------------------------------------------
# Supabase
# ---------------------------------------------------------------------------
def previous_statuses(client: Any, sources: Iterable[str]) -> dict[str, str]:
    """Each source's most recent recorded status."""
    wanted = list(dict.fromkeys(sources))
    rows = (
        client.table("pipeline_runs").select("source,status").in_("source", wanted)
        .order("finished_at", desc=True).limit(20 * len(wanted)).execute().data
    )  # fmt: skip
    latest: dict[str, str] = {}
    for row in rows:
        latest.setdefault(row["source"], row["status"])
    return latest


def run_rows(ctx: RunContext, results: Sequence[Result], now: datetime) -> list[dict[str, Any]]:
    rows = []
    for r in results:
        end = getattr(r, "finished_at", None) or now
        rows.append({
            "run_id": ctx.run_id, "job": ctx.job, "source": r.source, "status": r.status,
            "started_at": (end - timedelta(seconds=r.duration_s)).isoformat(),
            "finished_at": end.isoformat(), "fetched": r.fetched, "invalid": r.invalid,
            "out_of_scope": r.out_of_scope, "duplicates": r.duplicates, "written": r.written,
            "error": clean_error(r.error), "trigger": ctx.trigger, "run_url": ctx.run_url,
        })  # fmt: skip
    return rows


def record(client: Any, rows: list[dict[str, Any]], tries: int = 2) -> bool:
    """Write the run's rows. An upsert on (run_id, job, source), so a retry after a lost
    reply (seen live: committed, then a read timeout) cannot duplicate them."""
    for attempt in range(1, tries + 1):
        try:
            client.table("pipeline_runs").upsert(rows, on_conflict="run_id,job,source").execute()
            return True
        except Exception:
            if attempt == tries:
                raise
            logger.warning("monitor: recording the run failed; retrying once")
    return False


# ---------------------------------------------------------------------------
# Channels
# ---------------------------------------------------------------------------
def summary_table(ctx: RunContext, results: Sequence[Result]) -> str:
    lines = [
        f"### SkyWatch {ctx.job} run `{ctx.run_id}`", "",
        "| Source | Status | Fetched | Invalid | Out of scope | Written | Time | Error |",
        "|---|---|---:|---:|---:|---:|---:|---|",
    ]  # fmt: skip
    for r in results:
        icon = "✅" if r.status == "ok" else "❌"
        error = (clean_error(r.error) or "").replace("|", "\\|").replace("\n", " ")
        lines.append(
            f"| {r.source} | {icon} {r.status} | {r.fetched} | {r.invalid} | {r.out_of_scope} "
            f"| {r.written} | {r.duration_s:.1f}s | {error} |"
        )
    return "\n".join(lines) + "\n"


def github_actions(ctx: RunContext, results: Sequence[Result]) -> None:
    if not ctx.in_actions:
        return
    for r in results:
        if r.status == "failed":
            message = (clean_error(r.error) or "failed").replace("\n", " ")
            print(f"::error title={ctx.job}: {r.source} failed::{message}", flush=True)
    path = os.getenv("GITHUB_STEP_SUMMARY")
    if path:
        with open(path, "a", encoding="utf-8") as fh:
            fh.write(summary_table(ctx, results))


def healthchecks(ctx: RunContext, failed: bool, body: str) -> None:
    url = os.getenv(f"HEALTHCHECKS_URL_{ctx.job.upper()}", "").strip()
    if not url:
        return
    if not url.startswith("https://"):
        logger.error("HEALTHCHECKS_URL_%s must be an https URL; not pinging", ctx.job.upper())
        return
    target = url.rstrip("/") + ("/fail" if failed else "")
    requests.post(target, data=body.encode()[:10_000], timeout=TIMEOUT).raise_for_status()


# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------
@dataclass(slots=True)
class Report:
    results: list[Result] = field(default_factory=list)
    alerts: list[str] = field(default_factory=list)
    recorded: bool = False


def report(
    client: Any | None, job: Job, results: Sequence[Result], *,
    now: datetime | None = None, ctx: RunContext | None = None,
) -> Report:  # fmt: skip
    """Record, check freshness and alert. Never raises. client=None (dry run) only logs."""
    now = now or datetime.now(UTC)
    ctx = ctx or RunContext.from_env(job)
    out = Report(list(results))
    if client is None:
        return out

    def attempt(what: str, action: Any) -> Any:
        try:
            return action()
        except Exception as exc:
            logger.error(
                "monitor: %s failed: %s", what, clean_error(f"{type(exc).__name__}: {exc}")
            )
            return None

    if job == "ingest":
        status_rows = attempt(
            "freshness check", lambda: client.table("source_status").select("*").execute().data
        )
        if status_rows is not None:
            ok_now = [r.source for r in results if r.status == "ok"]
            out.results.append(freshness(status_rows, now, ok_now))

    previous = attempt("reading run history", lambda: previous_statuses(
        client, [r.source for r in out.results])) or {}  # fmt: skip
    rows = run_rows(ctx, out.results, now)
    out.recorded = bool(attempt("recording the run", lambda: record(client, rows)))
    out.alerts = changes(previous, out.results)

    failed = any(r.status == "failed" for r in out.results)
    for line in out.alerts:
        (logger.error if line.startswith("❌") else logger.info)("alert: %s", line)
    attempt("GitHub Actions summary", lambda: github_actions(ctx, out.results))
    attempt("Healthchecks ping", lambda: healthchecks(ctx, failed, summary_table(ctx, out.results)))
    return out
