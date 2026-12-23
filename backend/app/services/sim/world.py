"""Load the plain-data world a Run needs from the database (the engine itself never touches the DB)."""
from __future__ import annotations

from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ...models import Asset, Camera, SpeciesBaseline, Unit, WeatherHour, WildlifeHerd
from ..bootstrap import get_scenario, load_terrain
from ..common import APIError, iso
from ..risk import compute_risk
from ..spread import SpreadGrid

_GRIDS: dict[str, SpreadGrid] = {}
_TERRAIN: dict[str, list[dict]] = {}


def terrain_and_grid(db: Session, scen) -> tuple[list[dict], SpreadGrid]:
    sid = scen.scenario_id
    if sid not in _TERRAIN:
        _TERRAIN[sid] = load_terrain(db, scen)
        _GRIDS[sid] = SpreadGrid([t["land_cover"] for t in _TERRAIN[sid]], [t["elevation_m"] for t in _TERRAIN[sid]])
    return _TERRAIN[sid], _GRIDS[sid]


def clear_cache() -> None:
    _GRIDS.clear()
    _TERRAIN.clear()


def floor_hour(d):
    return d.replace(minute=0, second=0, microsecond=0)


def weather_rows(db: Session, sid: str, start, duration_min: int) -> list[dict]:
    t0 = floor_hour(start)
    t1 = start + timedelta(minutes=duration_min) + timedelta(hours=1)
    rows = db.scalars(select(WeatherHour).where(WeatherHour.scenario_id == sid, WeatherHour.scope == "scenario",
                                                WeatherHour.timestamp_utc >= t0, WeatherHour.timestamp_utc <= t1)
                      .order_by(WeatherHour.timestamp_utc)).all()
    out = [{"timestamp_utc": w.timestamp_utc, "temperature_c": w.temperature_c,
            "relative_humidity_pct": w.relative_humidity_pct, "wind_speed_m_s": w.wind_speed_m_s,
            "wind_from_deg": w.wind_from_deg, "soil_moisture_0_7cm_m3_m3": w.soil_moisture_0_7cm_m3_m3} for w in rows]
    end = start + timedelta(minutes=duration_min)
    if len(out) < 2 or out[0]["timestamp_utc"] > start or out[-1]["timestamp_utc"] < end:
        raise APIError(422, "VALIDATION_ERROR",
                       f"start_utc: {iso(start)} + {duration_min} min is outside the loaded weather hours")
    return out


def herds_json(db: Session, sid: str) -> list[dict]:
    return [{"id": h.id, "species": h.species, "group_size": h.group_size, "start_row": h.start_row,
             "start_col": h.start_col, "home_range": h.home_range, "home_center_row": h.home_center_row,
             "home_center_col": h.home_center_col}
            for h in db.scalars(select(WildlifeHerd).where(WildlifeHerd.scenario_id == sid).order_by(WildlifeHerd.id))]


def cameras_json(db: Session, sid: str) -> list[dict]:
    return [{"id": c.id, "kind": c.kind, "row": c.row, "col": c.col, "status": c.status,
             "view_range_m": c.view_range_m, "ordinal": c.ordinal}
            for c in db.scalars(select(Camera).where(Camera.scenario_id == sid).order_by(Camera.id))]


def units_json(db: Session, sid: str) -> list[dict]:
    return [{"id": u.id, "name": u.name, "kind": u.kind, "row": u.row, "col": u.col, "status": u.status,
             "speed_kmh": u.speed_kmh, "cooldown_min": u.cooldown_min, "ordinal": u.ordinal}
            for u in db.scalars(select(Unit).where(Unit.scenario_id == sid).order_by(Unit.ordinal, Unit.id))]


def assets_json(db: Session, sid: str) -> list[dict]:
    return [{"id": a.id, "name": a.name, "kind": a.kind, "cells": a.cells}
            for a in db.scalars(select(Asset).where(Asset.scenario_id == sid).order_by(Asset.ordinal, Asset.id))]


def baselines(db: Session, sid: str) -> dict:
    return {b.species: {"per_day": b.baseline_detections_per_day, "ranges": b.usual_range}
            for b in db.scalars(select(SpeciesBaseline).where(SpeciesBaseline.scenario_id == sid,
                                                              SpeciesBaseline.method == "simulated_warmup")
                                .order_by(SpeciesBaseline.species))}


def load_world(db: Session, sid: str, start, duration_min: int) -> tuple[dict, SpreadGrid]:
    scen = get_scenario(db, sid)
    terrain, grid = terrain_and_grid(db, scen)
    hourly = weather_rows(db, sid, start, duration_min)
    w0 = hourly[0]
    risk = compute_risk(terrain, w0, w0["soil_moisture_0_7cm_m3_m3"])   # F.1 at the run's start hour
    world = {"terrain": terrain, "weather_hourly": hourly, "herds": herds_json(db, sid),
             "cameras": cameras_json(db, sid), "units": units_json(db, sid), "assets": assets_json(db, sid),
             "baselines": baselines(db, sid), "risk": risk}
    return world, grid
