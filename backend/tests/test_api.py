"""Part H — API checks (pytest + TestClient/httpx)."""
from __future__ import annotations

from sqlalchemy import select

from app import db as dbmod
from app.models import AuditLog, Incident, MonitoringRequest

from .conftest import SID

API = "/api/v1"


def test_bootstrap_shape(client):
    r = client.get(f"{API}/scenarios/{SID}/bootstrap")
    assert r.status_code == 200
    b = r.json()
    assert set(b) == {"terrain", "shade", "weather", "detections", "anomalies", "devices", "units", "zones", "assets",
                      "datasets", "services"}
    assert len(b["terrain"]) == 4096 and len(b["shade"]) == 4096
    assert all(t["row"] * 64 + t["col"] == i for i, t in enumerate(b["terrain"]))
    assert set(b["terrain"][0]) == {"row", "col", "elevation_m", "slope_deg", "aspect_deg", "land_cover",
                                    "tree_fraction", "shrub_fraction", "grass_fraction", "soil_moisture"}
    assert len({t["soil_moisture"] for t in b["terrain"]}) == 1          # one area-wide value
    assert len(b["weather"]) == 72 and b["weather"][0]["timestamp_utc"] == "2021-03-12T00:00:00Z"
    assert b["weather"][62]["timestamp_utc"] == "2021-03-14T14:00:00Z"
    assert len(b["devices"]) == 13
    assert [z["id"] for z in b["zones"]] == ["Z-NE", "Z-C", "Z-SE", "Z-W"]   # seeded order, not alphabetical
    assert [u["id"] for u in b["units"]][:3] == ["E-1", "E-2", "WT-1"]
    assert {z["asset"] for z in b["zones"]} == {"Shola forest patch", None, "Settlement"}
    # Real data has no detection 12–14 Mar; the 3 seeded ones are labelled simulated.
    assert sorted(d["id"] for d in b["detections"]) == ["DET-0313-C", "DET-0314-A", "DET-0314-B"]
    assert {d["provenance"] for d in b["detections"]} == {"simulated"}
    assert [a["id"] for a in b["anomalies"]] == ["W-01", "W-03", "W-07", "W-05"]


def test_anomaly_json_contract(client):
    a = client.get(f"{API}/anomalies/W-01").json()
    assert a["location"] == {"row": 22, "col": 38}
    assert a["nearby_device_ids"] == ["TH-01", "CT-04", "TH-04", "CT-02"]
    assert [e["id"] for e in a["evidence"]] == ["E1", "E2", "E3", "E4", "E5"]
    assert sum(1 for e in a["evidence"] if e["stance"] == "supports") == 4   # "4 of 5 sources support"
    assert a["log"][0] == {"step": 1, "label": "Anomaly detected", "status": "done",
                           "at_utc": "2021-03-14T13:00:00Z", "actor": "system"}
    assert "note" not in a["log"][1]
    assert [s["status"] for s in a["log"]] == ["done"] * 6 + ["active"]


def test_monitoring_request_on_w07(client):
    r = client.post(f"{API}/anomalies/W-07/monitoring-requests", json={"requested_by": "duty_operator"})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["unreachable"] == ["CT-15"] and body["requested"] == ["CT-09"]
    assert body["anomaly"]["state"] == "investigating"
    log = body["anomaly"]["log"]
    assert log[1]["status"] == "done" and log[2]["status"] == "done" and log[2]["actor"] == "operator"
    assert log[3]["status"] == "active"
    with dbmod.SessionLocal() as s:
        reqs = s.scalars(select(MonitoringRequest).where(MonitoringRequest.anomaly_id == "W-07")).all()
        assert {(q.camera_id, q.status) for q in reqs} == {("CT-09", "pending"), ("CT-15", "unreachable")}
        assert not any(q.status == "acknowledged" for q in reqs)


def test_verify_rules(client):
    r = client.post(f"{API}/anomalies/W-07/verify", json={"operator": "duty_operator"})
    assert r.status_code == 409 and r.json()["error"]["code"] == "STATE_CONFLICT"
    r = client.post(f"{API}/anomalies/W-01/verify", json={"operator": "duty_operator", "note": "Confirmed by field call"})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["state"] == "verified_incident" and body["incident_id"] == "INC-0001"
    assert body["log"][6]["status"] == "done" and body["log"][6]["note"] == "Confirmed by field call"
    with dbmod.SessionLocal() as s:
        inc = s.get(Incident, "INC-0001")
        assert inc.alert_id == "FA-0001" and (inc.row, inc.col) == (22, 38)
        assert s.scalar(select(AuditLog).where(AuditLog.action == "verify", AuditLog.entity_id == "W-01"))
    # final state: a second verify conflicts
    assert client.post(f"{API}/anomalies/W-01/verify", json={}).status_code == 409


def test_dismiss_rules(client):
    r = client.post(f"{API}/anomalies/W-03/dismiss", json={"operator": "duty_operator", "reason": "Aliens"})
    assert r.status_code == 422 and r.json()["error"]["code"] == "VALIDATION_ERROR"
    r = client.post(f"{API}/anomalies/W-05/dismiss", json={"operator": "duty_operator", "reason": "Human activity"})
    assert r.status_code == 409
    r = client.post(f"{API}/anomalies/W-03/dismiss", json={"operator": "duty_operator", "reason": "Predator presence"})
    assert r.status_code == 200
    assert r.json()["state"] == "dismissed" and r.json()["log"][6]["note"] == "Dismissed: Predator presence"


def test_not_found_uses_error_format(client):
    r = client.get(f"{API}/anomalies/W-99")
    assert r.status_code == 404 and r.json() == {"error": {"code": "NOT_FOUND", "message": "anomaly W-99 not found"}}


def test_cors_allows_vite(client):
    r = client.options(f"{API}/health", headers={"Origin": "http://localhost:5173",
                                                 "Access-Control-Request-Method": "GET"})
    assert r.headers.get("access-control-allow-origin") == "http://localhost:5173"


def test_root_opens_the_api_docs(client):
    for method in ("GET", "HEAD"):
        r = client.request(method, "/", follow_redirects=False)
        assert r.status_code == 307 and r.headers["location"] == "/docs", method
    assert client.get("/").status_code == 200                       # the docs page itself
    assert "/" not in client.get("/openapi.json").json()["paths"]  # not part of the API


def test_health(client):
    rows = {s["name"]: s for s in client.get(f"{API}/health").json()}
    assert rows["Backend API"]["status"] == "connected" and "SQLite OK" in rows["Backend API"]["detail"]
    assert rows["Fire risk model"]["status"] == "connected"
    assert rows["Camera telemetry"]["detail"] == "Camera states are simulated"


def test_risk_and_allocation_endpoints(client):
    risk = client.get(f"{API}/scenarios/{SID}/risk", params={"hour": 62}).json()
    assert len(risk) == 4096 and risk[0]["provenance"] == "modelled"
    plans = client.get(f"{API}/scenarios/{SID}/allocation", params={"hour": 62}).json()
    assert [p["id"] for p in plans] == ["A", "B"]
    for p in plans:
        assert {a["unit_id"] for a in p["assignments"]} <= {"E-1", "E-2", "WT-1", "DZ-1"}
        assert 0 <= p["coverage_30min_pct"] <= 1
    assert client.get(f"{API}/scenarios/{SID}/risk", params={"hour": 72}).status_code == 422
