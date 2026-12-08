"""fetchers.http.get_with_retry: retries timeouts and connection errors, nothing else."""

from __future__ import annotations

from typing import Any

import pytest
import requests

from fetchers import http


@pytest.fixture
def failing(monkeypatch: pytest.MonkeyPatch) -> dict[str, list[Any]]:
    """Every request times out; records each call and each backoff wait."""
    state: dict[str, list[Any]] = {"calls": [], "sleeps": []}

    def fake_get(url: str, **kwargs: Any) -> None:
        state["calls"].append(kwargs)
        raise requests.exceptions.ReadTimeout("read timed out")

    monkeypatch.setattr(http.requests, "get", fake_get)
    monkeypatch.setattr(http.time, "sleep", state["sleeps"].append)
    return state


def test_timeout_is_retried_with_backoff_then_raised(failing: dict[str, list[Any]]) -> None:
    with pytest.raises(requests.exceptions.Timeout):
        http.get_with_retry("X", "https://example.invalid")
    assert len(failing["calls"]) == len(http.RETRY_BACKOFF_SECONDS) + 1
    assert failing["sleeps"] == list(http.RETRY_BACKOFF_SECONDS)
    assert failing["calls"][0]["timeout"] == http.DEFAULT_TIMEOUT_S


def test_user_agent_is_sent_and_caller_headers_kept(failing: dict[str, list[Any]]) -> None:
    with pytest.raises(requests.exceptions.Timeout):
        http.get_with_retry("X", "https://example.invalid", headers={"X-API-Key": "k"})
    headers = failing["calls"][0]["headers"]
    assert headers["User-Agent"].startswith("SkyWatchBharat-ETL/")
    assert headers["X-API-Key"] == "k"


def test_http_error_status_is_returned_not_retried(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[str] = []

    class Resp:
        status_code = 503

    def fake_get(url: str, **kwargs: Any) -> Resp:
        calls.append(url)
        return Resp()

    monkeypatch.setattr(http.requests, "get", fake_get)
    assert http.get_with_retry("X", "https://example.invalid").status_code == 503
    assert len(calls) == 1
