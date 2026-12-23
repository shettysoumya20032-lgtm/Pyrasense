"""Anomaly read + operator actions. Snapshot anomalies change in the DB; run anomalies go through the engine."""
from __future__ import annotations

from fastapi import APIRouter, Body, Depends
from sqlalchemy.orm import Session

from ..db import get_db
from ..schemas.requests import DismissBody, MonitoringRequestBody, VerifyBody
from ..services import anomalies as svc

router = APIRouter(prefix="/anomalies", tags=["anomalies"])


def _run_id(db: Session, anomaly_id: str) -> str | None:
    return svc.get_anomaly(db, anomaly_id).run_id


@router.get("/{anomaly_id}")
def get_one(anomaly_id: str, db: Session = Depends(get_db)):
    return svc.serialize(db, svc.get_anomaly(db, anomaly_id))


@router.post("/{anomaly_id}/monitoring-requests")
def monitoring_requests(anomaly_id: str, body: MonitoringRequestBody = Body(default_factory=MonitoringRequestBody),
                        db: Session = Depends(get_db)):
    run_id = _run_id(db, anomaly_id)
    if run_id is not None:
        from ..services.sim.service import run_action
        payload = {"camera_ids": body.camera_ids, "mode": body.mode}
        return run_action(db, run_id, "request_monitoring", anomaly_id, payload, body.requested_by)
    return svc.request_monitoring(db, anomaly_id, body.camera_ids, body.mode, body.requested_by)


@router.post("/{anomaly_id}/verify")
def verify(anomaly_id: str, body: VerifyBody = Body(default_factory=VerifyBody), db: Session = Depends(get_db)):
    run_id = _run_id(db, anomaly_id)
    if run_id is not None:
        from ..services.sim.service import run_action
        return run_action(db, run_id, "verify", anomaly_id, {"note": body.note}, body.operator)
    return svc.verify(db, anomaly_id, body.operator, body.note)


@router.post("/{anomaly_id}/dismiss")
def dismiss(anomaly_id: str, body: DismissBody, db: Session = Depends(get_db)):
    run_id = _run_id(db, anomaly_id)
    if run_id is not None:
        from ..services.sim.service import run_action
        return run_action(db, run_id, "dismiss", anomaly_id, {"reason": body.reason}, body.operator)
    return svc.dismiss(db, anomaly_id, body.operator, body.reason)
