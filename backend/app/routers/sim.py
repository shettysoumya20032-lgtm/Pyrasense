"""D.6 — simulation engine endpoints. Every object they return is provenance 'simulated'."""
from __future__ import annotations

from fastapi import APIRouter, BackgroundTasks, Body, Depends, Query
from sqlalchemy.orm import Session

from ..db import get_db
from ..schemas.sim import (AdvanceBody, AlertDismissBody, AlertVerifyBody, ComparisonCreate, DisruptionBody, RunCreate,
                           SimConfigCreate, StrategyCompareBody)
from ..services.sim import service as svc

router = APIRouter(tags=["simulation"])


@router.get("/scenarios/{sid}/sim-configs")
def list_configs(sid: str, db: Session = Depends(get_db)):
    return svc.list_configs(db, sid)


@router.post("/scenarios/{sid}/sim-configs", status_code=201)
def create_config(sid: str, body: SimConfigCreate, db: Session = Depends(get_db)):
    return svc.create_config(db, sid, body)


@router.get("/sim-configs/{cid}")
def get_config(cid: str, db: Session = Depends(get_db)):
    return svc.config_json(svc.get_config(db, cid))


@router.post("/sim-configs/{cid}/runs", status_code=201)
def create_run(cid: str, body: RunCreate = Body(default_factory=RunCreate), db: Session = Depends(get_db)):
    return svc.create_run(db, cid, body.mode, body.seed, body.policy)


@router.get("/scenarios/{sid}/sim-runs")
def list_runs(sid: str, config_id: str | None = None, db: Session = Depends(get_db)):
    return svc.list_runs(db, sid, config_id)


@router.get("/sim-runs/{run_id}")
def get_run(run_id: str, db: Session = Depends(get_db)):
    return svc.run_json(db, svc.get_run_row(db, run_id))


@router.post("/sim-runs/{run_id}/advance")
def advance(run_id: str, body: AdvanceBody = Body(default_factory=AdvanceBody), db: Session = Depends(get_db)):
    return svc.advance(db, run_id, body.ticks)


@router.get("/sim-runs/{run_id}/state")
def state(run_id: str, tick: int | None = Query(default=None, ge=0), db: Session = Depends(get_db)):
    return svc.state_json(db, run_id, tick)


@router.get("/sim-runs/{run_id}/frames")
def frames(run_id: str, frm: int = Query(default=0, ge=0, alias="from"), to: int | None = Query(default=None, ge=0),
           db: Session = Depends(get_db)):
    return svc.frames_json(db, run_id, frm, to)


@router.get("/sim-runs/{run_id}/events")
def events(run_id: str, frm: int | None = Query(default=None, ge=0, alias="from"),
           to: int | None = Query(default=None, ge=0), kind: str | None = None, db: Session = Depends(get_db)):
    return svc.events_json(db, run_id, frm, to, kind)


@router.get("/sim-runs/{run_id}/metrics")
def metrics(run_id: str, db: Session = Depends(get_db)):
    svc.get_run_row(db, run_id)
    return svc.metrics_json(db, run_id)


@router.post("/sim-runs/{run_id}/alerts/{alert_id}/verify")
def verify_alert(run_id: str, alert_id: str, body: AlertVerifyBody = Body(default_factory=AlertVerifyBody),
                 db: Session = Depends(get_db)):
    return svc.run_action(db, run_id, "verify", alert_id, {"note": body.note}, body.operator)


@router.post("/sim-runs/{run_id}/alerts/{alert_id}/dismiss")
def dismiss_alert(run_id: str, alert_id: str, body: AlertDismissBody, db: Session = Depends(get_db)):
    return svc.run_action(db, run_id, "dismiss", alert_id, {"reason": body.reason}, body.operator)


# ---------------------------------------------------------------- Wind Shift (12th-hour mission)
@router.post("/sim-runs/{run_id}/disruptions")
def disrupt(run_id: str, body: DisruptionBody, db: Session = Depends(get_db)):
    """Wind shift / unit failure / new ignition on a running interactive simulation, without a restart."""
    spec = body.as_json()
    return svc.run_disruption(db, run_id, spec, body.actor)


@router.get("/sim-runs/{run_id}/assessment")
def assessment(run_id: str, tick: int | None = Query(default=None, ge=0),
               horizon_min: int = Query(default=180, ge=60, le=480), db: Session = Depends(get_db)):
    """Predictive reassessment: forecast, zones and assets at risk, fronts, risk index for current weather."""
    return svc.assessment_json(db, run_id, tick, horizon_min)


@router.post("/sim-runs/{run_id}/compare-strategies", status_code=201)
def compare_strategies(run_id: str, body: StrategyCompareBody = Body(default_factory=StrategyCompareBody),
                       db: Session = Depends(get_db)):
    """Original vs adaptive strategy under identical disruptions (two new batch runs, same seed)."""
    spec = body.disruption.as_json() if body.disruption else None
    return svc.compare_strategies(db, run_id, spec, body.at_tick)


@router.post("/sim-configs/{cid}/comparisons", status_code=202)
def create_comparison(cid: str, body: ComparisonCreate, background: BackgroundTasks, db: Session = Depends(get_db)):
    comp = svc.create_comparison(db, cid, body.name, body.seeds, [v.model_dump() for v in body.variants])
    background.add_task(svc.run_comparison, comp.id)
    return {"comparison_id": comp.id, "status": "running", "runs": len(body.seeds) * len(body.variants)}


@router.get("/sim-comparisons/{comp_id}")
def get_comparison(comp_id: str, db: Session = Depends(get_db)):
    return svc.comparison_json(db, comp_id)
