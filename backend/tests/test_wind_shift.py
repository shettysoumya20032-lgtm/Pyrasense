"""12th-hour mission "The Wind Shift": disruptions without a restart, adaptive multi-front replanning,
and the brief's operational constraints. Engine checks run in memory; API checks use the TestClient."""
from __future__ import annotations

import copy
import math
from datetime import datetime, timedelta, timezone

import pytest

from app import db as dbmod
from app.models import SimConfig
from app.services.sim import replan as replanner
from app.services.sim import response
from app.services.sim import service as sim_service
from app.services.sim.engine import Run
from app.services.sim.fire import FireModel
from app.services.sim.params import effective_params
from app.services.sim.service import config_dict, merged_policy
from app.services.sim.weather import WeatherSeries
from app.services.sim.world import load_world
from app.services.spread import INF

from .conftest import SID

A = "/api/v1"
DISRUPT_TICK = 25            # CFG-WIND-SHIFT: at_min 240 -> applied at the start of tick 25


@pytest.fixture(scope="module")
def ws(db_url):
    with dbmod.SessionLocal() as s:
        cfg = s.get(SimConfig, "CFG-WIND-SHIFT")
        world, grid = load_world(s, cfg.scenario_id, cfg.start_utc, cfg.duration_min)
        return {"config": config_dict(cfg), "policy": cfg.policy, "params": effective_params(cfg.params),
                "world": world, "grid": grid}


def make(ws, replan="adaptive", *, seed=42, config=None, run_id="00000000-aaaa-bbbb-cccc-000000000000") -> Run:
    pol = merged_policy(ws["policy"], {"replan": replan}, "batch")
    return Run(run_id=run_id, seed=seed, config={**ws["config"], **(config or {})}, policy=pol,
               params=copy.deepcopy(ws["params"]), world=ws["world"], grid=ws["grid"])


def unit(run, uid):
    return next(u for u in run.units if u["id"] == uid)


# ------------------------------------------------------------------ weather and fire mechanics
def test_weather_shift_applies_from_its_tick_only():
    t0 = datetime(2021, 3, 14, 4, 0, tzinfo=timezone.utc)
    hourly = [{"timestamp_utc": t0 + timedelta(hours=h), "temperature_c": 25.0, "relative_humidity_pct": 40.0,
               "wind_speed_m_s": 3.0, "wind_from_deg": 40.0, "soil_moisture_0_7cm_m3_m3": .2} for h in range(6)]
    ws_ = WeatherSeries(hourly, t0, {"mode": "era5"})
    before = dict(ws_.for_tick(10))
    ws_.add_shift(10, {"shift_deg": 180, "wind_speed_m_s": 8})
    assert ws_.for_tick(9)["wind_from_deg"] == 40.0 and ws_.for_tick(9)["wind_speed_m_s"] == 3.0
    assert ws_.for_tick(10)["wind_from_deg"] == 220.0 and ws_.for_tick(10)["wind_speed_m_s"] == 8.0
    assert ws_.for_tick(20)["wind_from_deg"] == 220.0
    ws_.add_shift(15, {"shift_deg": 90, "speed_factor": 2})          # shifts are cumulative
    assert ws_.for_tick(15)["wind_from_deg"] == 310.0 and ws_.for_tick(15)["wind_speed_m_s"] == 16.0
    assert before["wind_from_deg"] == 40.0
    ws_.add_shift(16, {"speed_factor": 5})
    assert ws_.for_tick(16)["wind_speed_m_s"] == 25.0                 # clamped to the model's range


def _fire(ws, cell, w, until):
    f = FireModel(ws["grid"], [t["land_cover"] for t in ws["world"]["terrain"]], ws["params"]["fire"]["burn_min"])
    assert f.ignite(cell, 0.0)
    f.advance(until, w)
    return f


W = {"wind_speed_m_s": 6.0, "wind_from_deg": 90.0, "relative_humidity_pct": 30.0, "soil_moisture_0_7cm_m3_m3": .15}


def test_reweather_with_unchanged_weather_is_exact(ws):
    cell = ws["config"]["ignitions"][0]["row"] * 64 + ws["config"]["ignitions"][0]["col"]
    a, b = _fire(ws, cell, W, 120), _fire(ws, cell, W, 120)
    b.reweather(120, W, W)
    a.advance(600, W)
    b.advance(600, W)
    assert all((x == INF and y == INF) or abs(x - y) < 1e-6 for x, y in zip(a.arrival, b.arrival))


def _same(a, b):
    return all((x == INF and y == INF) or abs(x - y) < 1e-6 for x, y in zip(a.arrival, b.arrival))


def test_reweather_is_exact_when_a_line_was_finished_mid_edge(ws):
    """Regression: a line finished after the fire left a cell (but before T) must not slow that edge on a
    reweather, because SpreadGrid.relax decides the slowdown when the fire leaves the cell."""
    cell = ws["config"]["ignitions"][0]["row"] * 64 + ws["config"]["ignitions"][0]["col"]
    a, b = _fire(ws, cell, W, 100), _fire(ws, cell, W, 100)
    ahead = [v for _, v in sorted((t, v) for v, t in enumerate(a.arrival) if 130 < t < INF)[:12]]
    for f in (a, b):
        for v in ahead:
            f.line_at[v] = 105.0                   # registered at 100 (as add_line does), finished at 105
        f.advance(120, W)
    b.reweather(120, W, W)
    a.advance(600, W)
    b.advance(600, W)
    assert _same(a, b)


def test_reweather_keeps_each_edges_real_rate_history(ws):
    """Regression: hourly weather and earlier shifts. The distance already covered uses the weather each
    cell spread with, then each earlier shift's weather, not the `old` argument."""
    cell = ws["config"]["ignitions"][0]["row"] * 64 + ws["config"]["ignitions"][0]["col"]

    def hourly():
        f = FireModel(ws["grid"], [t["land_cover"] for t in ws["world"]["terrain"]],
                      ws["params"]["fire"]["burn_min"])
        f.ignite(cell, 0.0)
        for k in range(1, 13):                     # drifting weather, tick by tick, as the engine does
            f.advance(10 * k, {**W, "wind_from_deg": 90.0 + 4 * k, "wind_speed_m_s": 5.0 + .2 * k})
        return f

    X = {**W, "wind_from_deg": 270.0, "wind_speed_m_s": 8.0}
    a, b, c = hourly(), hourly(), hourly()
    a.reweather(120, W, X)
    b.reweather(120, X, X)                         # a wrong `old` changes nothing: every cell has spread
    assert _same(a, b)
    c.reweather(120, W, X)
    a.advance(200, X)
    c.advance(200, X)
    c.reweather(200, X, X)                         # a second "shift" to the same weather is a no-op
    a.advance(700, X)
    c.advance(700, X)
    assert _same(a, c)


def test_wind_reversal_turns_the_fire_and_never_unburns(ws):
    cell = ws["config"]["ignitions"][0]["row"] * 64 + ws["config"]["ignitions"][0]["col"]
    keep, turn = _fire(ws, cell, W, 120), _fire(ws, cell, W, 120)
    burned_before = {i: a for i, a in enumerate(turn.arrival) if a <= 120}
    rev = {**W, "wind_from_deg": 270.0, "wind_speed_m_s": 8.0}
    turn.reweather(120, W, rev)
    keep.advance(480, W)
    turn.advance(480, rev)
    assert all(turn.arrival[i] == a for i, a in burned_before.items())    # burned area is never restored
    new_keep = [i % 64 for i, a in enumerate(keep.arrival) if 120 < a <= 480]
    new_turn = [i % 64 for i, a in enumerate(turn.arrival) if 120 < a <= 480]
    # East wind pushes the fire west (lower columns); after the reversal it runs east.
    assert sum(new_turn) / len(new_turn) > sum(new_keep) / len(new_keep) + 2


# ------------------------------------------------------------------ the mission scenario in memory
def test_disruption_is_applied_without_restart(ws):
    r = make(ws)
    r.run_to(DISRUPT_TICK - 1)
    arrival_before = list(r.fire.arrival)
    e1_line = [ln for ln in r.fire.lines if ln["unit_id"] == "E-1"]
    r.step()                                                              # tick 25: the disruption
    T = 10 * (DISRUPT_TICK - 1)
    assert r.tick == DISRUPT_TICK and len(r.disruption_log) == 1
    rec = r.disruption_log[0]
    assert rec["wind"]["after"]["wind_speed_m_s"] == 8.0
    # before/after are the midpoints of ticks 24 and 25, so the hourly ERA5 interpolation adds a little drift.
    assert abs((rec["wind"]["after"]["wind_from_deg"] - rec["wind"]["before"]["wind_from_deg"]) % 360 - 180) < 2
    assert all(r.fire.arrival[i] == a for i, a in enumerate(arrival_before) if a <= T)
    kinds = [e["kind"] for e in r.events if e["tick"] == DISRUPT_TICK]
    for k in ("wind_shift", "unit_failed", "secondary_ignition", "disruption", "replan"):
        assert k in kinds
    e1 = unit(r, "E-1")
    assert e1["failed"] and e1["task"] is None and e1["status"] == "unavailable"
    if e1_line:                                                           # its built part stays, the rest goes
        assert e1_line[0]["cut_at"] == T
        for cell, t in e1_line[0]["cells"]:
            if t <= T:
                assert r.fire.line_at[cell] <= t


def test_failed_unit_is_never_reused_and_no_unit_is_added(ws):
    for mode in ("none", "adaptive"):
        r = make(ws, mode)
        ids = [u["id"] for u in r.units]
        r.run_to(r.total_ticks)
        assert [u["id"] for u in r.units] == ids                          # no new resources
        later = [e for e in r.events if e["tick"] >= DISRUPT_TICK and e["entity_id"] == "E-1"
                 and e["kind"] in ("dispatched", "unit_arrived", "line_started")]
        assert later == [] and unit(r, "E-1")["failed"]
        for f in r.frames[DISRUPT_TICK:]:
            e1 = next(u for u in f["units"] if u["id"] == "E-1")
            assert e1["status"] == "unavailable" and e1["target"] is None


def test_units_never_teleport(ws):
    speeds = {u["id"]: u["speed_kmh"] for u in ws["world"]["units"]}
    for mode in ("none", "adaptive"):
        r = make(ws, mode)
        r.run_to(r.total_ticks)
        for prev, cur in zip(r.frames, r.frames[1:]):
            for a, b in zip(prev["units"], cur["units"]):
                moved_km = math.hypot(a["row"] - b["row"], a["col"] - b["col"]) * 0.1
                assert moved_km <= speeds[a["id"]] * 10 / 60 + 0.002, (mode, a["id"], cur["tick"], moved_km)


def test_adaptive_runs_are_deterministic_and_branch_at_the_disruption(ws):
    a = make(ws, run_id="11111111-0000-0000-0000-000000000000")
    b = make(ws, run_id="22222222-0000-0000-0000-000000000000")
    o = make(ws, "none", run_id="33333333-0000-0000-0000-000000000000")
    diverged = None
    while not a.done:
        a.step()
        b.step()
        o.step()
        assert a.state_hash() == b.state_hash(), f"adaptive runs diverged at tick {a.tick}"
        if diverged is None and a.state_hash() != o.state_hash():
            diverged = a.tick
    # Original and adaptive are identical until the disruption tick, so they face identical conditions.
    assert diverged is not None and diverged >= DISRUPT_TICK
    strip = lambda m: {k: v["value"] for k, v in m.items()}  # noqa: E731
    assert strip(a.metrics) == strip(b.metrics)


def test_live_injection_equals_replay(ws):
    """Interactive path: a disruption injected between ticks (apply_now) equals a replay that queues it."""
    cfg = {**ws["config"], "disruptions": []}
    spec = copy.deepcopy(ws["config"]["disruptions"][0])
    spec.pop("at_min")
    live = make(ws, config=cfg)
    for n in (7, 3, 11, 2):
        for _ in range(n):
            live.step()
    act = {"tick": live.tick + 1, "id": 1, "action": "disrupt", "target_id": "disruption", "payload": spec,
           "actor": "duty_operator"}
    out = live.apply_now(act)
    assert out["replan"] is not None and out["id"].startswith("DSR-")
    live.run_to(live.total_ticks)
    replay = make(ws, config=cfg)
    replay.queue_action(act)
    replay.run_to(replay.total_ticks)
    assert live.state_hash() == replay.state_hash()


def test_replans_respect_constraints_and_cover_both_fronts(ws):
    r = make(ws)
    r.run_to(r.total_ticks)
    assert r.replans, "the mission scenario should trigger replanning"
    deployable = {u["id"] for u in r.units if u["status"] in ("available", "cooldown")}
    for rp in r.replans:
        assert rp["elapsed_ms"] < 2000
        assert rp["after"]["cost"] <= rp["before"]["cost"] + 1e-9
        for a in rp["assignments"]:
            assert a["unit_id"] in deployable and a["unit_id"] != "E-1"
            assert a["arrival_min"] >= rp["t_min"] + 6                  # mobilisation: nobody arrives instantly
            assert a["gain_ha"] >= r.params["replan"]["min_gain_ha"]
    assert r.metrics["fronts_planned_max"]["value"] >= 2
    assert any(a["front_label"] == "Front 2" for rp in r.replans for a in rp["assignments"])
    by_ig = r.metrics["final_area_ha"]["detail"]["by_ignition"]
    assert len(by_ig) == 2 and all(x["area_ha"] > 0 for x in by_ig)
    assert sum(x["area_ha"] for x in by_ig) == r.metrics["final_area_ha"]["value"]


def _burnable_near(run, row, col):
    return min(((r, c) for r in range(64) for c in range(64) if run.grid.burnable(r * 64 + c)),
               key=lambda p: (math.hypot(p[0] - row, p[1] - col), p))


def test_first_dispatch_ignores_an_unreported_fire(ws):
    """Regression: an optimised dispatch for fire A must not move lines or flag assets because of a
    fire B nobody has reported (DEBUG_GUIDE 4.1(2))."""
    def targets(with_b):
        r = make(ws, "none", config={"ignitions": [], "disruptions": []})
        r.run_to(9)
        T, w = 90.0, r.weather.for_tick(9)
        a = (ws["config"]["ignitions"][0]["row"], ws["config"]["ignitions"][0]["col"])
        b = _burnable_near(r, 55, 46)              # by the settlement, far from A
        r.fire.ignite(a[0] * 64 + a[1], 30.0)
        if with_b:
            r.fire.ignite(b[0] * 64 + b[1], 30.0)
        r.fire.advance(T, w)
        return [(d["unit_id"], d["target"], d["reason"]) for d in response.dispatch(r, 9, T, a, None, w)]

    alone, with_b = targets(False), targets(True)
    assert alone == with_b
    assert not any("settlement" in reason.lower() for *_, reason in with_b)


def test_replan_ignores_an_unreported_fire(ws):
    """Regression: the replanner's cost, threatened assets and assignments ignore a fire no alert links."""
    outs = []
    for with_spot in (False, True):
        r = make(ws)
        r.run_to(DISRUPT_TICK - 1)
        T = 10.0 * (DISRUPT_TICK - 1)
        if with_spot:
            s = _burnable_near(r, 55, 46)
            assert all(math.hypot(al["row"] - s[0], al["col"] - s[1]) > 20 for al in r.alerts)
            r.fire.ignite(s[0] * 64 + s[1], T - 20)
            r.fire.advance(T, r.weather.for_tick(DISRUPT_TICK - 1))
        out = replanner.replan(r, T, ["test"])
        outs.append({k: out[k] for k in ("before", "after", "assignments", "kept")})
    assert outs[0] == outs[1]


def test_front_ids_stay_unique_when_a_fire_splits(ws):
    """Regression: two burning areas linked to the same first alert are one front (DEBUG_GUIDE 4.1(1))."""
    r = make(ws)
    r.run_to(DISRUPT_TICK - 1)
    T = 10.0 * (DISRUPT_TICK - 1)
    fr, _ = replanner.fronts(r, T)
    assert len(fr) == 1
    al = r.alert_by_id[fr[0]["id"]]
    active = replanner.active_cells(r, T)
    link = r.params["replan"]["front_link_km"] * 10
    spot = next(x for x in sorted(range(64 * 64), key=lambda x: (math.hypot(x // 64 - al["row"], x % 64 - al["col"]), x))
                if r.grid.burnable(x) and r.fire.arrival[x] == INF and r.fire.burn[x] > 5
                and math.hypot(x // 64 - al["row"], x % 64 - al["col"]) <= link - 1
                and all(math.hypot(x // 64 - y // 64, x % 64 - y % 64) > 4 for y in active))
    r.fire.arrival[spot] = T - 1                   # a second burning area beside the first (e.g. cut off by a line)
    fr, label = replanner.fronts(r, T)
    assert [f["id"] for f in fr] == [al["id"]]
    assert spot in fr[0]["cells"] and label[spot] == fr[0]["index"]
    ids = [f["id"] for f in r.fronts_json()]
    assert len(ids) == len(set(ids)) == 1


def test_original_strategy_never_replans(ws):
    r = make(ws, "none")
    r.run_to(r.total_ticks)
    m = {k: v["value"] for k, v in r.metrics.items()}
    assert m["replans"] == 0 and m["units_reassigned"] == 0 and m["units_failed"] == 1
    assert m["first_disruption_min"] == 180.0                            # 240 min - ignition at 60
    assert m["area_added_after_disruption_ha"] == m["final_area_ha"] - m["area_at_disruption_ha"]


# ------------------------------------------------------------------ API
def _interactive(client, cid="CFG-DEMO-NE", policy=None):
    r = client.post(f"{A}/sim-configs/{cid}/runs", json={"mode": "interactive", "policy": policy or {}})
    assert r.status_code == 201, r.text
    return r.json()["run_id"]


def test_disruption_endpoint_on_a_live_run(client):
    rid = _interactive(client, policy={"replan": "adaptive", "operator": {"auto": True}})
    client.post(f"{A}/sim-runs/{rid}/advance", json={"ticks": 24})
    body = {"wind": {"shift_deg": 180, "wind_speed_m_s": 8}, "unit_failures": ["E-1"],
            "ignitions": [{"row": 57, "col": 43}], "note": "storm cell"}
    r = client.post(f"{A}/sim-runs/{rid}/disruptions", json=body)
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["applied_at_tick"] == 25 and j["current_tick"] == 24 and j["provenance"] == "simulated"
    assert j["disruption"]["wind"]["after"]["wind_speed_m_s"] == 8.0
    assert j["disruption"]["unit_failures"][0]["unit_id"] == "E-1"
    assert j["replan"] is not None and j["replan"]["reasons"]
    st = client.get(f"{A}/sim-runs/{rid}/state").json()
    assert st["disruptions"][0]["id"] == j["disruption"]["id"] and st["policy"]["replan"] == "adaptive"
    assert next(u for u in st["units"] if u["id"] == "E-1")["status"] == "unavailable"
    assert {"lines", "fronts", "replans"} <= set(st)
    # validation
    assert client.post(f"{A}/sim-runs/{rid}/disruptions", json={"unit_failures": ["E-1"]}).status_code == 409
    assert client.post(f"{A}/sim-runs/{rid}/disruptions", json={"unit_failures": ["E-9"]}).status_code == 400
    assert client.post(f"{A}/sim-runs/{rid}/disruptions", json={}).status_code == 422
    assert client.post(f"{A}/sim-runs/{rid}/disruptions",
                       json={"wind": {"shift_deg": 90, "wind_from_deg": 10}}).status_code == 422
    assert client.post(f"{A}/sim-runs/{rid}/disruptions",
                       json={"ignitions": [{"row": 57, "col": 43}]}).status_code == 409   # already burning
    # restart: the live engine is rebuilt by replay and reaches the same state
    client.post(f"{A}/sim-runs/{rid}/advance", json={"ticks": 5})
    live_hash = sim_service.LIVE[rid].state_hash()
    sim_service.LIVE.pop(rid)
    sim_service._REPLAY.clear()
    with dbmod.SessionLocal() as s:
        rebuilt = sim_service.live_run(s, sim_service.get_run_row(s, rid))
    assert rebuilt.state_hash() == live_hash
    events = client.get(f"{A}/sim-runs/{rid}/events", params={"kind": "wind_shift,unit_failed,replan"}).json()
    assert {e["kind"] for e in events} >= {"wind_shift", "unit_failed", "replan"}
    batch = client.post(f"{A}/sim-configs/CFG-DEMO-NE/runs", json={"mode": "batch"}).json()["run_id"]
    assert client.post(f"{A}/sim-runs/{batch}/disruptions", json=body).status_code == 409


def test_assessment_endpoint(client):
    rid = client.post(f"{A}/sim-configs/CFG-WIND-SHIFT/runs", json={"mode": "batch"}).json()["run_id"]
    j = client.get(f"{A}/sim-runs/{rid}/assessment", params={"tick": 30}).json()
    assert j["tick"] == 30 and j["horizon_min"] == 180 and len(j["forecast_arrival_min"]) == 4096
    arr = [a for a in j["forecast_arrival_min"] if a is not None]
    assert arr and all(a <= 300 + 180 for a in arr)                      # nothing past the horizon
    assert j["forecast_new_ha"] == sum(1 for a in arr if a > 300)
    assert len(j["zones"]) == 4 and len(j["assets"]) == 3 and len(j["risk"]["score"]) == 4096
    assert j["risk"]["kind"] == "relative_risk_index" and "not a calibrated" in j["risk"]["note"]
    assert j["weather"]["wind_speed_m_s"] == 8.0                       # after the shift at tick 25
    assert {a["status"] for a in j["assets"]} <= {"safe", "threatened", "reached"}
    assert len(j["fronts"]) >= 1
    assert client.get(f"{A}/sim-runs/{rid}/assessment", params={"horizon_min": 30}).status_code == 422


def test_compare_strategies(client):
    rid = client.post(f"{A}/sim-configs/CFG-WIND-SHIFT/runs", json={"mode": "batch"}).json()["run_id"]
    r = client.post(f"{A}/sim-runs/{rid}/compare-strategies")
    assert r.status_code == 201, r.text
    j = r.json()
    o, a = j["branches"]["original"], j["branches"]["adaptive"]
    assert o["policy"]["replan"] == "none" and a["policy"]["replan"] == "adaptive"
    assert j["identical_until_tick"] >= DISRUPT_TICK - 1
    assert o["metrics"]["units_failed"] == a["metrics"]["units_failed"] == 1
    assert o["metrics"]["area_at_disruption_ha"] == a["metrics"]["area_at_disruption_ha"]
    assert o["replans"] == [] and a["replan_ms"]["n"] >= 1
    assert set(j["difference_adaptive_minus_original"]) >= {"final_area_ha", "area_added_after_disruption_ha"}
    # what-if from a run that had no disruption
    plain = client.post(f"{A}/sim-configs/CFG-DEMO-NE/runs", json={"mode": "batch"}).json()["run_id"]
    w = client.post(f"{A}/sim-runs/{plain}/compare-strategies",
                    json={"at_tick": 25, "disruption": {"wind": {"shift_deg": 180}, "unit_failures": ["WT-1"]}})
    assert w.status_code == 201, w.text
    assert w.json()["branches"]["original"]["metrics"]["units_failed"] == 1
    bad = client.post(f"{A}/sim-runs/{plain}/compare-strategies", json={"disruption": {"unit_failures": ["X"]}})
    assert bad.status_code == 400


def test_config_with_disruptions_and_validation(client):
    base = client.get(f"{A}/sim-configs/CFG-WIND-SHIFT").json()
    assert base["disruptions"][0]["at_min"] == 240 and base["policy"]["replan"] == "adaptive"
    body = {k: base[k] for k in ("name", "start_utc", "duration_min", "ignitions", "disturbances", "disruptions",
                                 "weather", "policy", "seed")}
    body["id"] = "TEST-WS-1"
    assert client.post(f"{A}/scenarios/{SID}/sim-configs", json=body).status_code == 201

    def bad(disruptions, where):
        r = client.post(f"{A}/scenarios/{SID}/sim-configs", json={**body, "id": None, "disruptions": disruptions})
        assert r.status_code == 422, r.text
        assert r.json()["error"]["message"].startswith(where), r.json()

    bad([{"at_min": 240, "unit_failures": ["E-9"]}], "disruptions.0.unit_failures")
    bad([{"at_min": 720, "unit_failures": ["E-1"]}], "disruptions.0.at_min")
    bad([{"at_min": 245, "unit_failures": ["E-1"]}], "disruptions.0.at_min")
    bad([{"at_min": 240}], "disruptions.0")
    bad([{"at_min": 240, "wind": {"wind_speed_m_s": 30}}], "disruptions.0.wind.wind_speed_m_s")


def test_multi_seed_comparison_original_vs_adaptive(client):
    body = {"name": "Wind Shift: original vs adaptive", "seeds": [1, 2, 3],
            "variants": [{"name": "original", "policy": {"replan": "none"}},
                         {"name": "adaptive", "policy": {"replan": "adaptive"}}]}
    r = client.post(f"{A}/sim-configs/CFG-WIND-SHIFT/comparisons", json=body)
    assert r.status_code == 202
    c = client.get(f"{A}/sim-comparisons/{r.json()['comparison_id']}").json()
    assert c["status"] == "done", c["summary"]
    s = c["summary"]
    assert s["original"]["area_added_after_disruption_ha"]["n"] == 3
    assert "replan_elapsed_ms" in s["adaptive"] and "replan_elapsed_ms" not in s["original"]
