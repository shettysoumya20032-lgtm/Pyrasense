"""Offline validation of the common data contract. No network or GIS imports."""
import argparse
import csv
import hashlib
import json
import math
from datetime import datetime, timedelta, timezone
from pathlib import Path

FRACTIONS = [f"{n}_fraction" for n in ["tree", "shrub", "grass", "cropland", "built", "bare", "snow", "water", "wetland", "mangrove", "moss_lichen"]]
WEATHER_RANGES = {"temperature_c": (-100, 70), "relative_humidity_pct": (0, 100),
                  "precipitation_previous_hour_mm": (0, None), "wind_speed_m_s": (0, None),
                  "wind_from_deg": (0, 360), "soil_moisture_0_7cm_m3_m3": (0, 1)}
HEADERS = {
    "terrain.csv": ["row", "col", "elevation_m", "slope_deg"],
    "weather.csv": ["timestamp_utc", "scope", "temperature_c", "relative_humidity_pct", "wind_speed_m_s", "wind_from_deg"],
    "fire_observations.csv": ["timestamp_utc", "latitude", "longitude", "row", "col", "sensor", "satellite", "confidence_pct", "frp_mw", "scan_km", "track_km", "type_code", "source_version"],
}


def number(value, low=None, high=None):
    n = float(value)
    if not math.isfinite(n) or low is not None and n < low or high is not None and n > high:
        raise ValueError(f"out-of-range or non-finite number: {value!r}")
    return n


def cell(r):
    a, b = number(r["row"], 0, 63), number(r["col"], 0, 63)
    if not a.is_integer() or not b.is_integer():
        raise ValueError("row and col must be integer indices")
    return int(a), int(b)


def timestamp(value):
    if not value.endswith("Z"):
        raise ValueError("timestamp must be explicit UTC with Z suffix")
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def validate_pack(folder):
    folder = Path(folder)
    errors, tables = [], {}
    try:
        m = json.loads((folder / "manifest.json").read_text(encoding="utf-8"))
        if m["schema_version"] != "1.0":
            raise ValueError("unsupported schema_version")
        g = m["grid"]
        if (g["rows"], g["cols"], g["cell_size_m"], m["step_seconds"]) != (64, 64, 100, 600):
            raise ValueError("expected 64x64 grid, 100 m cells and 600 s simulation step")
        if g["row_direction"] != "south" or g["col_direction"] != "east":
            raise ValueError("unexpected grid orientation")
        if g["crs"] != "LOCAL_METRES" and (not str(g["crs"]).startswith("EPSG:") or g["crs"] == "EPSG:4326"):
            raise ValueError("a projected metre-based CRS is required; verify its units in the adapter")
        number(g["west_m"]); number(g["north_m"])
        interval = m["weather"]["native_interval_seconds"]
        if not isinstance(interval, int) or interval <= 0 or 86400 % interval:
            raise ValueError("weather interval must be a positive whole number of seconds dividing a day")
        if m["weather"]["spatial_scope"] != "scenario":
            raise ValueError("v1 weather.csv supports scenario-wide weather; add a spatial adapter for per-cell data")
        if "time_range" in m:
            start = timestamp(m["time_range"]["start_utc"])
            end = timestamp(m["time_range"]["end_exclusive_utc"])
        else:
            start = datetime.fromisoformat(m["start_date"]).replace(tzinfo=timezone.utc)
            end = datetime.fromisoformat(m["end_date"]).replace(tzinfo=timezone.utc) + timedelta(days=1)
        if end <= start:
            raise ValueError("invalid date range")
        if (end-start).total_seconds() % interval:
            raise ValueError("time range must contain a whole number of weather intervals")
    except (OSError, KeyError, ValueError, TypeError) as exc:
        return {"status": "INVALID", "errors": [f"manifest: {exc}"]}
    for name, required in HEADERS.items():
        try:
            path = folder / name
            with path.open(encoding="utf-8-sig", newline="") as f:
                reader = csv.DictReader(f)
                missing = set(required) - set(reader.fieldnames or [])
                if missing:
                    raise ValueError(f"missing columns {sorted(missing)}")
                tables[name] = list(reader)
            with path.open("rb") as f:
                checksum = hashlib.file_digest(f, "sha256").hexdigest()
            if checksum != m["files"][name]["sha256"]:
                errors.append(f"{name}: checksum mismatch; regenerate manifest after authorised conversion")
        except (OSError, KeyError, ValueError, TypeError) as exc:
            errors.append(f"{name}: {exc}")
    if len(tables) != 3:
        return {"status": "INVALID", "errors": errors}
    cells = set()
    for i, r in enumerate(tables["terrain.csv"], 2):
        try:
            pos = cell(r)
            if pos in cells:
                raise ValueError("duplicate grid cell")
            cells.add(pos)
            number(r["elevation_m"], -500, 9000)
            number(r["slope_deg"], 0, 90)
            if r.get("land_cover_code", "") != "" and number(r["land_cover_code"]) not in {10,20,30,40,50,60,70,80,90,95,100}:
                raise ValueError("unknown land cover code")
            if any(k in r and r[k] != "" for k in FRACTIONS):
                if abs(sum(number(r[k], 0, 1) for k in FRACTIONS) - 1) > 0.001:
                    raise ValueError("complete land-cover area fractions must sum to 1")
            for k in ["vegetation_density_fraction", "soil_moisture_m3_m3"]:
                if r.get(k, "") != "":
                    number(r[k], 0, 1)
            if r.get("fuel_moisture_kg_kg", "") != "":
                number(r["fuel_moisture_kg_kg"], 0)
        except (ValueError, TypeError, KeyError) as exc:
            errors.append(f"terrain.csv:{i}: {exc}")
    if len(cells) != 4096 or len(tables["terrain.csv"]) != 4096:
        errors.append("terrain.csv: requires exactly 4,096 unique cells")
    weather_times = []
    for i, r in enumerate(tables["weather.csv"], 2):
        try:
            t = timestamp(r["timestamp_utc"])
            if r["scope"] != "scenario" or not start <= t < end:
                raise ValueError("invalid weather scope or date")
            weather_times.append(t)
            for key, limits in WEATHER_RANGES.items():
                if key in HEADERS["weather.csv"] or r.get(key, "") != "":
                    number(r[key], *limits)
        except (ValueError, TypeError, KeyError) as exc:
            errors.append(f"weather.csv:{i}: {exc}")
    expected_times = [start + timedelta(seconds=i*interval) for i in range(int((end-start).total_seconds()/interval))]
    if weather_times != expected_times:
        errors.append("weather.csv: expected complete, ordered, unique timestamps at declared interval over configured dates")
    seen = set()
    for i, r in enumerate(tables["fire_observations.csv"], 2):
        try:
            cell(r)
            if not start <= timestamp(r["timestamp_utc"]) < end:
                raise ValueError("observation outside configured date range")
            number(r["latitude"], -90, 90); number(r["longitude"], -180, 180)
            number(r["confidence_pct"], 0, 100); number(r["frp_mw"], 0)
            number(r["scan_km"], 0); number(r["track_km"], 0)
            if r["sensor"] != "MODIS":
                raise ValueError("v1 fire observations are MODIS-specific; VIIRS confidence needs a separate adapter")
            identity = tuple(r[k] for k in ["timestamp_utc", "latitude", "longitude", "sensor", "satellite"])
            if identity in seen:
                raise ValueError("exact duplicate detection")
            seen.add(identity)
        except (ValueError, TypeError, KeyError) as exc:
            errors.append(f"fire_observations.csv:{i}: {exc}")
    return {"status": "INVALID" if errors else "VALID_DATA_PACK", "errors": errors,
            "counts": {k: len(v) for k, v in tables.items()},
            "simulation_ready": False,
            "missing_simulation_inputs": m.get("missing_simulation_inputs", []),
            "note": "Structural and range checks only; does not validate scientific accuracy or predictive skill."}


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("folder", type=Path)
    args = p.parse_args()
    report = validate_pack(args.folder)
    print(json.dumps(report, indent=2))
    raise SystemExit(bool(report["errors"]))
