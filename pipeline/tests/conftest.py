"""Test-wide guards: no test may reach the network."""

from __future__ import annotations

from typing import Any

import pytest
import requests


@pytest.fixture(autouse=True)
def no_network(monkeypatch: pytest.MonkeyPatch) -> None:
    def blocked(*args: Any, **kwargs: Any) -> None:
        raise AssertionError("tests must not make real HTTP requests; fake get_with_retry")

    monkeypatch.setattr(requests, "get", blocked)
