"""S.12 — write a Run's frames, events and domain rows.

Batch runs write everything once at the end. Interactive runs append new frames and
events after each /advance and rewrite the run's (small) domain rows, which keeps the
DB equal to the engine state without per-row change tracking.
Inserts go table by table in foreign-key order (SQLite enforces FKs here).
"""
from __future__ import annotations

from sqlalchemy import delete, insert, select
from sqlalchemy.orm import Session

from ...models import (AnomalyCamera, CameraCapture, CaptureDetection, EvidenceItem, FireAlert, Incident,
                       InvestigationStep, MonitoringRequest, SimEvent, SimFrame, SimMetric, SimSatelliteDetection,
                       WildlifeAnomaly, WildlifeObservation)
from .params import ENGINE_VERSION

SIM = "simulated"


def _frames(run, from_tick: int) -> list[dict]:
    return [{"run_id": run.run_id, **f} for f in run.frames if f["tick"] >= from_tick]


def append_frames_events(db: Session, run, frames_from: int, events_from: int) -> None:
    rows = _frames(run, frames_from)
    if rows:
        db.execute(insert(SimFrame), rows)
    ev = [{"run_id": run.run_id, **e} for e in run.events[events_from:]]
    if ev:
        db.execute(insert(SimEvent), ev)


def delete_domain(db: Session, run_id: str) -> None:
    anomaly_ids = select(WildlifeAnomaly.id).where(WildlifeAnomaly.run_id == run_id)
    capture_ids = select(CameraCapture.id).where(CameraCapture.run_id == run_id)
    db.execute(delete(Incident).where(Incident.run_id == run_id))
    db.execute(delete(FireAlert).where(FireAlert.run_id == run_id))
    db.execute(delete(InvestigationStep).where(InvestigationStep.anomaly_id.in_(anomaly_ids)))
    db.execute(delete(EvidenceItem).where(EvidenceItem.anomaly_id.in_(anomaly_ids)))
    db.execute(delete(AnomalyCamera).where(AnomalyCamera.anomaly_id.in_(anomaly_ids)))
    db.execute(delete(WildlifeObservation).where(WildlifeObservation.run_id == run_id))
    db.execute(delete(CaptureDetection).where(CaptureDetection.capture_id.in_(capture_ids)))
    db.execute(delete(CameraCapture).where(CameraCapture.run_id == run_id))
    db.execute(delete(MonitoringRequest).where(MonitoringRequest.run_id == run_id))
    db.execute(delete(WildlifeAnomaly).where(WildlifeAnomaly.run_id == run_id))
    db.execute(delete(SimSatelliteDetection).where(SimSatelliteDetection.run_id == run_id))


def write_domain(db: Session, run, scenario_id: str) -> None:
    rid, at = run.run_id, run.time_at

    def put(model, rows):
        if rows:
            db.execute(insert(model), rows)

    put(WildlifeAnomaly, [{
        "id": a["id"], "run_id": rid, "scenario_id": scenario_id, "title": a["title"], "state": a["state"],
        "species": a["species"], "species_confidence": a["species_confidence"], "detections": a["detections"],
        "baseline_detections_per_day": a["baseline"], "heading_deg": a["heading"], "speed_m_s": a["speed"],
        "anomaly_score": a["score"], "pattern": a["pattern"], "row": a["row"], "col": a["col"], "track": a["track"],
        "baseline_range": a["baseline_range"], "first_seen_utc": at(a["created_tick"]),
        "last_seen_utc": at(a["last_tick"]), "first_seen_tick": a["created_tick"],
        "dismiss_reason": a["dismiss_reason"], "model_name": "rule_based_detector", "model_version": "1.0",
        "provenance": SIM} for a in run.anomalies])
    put(AnomalyCamera, [{"anomaly_id": a["id"], "camera_id": cid, "distance_m": d, "ordinal": i}
                        for a in run.anomalies for i, (cid, d) in enumerate(a["cameras"])])
    put(MonitoringRequest, [{
        "id": r["id"], "run_id": rid, "tick": r["tick"], "anomaly_id": r["anomaly_id"], "camera_id": r["camera_id"],
        "mode": r["mode"], "requested_at_utc": at(r["tick"]), "requested_by": r["requested_by"],
        "status": r["status"], "responded_at_utc": at(r["responded_tick"]) if r["responded_tick"] is not None else None,
        "note": r["note"], "provenance": SIM} for r in run.requests])
    put(CameraCapture, [{
        "id": c["id"], "run_id": rid, "tick": c["tick"], "camera_id": c["camera_id"], "request_id": c["request_id"],
        "captured_at_utc": at(c["tick"]), "media_kind": c["media_kind"], "media_path": None, "media_sha256": None,
        "max_temp_c": c["max_temp_c"], "background_temp_c": c["background_temp_c"],
        "note": "Synthetic capture: detection labels only, no image", "provenance": SIM} for c in run.captures])
    put(CaptureDetection, [{
        "id": f"{c['id']}-D{i + 1}", "capture_id": c["id"], "model_name": "sim_camera_model",
        "model_version": ENGINE_VERSION, "label": d["label"], "label_kind": d["label_kind"],
        "confidence": d["confidence"], "bbox": None, "created_at": at(c["tick"]), "provenance": SIM}
        for c in run.captures for i, d in enumerate(c["detections"])])
    put(WildlifeObservation, [{
        "id": o["id"], "run_id": rid, "tick": o["tick"], "scenario_id": scenario_id, "source": "camera_trap",
        "camera_id": o["camera_id"], "capture_id": o["capture_id"], "observed_at_utc": at(o["tick"]),
        "row": o["row"], "col": o["col"], "species": o["species"], "species_confidence": o["species_confidence"],
        "count": o["count"], "heading_deg": o["heading"], "truth_herd_id": o["truth_herd_id"], "provenance": SIM}
        for o in run.observations])
    put(SimSatelliteDetection, [{
        "id": d["id"], "run_id": rid, "tick": d["tick"], "timestamp_utc": d["time"], "satellite": d["satellite"],
        "row": d["row"], "col": d["col"], "footprint": d["footprint"], "confidence_pct": d["confidence_pct"],
        "frp_mw": d["frp_mw"], "provenance": SIM} for d in run.sat_detections])
    put(EvidenceItem, [{
        "anomaly_id": a["id"], "id": e["id"], "seq": e["seq"], "source": e["source"], "kind": e["kind"],
        "capture_id": e["capture_id"], "fire_observation_id": None, "sim_satellite_detection_id": e["sat_id"],
        "timestamp_utc": at(e["tick"]), "confidence": e["confidence"], "stance": e["stance"],
        "summary": e["summary"], "provenance": SIM} for a in run.anomalies for e in a["evidence"]])
    put(InvestigationStep, [{
        "anomaly_id": a["id"], "step": s["step"], "label": s["label"], "status": s["status"],
        "at_utc": at(s["tick"]) if s["tick"] is not None else None, "actor": s["actor"], "note": s["note"]}
        for a in run.anomalies for s in a["steps"]])
    put(FireAlert, [{
        "id": al["id"], "run_id": rid, "source_kind": al["source_kind"], "anomaly_id": al["anomaly_id"],
        "capture_id": al["capture_id"], "sim_satellite_detection_id": al["sat_id"], "row": al["row"],
        "col": al["col"], "raised_tick": al["raised_tick"], "raised_at_utc": at(al["raised_tick"]),
        "state": al["state"], "resolved_tick": al["resolved_tick"], "resolved_by": al["resolved_by"],
        "dismiss_reason": al["dismiss_reason"], "provenance": SIM} for al in run.alerts])
    put(Incident, [{
        "id": i["id"], "run_id": rid, "alert_id": i["alert_id"], "anomaly_id": i["anomaly_id"],
        "verified_tick": i["verified_tick"], "verified_at_utc": at(i["verified_tick"]),
        "verified_by": i["verified_by"], "row": i["row"], "col": i["col"], "status": i["status"], "note": i["note"],
        "provenance": SIM} for i in run.incidents])


def write_metrics(db: Session, run) -> None:
    db.execute(delete(SimMetric).where(SimMetric.run_id == run.run_id))
    db.execute(insert(SimMetric), [{"run_id": run.run_id, "metric": k, "value": v["value"], "unit": v["unit"],
                                    "detail": v["detail"]} for k, v in run.metrics.items()])
