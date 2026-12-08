"""monitor: freshness, change-only alerts, secret redaction, channels."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

import pytest

import config
import monitor
from monitor import RunContext, StageResult
from tests.fakes import FakeResp, FakeSupabase

NOW = datetime(2026, 12, 8, 6, tzinfo=UTC)
CTX = RunContext("gh-1-1", "ingest", "schedule", "https://github.com/o/r/actions/runs/1", True)


def ago(hours: float) -> str:
    return (NOW - timedelta(hours=hours)).isoformat()


def status(source: str, ok_hours: float, data_hours: float) -> dict[str, Any]:
    return {"source": source, "last_success_at": ago(ok_hours), "newest_data_at": ago(data_hours)}


# -- freshness ---------------------------------------------------------------------
def test_fresh_sources_pass() -> None:
    rows = [status(s, 8, 3) for s in monitor.EXPECTED_SOURCES]
    assert monitor.freshness(rows, NOW).status == "ok"


def test_missed_runs_and_old_data_are_stale() -> None:
    rows = [status("USGS", 30, 900), status("FIRMS", 8, 60), status("GDACS", 8, 2000)]
    result = monitor.freshness(rows, NOW)
    assert result.status == "failed" and result.error is not None
    assert "USGS: no successful run for 30 h" in result.error
    assert "FIRMS: newest data is 60 h old" in result.error
    assert "GDACS" not in result.error  # quiet sources: no data-age limit


def test_a_success_in_this_run_counts_as_fresh() -> None:
    assert monitor.freshness([status("USGS", 30, 1)], NOW, ok_now=["USGS"]).status == "ok"


def test_a_source_never_run_is_not_stale() -> None:
    assert monitor.freshness([], NOW).status == "ok"  # first ever run


# -- alerts on change only ---------------------------------------------------------
@pytest.mark.parametrize(
    ("before", "now", "alert"),
    [
        (None, "failed", "❌"), ("ok", "failed", "❌"), ("failed", "failed", None),
        ("failed", "ok", "✅"), ("ok", "ok", None), (None, "ok", None),
    ],
)  # fmt: skip
def test_alerts_only_when_status_changes(before: str | None, now: str, alert: str | None) -> None:
    result = StageResult("FIRMS", now, error="boom" if now == "failed" else None)  # type: ignore[arg-type]
    lines = monitor.changes({"FIRMS": before} if before else {}, [result])
    assert [line[0] for line in lines] == ([alert] if alert else [])


def test_secrets_are_redacted_and_errors_truncated(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(config, "FIRMS_MAP_KEY", "abcdef0123456789")
    cleaned = monitor.clean_error("GET /api/abcdef0123456789/x failed " + "y" * 600)
    assert cleaned is not None and "abcdef0123456789" not in cleaned and len(cleaned) == 500


# -- report ------------------------------------------------------------------------
@pytest.fixture
def posts(monkeypatch: pytest.MonkeyPatch) -> list[tuple[str, Any]]:
    sent: list[tuple[str, Any]] = []

    def fake_post(url: str, **kwargs: Any) -> FakeResp:
        sent.append((url, kwargs.get("json") or kwargs.get("data")))
        return FakeResp(status=204)

    monkeypatch.setattr(monitor.requests, "post", fake_post)
    monkeypatch.setenv("HEALTHCHECKS_URL_INGEST", "https://hc-ping.com/uuid")
    return sent


def client_with(statuses: list[dict[str, Any]]) -> FakeSupabase:
    client = FakeSupabase()
    client.tables["source_status"] = {(r["source"],): r for r in statuses}
    return client


def test_report_records_logs_changes_once_and_pings(
    posts: list[tuple[str, Any]], tmp_path: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    summary = tmp_path / "summary.md"
    monkeypatch.setenv("GITHUB_STEP_SUMMARY", str(summary))
    client = client_with([status(s, 8, 3) for s in monitor.EXPECTED_SOURCES])
    failed = StageResult("GDACS", "failed", error="HTTPError: 503")

    first = monitor.report(client, "ingest", [failed], now=NOW, ctx=CTX)
    assert first.recorded and [r["source"] for r in client.rows("pipeline_runs")] == [
        "GDACS", "freshness",
    ]  # fmt: skip
    assert first.alerts == ["❌ GDACS failed: HTTPError: 503"]
    assert [url for url, _ in posts] == ["https://hc-ping.com/uuid/fail"]
    assert b"| GDACS |" in posts[0][1]  # the summary table is the ping body
    assert "| GDACS | ❌ failed |" in summary.read_text()

    posts.clear()  # the next run fails the same way: recorded and pinged, not re-logged
    later = monitor.report(client, "ingest", [failed], now=NOW + timedelta(hours=8),
                           ctx=RunContext("gh-2-1", "ingest", "schedule", None, True))  # fmt: skip
    assert later.alerts == [] and [u for u, _ in posts] == ["https://hc-ping.com/uuid/fail"]


def test_report_survives_a_broken_database_and_channel(
    posts: list[tuple[str, Any]], monkeypatch: pytest.MonkeyPatch
) -> None:
    def boom(*_a: Any, **_k: Any) -> Any:
        raise RuntimeError("relation pipeline_runs does not exist")

    monkeypatch.setattr(monitor.requests, "post", boom)
    client = FakeSupabase(fail_tables={"pipeline_runs"})
    client.table = boom  # type: ignore[method-assign]
    out = monitor.report(client, "ingest", [StageResult("USGS")], now=NOW, ctx=CTX)
    assert not out.recorded  # logged, never raised


def test_dry_run_records_nothing(posts: list[tuple[str, Any]]) -> None:
    assert monitor.report(None, "ingest", [StageResult("USGS")], now=NOW, ctx=CTX).alerts == []
    assert posts == []


def test_run_context_from_github_env() -> None:
    env = {"GITHUB_ACTIONS": "true", "GITHUB_RUN_ID": "42", "GITHUB_RUN_ATTEMPT": "2",
           "GITHUB_EVENT_NAME": "workflow_dispatch", "GITHUB_REPOSITORY": "o/r"}  # fmt: skip
    ctx = RunContext.from_env("ingest", env)
    assert (ctx.run_id, ctx.trigger, ctx.run_url) == (
        "gh-42-2", "manual", "https://github.com/o/r/actions/runs/42",
    )  # fmt: skip
    assert RunContext.from_env("archive", {}).trigger == "local"


def test_recording_retries_without_duplicating(monkeypatch: pytest.MonkeyPatch) -> None:
    client = FakeSupabase()
    real_table = client.table
    calls = {"n": 0}

    def flaky(name: str) -> Any:
        query = real_table(name)
        calls["n"] += 1
        if calls["n"] == 1:  # first write commits, then the reply is lost
            run = query.execute

            def commit_then_timeout() -> Any:
                run()
                raise TimeoutError("The read operation timed out")

            query.execute = commit_then_timeout  # type: ignore[method-assign]
        return query

    monkeypatch.setattr(client, "table", flaky)
    rows = monitor.run_rows(CTX, [StageResult("USGS"), StageResult("FIRMS")], NOW)
    assert monitor.record(client, rows)
    assert sorted(r["source"] for r in client.rows("pipeline_runs")) == ["FIRMS", "USGS"]
