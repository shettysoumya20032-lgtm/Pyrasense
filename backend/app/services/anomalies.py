"""Wildlife anomaly serialisation and the operator actions on the demo snapshot.

Run-scoped anomalies (run_id set) are not changed here: routers/anomalies.py routes
their actions to sim.service.run_action. The live engine applies each action at once,
as tick current+1 (Run.apply_now), and records it in sim_operator_actions so a replay
re-applies it at that tick (Part D.5 / S.8).
"""
from __future__ import annotations

import uuid

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..models import (Scenario, AnomalyCamera, Camera, CameraCapture, CaptureDetection, EvidenceItem, FireAlert, Incident,
                      InvestigationStep, MonitoringRequest, WildlifeAnomaly)
from .common import APIError, at_hour, audit, iso
from .state_machine import can_dismiss, can_verify, next_state

STATE_ORDER = ("potential_fire", "corroborated", "investigating", "detected", "verified_incident", "dismissed")
UNREACHABLE = ("offline", "no_response")


def _steps(db: Session, anomaly_id: str) -> list[InvestigationStep]:
    return list(db.scalars(select(InvestigationStep).where(InvestigationStep.anomaly_id == anomaly_id)
                           .order_by(InvestigationStep.step)))


def serialize(db: Session, a: WildlifeAnomaly) -> dict:
    cams = db.scalars(select(AnomalyCamera.camera_id).where(AnomalyCamera.anomaly_id == a.id)
                      .order_by(AnomalyCamera.ordinal)).all()
    evidence = db.scalars(select(EvidenceItem).where(EvidenceItem.anomaly_id == a.id)
                          .order_by(EvidenceItem.seq, EvidenceItem.id)).all()
    log = []
    for s in _steps(db, a.id):
        item = {"step": s.step, "label": s.label, "status": s.status, "at_utc": iso(s.at_utc), "actor": s.actor}
        if s.note is not None:
            item["note"] = s.note
        log.append(item)
    return {
        "id": a.id, "title": a.title, "state": a.state, "provenance": a.provenance, "species": a.species,
        "species_confidence": a.species_confidence, "detections": a.detections,
        "baseline_detections_per_day": a.baseline_detections_per_day, "heading_deg": a.heading_deg,
        "speed_m_s": a.speed_m_s, "anomaly_score": a.anomaly_score, "pattern": a.pattern,
        "location": {"row": a.row, "col": a.col}, "last_seen_utc": iso(a.last_seen_utc), "track": a.track,
        "baseline_range": a.baseline_range, "nearby_device_ids": list(cams),
        "evidence": [{"id": e.id, "source": e.source, "kind": e.kind, "provenance": e.provenance,
                      "timestamp_utc": iso(e.timestamp_utc), "confidence": e.confidence, "stance": e.stance,
                      "summary": e.summary} for e in evidence],
        "log": log,
    }


def list_anomalies(db: Session, sid: str, run_id: str | None = None) -> list[dict]:
    q = select(WildlifeAnomaly).where(WildlifeAnomaly.scenario_id == sid)
    q = q.where(WildlifeAnomaly.run_id.is_(None) if run_id is None else WildlifeAnomaly.run_id == run_id)
    rows = list(db.scalars(q))
    rows.sort(key=lambda a: a.last_seen_utc, reverse=True)
    rows.sort(key=lambda a: STATE_ORDER.index(a.state))  # stable: state first, then newest
    return [serialize(db, a) for a in rows]


def get_anomaly(db: Session, anomaly_id: str) -> WildlifeAnomaly:
    a = db.get(WildlifeAnomaly, anomaly_id)
    if a is None:
        raise APIError(404, "NOT_FOUND", f"anomaly {anomaly_id} not found")
    return a


def _snapshot_only(a: WildlifeAnomaly) -> None:
    if a.run_id is not None:
        raise APIError(409, "STATE_CONFLICT", "actions on simulation-run anomalies are applied by the simulation "
                                              "engine; use the /anomalies/{id}/... endpoints, which route them "
                                              "to the run")


def snapshot_clock(db: Session, a: WildlifeAnomaly):
    """Scenario time used for demo-snapshot actions: the replay's 'now' (hour now_index, minute 10)."""
    scen = db.get(Scenario, a.scenario_id)
    return at_hour(scen.now_index, 10, scen.window_start_utc)


def refresh_step_status(steps: list[InvestigationStep]) -> None:
    """done stays done; the first step not done is active; the rest are pending."""
    seen_open = False
    for s in steps:
        if s.status in ("done", "skipped"):
            continue
        s.status = "pending" if seen_open else "active"
        seen_open = True


def apply_state_machine(db: Session, a: WildlifeAnomaly, actor: str = "system") -> None:
    evidence = db.scalars(select(EvidenceItem).where(EvidenceItem.anomaly_id == a.id)).all()
    detections = db.scalars(
        select(CaptureDetection).join(CameraCapture, CaptureDetection.capture_id == CameraCapture.id)
        .join(MonitoringRequest, CameraCapture.request_id == MonitoringRequest.id)
        .where(MonitoringRequest.anomaly_id == a.id)).all()
    has_requests = db.scalar(select(func.count()).select_from(MonitoringRequest)
                             .where(MonitoringRequest.anomaly_id == a.id)) > 0
    new = next_state(a.state, evidence, detections, has_requests)
    if new != a.state:
        before = a.state
        a.state = new
        audit(db, actor=actor, action="state_change", entity_type="anomaly", entity_id=a.id,
              before={"state": before}, after={"state": new}, run_id=a.run_id)


def _mark_step(steps, n: int, actor: str, *, at, note: str | None = None) -> None:
    s = steps[n - 1]
    if s.status != "done":
        s.status, s.at_utc, s.actor = "done", at, actor
    if note is not None:
        s.note = note


def _actor_kind(who: str) -> str:
    return "system" if who == "system" else "operator_policy" if who == "operator_policy" else "operator"


# ------------------------------------------------------------------ actions
def request_monitoring(db: Session, anomaly_id: str, camera_ids: list[str] | None, mode: str | None,
                       requested_by: str) -> dict:
    a = get_anomaly(db, anomaly_id)
    _snapshot_only(a)
    if a.state in ("verified_incident", "dismissed"):
        raise APIError(409, "STATE_CONFLICT", f"anomaly {a.id} is {a.state}")
    nearby = db.scalars(select(AnomalyCamera.camera_id).where(AnomalyCamera.anomaly_id == a.id)
                        .order_by(AnomalyCamera.ordinal)).all()
    ids = list(camera_ids) if camera_ids else list(nearby)
    if not ids:
        raise APIError(400, "BAD_INPUT", "no cameras to request")
    cams = {c.id: c for c in db.scalars(select(Camera).where(Camera.id.in_(ids)))}
    missing = [i for i in ids if i not in cams]
    if missing:
        raise APIError(400, "BAD_INPUT", f"unknown camera id(s): {', '.join(missing)}")

    now = snapshot_clock(db, a)
    requested, unreachable = [], []
    for cid in ids:
        cam = cams[cid]
        cam_mode = mode or ("thermal_scan" if cam.kind == "thermal_camera" else "burst")
        if cam.status in UNREACHABLE:
            status = "unreachable"
            unreachable.append(cid)
        else:
            status = "pending"
            requested.append(cid)
            open_req = db.scalar(select(MonitoringRequest).where(
                MonitoringRequest.anomaly_id == a.id, MonitoringRequest.camera_id == cid,
                MonitoringRequest.status.in_(("pending", "acknowledged"))))
            if open_req is not None:   # don't duplicate a request that is still open
                continue
            cam.sampling = "requested"
        db.add(MonitoringRequest(id=str(uuid.uuid4()), run_id=None, anomaly_id=a.id, camera_id=cid, mode=cam_mode,
                                 requested_at_utc=now, requested_by=requested_by, status=status,
                                 responded_at_utc=now if status == "unreachable" else None,
                                 note="Camera did not respond to the request" if status == "unreachable" else None,
                                 provenance="simulated"))
    db.flush()

    steps = _steps(db, a.id)
    _mark_step(steps, 2, "system", at=now)
    note = "Requested " + ", ".join(requested) + " (simulated)" if requested else "No camera reachable"
    if unreachable:
        note += f"; unreachable: {', '.join(unreachable)}"
    _mark_step(steps, 3, _actor_kind(requested_by), note=note, at=now)
    refresh_step_status(steps)
    apply_state_machine(db, a)
    audit(db, actor=requested_by, action="request_monitoring", entity_type="anomaly", entity_id=a.id,
          after={"requested": requested, "unreachable": unreachable})
    db.commit()
    return {"requested": requested, "unreachable": unreachable, "anomaly": serialize(db, a)}


def _next_snapshot_id(db: Session, model, prefix: str) -> str:
    ids = db.scalars(select(model.id).where(model.run_id.is_(None), model.id.like(f"{prefix}-%"))).all()
    nums = [int(i.split("-")[1]) for i in ids if i.split("-")[1].isdigit()]
    return f"{prefix}-{(max(nums) + 1 if nums else 1):04d}"


def verify(db: Session, anomaly_id: str, operator: str, note: str | None) -> dict:
    a = get_anomaly(db, anomaly_id)
    _snapshot_only(a)
    if not can_verify(a.state):
        raise APIError(409, "STATE_CONFLICT",
                       f"anomaly {a.id} is {a.state}; only potential_fire or corroborated can be verified")
    now = snapshot_clock(db, a)
    alert = db.scalar(select(FireAlert).where(FireAlert.anomaly_id == a.id, FireAlert.state == "potential_fire"))
    if alert is None:
        alert = FireAlert(id=_next_snapshot_id(db, FireAlert, "FA"), run_id=None, source_kind="wildlife_anomaly",
                          anomaly_id=a.id, row=a.row, col=a.col, raised_at_utc=now, state="potential_fire",
                          provenance="simulated")
        db.add(alert)
        db.flush()
        audit(db, actor="system", action="raise_alert", entity_type="fire_alert", entity_id=alert.id,
              after={"anomaly_id": a.id})
    alert.state, alert.resolved_by = "verified_incident", operator
    incident = Incident(id=_next_snapshot_id(db, Incident, "INC"), run_id=None, alert_id=alert.id, anomaly_id=a.id,
                        verified_at_utc=now, verified_by=operator, row=a.row, col=a.col, status="active", note=note,
                        provenance="simulated")
    db.add(incident)
    before = a.state
    a.state = "verified_incident"
    steps = _steps(db, a.id)
    _mark_step(steps, 7, _actor_kind(operator), note=note or "Verified as incident", at=now)
    refresh_step_status(steps)
    audit(db, actor=operator, action="verify", entity_type="anomaly", entity_id=a.id, before={"state": before},
          after={"state": a.state, "alert_id": alert.id, "incident_id": incident.id}, reason=note)
    db.commit()
    return {**serialize(db, a), "incident_id": incident.id}


def dismiss(db: Session, anomaly_id: str, operator: str, reason: str) -> dict:
    a = get_anomaly(db, anomaly_id)
    _snapshot_only(a)
    if not can_dismiss(a.state):
        raise APIError(409, "STATE_CONFLICT", f"anomaly {a.id} is already {a.state}")
    now = snapshot_clock(db, a)
    before = a.state
    a.state, a.dismiss_reason = "dismissed", reason
    for alert in db.scalars(select(FireAlert).where(FireAlert.anomaly_id == a.id,
                                                    FireAlert.state == "potential_fire")):
        alert.state, alert.resolved_by, alert.dismiss_reason = "dismissed", operator, reason
    steps = _steps(db, a.id)
    _mark_step(steps, 7, _actor_kind(operator), note=f"Dismissed: {reason}", at=now)
    refresh_step_status(steps)
    audit(db, actor=operator, action="dismiss", entity_type="anomaly", entity_id=a.id, before={"state": before},
          after={"state": "dismissed"}, reason=reason)
    db.commit()
    return serialize(db, a)
