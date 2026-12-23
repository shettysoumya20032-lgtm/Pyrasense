"""Persist F.2 plans in allocation_plans / plan_assignments / plan_uncovered_zones (one set per risk run)."""
from __future__ import annotations

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from ..models import AllocationPlan, PlanAssignment, PlanUncoveredZone, Scenario
from .common import audit
from .risk import risk_run_id_for_hour


def store_plans(db: Session, scen: Scenario, hour: int, plans: list[dict]) -> None:
    risk_run_id = risk_run_id_for_hour(db, scen, hour)
    old = db.scalars(select(AllocationPlan.id).where(AllocationPlan.risk_run_id == risk_run_id)).all()
    if old:
        db.execute(delete(AllocationPlan).where(AllocationPlan.id.in_(old)))
    for p in plans:
        pid = f"{risk_run_id}-{p['id']}"
        db.add(AllocationPlan(id=pid, scenario_id=scen.scenario_id, risk_run_id=risk_run_id, code=p["id"],
                              name=p["name"], description=p["description"],
                              coverage_30min_pct=p["coverage_30min_pct"]))
        db.flush()
        for i, a in enumerate(p["assignments"]):
            nb = a["next_best"]
            db.add(PlanAssignment(plan_id=pid, ordinal=i, unit_id=a["unit_id"], zone_id=a["zone_id"],
                                  eta_min=a["eta_min"], rationale=a["rationale"],
                                  next_best_unit_id=nb["unit_id"] if nb else None,
                                  next_best_eta_min=nb["eta_min"] if nb else None))
        for i, u in enumerate(p["uncovered"]):
            if not db.get(PlanUncoveredZone, (pid, u["zone_id"])):
                db.add(PlanUncoveredZone(plan_id=pid, zone_id=u["zone_id"], ordinal=i, reason=u["reason"]))
            db.flush()
    db.commit()


assert audit  # audit rows for allocation are not required by C.6
