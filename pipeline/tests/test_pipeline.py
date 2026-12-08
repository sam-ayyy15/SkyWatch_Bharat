"""pipeline: validate, dedupe and load per source, with failures isolated."""

from __future__ import annotations

import logging
from typing import Any

import pytest

import db
import pipeline
from tests.fakes import FakeSupabase
from tests.test_validate import event


def spec(fetch: Any, name: str = "USGS") -> pipeline.SourceSpec:
    # Identity normalizer: these tests are about the pipeline, not geography.
    return pipeline.SourceSpec(
        name, fetch, "events", ("id",), pipeline.validate_event, lambda row: row
    )


def test_valid_rows_are_upserted_and_invalid_ones_dropped() -> None:
    client = FakeSupabase()
    rows = [event(), event(id="USGS-us2", external_id="us2", latitude=91.7, longitude=26.1)]
    result = pipeline.run_source(spec(lambda: rows), client)
    assert (result.status, result.fetched, result.invalid, result.written) == ("ok", 2, 1, 1)
    assert [r["id"] for r in client.rows("events")] == ["USGS-us1"]
    assert "outside the India bounding box" in result.invalid_samples[0]


def test_duplicates_in_one_fetch_keep_the_last_copy() -> None:
    client = FakeSupabase()
    rows = [event(title="old"), event(title="new")]
    result = pipeline.run_source(spec(lambda: rows), client)
    assert (result.duplicates, result.written) == (1, 1)
    assert client.rows("events")[0]["title"] == "new"


def test_rerun_is_idempotent() -> None:
    client = FakeSupabase()
    rows = [event(), event(id="USGS-us2", external_id="us2")]
    pipeline.run_source(spec(lambda: rows), client)
    snapshot = client.rows("events")
    pipeline.run_source(spec(lambda: rows), client)
    assert client.rows("events") == snapshot


def test_large_loads_are_batched(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(db, "BATCH_SIZE", 2)

    def chunks(items: Any, size: int = 2) -> Any:
        return (items[i : i + size] for i in range(0, len(items), size))

    monkeypatch.setattr(db, "chunks", chunks)
    client = FakeSupabase()
    rows = [event(id=f"USGS-q{i}", external_id=f"q{i}") for i in range(5)]
    pipeline.run_source(spec(lambda: rows), client)
    assert client.requests == [("events", 2), ("events", 2), ("events", 1)]


def test_a_failing_fetch_fails_only_its_source(caplog: pytest.LogCaptureFixture) -> None:
    def broken() -> list[Any]:
        raise ConnectionError("USGS unreachable")

    client = FakeSupabase()
    monkeypatched = {
        "usgs": spec(broken),
        "other": spec(lambda: [event(id="USGS-x", external_id="x")], name="OTHER"),
    }
    with caplog.at_level(logging.ERROR):
        results = [pipeline.run_source(s, client) for s in monkeypatched.values()]
    assert [r.status for r in results] == ["failed", "ok"]
    assert results[0].error == "ConnectionError: USGS unreachable"
    assert [r["id"] for r in client.rows("events")] == ["USGS-x"]


def test_a_failing_load_fails_the_source() -> None:
    result = pipeline.run_source(spec(lambda: [event()]), FakeSupabase(fail_tables={"events"}))
    assert result.status == "failed" and "does not exist" in (result.error or "")


def test_dry_run_writes_nothing() -> None:
    result = pipeline.run_source(spec(lambda: [event()]), None)
    assert (result.status, result.written) == ("ok", 0)


def test_main_exit_codes(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(pipeline, "SOURCES", {"usgs": spec(lambda: [event()])})
    assert pipeline.main(["--dry-run", "--no-log-file"]) == 0

    def broken() -> list[Any]:
        raise RuntimeError("boom")

    monkeypatch.setattr(
        pipeline, "SOURCES", {"usgs": spec(broken), "ok": spec(lambda: [event()], "OK")}
    )
    assert pipeline.main(["--dry-run", "--no-log-file"]) == 1


def test_failed_source_is_retried_at_the_end(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[str] = []

    def flaky() -> list[Any]:
        calls.append("gdacs")
        if len(calls) == 1:
            raise RuntimeError("HTTP 400 after 30 s")
        return [event()]

    def openaq_down() -> list[Any]:
        calls.append("openaq")
        raise RuntimeError("down")

    monkeypatch.setattr(pipeline, "SOURCES", {
        "gdacs": spec(flaky), "openaq": spec(openaq_down, "OpenAQ"),
    })  # fmt: skip
    results = pipeline.run(["gdacs", "openaq"], dry_run=True)
    assert calls == ["gdacs", "openaq", "gdacs"]  # OpenAQ (8-minute source) not retried
    assert [r.status for r in results] == ["ok", "failed"]


def test_missing_credentials_exit_2(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(db.config, "SUPABASE_URL", "")
    assert pipeline.main(["--no-log-file"]) == 2
