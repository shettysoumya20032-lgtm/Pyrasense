"""Part H — spread and simulation endpoints over HTTP (TestClient on the test DB)."""
from __future__ import annotations

import time

from app.services.sim import service as sim_service

from .conftest import SID

A = "/api/v1"
S9 = ("first_wildlife_anomaly_min", "first_true_anomaly_min", "first_camera_fire_sign_min",
      "first_thermal_hot_spot_min", "first_satellite_detection_min", "first_alert_min", "verified_min",
      "detection_lead_vs_satellite_min", "first_unit_arrival_min", "containment_min", "final_area_ha",
      "peak_burning_ha", "assets_reached", "high_risk_burned", "false_anomalies", "false_anomalies_dismissed",
      "false_alerts", "monitoring_requests", "unreachable_requests",
      # Wind Shift (12th-hour mission)
      "first_disruption_min", "area_at_disruption_ha", "area_added_after_disruption_ha",
      "assets_reached_after_disruption", "units_failed", "replans", "units_reassigned", "replan_evaluations",
      "unit_busy_after_disruption_pct", "fronts_planned_max")
SPREAD = {"ignition": [48, 32], "wind_speed_m_s": 3.9, "wind_from_deg": 248, "rh_pct": 44, "horizon_min": 360}


# ------------------------------------------------------------------ Scenario Lab spread (F.3)
def test_spread_valid_run(client):
    r = client.post(f"{A}/scenarios/{SID}/spread", json=SPREAD)
    assert r.status_code == 200, r.text
    o = r.json()
    assert set(o) == {"run_id", "baseline", "optimised", "freeBurnHa", "freeArrival", "budget", "provenance"}
    assert o["provenance"] == "simulated"
    for k in ("baseline", "optimised"):
        s = o[k]
        assert len(s["arrival"]) == 4096 and None in s["arrival"]
        assert len(s["areaByHour"]) == 7 and s["finalAreaHa"] == s["areaByHour"][-1]
    assert len(o["freeArrival"]) == 4096
    assert o["optimised"]["finalAreaHa"] <= o["freeBurnHa"]
    # Baseline and optimised use the same budget.
    assert {d["unit_id"] for d in o["baseline"]["dispatch"]} == {d["unit_id"] for d in o["optimised"]["dispatch"]}
    assert client.get(f"{A}/spread-runs/{o['run_id']}").json() == o


def test_spread_validation(client):
    assert client.post(f"{A}/scenarios/{SID}/spread", json={**SPREAD, "ignition": [64, 3]}).status_code == 400
    assert client.post(f"{A}/scenarios/{SID}/spread", json={**SPREAD, "wind_speed_m_s": 26}).status_code == 422
    assert client.post(f"{A}/scenarios/{SID}/spread", json={**SPREAD, "rh_pct": 3}).status_code == 422
    assert client.post(f"{A}/scenarios/{SID}/spread", json={**SPREAD, "horizon_min": 300}).status_code == 422
    assert client.get(f"{A}/spread-runs/nope").status_code == 404


# ------------------------------------------------------------------ configs
def test_sim_config_list_and_validation(client):
    ids = [c["id"] for c in client.get(f"{A}/scenarios/{SID}/sim-configs").json()]
    assert "CFG-DEMO-NE" in ids
    base = client.get(f"{A}/sim-configs/CFG-DEMO-NE").json()
    body = {k: base[k] for k in ("name", "start_utc", "duration_min", "ignitions", "disturbances", "weather",
                                 "policy", "seed")}
    body["id"] = "TEST-CFG-1"
    r = client.post(f"{A}/scenarios/{SID}/sim-configs", json=body)
    assert r.status_code == 201, r.text
    assert client.post(f"{A}/scenarios/{SID}/sim-configs", json=body).status_code == 409

    def bad(change, where):
        r = client.post(f"{A}/scenarios/{SID}/sim-configs", json={**body, "id": None, **change})
        assert r.status_code == 422, r.text
        assert r.json()["error"]["message"].startswith(where), r.json()

    bad({"start_utc": "2020-01-01T00:00:00Z"}, "start_utc")
    bad({"ignitions": [{"row": 70, "col": 1, "at_min": 0}]}, "ignitions.0.row")
    bad({"ignitions": [{"row": 10, "col": 1, "at_min": 720}]}, "ignitions.0.at_min")
    bad({"disturbances": [{"kind": "tourists", "row": 1, "col": 1, "radius_m": 9, "at_min": 0,
                           "duration_min": 5}]}, "disturbances.0.kind")
    bad({"unit_overrides": {"E-9": {"status": "available"}}}, "unit_overrides.E-9")
    bad({"camera_overrides": {"CT-99": {"status": "online"}}}, "camera_overrides.CT-99")
    bad({"policy": {**body["policy"], "signals": []}}, "policy.signals")
    bad({"policy": {**body["policy"], "strategy": "magic"}}, "policy.strategy")
    bad({"params": {"cameras": {"trap": {"rangee_m": 9}}}}, "params.cameras.trap.rangee_m")


# ------------------------------------------------------------------ batch runs
def test_batch_run_persists_and_is_deterministic(client):
    t0 = time.perf_counter()
    r1 = client.post(f"{A}/sim-configs/CFG-DEMO-NE/runs", json={"mode": "batch", "seed": 42})
    elapsed = time.perf_counter() - t0
    assert r1.status_code == 201, r1.text
    j1 = r1.json()
    assert j1["status"] == "done" and j1["total_ticks"] == 72 and elapsed < 10
    assert set(S9) <= set(j1["metrics"])
    j2 = client.post(f"{A}/sim-configs/CFG-DEMO-NE/runs", json={"mode": "batch", "seed": 42}).json()
    assert j1["metrics"] == j2["metrics"]

    def ev(rid):
        short = rid[:8]
        return [(e["tick"], e["kind"], (e["entity_id"] or "").replace(rid, "RUN").replace(short, "X"))
                for e in client.get(f"{A}/sim-runs/{rid}/events").json()]

    assert ev(j1["run_id"]) == ev(j2["run_id"])
    rid = j1["run_id"]
    frames = client.get(f"{A}/sim-runs/{rid}/frames").json()
    assert [f["tick"] for f in frames] == list(range(73))
    m = client.get(f"{A}/sim-runs/{rid}/metrics").json()
    assert set(S9) == set(m) and all({"value", "unit", "detail"} == set(v) for v in m.values())
    run = client.get(f"{A}/sim-runs/{rid}").json()
    assert run["config_name"] and run["status"] == "done" and run["metrics"]
    assert rid in [x["id"] for x in client.get(f"{A}/scenarios/{SID}/sim-runs",
                                               params={"config_id": "CFG-DEMO-NE"}).json()]

    st = client.get(f"{A}/sim-runs/{rid}/state", params={"tick": 30}).json()
    assert st["tick"] == 30 and st["t_min"] == 300 and len(st["fire"]["state"]) == 4096
    assert set(st["fire"]["state"]) <= {0, 1, 2, 3} and st["provenance"] == "simulated"
    assert {h["id"] for h in st["herds"]} == {"H-1", "H-2", "H-3", "H-4", "H-5"}
    assert client.get(f"{A}/sim-runs/{rid}/state", params={"tick": 73}).status_code == 400
    # Batch runs are finished: operator actions and advance are refused.
    assert client.post(f"{A}/sim-runs/{rid}/advance", json={"ticks": 1}).status_code == 409
    alerts = st["alerts"]
    if alerts:
        assert client.post(f"{A}/sim-runs/{rid}/alerts/{alerts[0]['id']}/verify", json={}).status_code == 409


def test_bootstrap_for_a_run(client):
    rid = client.post(f"{A}/sim-configs/CFG-DEMO-NE/runs", json={"mode": "batch"}).json()["run_id"]
    b = client.get(f"{A}/scenarios/{SID}/bootstrap", params={"run_id": rid, "tick": 30})
    assert b.status_code == 200, b.text
    b = b.json()
    assert len(b["terrain"]) == 4096 and len(b["shade"]) == 4096 and len(b["weather"]) == 72
    # NOW_INDEX 62 is the run's current hour: start 04:30 + 300 min = 09:30 → 09:00 UTC.
    assert b["weather"][62]["timestamp_utc"] == "2021-03-14T09:00:00Z"
    assert len(b["devices"]) == 13 and len(b["units"]) == 7
    assert any(d["id"] == "sim-run" for d in b["datasets"])
    assert b["sim"]["tick"] == 30 and len(b["sim"]["fire_state"]) == 4096
    assert all(d["provenance"] == "simulated" for d in b["detections"])
    assert client.get(f"{A}/scenarios/{SID}/bootstrap", params={"tick": 3}).status_code == 400


# ------------------------------------------------------------------ interactive runs, actions, replay
def test_interactive_run_actions_and_replay(client):
    r = client.post(f"{A}/sim-configs/CFG-DEMO-NE/runs", json={"mode": "interactive", "seed": 12})
    assert r.status_code == 201
    rid = r.json()["run_id"]
    assert r.json() == {"run_id": rid, "status": "paused", "current_tick": 0, "total_ticks": 72,
                        "provenance": "simulated"}
    assert client.post(f"{A}/sim-runs/{rid}/advance", json={"ticks": 37}).status_code == 422
    acted = []
    for n in (3, 1, 10, 6, 9, 12):
        a = client.post(f"{A}/sim-runs/{rid}/advance", json={"ticks": n}).json()
        assert a["status"] == "paused" and all(e["tick"] <= a["current_tick"] for e in a["events"])
        st = client.get(f"{A}/sim-runs/{rid}/state").json()
        for al in st["alerts"]:
            if al["state"] == "potential_fire" and "verify" not in acted:
                v = client.post(f"{A}/sim-runs/{rid}/alerts/{al['id']}/verify", json={"note": "smoke seen"})
                assert v.status_code == 200, v.text
                assert v.json()["state"] == "verified_incident" and v.json()["incident_id"]
                acted.append("verify")
        for an in st["anomalies"]:
            if an["state"] not in ("dismissed", "verified_incident") and "dismiss" not in acted:
                d = client.post(f"{A}/anomalies/{an['id']}/dismiss", json={"reason": "Human activity"})
                assert d.status_code == 200, d.text
                assert d.json()["state"] == "dismissed" and d.json()["log"][6]["actor"] == "operator"
                assert client.post(f"{A}/anomalies/{an['id']}/dismiss",
                                   json={"reason": "Human activity"}).status_code == 409
                assert client.get(f"{A}/anomalies/{an['id']}").json()["state"] == "dismissed"
                acted.append("dismiss")
    assert "verify" in acted
    live_hash = sim_service.LIVE[rid].state_hash()
    # Replay from config + seed + recorded actions reaches the same state (S.2).
    sim_service.LIVE.pop(rid)
    sim_service._REPLAY.clear()
    a = client.post(f"{A}/sim-runs/{rid}/advance", json={"ticks": 1}).json()   # forces rebuild by replay
    rebuilt = sim_service.LIVE[rid]
    from app import db as dbmod
    with dbmod.SessionLocal() as s:
        row = sim_service.get_run_row(s, rid)
        fresh = sim_service.build_run(s, row)
        fresh.run_to(a["current_tick"])
    assert fresh.state_hash() == rebuilt.state_hash()
    assert live_hash  # the live engine existed before the restart
    # Events are stored once each (no duplicates after the rebuild).
    events = client.get(f"{A}/sim-runs/{rid}/events").json()
    assert len(events) == len(fresh.events)
    while a["status"] != "done":
        a = client.post(f"{A}/sim-runs/{rid}/advance", json={"ticks": 36}).json()
    assert a["current_tick"] == 72
    assert set(S9) == set(client.get(f"{A}/sim-runs/{rid}/metrics").json())


# ------------------------------------------------------------------ comparisons
def test_comparison_summary_n10(client):
    body = {"name": "Does the wildlife signal help?", "seeds": list(range(1, 11)), "variants": [
        {"name": "Satellite only · baseline response", "policy": {"signals": ["satellite"], "strategy": "baseline"}},
        {"name": "Cameras · baseline response", "policy": {"signals": ["satellite", "camera"], "strategy": "baseline"}},
        {"name": "PYRASENSE · baseline response",
         "policy": {"signals": ["satellite", "camera", "wildlife"], "strategy": "baseline"}},
        {"name": "PYRASENSE · optimised response",
         "policy": {"signals": ["satellite", "camera", "wildlife"], "strategy": "optimised"}}]}
    bad = {**body, "variants": [{"name": "x", "policy": {"signals": ["radar"]}}]}
    assert client.post(f"{A}/sim-configs/CFG-DEMO-NE/comparisons", json=bad).status_code == 422
    t0 = time.perf_counter()
    r = client.post(f"{A}/sim-configs/CFG-DEMO-NE/comparisons", json=body)   # TestClient runs the task inline
    assert r.status_code == 202 and r.json()["runs"] == 40
    c = client.get(f"{A}/sim-comparisons/{r.json()['comparison_id']}").json()
    print(f"\n[perf] 40-run comparison in {time.perf_counter() - t0:.1f} s")
    assert c["status"] == "done", c["summary"]
    assert len(c["runs"]) == 40
    for v in body["variants"]:
        s = c["summary"][v["name"]]
        assert set(S9) <= set(s)
        assert all(s[m]["n"] == 10 for m in S9)
        assert all(0 <= s[m]["n_happened"] <= 10 for m in S9)
