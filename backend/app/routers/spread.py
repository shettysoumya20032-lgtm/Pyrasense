"""Scenario Lab quick what-if (F.3). Not the full engine: the ignition is known and units go at minute 0."""
from __future__ import annotations

import time
import uuid
from typing import Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import Asset, SpreadResult, SpreadRun
from ..services import bootstrap as bs
from ..services.common import APIError, at_hour, audit
from ..services.risk import risk_for_hour
from ..services.spread import SpreadGrid, run_scenario

router = APIRouter(tags=["spread"])
_GRIDS: dict[str, SpreadGrid] = {}


class SpreadBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    ignition: list[int] = Field(min_length=2, max_length=2)
    wind_speed_m_s: float = Field(ge=0, le=25)
    wind_from_deg: float = Field(ge=0, lt=360)
    rh_pct: float = Field(ge=5, le=100)
    horizon_min: Literal[120, 240, 360, 480] = 360
    hour: int | None = Field(default=None, ge=0, le=71)


def get_grid(db: Session, scen) -> tuple[SpreadGrid, list[dict]]:
    terrain = bs.load_terrain(db, scen)
    grid = _GRIDS.get(scen.scenario_id)
    if grid is None:
        grid = _GRIDS[scen.scenario_id] = SpreadGrid([t["land_cover"] for t in terrain],
                                                     [t["elevation_m"] for t in terrain])
    return grid, terrain


def assets_json(db: Session, sid: str) -> list[dict]:
    return [{"id": a.id, "name": a.name, "kind": a.kind, "cells": a.cells}
            for a in db.scalars(select(Asset).where(Asset.scenario_id == sid).order_by(Asset.ordinal))]


@router.post("/scenarios/{sid}/spread")
def post_spread(sid: str, body: SpreadBody, db: Session = Depends(get_db)):
    scen = bs.get_scenario(db, sid)
    r, c = body.ignition
    if not (0 <= r < scen.grid_rows and 0 <= c < scen.grid_cols):
        raise APIError(400, "BAD_INPUT", f"ignition [{r}, {c}] is outside the {scen.grid_rows}×{scen.grid_cols} grid")
    hour = scen.now_index if body.hour is None else body.hour
    grid, terrain = get_grid(db, scen)
    if not grid.burnable(r * 64 + c):
        raise APIError(400, "BAD_INPUT", f"ignition [{r}, {c}] is on {terrain[r * 64 + c]['land_cover']}, which cannot burn")
    weather = bs.load_window_weather(db, scen)
    risk = risk_for_hour(db, scen, hour, terrain=terrain, weather_rows=weather)
    soil = weather[hour]["soil_moisture_0_7cm_m3_m3"]
    units = [bs.unit_json(u) for u in bs.ordered_units(db, sid)]
    t0 = time.perf_counter()
    out = run_scenario(grid, units, assets_json(db, sid), risk, [t["slope_deg"] for t in terrain], (r, c),
                       body.wind_speed_m_s, body.wind_from_deg, body.rh_pct, soil, body.horizon_min)
    elapsed_ms = round((time.perf_counter() - t0) * 1000)

    run_id = str(uuid.uuid4())
    budget_ids = [u["id"] for u in units if u["name"] in out["budget"]]
    response = {"run_id": run_id, "baseline": out["baseline"], "optimised": out["optimised"],
                "freeBurnHa": out["freeBurnHa"], "freeArrival": out["freeArrival"], "budget": out["budget"],
                "provenance": "simulated"}
    db.add(SpreadRun(id=run_id, scenario_id=sid, ignition_row=r, ignition_col=c, wind_speed_m_s=body.wind_speed_m_s,
                     wind_from_deg=body.wind_from_deg, rh_pct=body.rh_pct, horizon_min=body.horizon_min,
                     weather_timestamp_utc=at_hour(hour, start=scen.window_start_utc), budget_unit_ids=budget_ids,
                     status="done", free_burn_ha=out["freeBurnHa"], output=response))
    db.flush()
    for key in ("free_burn", "baseline", "optimised"):
        s = out[key]
        db.add(SpreadResult(run_id=run_id, strategy=key, label=s["label"], final_area_ha=s["finalAreaHa"],
                            contained_min=s["containedMin"], area_by_hour=s["areaByHour"], arrival_min=s["arrival"],
                            dispatch=s["dispatch"], assets_lost=s["assetsLost"],
                            assets_protected=s["assetsProtected"], high_risk_burned=s["highRiskBurned"],
                            uncovered_high_risk=s["uncoveredHighRisk"]))
    audit(db, actor="system", action="run_spread", entity_type="spread_run", entity_id=run_id,
          after={"ignition": [r, c], "hour": hour, "elapsed_ms": elapsed_ms,
                 "final_area_ha": {k: out[k]["finalAreaHa"] for k in ("free_burn", "baseline", "optimised")}})
    db.commit()
    return response


@router.get("/spread-runs/{run_id}")
def get_spread_run(run_id: str, db: Session = Depends(get_db)):
    run = db.get(SpreadRun, run_id)
    if run is None or run.output is None:
        raise APIError(404, "NOT_FOUND", f"spread run {run_id} not found")
    return run.output
