"""Wind Shift study: original strategy (replan none) vs adaptive replanning, paired by seed.

    .venv\\Scripts\\python.exe scripts\\wind_shift_study.py                 # 30 seeds, 5 disruption setups
    .venv\\Scripts\\python.exe scripts\\wind_shift_study.py --seeds 10 --out study.json

Reads the world and CFG-WIND-SHIFT from the dev database (read-only) and runs the engine in
memory: nothing is written to the database. Each seed runs both strategies under identical
conditions (same seed, same disruption, same detections up to the disruption).

These are simulation results with uncalibrated parameters. They compare two strategies inside
the simulation; they say nothing about real fires.
"""
from __future__ import annotations

import argparse
import copy
import json
import statistics
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

import numpy as np  # noqa: E402

from app import db as dbmod  # noqa: E402
from app.models import SimConfig  # noqa: E402
from app.services.seed import nearest_burnable  # noqa: E402
from app.services.sim.engine import Run  # noqa: E402
from app.services.sim.params import effective_params  # noqa: E402
from app.services.sim.service import config_dict, merged_policy  # noqa: E402
from app.services.sim.world import load_world  # noqa: E402

METRICS = ("area_added_after_disruption_ha", "final_area_ha", "assets_reached_after_disruption",
           "unit_busy_after_disruption_pct", "replans", "units_reassigned")


def setups(base: dict, terrain: dict) -> dict[str, list[dict]]:
    d = base["disruptions"][0]
    far = nearest_burnable(terrain, 30, 20)
    return {
        "mission (CFG-WIND-SHIFT)": [d],
        "no unit failure": [{**d, "unit_failures": []}],
        "WT-1 fails instead of E-1": [{**d, "unit_failures": ["WT-1"]}],
        # At 240 min every committed line is already built, so a failure then only removes a unit from
        # future plans. This one hits E-2 an hour later, while the adaptive plan has it on the move.
        "plus E-2 fails mid-task at 300 min": [d, {"at_min": d["at_min"] + 60, "unit_failures": ["E-2"]}],
        "disruption 1 h earlier": [{**d, "at_min": d["at_min"] - 60}],
        f"second fire at {list(far)}": [{**d, "ignitions": [{"row": far[0], "col": far[1]}]}],
    }


def run_once(ctx: dict, disruptions: list[dict], replan: str, seed: int) -> dict:
    pol = merged_policy(ctx["policy"], {"replan": replan}, "batch")
    run = Run(run_id=f"{seed:08d}-5715-4d00-8000-000000000000", seed=seed,
              config={**ctx["config"], "disruptions": disruptions}, policy=pol,
              params=copy.deepcopy(ctx["params"]), world=ctx["world"], grid=ctx["grid"])
    run.run_to(run.total_ticks)
    out = {k: run.metrics[k]["value"] for k in METRICS}
    out["replan_ms"] = [p["elapsed_ms"] for p in run.replans]
    return out


def q(vals: list[float]) -> dict:
    p25, med, p75 = (float(x) for x in np.percentile(vals, [25, 50, 75]))
    return {"median": round(med, 1), "p25": round(p25, 1), "p75": round(p75, 1)}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--seeds", type=int, default=30)
    ap.add_argument("--out", type=Path)
    args = ap.parse_args()
    with dbmod.SessionLocal() as s:
        cfg = s.get(SimConfig, "CFG-WIND-SHIFT")
        if cfg is None:
            sys.exit("CFG-WIND-SHIFT is missing: run `alembic upgrade head` and the seed first")
        world, grid = load_world(s, cfg.scenario_id, cfg.start_utc, cfg.duration_min)
        ctx = {"config": config_dict(cfg), "policy": cfg.policy, "params": effective_params(cfg.params),
               "world": world, "grid": grid}
    terrain = {(t["row"], t["col"]): t["land_cover"] for t in world["terrain"]}
    seeds = list(range(1, args.seeds + 1))
    report, t0 = {}, time.perf_counter()
    for name, dis in setups(ctx["config"], terrain).items():
        rows = {m: [run_once(ctx, dis, m, sd) for sd in seeds] for m in ("none", "adaptive")}
        added = [(o["area_added_after_disruption_ha"], a["area_added_after_disruption_ha"])
                 for o, a in zip(rows["none"], rows["adaptive"])]
        diffs = [a - o for o, a in added]
        ms = [x for r in rows["adaptive"] for x in r["replan_ms"]]
        report[name] = {
            "original": {m: q([r[m] for r in rows["none"]]) for m in METRICS},
            "adaptive": {m: q([r[m] for r in rows["adaptive"]]) for m in METRICS},
            "paired_added_ha": {"median_diff": round(statistics.median(diffs), 1),
                                "adaptive_better": sum(d < 0 for d in diffs), "equal": sum(d == 0 for d in diffs),
                                "adaptive_worse": sum(d > 0 for d in diffs)},
            "assets_after": {"original_runs_with_any": sum(r["assets_reached_after_disruption"] > 0 for r in rows["none"]),
                             "adaptive_runs_with_any": sum(r["assets_reached_after_disruption"] > 0
                                                           for r in rows["adaptive"])},
            "replan_ms": ({"n": len(ms), "median": round(statistics.median(ms), 1), "max": round(max(ms), 1)}
                          if ms else None),
        }
    elapsed = time.perf_counter() - t0
    print(f"Wind Shift study: {len(seeds)} seeds x 2 strategies x {len(report)} setups, {elapsed:.0f} s. "
          "Simulation results only (uncalibrated).\n")
    print("| Setup | Added after disruption, original (ha) | Added, adaptive (ha) | Paired diff (median) "
          "| Adaptive better / equal / worse | Runs with an asset reached after (orig / adapt) | Replan ms (median / max) |")
    print("|---|---|---|---|---|---|---|")
    for name, r in report.items():
        o, a = r["original"]["area_added_after_disruption_ha"], r["adaptive"]["area_added_after_disruption_ha"]
        p, s_ = r["paired_added_ha"], r["assets_after"]
        rm = r["replan_ms"]
        print(f"| {name} | {o['median']} [{o['p25']}–{o['p75']}] | {a['median']} [{a['p25']}–{a['p75']}] "
              f"| {p['median_diff']:+} | {p['adaptive_better']} / {p['equal']} / {p['adaptive_worse']} "
              f"| {s_['original_runs_with_any']} / {s_['adaptive_runs_with_any']} "
              f"| {rm['median'] if rm else '–'} / {rm['max'] if rm else '–'} |")
    if args.out:
        args.out.write_text(json.dumps({"seeds": seeds, "elapsed_s": round(elapsed, 1), "setups": report}, indent=2),
                            encoding="utf-8")
        print(f"\nwrote {args.out}")


if __name__ == "__main__":
    main()
