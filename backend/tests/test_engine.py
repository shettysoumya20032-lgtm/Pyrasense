"""Part H — simulation engine checks (in memory, against the test DB's world)."""
from __future__ import annotations

import copy
import math
import re
import time
from pathlib import Path

import numpy as np
import pytest

from app import db as dbmod
from app.models import SimConfig
from app.services.allocation import eta_minutes
from app.services.sim import satellite
from app.services.sim.engine import Run
from app.services.sim.params import effective_params
from app.services.sim.service import config_dict, merged_policy
from app.services.sim.world import load_world
from app.services.spread import INF, LINE, SpreadGrid, make_dispatch, spread

KEY_KINDS = ("monitoring_requested", "alert_raised", "dispatched", "anomaly_created")


@pytest.fixture(scope="module")
def demo(db_url):
    with dbmod.SessionLocal() as s:
        cfg = s.get(SimConfig, "CFG-DEMO-NE")
        world, grid = load_world(s, cfg.scenario_id, cfg.start_utc, cfg.duration_min)
        return {"config": config_dict(cfg), "policy": cfg.policy, "params": effective_params(cfg.params),
                "world": world, "grid": grid}


def make_run(demo, *, seed=42, policy=None, config=None, run_id="00000000-aaaa-bbbb-cccc-000000000000") -> Run:
    pol = merged_policy(demo["policy"], policy or {}, "batch")
    cfg = {**demo["config"], **(config or {})}
    return Run(run_id=run_id, seed=seed, config=cfg, policy=pol, params=copy.deepcopy(demo["params"]),
               world=demo["world"], grid=demo["grid"])


def norm_events(run: Run) -> list[tuple]:
    def n(x):
        return x.replace(run.short, "X") if isinstance(x, str) else x
    return [(e["tick"], e["kind"], n(e["entity_id"])) for e in run.events]


def test_determinism_hash_events_metrics(demo):
    a = make_run(demo, run_id="11111111-0000-0000-0000-000000000000")
    b = make_run(demo, run_id="22222222-0000-0000-0000-000000000000")
    while not a.done:
        a.step()
        b.step()
        assert a.state_hash() == b.state_hash(), f"diverged at tick {a.tick}"
    assert norm_events(a) == norm_events(b)
    strip = lambda m: {k: (v["value"], v["unit"]) for k, v in m.items()}  # noqa: E731
    assert strip(a.metrics) == strip(b.metrics)


def test_seed_changes_the_world(demo):
    a, b = make_run(demo, seed=42), make_run(demo, seed=43)
    a.run_to(72)
    b.run_to(72)
    assert a.state_hash() != b.state_hash()


def test_replay_with_operator_actions_in_memory(demo):
    """Live: uneven advances, actions applied between ticks. Replay: actions queued for (tick, id)."""
    live = make_run(demo, policy={"operator": {"auto": False}})
    actions = []
    for n in (3, 1, 10, 5, 7):
        for _ in range(n):
            live.step()
        target = next((al for al in live.alerts if al["state"] == "potential_fire"), None)
        if target is not None:
            act = {"tick": live.tick + 1, "id": len(actions) + 1, "action": "verify", "target_id": target["id"],
                   "payload": {"note": "operator saw smoke"}, "actor": "duty_operator"}
            live.apply_now(act)
            actions.append(act)
    for _ in range(9):
        live.step()
    assert actions, "the scenario should raise at least one alert to act on"
    replay = make_run(demo, policy={"operator": {"auto": False}})
    for act in actions:
        replay.queue_action(dict(act))
    replay.run_to(live.tick)
    assert replay.state_hash() == live.state_hash()
    assert norm_events(replay) == norm_events(live)


def test_variant_isolation(demo):
    variants = [{"signals": ["satellite"], "strategy": "baseline"},
                {"signals": ["satellite", "camera"], "strategy": "baseline"},
                {"signals": ["satellite", "camera", "wildlife"], "strategy": "baseline"},
                {"signals": ["satellite", "camera", "wildlife"], "strategy": "optimised"}]
    runs = [make_run(demo, seed=7, policy=v) for v in variants]
    hashes = {i: [] for i in range(len(runs))}
    for r_i, r in enumerate(runs):
        while not r.done:
            r.step()
            hashes[r_i].append(r.state_hash())
    first_policy_tick = min((e["tick"] for r in runs for e in r.events if e["kind"] in KEY_KINDS), default=73)
    assert first_policy_tick > 1
    for k in range(first_policy_tick - 1):          # hashes[i][k] is the state at tick k + 1
        assert len({hashes[i][k] for i in hashes}) == 1, f"variants differ at tick {k + 1}"


def test_fire_exactness_against_f3_spread(demo):
    ig = (48, 32)
    weather = {"mode": "override", "wind_speed_m_s": 3.9, "wind_from_deg": 248, "relative_humidity_pct": 44,
               "soil_moisture_0_7cm_m3_m3": 0.25}
    run = make_run(demo, policy={"signals": ["satellite"], "strategy": "none"},
                   config={"ignitions": [{"row": ig[0], "col": ig[1], "at_min": 0}], "disturbances": [],
                           "weather": weather, "duration_min": 360})
    units = [u for u in run.units if u["status"] in ("available", "cooldown")]
    axis = (248 + 90) % 360
    disp = [make_dispatch(u, ig, eta_minutes(u, ig, run.slope), axis, "forced at minute 0") for u in units]
    for d in disp:                                   # dispatches forced at minute 0
        run.fire.add_line(tuple(d["target"]), d["axis_deg"], d["half_len"], d["build_min_per_cell"], d["arrival_min"])
    run.run_to(run.total_ticks)
    line_at = [INF] * 4096
    from app.services.spread import apply_dispatch_lines
    apply_dispatch_lines(line_at, disp)
    expect = spread(demo["grid"], ig[0] * 64 + ig[1], 3.9, 248, 44, 0.25, 360, line_at)
    got = run.fire_arrival_min()
    assert sum(g is not None for g in got) > 5
    for k in range(4096):
        e, g = expect[k], got[k]
        if e == INF or e >= 360:
            assert g is None, k
        else:
            assert g is not None and abs(g - e) < 1e-6, (k, g, e)
    assert set(LINE) == {"engine", "water_tender", "hand_crew", "dozer"}


def test_no_fire_no_fire_alarms(demo):
    run = make_run(demo, config={"ignitions": []})
    run.run_to(run.total_ticks)
    bad = [e for e in run.events if e["kind"] == "alert_raised" and e["payload"]["source_kind"] in ("satellite",
                                                                                                    "thermal")]
    assert bad == []
    assert run.metrics["final_area_ha"]["value"] == 0
    assert run.metrics["first_satellite_detection_min"]["value"] is None


def test_herds_flee(demo):
    run = make_run(demo)
    dist, first = [], None
    while not run.done:
        run.step()
        h = next(x for x in run.herds if x["id"] == "H-1")
        burning = run.fire.burning_cells(run.tick * 10)
        d = (np.hypot(burning // 64 + .5 - h["row"], burning % 64 + .5 - h["col"]).min() * 100
             if len(burning) else math.inf)
        dist.append(d)
        if first is None and h["state"] == "fleeing":
            first = run.tick
    assert first is not None, "H-1 should flee in the default scenario"
    i = first - 1
    assert dist[i + 6] > dist[i], (first, dist[i:i + 7])


def test_satellite_timing(demo):
    run = make_run(demo)
    run.run_to(run.total_ticks)
    dets = [e for e in run.events if e["kind"] == "satellite_detection"]
    assert dets
    for e in dets:
        k = e["tick"]
        assert satellite.passes_in(run.time_at(k - 1), run.time_at(k), run.params), k


def test_false_positive_disturbance(demo):
    """Seeds 1–20: the human disturbance is seen by cameras; anomalies it contradicts get dismissed and
    are counted as false. (With seed 42 no anomaly happens to be contradicted, so several seeds are checked.)"""
    dismissed = 0
    for seed in range(1, 21):
        run = make_run(demo, seed=seed)
        run.run_to(run.total_ticks)
        assert any(e["kind"] == "person_detected" for e in run.events), seed
        false_ids = set(run.metrics["false_anomalies"]["detail"]["ids"])
        for a in run.anomalies:
            contra = [e for e in a["evidence"] if e["stance"] == "contradicts" and e["confidence"] >= .7]
            supported_after = contra and any(e["kind"] != "movement" and e["stance"] == "supports"
                                             and e["tick"] > a["first_contra_tick"] for e in a["evidence"])
            if contra and not supported_after:
                assert a["state"] == "dismissed" and a["dismiss_reason"] == "Human activity", (seed, a["id"])
                assert a["id"] in false_ids, (seed, a["id"])
                dismissed += 1
            # An animal anomaly is never a fire on its own.
            if a["state"] in ("potential_fire", "verified_incident"):
                assert any(e["kind"] != "movement" and e["stance"] == "supports" for e in a["evidence"])
    assert dismissed >= 1


def test_signals_gate_pathways(demo):
    run = make_run(demo, policy={"signals": ["satellite"]})
    run.run_to(run.total_ticks)
    assert not any(e["kind"] == "anomaly_created" for e in run.events)
    assert run.alerts and all(al["source_kind"] == "satellite" for al in run.alerts)


def test_truth_isolation_grep():
    src = (Path(__file__).resolve().parents[1] / "app" / "services" / "sim" / "detector.py").read_text("utf-8")
    assert "truth_herd_id" not in src and "truth" not in re.sub(r'""".*?"""', "", src, flags=re.S)


def test_performance_72_ticks(demo, capsys):
    t0 = time.perf_counter()
    run = make_run(demo)
    run.run_to(run.total_ticks)
    elapsed = time.perf_counter() - t0
    with capsys.disabled():
        print(f"\n[perf] 72-tick run in {elapsed:.3f} s ({run.total_ticks} ticks, {len(run.events)} events)")
    assert elapsed < 10


def test_spread_rejects_water_cells():
    """The real grid has no water (WorldCover shows none here), so the water rule is checked on a toy grid."""
    lc = ["tree"] * 4096
    lc[0] = "water"
    g = SpreadGrid(lc, [1000.0] * 4096)
    assert not g.burnable(0) and g.burnable(1)
    assert all(a == INF for a in spread(g, 0, 3, 248, 44, .2, 60))
