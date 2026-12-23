"""Download a small public data pack, then rebuild it entirely from local cache.

Run from the repository root: python scripts/prepare_public_data.py [--offline]
This prepares data; it is not a wildfire model or a training dataset with true
100 m / 10 minute fire-spread labels.
"""
import argparse
import csv
import hashlib
import json
import math
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import rasterio
from rasterio.enums import Resampling
from rasterio.transform import from_origin
from rasterio.warp import reproject, transform, transform_bounds
from rasterio.windows import Window, from_bounds

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "data/raw/public"
CLASSES = {10: "tree", 20: "shrub", 30: "grass", 40: "cropland",
           50: "built", 60: "bare", 70: "snow", 80: "water",
           90: "wetland", 95: "mangrove", 100: "moss_lichen"}
VARIABLES = {
    "temperature_2m": "temperature_c",
    "relative_humidity_2m": "relative_humidity_pct",
    "precipitation": "precipitation_previous_hour_mm",
    "wind_speed_10m": "wind_speed_m_s",
    "wind_direction_10m": "wind_from_deg",
    "soil_moisture_0_to_7cm": "soil_moisture_0_7cm_m3_m3",
}


def write_json(path, obj):
    path.write_text(json.dumps(obj, indent=2, allow_nan=False) + "\n", encoding="utf-8")


def write_csv(path, fields, rows):
    with path.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=fields)
        w.writeheader()
        w.writerows(rows)


def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def download(url, path, offline):
    if path.exists():
        return
    if offline:
        raise RuntimeError(f"Offline cache missing: {path}")
    temp = path.with_suffix(path.suffix + ".part")
    for attempt in range(3):
        try:
            request = urllib.request.Request(url, headers={"User-Agent": "OotyHacksDataPrep/1.0"})
            with urllib.request.urlopen(request, timeout=45) as response, temp.open("wb") as out:
                while chunk := response.read(1024 * 1024):
                    out.write(chunk)
            temp.replace(path)
            return
        except Exception:
            temp.unlink(missing_ok=True)
            if attempt == 2:
                raise
            time.sleep(2 ** attempt)


def cache_crop(url, path, bounds, crs, offline):
    """Range-read native pixels for this AOI, retaining their CRS/transform."""
    if path.exists():
        return
    if offline:
        raise RuntimeError(f"Offline raster cache missing: {path}")
    with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR",
                      CPL_VSIL_CURL_ALLOWED_EXTENSIONS=".tif",
                      GDAL_HTTP_TIMEOUT=45, GDAL_HTTP_MAX_RETRY=2):
        with rasterio.open(url) as src:
            b = transform_bounds(crs, src.crs, *bounds, densify_pts=21)
            w = from_bounds(*b, transform=src.transform)
            # Additional native pixels support reprojection near the boundaries.
            left, top = math.floor(w.col_off) - 4, math.floor(w.row_off) - 4
            right, bottom = math.ceil(w.col_off + w.width) + 4, math.ceil(w.row_off + w.height) + 4
            if left < 0 or top < 0 or right > src.width or bottom > src.height:
                raise ValueError("AOI crosses the configured source tile; supply a mosaic first")
            w = Window(left, top, right - left, bottom - top)
            arr = src.read(1, window=w)
            profile = dict(driver="GTiff", height=arr.shape[0], width=arr.shape[1],
                           count=1, dtype=arr.dtype, crs=src.crs,
                           transform=src.window_transform(w), nodata=src.nodata, compress="deflate")
            temp = path.with_suffix(".part.tif")
            with rasterio.open(temp, "w", **profile) as dst:
                dst.write(arr, 1)
            temp.replace(path)


def warp(path, shape, affine, crs, method):
    dest = np.full(shape, np.nan, dtype="float32")
    with rasterio.open(path) as src:
        reproject(rasterio.band(src, 1), dest, src_transform=src.transform,
                  src_crs=src.crs, src_nodata=src.nodata, dst_transform=affine,
                  dst_crs=crs, dst_nodata=np.nan, resampling=method)
    return dest


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--offline", action="store_true")
    p.add_argument("--config", type=Path, default=ROOT / "config/public_sample.json")
    args = p.parse_args()
    cfg = json.loads(args.config.read_text())
    if (cfg["rows"], cfg["cols"], cfg["cell_size_m"], cfg["step_seconds"]) != (64, 64, 100, 600):
        raise ValueError("This sample targets the official 64x64 / 100 m / 600 s grid")
    RAW.mkdir(parents=True, exist_ok=True)
    out = ROOT / "data/prepared" / cfg["scenario_id"]
    out.mkdir(parents=True, exist_ok=True)
    x, y = transform("EPSG:4326", cfg["crs"], [cfg["center_longitude"]], [cfg["center_latitude"]])
    west, north = round(x[0] / 100) * 100 - 3200, round(y[0] / 100) * 100 + 3200
    bounds = (west, north - 6400, west + 6400, north)
    affine = from_origin(west, north, 100, 100)
    # AOI-specific cache names prevent reusing a crop after a config change.
    key = hashlib.sha256(json.dumps([bounds, cfg["crs"], cfg["worldcover_url"], cfg["dem_url"]]).encode()).hexdigest()[:12]
    land_path, dem_path = RAW / f"worldcover_{key}.tif", RAW / f"dem_{key}.tif"
    for url, path in [(cfg["worldcover_url"], land_path), (cfg["dem_url"], dem_path)]:
        print(f"Caching {path.name}", flush=True)
        cache_crop(url, path, bounds, cfg["crs"], args.offline)
    fine = warp(land_path, (640, 640), from_origin(west, north, 10, 10), cfg["crs"], Resampling.nearest)
    if not np.isin(fine, list(CLASSES)).all():
        raise ValueError("Missing or unknown WorldCover pixels in the study area")
    fractions = {code: (fine == code).reshape(64, 10, 64, 10).mean(axis=(1, 3)) for code in CLASSES}
    dominant = np.array(list(CLASSES))[np.stack(list(fractions.values())).argmax(axis=0)]
    elevation = warp(dem_path, (64, 64), affine, cfg["crs"], Resampling.average)
    if not np.isfinite(elevation).all():
        raise ValueError("Elevation contains missing values")
    dy, dx = np.gradient(elevation, 100, 100)
    slope = np.degrees(np.arctan(np.hypot(dx, dy)))
    # North-facing raster: y decreases with row. Slope is unsigned here.
    terrain = []
    for row in range(64):
        for col in range(64):
            terrain.append({"row": row, "col": col,
                            "elevation_m": round(float(elevation[row, col]), 3),
                            "slope_deg": round(float(slope[row, col]), 3),
                            "land_cover_code": int(dominant[row, col]),
                            **{f"{name}_fraction": float(fractions[code][row, col]) for code, name in CLASSES.items()}})
    write_csv(out / "terrain.csv", list(terrain[0]), terrain)
    params = {"latitude": cfg["center_latitude"], "longitude": cfg["center_longitude"],
              "start_date": cfg["start_date"], "end_date": cfg["end_date"],
              "hourly": ",".join(VARIABLES), "models": cfg["weather_model"],
              "wind_speed_unit": "ms", "timezone": "GMT"}
    weather_url = "https://archive-api.open-meteo.com/v1/archive?" + urllib.parse.urlencode(params)
    weather_path = RAW / ("weather_" + hashlib.sha256(weather_url.encode()).hexdigest()[:12] + ".json")
    print("Caching historical weather", flush=True)
    download(weather_url, weather_path, args.offline)
    weather = json.loads(weather_path.read_text(encoding="utf-8"))
    expected_units = {"temperature_2m": "°C", "relative_humidity_2m": "%", "precipitation": "mm",
                      "wind_speed_10m": "m/s", "wind_direction_10m": "°", "soil_moisture_0_to_7cm": "m³/m³"}
    if weather.get("utc_offset_seconds") != 0 or any(weather.get("hourly_units", {}).get(k) != v for k, v in expected_units.items()):
        raise ValueError("Unexpected weather timezone or units")
    hourly = weather["hourly"]
    if any(len(hourly[k]) != len(hourly["time"]) for k in VARIABLES):
        raise ValueError("Mismatched weather arrays")
    weather_rows = [{"timestamp_utc": stamp + ":00Z", "scope": "scenario",
                     **{target: hourly[source][i] for source, target in VARIABLES.items()}}
                    for i, stamp in enumerate(hourly["time"])]
    write_csv(out / "weather.csv", list(weather_rows[0]), weather_rows)
    fire_path = RAW / "modis_2021_India.csv"
    print("Reading fire history", flush=True)
    download(cfg["fire_url"], fire_path, args.offline)
    with fire_path.open(encoding="utf-8-sig", newline="") as f:
        records = list(csv.DictReader(f))
    xs, ys = transform("EPSG:4326", cfg["crs"], [float(r["longitude"]) for r in records], [float(r["latitude"]) for r in records])
    fires, seen, duplicates = [], set(), 0
    for r, px, py in zip(records, xs, ys):
        col, row = math.floor((px - west) / 100), math.floor((north - py) / 100)
        if not (0 <= row < 64 and 0 <= col < 64 and cfg["start_date"] <= r["acq_date"] <= cfg["end_date"]):
            continue
        hm = r["acq_time"].zfill(4)
        stamp = f"{r['acq_date']}T{hm[:2]}:{hm[2:]}:00Z"
        identity = (stamp, r["latitude"], r["longitude"], r["satellite"], r["instrument"])
        if identity in seen:
            duplicates += 1
            continue
        seen.add(identity)
        fires.append({"timestamp_utc": stamp, "latitude": r["latitude"], "longitude": r["longitude"],
                      "row": row, "col": col, "sensor": "MODIS", "satellite": r["satellite"],
                      "confidence_pct": r["confidence"], "frp_mw": r["frp"],
                      "scan_km": r["scan"], "track_km": r["track"], "type_code": r.get("type", ""),
                      "source_version": r["version"]})
    fields = ["timestamp_utc", "latitude", "longitude", "row", "col", "sensor", "satellite",
              "confidence_pct", "frp_mw", "scan_km", "track_km", "type_code", "source_version"]
    write_csv(out / "fire_observations.csv", fields, sorted(fires, key=lambda r: r["timestamp_utc"]))
    manifest = {"schema_version": "1.0", "scenario_id": cfg["scenario_id"], "source_kind": "public_development",
                "grid": {"rows": 64, "cols": 64, "cell_size_m": 100, "crs": cfg["crs"],
                         "west_m": west, "north_m": north, "row_direction": "south", "col_direction": "east"},
                "step_seconds": 600, "start_date": cfg["start_date"], "end_date": cfg["end_date"],
                "weather": {"native_interval_seconds": 3600, "spatial_scope": "scenario",
                            "model": cfg["weather_model"], "requested_lat_lon": [cfg["center_latitude"], cfg["center_longitude"]],
                            "returned_lat_lon": [weather["latitude"], weather["longitude"]],
                            "spatial_resolution": "ERA5 0.25 degrees; ERA5-Land 0.1 degrees; variable dependent",
                            "moisture_kind": "modelled_soil_volumetric_0_7cm_not_fuel_moisture"},
                "land_cover": {"year": 2021, "native_resolution_m_approx": 10, "classes": CLASSES,
                               "aggregation": "nearest to 10 m projected grid, then class fractions over 100 m cells",
                               "fraction_meaning": "area share of mapped land-cover classes, not canopy density or fuel load"},
                "terrain": {"source": "Copernicus GLO-30 DSM", "aggregation": "average elevation to 100 m; finite-difference slope"},
                "files": {name: {"sha256": digest(out / name)} for name in ["terrain.csv", "weather.csv", "fire_observations.csv"]},
                "sources": [{"url": url, "cache": str(path.relative_to(ROOT)), "sha256": digest(path)} for url, path in
                            [(cfg["worldcover_url"], land_path), (cfg["dem_url"], dem_path), (weather_url, weather_path), (cfg["fire_url"], fire_path)]],
                "counts": {"terrain_cells": len(terrain), "weather_hours": len(weather_rows), "fire_observations": len(fires), "exact_duplicate_fire_rows_removed": duplicates},
                "simulation_ready": False,
                "missing_simulation_inputs": ["Explicit ignition scenario", "Unit inventory and movement/capacity/cooldown rules", "Fuel parameterisation and fuel-moisture model or measurements"],
                "limitations": ["MODIS thermal detections are nominally 1 km, not 100 m burned-area or ignition labels.",
                                "No detection does not mean no fire. A point's grid assignment does not shrink its footprint.",
                                "Weather is hourly reanalysis, not a historical forecast available at the time.",
                                "Annual land cover may include changes after an early-2021 event; do not claim leakage-free forecast validation.",
                                "Regional soil moisture is not cell-specific fuel moisture; keep those variables separate.",
                                "No firefighting response/outcome records are included." ]}
    write_json(out / "manifest.json", manifest)
    from validate_data import validate_pack
    report = validate_pack(out)
    write_json(out / "validation_report.json", report)
    print(json.dumps(report, indent=2), flush=True)
    if report["errors"]:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
