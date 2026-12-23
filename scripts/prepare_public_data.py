"""Build the PyraSense public data pack for the Nilgiris 2021 scenario.

Grid: 64 x 64 cells of 100 m in EPSG:32643 (UTM 43N), north-west corner at
easting 656000 m, northing 1274900 m. Row 0 is north, col 0 is west.

Sources (all public, read only for our window where the format allows it):
  * Copernicus DEM GLO-30 (COG on AWS open data)        -> elevation, slope
  * ESA WorldCover 2021 v200 (COG on AWS open data)      -> land cover fractions
  * ERA5-Seamless via the Open-Meteo archive API         -> hourly weather
  * NASA FIRMS MODIS Collection 6.1, 2021 India archive  -> recorded detections

Usage (from the repo root):
  .venv\\Scripts\\python.exe -I scripts\\prepare_public_data.py [--refresh]

Raw downloads are cached in data/raw/ (not committed). Re-running without
--refresh works offline from that cache.
"""
from __future__ import annotations

import argparse
import csv
import datetime as dt
import hashlib
import json
import os
import sys
import urllib.request
from pathlib import Path

import numpy as np
import rasterio
from pyproj import Transformer
from rasterio.enums import Resampling
from rasterio.transform import from_origin
from rasterio.warp import reproject, transform_bounds
from rasterio.windows import from_bounds

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "data" / "raw"
OUT = ROOT / "data" / "prepared" / "nilgiris_public_2021"

# ---------------------------------------------------------------- grid
CRS = "EPSG:32643"
ROWS = COLS = 64
CELL = 100.0
WEST, NORTH = 656000.0, 1274900.0
EAST, SOUTH = WEST + COLS * CELL, NORTH - ROWS * CELL

# ---------------------------------------------------------------- sources
DEM_URL = ("https://copernicus-dem-30m.s3.amazonaws.com/"
           "Copernicus_DSM_COG_10_N11_00_E076_00_DEM/Copernicus_DSM_COG_10_N11_00_E076_00_DEM.tif")
WC_URL = ("https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/"
          "ESA_WorldCover_10m_2021_v200_N09E075_Map.tif")
FIRMS_URL = "https://firms.modaps.eosdis.nasa.gov/data/country/modis/2021/modis_2021_India.csv"
WEATHER_START, WEATHER_END = "2021-02-01", "2021-03-31"

WC_CODES = [10, 20, 30, 40, 50, 60, 70, 80, 90, 95, 100]
WC_FRACTION_COL = {
    10: "tree_fraction", 20: "shrub_fraction", 30: "grass_fraction", 40: "cropland_fraction",
    50: "built_fraction", 60: "bare_fraction", 70: "snow_fraction", 80: "water_fraction",
    90: "wetland_fraction", 95: "mangrove_fraction", 100: "moss_lichen_fraction",
}

GDAL_ENV = dict(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR", CPL_VSIL_CURL_ALLOWED_EXTENSIONS=".tif",
                GDAL_HTTP_MAX_RETRY="4", GDAL_HTTP_RETRY_DELAY="2")


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def fetch(url: str, dest: Path, refresh: bool) -> Path:
    if dest.exists() and not refresh:
        return dest
    print(f"  downloading {url}")
    req = urllib.request.Request(url, headers={"User-Agent": "pyrasense-data-prep/1.0"})
    tmp = dest.with_suffix(dest.suffix + ".part")
    with urllib.request.urlopen(req, timeout=120) as r, open(tmp, "wb") as f:
        while chunk := r.read(1 << 20):
            f.write(chunk)
    tmp.replace(dest)
    return dest


def clip_cog(url: str, dest: Path, refresh: bool, margin_m: float = 600.0) -> Path:
    """Read only the window around the grid (plus a margin) from a remote COG."""
    if dest.exists() and not refresh:
        return dest
    print(f"  window read {url}")
    with rasterio.Env(**GDAL_ENV), rasterio.open(url) as src:
        b = transform_bounds(CRS, src.crs, WEST - margin_m, SOUTH - margin_m,
                             EAST + margin_m, NORTH + margin_m, densify_pts=21)
        win = from_bounds(*b, transform=src.transform).round_offsets().round_lengths()
        data = src.read(1, window=win)
        profile = src.profile.copy()
        profile.update(driver="GTiff", width=data.shape[1], height=data.shape[0],
                       transform=src.window_transform(win), compress="deflate",
                       tiled=False, blockxsize=None, blockysize=None)
        for k in ("blockxsize", "blockysize", "interleave"):
            profile.pop(k, None)
        with rasterio.open(dest, "w", **profile) as dst:
            dst.write(data, 1)
    return dest


def block_reduce(a: np.ndarray, f: int, fn=np.mean) -> np.ndarray:
    r, c = a.shape
    return fn(a.reshape(r // f, f, c // f, f), axis=(1, 3))


# ---------------------------------------------------------------- terrain
def build_terrain(dem_path: Path, wc_path: Path) -> list[dict]:
    # DEM -> 20 m UTM grid with a 100 m (5-pixel) margin so edge slopes are real.
    res, pad = 20.0, 5
    n = ROWS * 5 + 2 * pad
    dem20 = np.full((n, n), np.nan, dtype="float64")
    with rasterio.open(dem_path) as src:
        reproject(source=rasterio.band(src, 1), destination=dem20,
                  dst_transform=from_origin(WEST - pad * res, NORTH + pad * res, res, res),
                  dst_crs=CRS, resampling=Resampling.bilinear, dst_nodata=np.nan)
    if np.isnan(dem20).any():
        raise SystemExit("DEM window has gaps over the grid")
    # Horn slope on the 20 m grid.
    z = dem20
    dzdx = ((z[:-2, 2:] + 2 * z[1:-1, 2:] + z[2:, 2:]) - (z[:-2, :-2] + 2 * z[1:-1, :-2] + z[2:, :-2])) / (8 * res)
    dzdy = ((z[2:, :-2] + 2 * z[2:, 1:-1] + z[2:, 2:]) - (z[:-2, :-2] + 2 * z[:-2, 1:-1] + z[:-2, 2:])) / (8 * res)
    slope20 = np.degrees(np.arctan(np.hypot(dzdx, dzdy)))           # shape n-2
    core = slice(pad - 1, pad - 1 + ROWS * 5)                        # slope20 is offset by 1
    slope = block_reduce(slope20[core, core], 5)
    elev = block_reduce(dem20[pad:pad + ROWS * 5, pad:pad + ROWS * 5], 5)

    # WorldCover -> 10 m UTM grid, nearest neighbour, then class shares per cell.
    wc10 = np.zeros((ROWS * 10, COLS * 10), dtype="uint8")
    with rasterio.open(wc_path) as src:
        reproject(source=rasterio.band(src, 1), destination=wc10,
                  dst_transform=from_origin(WEST, NORTH, 10.0, 10.0), dst_crs=CRS,
                  resampling=Resampling.nearest, src_nodata=0, dst_nodata=0)
    unknown = set(np.unique(wc10).tolist()) - set(WC_CODES)
    if unknown:
        raise SystemExit(f"WorldCover window has unexpected codes {sorted(unknown)}")
    blocks = wc10.reshape(ROWS, 10, COLS, 10).transpose(0, 2, 1, 3).reshape(ROWS, COLS, 100)
    fractions = {code: (blocks == code).mean(axis=2) for code in WC_CODES}

    rows = []
    for r in range(ROWS):
        for c in range(COLS):
            shares = {code: float(fractions[code][r, c]) for code in WC_CODES}
            # Majority class; ties go to the lower code (deterministic).
            dominant = max(WC_CODES, key=lambda k: (shares[k], -k))
            row = {"row": r, "col": c, "elevation_m": round(float(elev[r, c]), 2),
                   "slope_deg": round(float(slope[r, c]), 3), "land_cover_code": dominant}
            row.update({WC_FRACTION_COL[k]: round(shares[k], 4) for k in WC_CODES})
            rows.append(row)
    return rows


# ---------------------------------------------------------------- weather
def build_weather(lat: float, lon: float, refresh: bool) -> tuple[list[dict], dict]:
    dest = RAW / "open_meteo_era5_seamless_2021-02_03.json"
    url = ("https://archive-api.open-meteo.com/v1/archive"
           f"?latitude={lat:.4f}&longitude={lon:.4f}&start_date={WEATHER_START}&end_date={WEATHER_END}"
           "&hourly=temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m,"
           "wind_direction_10m,soil_moisture_0_to_7cm"
           "&models=era5_seamless&wind_speed_unit=ms&timezone=GMT")
    fetch(url, dest, refresh)
    payload = json.loads(dest.read_text(encoding="utf-8"))
    h = payload["hourly"]
    keys = ["temperature_2m", "relative_humidity_2m", "precipitation", "wind_speed_10m",
            "wind_direction_10m", "soil_moisture_0_to_7cm"]
    rows = []
    for i, t in enumerate(h["time"]):
        vals = [h[k][i] for k in keys]
        if any(v is None for v in vals):
            raise SystemExit(f"weather gap at {t}")
        rows.append({
            "timestamp_utc": t + ":00Z", "scope": "scenario",
            "temperature_c": vals[0], "relative_humidity_pct": vals[1],
            "precipitation_previous_hour_mm": vals[2], "wind_speed_m_s": vals[3],
            "wind_from_deg": vals[4], "soil_moisture_0_7cm_m3_m3": vals[5],
        })
    meta = {"api_latitude": payload["latitude"], "api_longitude": payload["longitude"],
            "api_cell_elevation_m": payload.get("elevation"), "request_url": url}
    return rows, meta


# ---------------------------------------------------------------- FIRMS
def build_fire(refresh: bool, buffer_m: float = 1000.0) -> list[dict]:
    path = fetch(FIRMS_URL, RAW / "modis_2021_India.csv", refresh)
    to_utm = Transformer.from_crs("EPSG:4326", CRS, always_xy=True)
    out = []
    with open(path, newline="", encoding="utf-8") as f:
        for rec in csv.DictReader(f):
            date = rec["acq_date"]
            if not (WEATHER_START <= date <= WEATHER_END):
                continue
            lat, lon = float(rec["latitude"]), float(rec["longitude"])
            x, y = to_utm.transform(lon, lat)
            if not (WEST - buffer_m <= x <= EAST + buffer_m and SOUTH - buffer_m <= y <= NORTH + buffer_m):
                continue
            inside = WEST <= x < EAST and SOUTH < y <= NORTH
            hhmm = rec["acq_time"].zfill(4)
            sat = {"A": "Aqua", "T": "Terra"}.get(rec["satellite"], rec["satellite"])
            out.append({
                "timestamp_utc": f"{date}T{hhmm[:2]}:{hhmm[2:]}:00Z",
                "latitude": lat, "longitude": lon,
                "row": int((NORTH - y) // CELL) if inside else "",
                "col": int((x - WEST) // CELL) if inside else "",
                "sensor": rec.get("instrument", "MODIS"), "satellite": sat,
                "confidence_pct": rec["confidence"], "frp_mw": rec["frp"],
                "scan_km": rec["scan"], "track_km": rec["track"],
                "type_code": rec.get("type", ""), "source_version": rec.get("version", ""),
            })
    out.sort(key=lambda r: r["timestamp_utc"])
    return out


# ---------------------------------------------------------------- validation
def validate(terrain: list[dict], weather: list[dict], fire: list[dict]) -> dict:
    checks = []

    def check(dataset: str, name: str, ok: bool, detail: str, level: str = "error"):
        checks.append({"dataset": dataset, "check": name, "ok": bool(ok), "level": level, "detail": detail})

    check("terrain", "cell_count", len(terrain) == ROWS * COLS, f"{len(terrain)} cells")
    check("terrain", "row_major", all(t["row"] * COLS + t["col"] == i for i, t in enumerate(terrain)), "row-major order")
    sums = [sum(t[c] for c in WC_FRACTION_COL.values()) for t in terrain]
    check("terrain", "fractions_sum_to_1", max(abs(s - 1) for s in sums) < 1e-3, f"max error {max(abs(s - 1) for s in sums):.4f}")
    el = [t["elevation_m"] for t in terrain]
    check("terrain", "elevation_plausible", 0 < min(el) and max(el) < 2700, f"{min(el):.0f}–{max(el):.0f} m")
    sl = [t["slope_deg"] for t in terrain]
    check("terrain", "slope_plausible", 0 <= min(sl) and max(sl) < 75, f"{min(sl):.1f}–{max(sl):.1f}°")

    times = [dt.datetime.fromisoformat(w["timestamp_utc"].replace("Z", "+00:00")) for w in weather]
    gaps = [b - a for a, b in zip(times, times[1:]) if b - a != dt.timedelta(hours=1)]
    check("weather", "hourly_continuous", not gaps, f"{len(weather)} hours, {len(gaps)} gaps")
    check("weather", "expected_hours", len(weather) == 1416, f"{len(weather)} rows (expected 1416)")
    rh = [w["relative_humidity_pct"] for w in weather]
    check("weather", "rh_range", 0 <= min(rh) and max(rh) <= 100, f"{min(rh)}–{max(rh)} %")
    ws = [w["wind_speed_m_s"] for w in weather]
    check("weather", "wind_range", 0 <= min(ws) and max(ws) < 40, f"{min(ws)}–{max(ws)} m/s")
    sm = [w["soil_moisture_0_7cm_m3_m3"] for w in weather]
    check("weather", "soil_moisture_range", 0 <= min(sm) and max(sm) <= 0.7, f"{min(sm)}–{max(sm)} m3/m3")

    in_grid = sum(1 for f in fire if f["row"] != "")
    check("fire_observations", "in_grid_detections", True,
          f"{len(fire)} detections within 1 km of the grid, {in_grid} inside it", level="info")

    status = {}
    for ds in ("terrain", "weather", "fire_observations"):
        errs = [c for c in checks if c["dataset"] == ds and not c["ok"] and c["level"] == "error"]
        status[ds] = "invalid" if errs else "valid"
    return {"generated_utc": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "status": status, "checks": checks}


def write_csv(path: Path, rows: list[dict], fields: list[str]) -> None:
    with open(path, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=fields, lineterminator="\n")
        w.writeheader()
        w.writerows(rows)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--refresh", action="store_true", help="re-download raw sources")
    args = ap.parse_args()
    RAW.mkdir(parents=True, exist_ok=True)
    OUT.mkdir(parents=True, exist_ok=True)

    to_geo = Transformer.from_crs(CRS, "EPSG:4326", always_xy=True)
    clon, clat = to_geo.transform((WEST + EAST) / 2, (NORTH + SOUTH) / 2)
    print(f"grid centre: {clat:.5f} N, {clon:.5f} E")

    print("terrain")
    dem = clip_cog(DEM_URL, RAW / "copernicus_dem_glo30_window.tif", args.refresh)
    wc = clip_cog(WC_URL, RAW / "esa_worldcover_2021_v200_window.tif", args.refresh)
    terrain = build_terrain(dem, wc)
    print("weather")
    weather, wmeta = build_weather(clat, clon, args.refresh)
    print("fire")
    fire = build_fire(args.refresh)

    tfields = ["row", "col", "elevation_m", "slope_deg", "land_cover_code"] + list(WC_FRACTION_COL.values())
    wfields = ["timestamp_utc", "scope", "temperature_c", "relative_humidity_pct",
               "precipitation_previous_hour_mm", "wind_speed_m_s", "wind_from_deg", "soil_moisture_0_7cm_m3_m3"]
    ffields = ["timestamp_utc", "latitude", "longitude", "row", "col", "sensor", "satellite",
               "confidence_pct", "frp_mw", "scan_km", "track_km", "type_code", "source_version"]
    write_csv(OUT / "terrain.csv", terrain, tfields)
    write_csv(OUT / "weather.csv", weather, wfields)
    write_csv(OUT / "fire_observations.csv", fire, ffields)

    report = validate(terrain, weather, fire)
    (OUT / "validation_report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")

    manifest = {
        "scenario_id": "nilgiris_public_2021",
        "name": "Nilgiris public sample, Feb–Mar 2021",
        "source_kind": "public_sample",
        "grid": {"rows": ROWS, "cols": COLS, "cell_size_m": CELL, "crs": CRS, "west_m": WEST, "north_m": NORTH,
                 "row_order": "north_to_south", "col_order": "west_to_east",
                 "center_lat": round(clat, 5), "center_lon": round(clon, 5)},
        "files": {name: {"sha256": sha256(OUT / name), "rows": n} for name, n in
                  (("terrain.csv", len(terrain)), ("weather.csv", len(weather)), ("fire_observations.csv", len(fire)))},
        "sources": {
            "elevation": {"name": "Copernicus DEM GLO-30", "url": DEM_URL, "provenance": "observed",
                          "note": "Digital surface model (includes canopy and buildings), not bare earth. "
                                  "Bilinear to 20 m UTM, Horn slope at 20 m, both averaged to 100 m cells.",
                          "licence": "Copernicus DEM licence; © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS by the EU and ESA"},
            "land_cover": {"name": "ESA WorldCover 10 m 2021 v200", "url": WC_URL, "provenance": "observed",
                           "note": "Nearest neighbour to 10 m UTM; per-cell class shares from 100 pixels; land_cover_code = majority class.",
                           "licence": "CC BY 4.0, © ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021)"},
            "weather": {"name": "ERA5-Seamless via Open-Meteo historical weather API", "provenance": "modelled",
                        "note": "One area-wide hourly series at the grid centre (reanalysis, ~0.1–0.25° cells). "
                                "Precipitation is the sum of the preceding hour. Soil moisture is soil water, not fuel moisture.",
                        "licence": "CC BY 4.0 (Open-Meteo; ERA5 from Copernicus Climate Change Service)", **wmeta},
            "fire": {"name": "NASA FIRMS MODIS Collection 6.1, 2021 India archive", "url": FIRMS_URL,
                     "provenance": "historical",
                     "note": "~1 km footprints; a detection marks a hot pixel, not an ignition point. "
                             "Kept: Feb–Mar 2021, within 1 km of the grid (row/col empty if outside it).",
                     "licence": "NASA open data; acknowledge LANCE FIRMS (DOI 10.5067/FIRMS/MODIS/MCD14ML)"},
        },
        "period": {"start_utc": weather[0]["timestamp_utc"], "end_utc": weather[-1]["timestamp_utc"]},
        "built_utc": report["generated_utc"],
        "builder": "scripts/prepare_public_data.py",
    }
    (OUT / "manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")

    print(json.dumps(report["status"]))
    for c in report["checks"]:
        print(f"  [{'ok' if c['ok'] else 'FAIL'}] {c['dataset']}.{c['check']}: {c['detail']}")
    if any(v == "invalid" for v in report["status"].values()):
        sys.exit(1)


if __name__ == "__main__":
    os.environ.setdefault("PROJ_NETWORK", "OFF")
    main()
