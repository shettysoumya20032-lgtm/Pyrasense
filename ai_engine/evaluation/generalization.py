"""Does the model work on data it has never seen? Leave-one-population-out study.

    .venv\\Scripts\\python.exe -m ai_engine.evaluation.generalization --model ai_engine\\saved_models\\wildlife_iforest\\2.0.0

For every training population P: fit the whole multi-dataset recipe (references, forest, calibration) WITHOUT P,
then score ALL of P's animals as if a stranger had uploaded the file:
  * alert rate on P's real tracks (about 5% / 1% means the classes transfer to a new population; with
    "reference" calibration a large input is its own reference, so this is ~5% by design and the trained_first
    variant is the real calibration test),
  * synthetic events injected into P's tracks (ROC-AUC, recall at the class cut-offs),
  * variants, the evidence behind the defaults: reference policy self_first vs trained_first, and other recipes
    (--compare-recipe; the default compares robust_pooled for 2.0.0-style models).
Then the coarse (fix every >= 2 h) datasets, which no model was trained on, are scored by the full model as a
stress test. Writes ai_engine/reports/generalization_<version>.json.
"""
from __future__ import annotations

import argparse
import json
import time
from pathlib import Path

import numpy as np
from joblib import Parallel, delayed

from ..config import DEFAULT_MODEL_NAME, REPORTS, SAVED_MODELS
from ..datasets.movebank_extra import MOVEBANK_EXTRA
from ..datasets.sources import STRESS_POPULATIONS
from ..models.anomaly import load_artifact, score_windows
from ..training.multi import Population, is_animal, load_population_frames, load_populations
from ..training.train_multi import RECIPES, artifact_core, fit_bundle, recipe_of
from .evaluate_multi import decision_thresholds, rates, synthetic_report, synthetic_set

DEFAULT_VARIANT = "self_first"
COMPARE_LABEL = {"robust_pooled": "robust_self_first", "quantile_pooled": "quantile_self_first",
                 "robust_ensemble": "robust_ensemble_self_first"}


def variant_labels(recipe: str) -> dict:
    labels = {"self_first": f"{recipe} recipe, self_first policy (the shipped model)",
              "trained_first": f"{recipe} recipe, trained_first policy (trained species' statistics first)"}
    labels |= {COMPARE_LABEL[r]: f"{r} recipe, self_first policy" for r in RECIPES if r != recipe}
    labels["baseline_1_0_0"] = "the released single-dataset model 1.0.0 (Kruger elephants only), as released"
    return labels


def as_artifact(bundle: dict, policy: str) -> dict:
    return artifact_core(bundle, policy)


def score_unseen(art: dict, p: Population, seed: int) -> dict:
    w = p.windows.assign(scorable=True)
    sc = score_windows(art, w, explain=False)
    y, s, k = synthetic_set(art, p.clean, False, seed)
    rep = synthetic_report(y, s, k, decision_thresholds(art))
    o = rep.get("overall", {})
    return {**rates(sc["classification"]), "reference_used": sorted(set(sc["reference"].dropna())),
            "synthetic_roc_auc": o.get("roc_auc"), "synthetic_pr_auc": o.get("pr_auc"),
            "synthetic_recall_at_unusual": o.get("unusual", {}).get("recall"),
            "synthetic_precision_at_unusual": o.get("unusual", {}).get("precision"),
            "synthetic_recall_at_anomalous": o.get("anomalous", {}).get("recall"),
            "per_kind_roc_auc": {kind: v.get("roc_auc") for kind, v in rep.get("per_kind", {}).items()}}


def leave_out(p: Population, pops: list[Population], recipe: str, params: dict, cap: int, seed: int,
              compare: list[str], baseline: dict | None = None) -> tuple:
    t0 = time.time()
    others = [q for q in pops if q.key != p.key]
    fit = dict(seed=params["random_state"], cap=cap, max_samples=params["max_samples"], verbose=False)
    b = fit_bundle(others, recipe=recipe, n_estimators=params["n_estimators"], **fit)
    res = {"species": p.species, "group": p.meta["group"], "animals": p.meta["animals"],
           "windows": p.meta["windows"], "median_fix_interval_min": p.meta["median_fix_interval_min"],
           "species_in_other_populations": any(q.species == p.species for q in others),
           "group_in_other_populations": any(q.meta["group"] == p.meta["group"] for q in others),
           "self_first": score_unseen(as_artifact(b, "self_first"), p, seed),
           "trained_first": score_unseen(as_artifact(b, "trained_first"), p, seed)}
    del b
    for r in compare:                                     # other recipes with their own default tree counts
        res[COMPARE_LABEL[r]] = score_unseen(as_artifact(fit_bundle(others, recipe=r, **fit), "self_first"), p, seed)
    if baseline is not None and p.source != "kruger_elephants":     # 1.0.0 trained on 10 of the Kruger elephants
        res["baseline_1_0_0"] = score_unseen(baseline, p, seed)
    res["seconds"] = round(time.time() - t0, 1)
    line = " | ".join(f"{v}: unusual+ {res[v]['unusual_or_above_rate']:.3f} AUC {res[v]['synthetic_roc_auc']}"
                      for v in variant_labels(recipe) if v in res)
    print(f"  {p.key:40s} {line} ({res['seconds']}s)", flush=True)
    return p.key, res


def summary(rows: dict, variant: str, labels: dict) -> dict:
    vals = [r[variant] for r in rows.values() if variant in r]
    u = [v["unusual_or_above_rate"] for v in vals]
    an = [v["anomalous_rate"] for v in vals]
    auc = [v["synthetic_roc_auc"] for v in vals if v["synthetic_roc_auc"] is not None]
    return {"what": labels[variant], "populations": len(u),
            "median_unusual_or_above_rate": round(float(np.median(u)), 4),
            "range_unusual_or_above_rate": [round(float(min(u)), 4), round(float(max(u)), 4)],
            "populations_within_2_to_10_percent": int(sum(0.02 <= x <= 0.10 for x in u)),
            "median_anomalous_rate": round(float(np.median(an)), 4),
            "median_synthetic_roc_auc": round(float(np.median(auc)), 4) if auc else None,
            "min_synthetic_roc_auc": round(float(min(auc)), 4) if auc else None}


def stress_test(art_full: dict, seed: int) -> dict:
    stress = {}
    for spec in STRESS_POPULATIONS:
        try:
            frames = {sp: v for sp, v in load_population_frames(spec["source"], spec["file"]).items() if is_animal(sp)}
        except FileNotFoundError as exc:
            stress[spec["key"]] = {"error": str(exc)}
            continue
        if not frames:
            stress[spec["key"]] = {"median_fix_interval_min": MOVEBANK_EXTRA.get(spec["source"], {}).get(
                "median_fix_interval_min"), "windows": 0,
                "note": "no scorable windows: fixes are more than 2 h apart, beyond what the features can use"}
            print(f"  STRESS {spec['key']:37s} no scorable windows", flush=True)
            continue
        for sp, (ws, cs, meta) in frames.items():
            p = Population(key=f"{spec['key']}:{sp}", source=spec["source"], file=spec["file"], species=sp,
                           windows=ws, clean=cs, meta=meta)
            base = {"median_fix_interval_min": meta["median_fix_interval_min"], "clean_fixes": meta["clean_fixes"],
                    "animals": meta["animals"]}
            if len(ws) < 500:
                stress[p.key] = {**base, "windows": len(ws),
                                 "note": "too few scorable windows: fixes are mostly more than 2 h apart"}
                continue
            stress[p.key] = {**base, **score_unseen(art_full, p, seed)}
            r = stress[p.key]
            print(f"  STRESS {p.key:37s} fix {meta['median_fix_interval_min']} min: unusual+ "
                  f"{r['unusual_or_above_rate']:.3f} AUC {r['synthetic_roc_auc']}", flush=True)
    return stress


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--model", required=True, type=Path, help="the trained v2 model (settings are copied from it)")
    ap.add_argument("--seed", type=int, default=1234)
    ap.add_argument("--only", nargs="*", help="leave out only these population keys")
    ap.add_argument("--compare-recipe", nargs="*", choices=sorted(RECIPES), default=None,
                    help="other recipes refitted for comparison (default: robust_pooled for a quantile_pooled model, "
                         "none otherwise); each one adds a full refit per population")
    ap.add_argument("--jobs", type=int, default=6, help="populations processed in parallel (threads)")
    ap.add_argument("--baseline", type=Path, default=SAVED_MODELS / DEFAULT_MODEL_NAME / "1.0.0",
                    help="single-dataset model scored on the same populations (none of them seen by it)")
    a = ap.parse_args()
    t_start = time.time()
    art_full, card = load_artifact(a.model)
    recipe = recipe_of(art_full)
    compare = a.compare_recipe if a.compare_recipe is not None else (
        ["robust_pooled"] if recipe == "quantile_pooled" else [])
    compare = [r for r in compare if r != recipe]
    labels = variant_labels(recipe)
    baseline = load_artifact(a.baseline)[0] if a.baseline and a.baseline.exists() else None
    params = card["algorithm"]["params"]
    cap = card["split"]["cap_per_population"]
    pops = load_populations(art_full["populations"], seed=card["split"]["seed"], verbose=False)
    todo = [p for p in pops if not a.only or p.key in a.only]
    print(f"leave-one-population-out over {len(todo)} populations ({a.jobs} at a time), recipe {recipe}, "
          f"compared with {compare or 'nothing'}", flush=True)
    done = Parallel(n_jobs=a.jobs, prefer="threads")(
        delayed(leave_out)(p, pops, recipe, params, cap, a.seed, compare, baseline) for p in todo)
    rows = dict(sorted(done))
    variants = [v for v in labels if any(v in r for r in rows.values())]
    report = {"model": f"{card['model_name']} {card['model_version']}", "recipe": recipe,
              "what": "Leave-one-population-out: for each population, the full recipe is refitted without it and the "
                      "population is scored as unseen data. Synthetic events are a sensitivity test, not real-world "
                      "accuracy; alert rates on real tracks are not false-positive rates (no labels exist).",
              **({"calibration_note": "reference calibration: an input with at least 500 scorable windows of a species "
                                      "is classified against its own scores, so self_first alert rates are about 5% by "
                                      "design; trained_first shows how the stored calibration of trained species and "
                                      "families transfers to a new population"}
                 if art_full.get("calibration") == "reference" else {}),
              "default_variant": DEFAULT_VARIANT,
              "summary": {v: summary(rows, v, labels) for v in variants},
              "per_population": rows, "coarse_data_stress_test": stress_test(art_full, a.seed),
              "timing_seconds": round(time.time() - t_start, 1)}
    REPORTS.mkdir(parents=True, exist_ok=True)
    out = REPORTS / f"generalization_{card['model_version']}.json"
    out.write_text(json.dumps(report, indent=2, default=str), encoding="utf-8")
    print(json.dumps(report["summary"], indent=2))
    print(f"wrote {out} in {report['timing_seconds']}s")


if __name__ == "__main__":
    main()
