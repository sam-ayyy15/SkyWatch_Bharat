"""Build data/india_districts.geojson and data/india_outline.geojson.

One-off; rerun only to change the source release or the simplification.

    B=https://github.com/wmgeolab/geoBoundaries/raw/9469f09/releaseData/gbOpen/IND
    curl -L -o /tmp/ind_adm2.geojson $B/ADM2/geoBoundaries-IND-ADM2_simplified.geojson
    curl -L -o /tmp/ind_adm1.geojson $B/ADM1/geoBoundaries-IND-ADM1_simplified.geojson
    uv run python -m tools.build_boundaries /tmp/ind_adm2.geojson /tmp/ind_adm1.geojson

Source: geoBoundaries gbOpen IND, release commit 9469f09. It follows India's official
boundary. ADM2 districts: LGD via Pathways Data, ODbL 1.0. ADM1 states: DataMeet /
Election Commission of India, CC BY 2.5 IN. The outputs are derived databases and are
shared under ODbL 1.0; attribution in data/README.md.

The district file has no state field: each district gets the state whose polygon
contains a point inside it (the nearest state for coastal slivers outside every state).
"""

from __future__ import annotations

import json
import sys
import unicodedata
from collections import Counter
from pathlib import Path
from typing import Any

import shapely
from shapely import STRtree
from shapely.geometry import Polygon, mapping, shape
from shapely.geometry.base import BaseGeometry

DATA = Path(__file__).resolve().parent.parent / "data"
DISTRICT_TOLERANCE_DEG = 0.003  # ~300 m: enough to place a 375 m FIRMS pixel
OUTLINE_TOLERANCE_DEG = 0.01  # ~1 km: used only for distance-from-India
PRECISION = 4  # decimal places, ~11 m

# Source quirks. "DATA NOT AVAILABLE" is the unnamed Gilgit-Baltistan / PoK polygon,
# inside India's official boundary and filed under Ladakh.
NAME_FIXES = {
    "Hydrabad": "Hyderabad",
    "Leh(Ladakh)": "Leh",
    "Kadapa(YSR)": "Kadapa (YSR)",
    "DATA NOT AVAILABLE": "Gilgit-Baltistan / PoK",
}


def ascii_name(name: str) -> str:
    """'Bihār' -> 'Bihar', whitespace collapsed, known typos fixed."""
    decomposed = unicodedata.normalize("NFKD", name)
    plain = " ".join("".join(c for c in decomposed if not unicodedata.combining(c)).split())
    return NAME_FIXES.get(plain, plain)


def load(path: str) -> list[tuple[str, BaseGeometry]]:
    with open(path, encoding="utf-8") as f:
        features = json.load(f)["features"]
    return [(ascii_name(f["properties"]["shapeName"]), shape(f["geometry"])) for f in features]


def finish(geom: BaseGeometry, tolerance: float) -> BaseGeometry:
    simplified = geom.simplify(tolerance, preserve_topology=True)
    return shapely.set_precision(shapely.make_valid(simplified), 10**-PRECISION)


def without_holes(geom: BaseGeometry) -> BaseGeometry:
    parts = getattr(geom, "geoms", [geom])
    return shapely.union_all([Polygon(p.exterior) for p in parts if isinstance(p, Polygon)])


def main(adm2_path: str, adm1_path: str) -> None:
    districts, states = load(adm2_path), load(adm1_path)
    state_tree = STRtree([g for _, g in states])

    features: list[dict[str, Any]] = []
    nearest_used = 0
    for name, geom in districts:
        point = geom.representative_point()
        hits = [i for i in state_tree.query(point) if states[i][1].contains(point)]
        if hits:
            state = states[hits[0]][0]
        else:
            state = states[int(state_tree.nearest(point))][0]
            nearest_used += 1
        features.append({
            "type": "Feature",
            "properties": {"district": name, "state": state},
            "geometry": mapping(finish(geom, DISTRICT_TOLERANCE_DEG)),
        })  # fmt: skip

    outline = finish(
        without_holes(shapely.union_all([g for _, g in districts])), OUTLINE_TOLERANCE_DEG
    )

    DATA.mkdir(exist_ok=True)
    out_districts = DATA / "india_districts.geojson"
    out_outline = DATA / "india_outline.geojson"
    out_districts.write_text(
        json.dumps({"type": "FeatureCollection", "features": features}, separators=(",", ":"))
    )
    out_outline.write_text(
        json.dumps(
            {
                "type": "FeatureCollection",
                "features": [
                    {
                        "type": "Feature",
                        "properties": {"name": "India"},
                        "geometry": mapping(outline),
                    }
                ],
            },
            separators=(",", ":"),
        )
    )

    per_state = Counter(f["properties"]["state"] for f in features)
    print(f"{len(features)} districts in {len(per_state)} states/UTs "
          f"({nearest_used} placed by nearest state)")  # fmt: skip
    print(f"{out_districts.name}: {out_districts.stat().st_size / 1e6:.2f} MB, "
          f"{out_outline.name}: {out_outline.stat().st_size / 1e6:.2f} MB")  # fmt: skip
    print("states:", ", ".join(sorted(per_state)))


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2])
