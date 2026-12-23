"""E.1–E.2 — load the real data pack into the database.

Idempotent: in one transaction it upserts the scenario row and replaces this
scenario's terrain, weather, historical FIRMS rows and loader dataset rows.
Seeded demo rows are left alone (re-run `python -m app.services.seed` for those).

    python -m app.services.loader
"""
from __future__ import annotations

import csv
import hashlib
import json
import math
from pathlib import Path

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from .. import db as dbmod
from ..config import get_settings
from ..models import Dataset, FireObservation, Scenario, TerrainCell, WeatherHour
from .common import WINDOW_START, audit, parse_iso

LAND_COVER_BY_CODE = {10: "tree", 20: "shrub", 30: "grass", 40: "cropland", 50: "built", 60: "bare",
                      70: "bare", 80: "water", 90: "grass", 95: "tree", 100: "bare"}
FRACTIONS = ["tree_fraction", "shrub_fraction", "grass_fraction", "cropland_fraction", "built_fraction",
             "bare_fraction", "snow_fraction", "water_fraction", "wetland_fraction", "mangrove_fraction",
             "moss_lichen_fraction"]


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def aspect_and_hillshade(elev: list[list[float]], slope: list[list[float]]) -> tuple[list, list]:
    """E.2 formulas (same as the frontend mock), edges clamped, 100 m grid."""
    n = len(elev)
    aspect = [[0.0] * n for _ in range(n)]
    shade = [[0.0] * n for _ in range(n)]
    az, alt = math.radians(315), math.radians(45)
    for r in range(n):
        for c in range(n):
            dzdx = (elev[r][min(c + 1, n - 1)] - elev[r][max(c - 1, 0)]) / 200
            dzdy = (elev[max(r - 1, 0)][c] - elev[min(r + 1, n - 1)][c]) / 200  # north positive
            a = (math.degrees(math.atan2(-dzdx, -dzdy)) + 360) % 360
            s, ar = math.radians(slope[r][c]), math.radians(a)
            aspect[r][c] = a
            shade[r][c] = max(0.0, math.sin(alt) * math.cos(s) + math.cos(alt) * math.sin(s) * math.cos(az - ar))
    return aspect, shade


def _f(v: str) -> float | None:
    return None if v in ("", None) else float(v)


def load(session: Session, data_dir: Path, scenario_id: str) -> dict:
    manifest = json.loads((data_dir / "manifest.json").read_text(encoding="utf-8"))
    report = json.loads((data_dir / "validation_report.json").read_text(encoding="utf-8"))
    status = report.get("status", {})
    grid = manifest["grid"]

    # ---------- terrain
    trows = list(csv.DictReader(open(data_dir / "terrain.csv", newline="", encoding="utf-8")))
    n_rows, n_cols = int(grid["rows"]), int(grid["cols"])
    if len(trows) != n_rows * n_cols:
        raise SystemExit(f"terrain.csv has {len(trows)} rows, expected {n_rows * n_cols}")
    elev = [[0.0] * n_cols for _ in range(n_rows)]
    slope = [[0.0] * n_cols for _ in range(n_rows)]
    for t in trows:
        elev[int(t["row"])][int(t["col"])] = float(t["elevation_m"])
        slope[int(t["row"])][int(t["col"])] = float(t["slope_deg"])
    aspect, shade = aspect_and_hillshade(elev, slope)
    codes_seen = set()

    # ---------- weather
    wrows = list(csv.DictReader(open(data_dir / "weather.csv", newline="", encoding="utf-8")))
    frows = list(csv.DictReader(open(data_dir / "fire_observations.csv", newline="", encoding="utf-8")))

    scen = session.get(Scenario, scenario_id) or Scenario(scenario_id=scenario_id)
    scen.name = manifest.get("name", scenario_id)
    scen.source_kind = manifest.get("source_kind", "public_sample")
    scen.crs = grid["crs"]
    scen.grid_rows, scen.grid_cols, scen.cell_size_m = n_rows, n_cols, float(grid["cell_size_m"])
    scen.west_m, scen.north_m = float(grid["west_m"]), float(grid["north_m"])
    scen.center_lon, scen.center_lat = 76.46, 11.50
    scen.data_start_utc = parse_iso(wrows[0]["timestamp_utc"])
    scen.data_end_utc = parse_iso(wrows[-1]["timestamp_utc"])
    scen.window_start_utc = WINDOW_START
    scen.window_hours, scen.now_index = 72, 62
    scen.data_dir = str(data_dir)
    scen.manifest = manifest
    session.add(scen)
    session.flush()

    session.execute(delete(TerrainCell).where(TerrainCell.scenario_id == scenario_id))
    session.execute(delete(WeatherHour).where(WeatherHour.scenario_id == scenario_id))
    session.execute(delete(FireObservation).where(FireObservation.scenario_id == scenario_id,
                                                  FireObservation.provenance == "historical"))

    cells = []
    for t in trows:
        r, c, code = int(t["row"]), int(t["col"]), int(t["land_cover_code"])
        if code not in LAND_COVER_BY_CODE:
            raise SystemExit(f"unknown WorldCover code {code} at ({r},{c})")
        codes_seen.add(code)
        cells.append(dict(scenario_id=scenario_id, row=r, col=c, elevation_m=elev[r][c], slope_deg=slope[r][c],
                          aspect_deg=aspect[r][c], hillshade=shade[r][c], land_cover_code=code,
                          land_cover=LAND_COVER_BY_CODE[code], provenance="observed",
                          **{k: float(t[k]) for k in FRACTIONS}))
    session.execute(TerrainCell.__table__.insert(), cells)

    session.execute(WeatherHour.__table__.insert(), [dict(
        scenario_id=scenario_id, timestamp_utc=parse_iso(w["timestamp_utc"]), scope=w["scope"] or "scenario",
        temperature_c=float(w["temperature_c"]), relative_humidity_pct=float(w["relative_humidity_pct"]),
        precipitation_previous_hour_mm=float(w["precipitation_previous_hour_mm"]),
        wind_speed_m_s=float(w["wind_speed_m_s"]), wind_from_deg=float(w["wind_from_deg"]),
        soil_moisture_0_7cm_m3_m3=float(w["soil_moisture_0_7cm_m3_m3"]), provenance="modelled") for w in wrows])

    for f in frows:
        ts = parse_iso(f["timestamp_utc"])
        r = int(f["row"]) if f["row"] not in ("", None) else None
        c = int(f["col"]) if f["col"] not in ("", None) else None
        fid = f"FIRMS-{ts:%Y%m%d%H%M}-{r if r is not None else 'x'}-{c if c is not None else 'x'}"
        session.add(FireObservation(
            id=fid, scenario_id=scenario_id, timestamp_utc=ts, latitude=float(f["latitude"]),
            longitude=float(f["longitude"]), row=r, col=c, sensor=f["sensor"] or "MODIS", satellite=f["satellite"],
            confidence_pct=_f(f["confidence_pct"]), frp_mw=_f(f["frp_mw"]), scan_km=_f(f["scan_km"]),
            track_km=_f(f["track_km"]), type_code=int(f["type_code"]) if f["type_code"] else None,
            source_version=f["source_version"] or None, provenance="historical"))

    # ---------- dataset rows
    loader_ids = ("terrain", "weather", "fire", "pack")
    session.execute(delete(Dataset).where(Dataset.scenario_id == scenario_id, Dataset.id.in_(loader_ids)))
    first_fire = frows[0]["timestamp_utc"][:10] if frows else None
    in_window = [f for f in frows if "2021-03-12" <= f["timestamp_utc"][:10] <= "2021-03-14"]
    terrain_note = "DEM is a surface model (includes tree canopy), not bare earth."
    if 90 in codes_seen:
        terrain_note += " Herbaceous wetland (WorldCover 90) is mapped to grass."
    overall = "valid" if all(v == "valid" for v in status.values()) else "warnings"
    rows = [
        Dataset(scenario_id=scenario_id, id="terrain", ordinal=0, name="Terrain and land cover",
                source="Copernicus DEM GLO-30 + ESA WorldCover 2021 v200", provenance="observed",
                timestamp="DEM 2011–2015 · land cover 2021", crs=grid["crs"],
                units="m · degrees · land-cover share 0–1", validation=status.get("terrain", "valid"),
                missing="None", note=terrain_note, file_path="terrain.csv",
                file_sha256=sha256(data_dir / "terrain.csv")),
        Dataset(scenario_id=scenario_id, id="weather", ordinal=1, name="Hourly weather (ERA5)",
                source="ERA5-Seamless via Open-Meteo, area-wide hourly", provenance="modelled",
                timestamp="Feb–Mar 2021", crs="EPSG:4326 (one point for the whole area)",
                units="°C · % · mm · m/s · degrees · m³/m³", validation=status.get("weather", "valid"),
                missing="None",
                note="Soil moisture is one area-wide ERA5 value, not per cell. It is soil water, not fuel moisture.",
                file_path="weather.csv", file_sha256=sha256(data_dir / "weather.csv")),
        Dataset(scenario_id=scenario_id, id="fire", ordinal=2, name="Satellite fire detections (FIRMS)",
                source="NASA FIRMS MODIS 2021, ~1 km footprint, not ignition truth", provenance="historical",
                timestamp="Feb–Mar 2021", crs="EPSG:4326", units="MW · % · km",
                validation=status.get("fire_observations", "valid"),
                missing="None" if in_window else "No recorded detection in the 12–14 March 2021 window",
                note=(f"{len(frows)} recorded detection(s); first on {first_fire}. Shown as historical context; "
                      "never mixed with simulated detections.") if frows else "No recorded detections.",
                file_path="fire_observations.csv", file_sha256=sha256(data_dir / "fire_observations.csv")),
        Dataset(scenario_id=scenario_id, id="pack", ordinal=3, name="Public data pack (Nilgiris 2021)",
                source=manifest.get("builder", "scripts/prepare_public_data.py"), provenance="observed",
                timestamp=f"built {manifest.get('built_utc', '')[:10]}", crs=grid["crs"],
                units="64 × 64 cells of 100 m", validation=overall, missing="None",
                note="Real landscape inputs. Everything that happens on it is simulated.",
                file_path="manifest.json", file_sha256=sha256(data_dir / "manifest.json")),
    ]
    session.add_all(rows)
    audit(session, actor="system", action="load_data", entity_type="scenario", entity_id=scenario_id,
          after={"terrain_cells": len(cells), "weather_hours": len(wrows), "fire_observations": len(frows)})
    return {"terrain_cells": len(cells), "weather_hours": len(wrows), "fire_observations": len(frows)}


def main() -> None:
    s = get_settings()
    with dbmod.SessionLocal() as session:
        with session.begin():
            counts = load(session, s.data_path, s.scenario_id)
    print(f"loaded {s.scenario_id} from {s.data_path}: {counts}")


if __name__ == "__main__":
    main()
