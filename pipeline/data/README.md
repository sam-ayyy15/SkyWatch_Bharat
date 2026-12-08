# Pipeline reference data

## india_districts.geojson

India's 735 districts, each with its state or union territory (36). Used by `geo.py`
to give every event and air-quality station a state and district.

## india_outline.geojson

India's outline (the districts dissolved, holes dropped, simplified to ~1 km). Used by
`geo.py` for distance-from-India scope checks.

## Provenance and licence

- **Built by** `tools/build_boundaries.py` (see its docstring to rebuild).
- **Source:** [geoBoundaries](https://www.geoboundaries.org) gbOpen IND, release commit
  `9469f09`. It follows India's official boundary (Gilgit-Baltistan / PoK is inside,
  under Ladakh).
  - ADM2 districts: LGD via Pathways Data, **ODbL 1.0**.
  - ADM1 states: DataMeet / Election Commission of India, **CC BY 2.5 IN**.
- **Processing:** names without diacritics, a few source typos fixed, districts
  simplified to ~300 m and the outline to ~1 km, coordinates rounded to 4 decimals.
- **Licence of these files:** they are derived databases, shared under ODbL 1.0.
- **Attribution** (also shown in the dashboard): "Contains geoBoundaries data
  (ODbL 1.0) and DataMeet / ECI state boundaries (CC BY 2.5 IN)."

