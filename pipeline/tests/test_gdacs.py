"""fetchers.gdacs: India filter, paging, severity and closing."""

from __future__ import annotations

from typing import Any

import pytest

from fetchers import gdacs
from tests.fakes import FakeResp


def feature(event_type: str = "TC", eventid: int = 1001346, **props: Any) -> dict[str, Any]:
    p: dict[str, Any] = {
        "eventtype": event_type, "eventid": eventid, "name": "Tropical Cyclone MURASU-26",
        "alertlevel": "Red", "alertscore": 3, "fromdate": "2026-11-01T00:00:00",
        "todate": "2026-11-03T06:00:00", "iscurrent": "false", "country": "India",
        "affectedcountries": [{"iso3": "IND", "countryname": "India"}],
        "severitydata": {"severity": 157.4064, "severitytext": "max wind 157 km/h",
                         "severityunit": "km/h"},
        "url": {"report": "https://www.gdacs.org/report.aspx?eventid=1001346"},
        "htmldescription": "<p>big</p>",
    }  # fmt: skip
    p.update(props)
    return {
        "type": "Feature",
        "properties": p,
        "geometry": {"type": "Point", "coordinates": [80.2, 15.8]},
    }


def test_cyclone_row() -> None:
    row = gdacs.transform(feature())
    assert row is not None
    assert (row["id"], row["external_id"]) == ("GDACS-TC-1001346", "TC-1001346")
    assert (row["category"], row["severity"]) == ("cyclone", "extreme")
    assert (row["severity_value"], row["severity_unit"]) == (157.4064, "km/h")
    assert row["started_at"] == "2026-11-01T00:00:00+00:00"  # naive GDACS time read as UTC
    assert (row["status"], row["closed_at"]) == ("closed", "2026-11-03T06:00:00+00:00")
    assert (row["latitude"], row["longitude"]) == (15.8, 80.2)
    assert "htmldescription" not in row["raw"]


def test_current_event_is_open() -> None:
    row = gdacs.transform(feature(iscurrent="true"))
    assert row is not None and (row["status"], row["closed_at"]) == ("open", None)


def test_flood_without_a_measure_has_null_severity_value() -> None:
    row = gdacs.transform(
        feature("FL", alertlevel="Green",
                severitydata={"severity": 0.0, "severitytext": "Magnitude 0 ", "severityunit": ""})
    )  # fmt: skip
    assert row is not None
    assert (row["category"], row["severity"]) == ("flood", "medium")
    assert (row["severity_value"], row["severity_unit"]) == (None, None)


def test_indonesia_matches_country_ind_but_is_dropped() -> None:
    indonesia = feature(affectedcountries=[{"iso3": "IDN"}], iso3="IDN")
    assert gdacs.transform(indonesia) is None


def test_multi_country_event_affecting_india_is_kept() -> None:
    multi = feature("DR", affectedcountries=[{"iso3": "BGD"}, {"iso3": "IND"}])
    row = gdacs.transform(multi)
    assert row is not None and row["category"] == "drought"


@pytest.mark.parametrize("event_type", ["EQ", "WF"])
def test_types_covered_by_other_sources_are_dropped(event_type: str) -> None:
    assert gdacs.transform(feature(event_type)) is None


def test_pages_until_204(monkeypatch: pytest.MonkeyPatch) -> None:
    full_page = [feature(eventid=i) for i in range(gdacs.PAGE_SIZE)]
    pages = {1: FakeResp({"features": full_page}), 2: FakeResp(None, 204, text="")}
    seen: list[int] = []

    def fake_get(source: str, url: str, *, params: dict[str, Any], **kw: Any) -> FakeResp:
        seen.append(params["pageNumber"])
        return pages[params["pageNumber"]]

    monkeypatch.setattr(gdacs, "get_with_retry", fake_get)
    assert len(gdacs.fetch()) == gdacs.PAGE_SIZE
    assert seen == [1, 2]


def test_http_errors_are_retried_with_growing_waits(monkeypatch: pytest.MonkeyPatch) -> None:
    slow = FakeResp(None, 400, text="Bad Request")  # a slow uncached search, cut off
    answers = [slow, slow, FakeResp({"features": [feature()]})]
    sleeps: list[float] = []
    monkeypatch.setattr(gdacs, "get_with_retry", lambda *a, **k: answers.pop(0))
    monkeypatch.setattr(gdacs.time, "sleep", sleeps.append)
    assert len(gdacs.fetch()) == 1
    assert sleeps == list(gdacs.GDACS_HTTP_RETRY_WAITS_S[:2])


def test_persistent_http_error_fails_the_source(monkeypatch: pytest.MonkeyPatch) -> None:
    import requests

    monkeypatch.setattr(gdacs, "get_with_retry", lambda *a, **k: FakeResp(None, 503, text="x"))
    monkeypatch.setattr(gdacs.time, "sleep", lambda s: None)
    with pytest.raises(requests.HTTPError):
        gdacs.fetch()
