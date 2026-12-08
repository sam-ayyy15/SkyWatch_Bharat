"""Place points in India: state, district and distance from India's boundary.

Boundaries: data/india_districts.geojson and data/india_outline.geojson, built by
tools/build_boundaries.py from geoBoundaries (India's official boundary, ODbL 1.0).
"""

from __future__ import annotations

import json
import math
from collections.abc import Iterator, Mapping
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any

import numpy as np
import shapely
from numpy.typing import NDArray
from shapely import STRtree
from shapely.geometry import Point, shape
from shapely.geometry.base import BaseGeometry

from config import COAST_TOLERANCE_KM

DATA = Path(__file__).resolve().parent / "data"
EARTH_RADIUS_KM = 6371.0
KM_PER_DEG = math.pi / 180 * EARTH_RADIUS_KM


@dataclass(frozen=True, slots=True)
class Place:
    state: str | None
    district: str | None
    km_from_india: float  # 0 inside India (or within the coast tolerance)

    @property
    def in_india(self) -> bool:
        return self.km_from_india == 0


def geojson_points(geometry: Mapping[str, Any]) -> Iterator[tuple[float, float]]:
    """(lat, lon) of every Point in a Point or GeometryCollection (polygons skipped)."""
    if geometry.get("type") == "Point":
        lon, lat = geometry["coordinates"][:2]
        yield float(lat), float(lon)
    for part in geometry.get("geometries") or []:
        yield from geojson_points(part)


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * EARTH_RADIUS_KM * math.asin(math.sqrt(a))


class IndiaGeo:
    def __init__(self, data_dir: Path = DATA) -> None:
        features = json.loads((data_dir / "india_districts.geojson").read_text("utf-8"))["features"]
        self.names: list[tuple[str, str]] = [
            (f["properties"]["state"], f["properties"]["district"]) for f in features
        ]
        geoms = [shape(f["geometry"]) for f in features]
        for g in geoms:
            shapely.prepare(g)
        self.districts: list[BaseGeometry] = geoms
        self.tree = STRtree(geoms)
        outline = json.loads((data_dir / "india_outline.geojson").read_text("utf-8"))
        self.outline: BaseGeometry = shape(outline["features"][0]["geometry"])
        shapely.prepare(self.outline)

    def km_from_outline(self, lat: float, lon: float) -> float:
        """Distance (km) from the point to India's outline; 0 inside.

        Equirectangular projection centred on the point: within ~1% at a few hundred
        km, plenty for scope checks of 100 km.
        """
        point = Point(lon, lat)
        if self.outline.contains(point):
            return 0.0
        k = math.cos(math.radians(lat))

        def to_local_km(coords: NDArray[np.float64]) -> NDArray[np.float64]:
            out = coords.copy()
            out[:, 0] = (coords[:, 0] - lon) * k * KM_PER_DEG
            out[:, 1] = (coords[:, 1] - lat) * KM_PER_DEG
            return out

        local = shapely.transform(self.outline, to_local_km)
        return float(shapely.distance(local, Point(0, 0)))

    def locate(self, lat: float, lon: float) -> Place:
        point = Point(lon, lat)
        for i in self.tree.query(point, predicate="intersects"):
            state, district = self.names[int(i)]
            return Place(state, district, 0.0)
        km = self.km_from_outline(lat, lon)
        if km <= COAST_TOLERANCE_KM:  # just off the simplified coast or border
            state, district = self.names[int(self.tree.nearest(point))]
            return Place(state, district, 0.0)
        return Place(None, None, round(km, 1))


@lru_cache(maxsize=1)
def india() -> IndiaGeo:
    """The boundaries, loaded once per process (~1 s)."""
    return IndiaGeo()
