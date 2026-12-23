"""GET /scenarios/{sid}/bootstrap — the frontend's whole starting state, in contract shape."""
from __future__ import annotations

from datetime import timedelta

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from ..models import Asset, Camera, Dataset, FireObservation, Scenario, TerrainCell, Unit, WeatherHour, Zone
from .anomalies import list_anomalies
from .common import APIError, iso
from .risk import peak_class, risk_for_hour

WEATHER_KEYS = ("temperature_c", "relative_humidity_pct", "precipitation_previous_hour_mm", "wind_speed_m_s",
                "wind_from_deg", "soil_moisture_0_7cm_m3_m3")


def get_scenario(db: Session, sid: str) -> Scenario:
    scen = db.get(Scenario, sid)
    if scen is None:
        raise APIError(404, "NOT_FOUND", f"scenario {sid} not found")
    return scen


def load_terrain(db: Session, scen: Scenario) -> list[dict]:
    rows = db.scalars(select(TerrainCell).where(TerrainCell.scenario_id == scen.scenario_id)
                      .order_by(TerrainCell.row, TerrainCell.col)).all()
    if len(rows) != scen.grid_rows * scen.grid_cols:
        raise APIError(404, "NOT_FOUND", "terrain not loaded")
    return [{"row": t.row, "col": t.col, "elevation_m": t.elevation_m, "slope_deg": t.slope_deg,
             "aspect_deg": t.aspect_deg, "land_cover": t.land_cover, "tree_fraction": t.tree_fraction,
             "shrub_fraction": t.shrub_fraction, "grass_fraction": t.grass_fraction, "hillshade": t.hillshade}
            for t in rows]


def load_window_weather(db: Session, scen: Scenario, start=None) -> list[dict]:
    start = start or scen.window_start_utc
    end = start + timedelta(hours=scen.window_hours)
    rows = db.scalars(select(WeatherHour).where(WeatherHour.scenario_id == scen.scenario_id,
                                                WeatherHour.scope == "scenario",
                                                WeatherHour.timestamp_utc >= start, WeatherHour.timestamp_utc < end)
                      .order_by(WeatherHour.timestamp_utc)).all()
    if len(rows) != scen.window_hours:
        raise APIError(404, "NOT_FOUND", f"weather window from {iso(start)} has {len(rows)} of "
                                         f"{scen.window_hours} hours")
    return [{"timestamp_utc": iso(w.timestamp_utc), **{k: getattr(w, k) for k in WEATHER_KEYS}} for w in rows]


def ordered_units(db: Session, sid: str) -> list[Unit]:
    return list(db.scalars(select(Unit).where(Unit.scenario_id == sid).order_by(Unit.ordinal, Unit.id)))


def ordered_zones(db: Session, sid: str) -> list[Zone]:
    return list(db.scalars(select(Zone).where(Zone.scenario_id == sid).order_by(Zone.ordinal, Zone.id)))


def unit_json(u: Unit) -> dict:
    return {"id": u.id, "name": u.name, "kind": u.kind, "row": u.row, "col": u.col, "status": u.status,
            "capacity": u.capacity, "speed_kmh": u.speed_kmh, "cooldown_min": u.cooldown_min,
            "limitation": u.limitation, "provenance": u.provenance}


def device_json(c: Camera) -> dict:
    return {"id": c.id, "kind": c.kind, "row": c.row, "col": c.col, "status": c.status,
            "battery_pct": c.battery_pct, "last_packet_utc": iso(c.last_packet_utc), "sampling": c.sampling,
            "provenance": c.provenance}


def zones_json(db: Session, scen: Scenario, risk: list[dict]) -> list[dict]:
    assets = {a.id: a.name for a in db.scalars(select(Asset).where(Asset.scenario_id == scen.scenario_id))}
    return [{"id": z.id, "name": z.name, "cells": z.cells, "center": [z.center_row, z.center_col],
             "peak_risk": peak_class(risk[r * 64 + c]["risk"] for r, c in z.cells),
             "asset": assets.get(z.asset_id) if z.asset_id else None} for z in ordered_zones(db, scen.scenario_id)]


def zone_inputs(db: Session, scen: Scenario) -> list[dict]:
    assets = {a.id: a.name for a in db.scalars(select(Asset).where(Asset.scenario_id == scen.scenario_id))}
    return [{"id": z.id, "name": z.name, "cells": z.cells, "center": [z.center_row, z.center_col],
             "asset": assets.get(z.asset_id) if z.asset_id else None} for z in ordered_zones(db, scen.scenario_id)]


def datasets_json(db: Session, sid: str) -> list[dict]:
    rows = db.scalars(select(Dataset).where(Dataset.scenario_id == sid).order_by(Dataset.ordinal, Dataset.id))
    return [{"id": d.id, "name": d.name, "source": d.source, "provenance": d.provenance, "timestamp": d.timestamp,
             "crs": d.crs, "units": d.units, "validation": d.validation, "missing": d.missing, "note": d.note}
            for d in rows]


def services_json(db: Session) -> list[dict]:
    from .health import service_status
    return service_status(db)


def detections_json(db: Session, scen: Scenario, start, end) -> list[dict]:
    rows = db.scalars(select(FireObservation).where(
        FireObservation.scenario_id == scen.scenario_id, FireObservation.timestamp_utc >= start,
        FireObservation.timestamp_utc < end, FireObservation.row.is_not(None), FireObservation.col.is_not(None))
        .order_by(FireObservation.timestamp_utc, FireObservation.id))
    return [{"id": f.id, "timestamp_utc": iso(f.timestamp_utc), "latitude": f.latitude, "longitude": f.longitude,
             "row": f.row, "col": f.col, "satellite": f.satellite, "confidence_pct": f.confidence_pct,
             "frp_mw": f.frp_mw, "scan_km": f.scan_km, "track_km": f.track_km, "provenance": f.provenance}
            for f in rows]


def build_snapshot(db: Session, sid: str) -> dict:
    scen = get_scenario(db, sid)
    terrain = load_terrain(db, scen)
    weather = load_window_weather(db, scen)
    now = weather[scen.now_index]
    soil = now["soil_moisture_0_7cm_m3_m3"]
    risk = risk_for_hour(db, scen, scen.now_index, terrain=terrain, weather_rows=weather)
    start = scen.window_start_utc
    end = start + timedelta(hours=scen.window_hours)
    return {
        "terrain": [{"row": t["row"], "col": t["col"], "elevation_m": t["elevation_m"], "slope_deg": t["slope_deg"],
                     "aspect_deg": t["aspect_deg"], "land_cover": t["land_cover"],
                     "tree_fraction": t["tree_fraction"], "shrub_fraction": t["shrub_fraction"],
                     "grass_fraction": t["grass_fraction"], "soil_moisture": soil} for t in terrain],
        "shade": [t["hillshade"] for t in terrain],
        "weather": weather,
        "detections": detections_json(db, scen, start, end),
        "anomalies": list_anomalies(db, sid, run_id=None),
        "devices": [device_json(c) for c in db.scalars(select(Camera).where(Camera.scenario_id == sid)
                                                       .order_by(Camera.ordinal, Camera.id))],
        "units": [unit_json(u) for u in ordered_units(db, sid)],
        "zones": zones_json(db, scen, risk),
        "assets": [{"id": a.id, "name": a.name, "kind": a.kind, "cells": a.cells}
                   for a in db.scalars(select(Asset).where(Asset.scenario_id == sid).order_by(Asset.ordinal))],
        "datasets": datasets_json(db, sid),
        "services": services_json(db),
    }


def db_ok(db: Session) -> bool:
    try:
        return db.execute(text("SELECT 1")).scalar() == 1
    except Exception:
        return False
