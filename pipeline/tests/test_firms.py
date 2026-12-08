"""fetchers.firms: CSV parsing, confidence filter and MAP_KEY redaction."""

from __future__ import annotations

from typing import Any

import pytest
import requests

import config
from fetchers import firms
from tests.fakes import FakeResp

KEY = "0123456789abcdef0123456789abcdef"
HEADER = (
    "latitude,longitude,bright_ti4,scan,track,acq_date,acq_time,satellite,instrument,"
    "confidence,version,bright_ti5,frp,daynight"
)


def csv_text(*rows: str) -> str:
    return "\n".join([HEADER, *rows]) + "\n"


ROW_N = "30.81234,75.61234,340.1,0.4,0.37,2026-11-05,733,N20,VIIRS,n,2.0NRT,290.2,55.3,D"
ROW_L = "29.1,76.2,300.0,0.4,0.37,2026-11-05,733,N20,VIIRS,l,2.0NRT,280.0,1.2,D"
ROW_H = "22.5,85.1,367.0,0.4,0.37,2026-11-05,2045,N20,VIIRS,h,2.0NRT,300.0,120.0,N"


@pytest.fixture(autouse=True)
def map_key(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(config, "FIRMS_MAP_KEY", KEY)


def serve(monkeypatch: pytest.MonkeyPatch, resp: Any) -> list[str]:
    urls: list[str] = []

    def fake_get(source: str, url: str, **kwargs: Any) -> Any:
        urls.append(url)
        if isinstance(resp, Exception):
            raise resp
        return resp

    monkeypatch.setattr(firms, "get_with_retry", fake_get)
    return urls


def test_rows_parse_and_low_confidence_is_dropped(monkeypatch: pytest.MonkeyPatch) -> None:
    urls = serve(monkeypatch, FakeResp(text=csv_text(ROW_N, ROW_L, ROW_H)))
    rows = firms.fetch()
    assert [r["severity"] for r in rows] == ["high", "extreme"]
    first = rows[0]
    assert (
        first["id"] == "FIRMS-N20-30.81234-75.61234-2026-11-05-0733"
    )  # source strings, padded time
    assert first["started_at"] == "2026-11-05T07:33:00+00:00"
    assert (first["latitude"], first["longitude"]) == (30.81234, 75.61234)
    assert (first["severity_value"], first["severity_unit"]) == (55.3, "MW")
    assert urls[0].endswith("/VIIRS_NOAA20_NRT/68.1,6.5,97.5,37.1/2")


def test_same_detection_gets_the_same_id() -> None:
    row = dict(zip(HEADER.split(","), ROW_N.split(","), strict=True))
    assert firms.transform(row)["id"] == firms.transform(dict(row))["id"]


def test_dated_request_for_backfill(monkeypatch: pytest.MonkeyPatch) -> None:
    urls = serve(monkeypatch, FakeResp(text=csv_text()))
    assert firms.fetch(days=5, date="2026-10-01", product="VIIRS_NOAA20_SP") == []
    assert urls[0].endswith("/VIIRS_NOAA20_SP/68.1,6.5,97.5,37.1/5/2026-10-01")


def test_text_error_with_http_200_fails_without_leaking_key(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    serve(monkeypatch, FakeResp(text=f"Invalid MAP_KEY {KEY}."))
    with pytest.raises(firms.FirmsError) as err:
        firms.fetch()
    assert "not a FIRMS CSV" in str(err.value) and KEY not in str(err.value)


def test_http_error_message_is_redacted(monkeypatch: pytest.MonkeyPatch) -> None:
    serve(monkeypatch, requests.ConnectionError(f"failed: https://firms/api/area/csv/{KEY}/x"))
    with pytest.raises(firms.FirmsError) as err:
        firms.fetch()
    assert KEY not in str(err.value) and "<redacted>" in str(err.value)
    assert err.value.__cause__ is None  # the original (unredacted) exception isn't chained


def test_missing_key_fails_clearly(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(config, "FIRMS_MAP_KEY", None)
    with pytest.raises(firms.FirmsError, match="FIRMS_MAP_KEY is not set"):
        firms.fetch()


@pytest.mark.parametrize(
    ("frp", "expected"), [(5, "low"), (10.1, "medium"), (51, "high"), (101, "extreme")]
)
def test_frp_bands(frp: float, expected: str) -> None:
    assert firms.severity_for(frp) == expected
