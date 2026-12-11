"""Prepare September station-event aggregates and a small offline basemap."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from zipfile import ZipFile

import numpy as np
import pandas as pd


ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / "assets"
PROCESSED = ROOT / "data" / "processed"
FIRST = pd.Timestamp("2024-09-01")
LAST = pd.Timestamp("2024-10-01")
VEHICLES = ("classic_bike", "electric_bike")
WEEKS = tuple(pd.Timestamp(day) for day in ("2024-09-02", "2024-09-09", "2024-09-16", "2024-09-23"))
STATION_COLUMNS = [
    f"{side}_{suffix}"
    for side in ("start", "end")
    for suffix in ("station_id", "station_name", "lat", "lng")
]
TRIP_COLUMNS = ["ride_id", "rideable_type", "started_at", "ended_at", *STATION_COLUMNS]
TEXT_COLUMNS = {key: "string" for key in TRIP_COLUMNS if not key.endswith(("_lat", "_lng"))}


def load_month(file: Path) -> pd.DataFrame:
    with ZipFile(file) as archive:
        member = file.with_suffix(".csv").name
        with archive.open(member) as source:
            return pd.read_csv(source, usecols=TRIP_COLUMNS, dtype=TEXT_COLUMNS)


def september(times: pd.Series) -> pd.Series:
    return times.ge(FIRST) & times.lt(LAST)


def time_buckets(times: pd.Series, side: int) -> tuple[np.ndarray, np.ndarray]:
    dates = times.dt.normalize()
    day_type = dates.dt.dayofweek.ge(5).to_numpy(dtype=int)
    hours = times.dt.hour.to_numpy(dtype=int)
    week = np.zeros(len(times), dtype=int)
    for index, start in enumerate(WEEKS, start=1):
        matches = dates.ge(start) & dates.lt(start + pd.Timedelta(days=7))
        week[matches] = index
    return day_type * 48 + side * 24 + hours, week


def prepare_events(trips: pd.DataFrame) -> tuple[pd.DataFrame, dict]:
    metadata = {}
    events = []
    for side_index, (side, timestamp, key) in enumerate((
        ("start", "started_at", "departures"),
        ("end", "ended_at", "arrivals"),
    )):
        selection = trips.loc[september(trips[timestamp])].copy()
        station = selection[f"{side}_station_id"].str.strip().replace("", pd.NA)
        known = station.notna()
        by_vehicle = {}
        for vehicle in VEHICLES:
            matches = selection.rideable_type.eq(vehicle)
            by_vehicle[vehicle] = {"total": int(matches.sum()), "missing": int((matches & ~known).sum())}
        metadata[key] = {"total": len(selection), "located": int(known.sum()), "missing": int((~known).sum()), "byVehicle": by_vehicle}
        selection = selection.loc[known]
        slots, weeks = time_buckets(selection[timestamp], side_index)
        events.append(pd.DataFrame({
            "station": station[known],
            "name": selection[f"{side}_station_name"],
            "lat": selection[f"{side}_lat"],
            "lon": selection[f"{side}_lng"],
            "vehicle": pd.Categorical(selection.rideable_type, categories=VEHICLES).codes,
            "slot": slots,
            "week": weeks,
        }))
    return pd.concat(events, ignore_index=True), metadata


def compact_json(data: dict) -> str:
    return json.dumps(data, ensure_ascii=True, separators=(",", ":"), allow_nan=False)


def prepare_rides(raw: Path) -> None:
    primary = load_month(raw / "202409-divvy-tripdata.zip")
    adjacent = load_month(raw / "202410-divvy-tripdata.zip")
    adjacent_dates = pd.to_datetime(adjacent.started_at, format="mixed", errors="coerce")
    following = adjacent.loc[september(adjacent_dates)]
    before_dedup = pd.concat([primary, following], ignore_index=True)
    trips = before_dedup.drop_duplicates(subset="ride_id").copy()
    for col in ("started_at", "ended_at"):
        trips[col] = pd.to_datetime(trips[col], format="mixed", errors="coerce")
    bike_mask = trips.rideable_type.isin(VEHICLES)
    timing_mask = trips.started_at.notna() & trips.ended_at.notna() & trips.ended_at.gt(trips.started_at)
    events, coverage = prepare_events(trips.loc[bike_mask & timing_mask])

    station_ids = sorted(events.station.unique())
    positions = pd.Categorical(events.station, categories=station_ids).codes
    coordinates = events.groupby("station")[["lat", "lon"]].median().reindex(station_ids)
    frequency = events.dropna(subset="name").groupby(["station", "name"]).size().rename("count").reset_index()
    names = frequency.sort_values(["station", "count", "name"], ascending=[True, False, True]).drop_duplicates("station").set_index("station").name

    # Station, vehicle, full month plus four complete weeks, and 2 day groups × 2 directions × 24 hours.
    buckets = np.zeros((len(station_ids), len(VEHICLES), len(WEEKS) + 1, 96), dtype=np.int32)
    np.add.at(buckets, (positions, events.vehicle, 0, events.slot), 1)
    in_full_week = events.week.gt(0)
    weekly = events.loc[in_full_week]
    np.add.at(buckets, (positions[in_full_week], weekly.vehicle, weekly.week, weekly.slot), 1)
    network = buckets.sum(axis=0)
    assert int(network[:, 0, :].sum()) == sum(side["located"] for side in coverage.values())

    stations = []
    for index, station in enumerate(station_ids):
        lat, lon = coordinates.loc[station]
        stations.append({
            "id": station,
            "name": names.get(station, station),
            "lat": round(float(lat), 5) if pd.notna(lat) else None,
            "lon": round(float(lon), 5) if pd.notna(lon) else None,
            "counts": buckets[index].tolist(),
        })

    dates = pd.date_range(FIRST, LAST, inclusive="left")
    meta = {
        "stationCount": len(stations),
        "sourceRows": len(primary),
        "boundaryRows": int(len(trips) - len(primary)),
        "boundaryBikeRows": int((trips.index.to_series().ge(len(primary)) & bike_mask & timing_mask).sum()),
        "excludedOther": int((~bike_mask).sum()),
        "invalidBikeRows": int((bike_mask & ~timing_mask).sum()),
        "coverage": coverage,
        "days": [int((dates.dayofweek < 5).sum()), int((dates.dayofweek >= 5).sum())],
        "weeks": [{"label": f"Sep {start.day}–{start.day + 6}", "days": [5, 2]} for start in WEEKS],
        "vehicleCategories": list(VEHICLES),
    }
    text = compact_json({"meta": meta, "network": network.tolist(), "stations": stations})
    (PROCESSED / "station-events-2024-09.json").write_text(f"{text}\n", encoding="utf-8")
    (ASSETS / "data.js").write_text(f"globalThis.DIVVY_DATA = {text};\n", encoding="utf-8")
    print(json.dumps(meta, ensure_ascii=False))


def simplify_ring(ring: list, resolution: float) -> list:
    last = ring[0]
    points = [[round(coord, 5) for coord in last[:2]]]
    for point in ring[1:-1]:
        if (point[0] - last[0]) ** 2 + (point[1] - last[1]) ** 2 > resolution ** 2:
            points.append([round(coord, 5) for coord in point[:2]])
            last = point
    return [*points, points[0]] if len(points) > 2 else ring


def geo_rings(feature: dict, resolution: float) -> list:
    geometry = feature.get("geometry")
    if not geometry:
        return []
    coordinates = geometry["coordinates"]
    polygons = coordinates if geometry["type"] == "MultiPolygon" else [coordinates]
    return [simplify_ring(ring, resolution) for polygon in polygons for ring in polygon]


def prepare_geography(raw: Path) -> None:
    city = json.loads((raw / "chicago-areas.geojson").read_text(encoding="utf-8"))["features"]
    lakes = json.loads((raw / "ne_10m_lakes.geojson").read_text(encoding="utf-8"))["features"]
    neighborhoods = [geo_rings(area, 0.00055) for area in city]
    neighborhoods = [area for area in neighborhoods if area]
    michigan = [geo_rings(lake, 0.001) for lake in lakes if lake["properties"].get("name") == "Lake Michigan"]
    assert len(neighborhoods) == 77 and michigan, "The basemap inputs must include all 77 areas and Lake Michigan."
    text = compact_json({"areas": neighborhoods, "lake": michigan})
    (ASSETS / "geography.js").write_text(f"globalThis.DIVVY_GEOGRAPHY = {text};\n", encoding="utf-8")
    print(f"Basemap: {len(neighborhoods)} community areas and Lake Michigan")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--raw-dir", type=Path, default=ROOT / "data" / "raw", help="Directory containing the source archives and GeoJSON files.")
    parser.add_argument("--rides-only", action="store_true", help="Regenerate station aggregates and reuse the bundled basemap.")
    args = parser.parse_args()
    ASSETS.mkdir(exist_ok=True)
    PROCESSED.mkdir(parents=True, exist_ok=True)
    prepare_rides(args.raw_dir)
    if not args.rides_only:
        prepare_geography(args.raw_dir)
