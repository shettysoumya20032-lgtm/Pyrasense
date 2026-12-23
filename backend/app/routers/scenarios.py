"""Scenario-scoped read endpoints: bootstrap, anomalies, cameras, datasets, risk, allocation, audit."""
from __future__ import annotations

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import AuditLog, Camera
from ..services import bootstrap as bs
from ..services.allocation import build_plans
from ..services.anomalies import list_anomalies
from ..services.common import APIError, iso
from ..services.risk import risk_for_hour

router = APIRouter(prefix="/scenarios/{sid}", tags=["scenarios"])


@router.get("/bootstrap")
def bootstrap(sid: str, run_id: str | None = None, tick: int | None = Query(default=None, ge=0),
              db: Session = Depends(get_db)):
    if run_id is not None:
        from ..services.sim.service import run_bootstrap
        return run_bootstrap(db, sid, run_id, tick)
    if tick is not None:
        raise APIError(400, "BAD_INPUT", "tick needs run_id")
    return bs.build_snapshot(db, sid)


@router.get("/anomalies")
def anomalies(sid: str, db: Session = Depends(get_db)):
    bs.get_scenario(db, sid)
    return list_anomalies(db, sid)


@router.get("/cameras")
def cameras(sid: str, db: Session = Depends(get_db)):
    bs.get_scenario(db, sid)
    return [bs.device_json(c) for c in db.scalars(select(Camera).where(Camera.scenario_id == sid)
                                                  .order_by(Camera.ordinal, Camera.id))]


@router.get("/datasets")
def datasets(sid: str, db: Session = Depends(get_db)):
    bs.get_scenario(db, sid)
    return bs.datasets_json(db, sid)


@router.get("/risk")
def risk(sid: str, hour: int = Query(ge=0, le=71), db: Session = Depends(get_db)):
    scen = bs.get_scenario(db, sid)
    return [{**c, "provenance": "modelled"} for c in risk_for_hour(db, scen, hour)]


@router.get("/allocation")
def allocation(sid: str, hour: int = Query(ge=0, le=71), db: Session = Depends(get_db)):
    from ..services.allocation_store import store_plans

    scen = bs.get_scenario(db, sid)
    terrain = bs.load_terrain(db, scen)
    risk_cells = risk_for_hour(db, scen, hour, terrain=terrain)
    units = [bs.unit_json(u) for u in bs.ordered_units(db, sid)]
    plans = build_plans(units, bs.zone_inputs(db, scen), risk_cells, [t["slope_deg"] for t in terrain])
    store_plans(db, scen, hour, plans)
    return [{k: v for k, v in p.items() if k != "uncovered"} for p in plans]


@router.get("/audit")
def audit_list(sid: str, entity_type: str | None = None, entity_id: str | None = None,
               limit: int = Query(default=200, ge=1, le=1000), db: Session = Depends(get_db)):
    bs.get_scenario(db, sid)
    q = select(AuditLog).order_by(AuditLog.id.desc()).limit(limit)
    if entity_type:
        q = q.where(AuditLog.entity_type == entity_type)
    if entity_id:
        q = q.where(AuditLog.entity_id == entity_id)
    return [{"id": a.id, "at_utc": iso(a.at_utc), "actor": a.actor, "run_id": a.run_id, "action": a.action,
             "entity_type": a.entity_type, "entity_id": a.entity_id, "before": a.before, "after": a.after,
             "reason": a.reason} for a in db.scalars(q)]
