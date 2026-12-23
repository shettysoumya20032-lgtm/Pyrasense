"""Adaptation study: is adapting the base model better than using it as-is, or than training from scratch?

    # stand-in with no download (the 4 Kruger animals the base model never saw)
    .venv\\Scripts\\python.exe -m ai_engine.evaluation.adaptation_study --data kruger --animals AM110 AM254 AM255 AM307

    # the organisers' data, at the hackathon
    .venv\\Scripts\\python.exe -m ai_engine.evaluation.adaptation_study --data path\\to\\organisers.csv --tz Asia/Kolkata

For each amount of target training data (--budgets, days per animal; 0 = all of it) four models are compared on
the SAME held-out target windows (whole animals if >= 5, else the last 30% of each track):
  base     the base model unchanged (its own reference and thresholds)
  align    base trees + target reference statistics + thresholds recalibrated on target (adapt --target-trees 0)
  adapted  align + new trees grown on target data (adapt, default)
  scratch  a new model trained on the target training data only (train.py's procedure)
Metrics: A. alert rates on the real held-out windows (a calibrated model gives ~5% unusual+ and ~1% anomalous);
B. SYNTHETIC anomalies injected into the held-out tracks (inject.py): ROC-AUC, PR-AUC, recall and FPR at the
"unusual" threshold. B is a sensitivity test on defined patterns, not real-world accuracy.
Writes ai_engine/reports/adaptation_study_<tag>.json.
"""
from __future__ import annotations

import argparse
import json
import time
import warnings
from functools import partial
from pathlib import Path

import numpy as np

from ..config import DEFAULT_MODEL_NAME, DEFAULT_MODEL_VERSION, REPORTS, SAVED_MODELS
from ..feature_engineering.trajectory import build_windows
from ..models.anomaly import fit_estimator, fit_reference, load_artifact, raw_scores, resolve_reference, scale
from ..pipeline import chronological_mask, load_table, parse_mapping, prepare
from ..training.adapt import (DEFAULT_TARGET_TREES, adapted_scores, apply_budget, calibrate, effective_target_trees,
                              fit_adapted, split_target, target_windows)
from ..training.train import MAX_SAMPLES, N_ESTIMATORS, out_of_fold
from .inject import inject, label_windows
from .metrics import binary_report

VARIANTS = ("base", "align", "adapted", "scratch")


def _scores(ref: dict, est, windows) -> np.ndarray:
    used, _ = resolve_reference(windows, ref)
    return raw_scores(est, scale(windows, used))


def _evaluate(ref, est, thr, test_w, inj_w, y) -> dict:
    s = _scores(ref, est, test_w)
    s = s[np.isfinite(s)]
    si = _scores(ref, est, inj_w)
    keep = (y >= 0) & np.isfinite(si)
    b = binary_report(y[keep], si[keep], thr)
    return {"unusual_or_above_rate": round(float((s >= thr["unusual"]).mean()), 4),
            "anomalous_rate": round(float((s >= thr["anomalous"]).mean()), 4),
            "synthetic_roc_auc": b.get("roc_auc"), "synthetic_pr_auc": b.get("pr_auc"),
            "synthetic_recall_at_unusual": b["unusual"]["recall"],
            "synthetic_fpr_at_unusual": b["unusual"]["false_positive_rate"],
            "synthetic_precision_at_unusual": b["unusual"]["precision"],
            "thresholds": {k: round(v, 5) for k, v in thr.items()}}


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data", required=True)
    ap.add_argument("--base", type=Path, default=SAVED_MODELS / DEFAULT_MODEL_NAME / DEFAULT_MODEL_VERSION)
    ap.add_argument("--animals", nargs="*")
    ap.add_argument("--budgets", nargs="*", type=float, default=[3, 7, 30, 0], help="days per animal; 0 = all")
    ap.add_argument("--target-trees", type=int, default=DEFAULT_TARGET_TREES)
    ap.add_argument("--map", nargs="*", metavar="FIELD=COLUMN")
    ap.add_argument("--default-species")
    ap.add_argument("--crs")
    ap.add_argument("--tz", default="UTC")
    ap.add_argument("--single-track", action="store_true")
    ap.add_argument("--test-individuals", type=int)
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--inject-seed", type=int, default=1234)
    ap.add_argument("--tag", default=None, help="report name suffix (default: derived from --data)")
    a = ap.parse_args()
    # scratch models on tiny budgets have < 256 windows per tree; sklearn then uses all of them (expected, not an error)
    warnings.filterwarnings("ignore", message=r"max_samples \(\d+\) is greater than the total number of samples")

    base_art, base_card = load_artifact(a.base)
    max_gap = base_card["feature_window"]["max_gap_minutes"]
    raw, _ = load_table(a.data)
    prep = prepare(raw, parse_mapping(a.map) or None, default_species=a.default_species, crs=a.crs, assume_tz=a.tz,
                   single_track=a.single_track, max_gap_min=max_gap)
    w = target_windows(prep, a.animals)
    train_w, n_test, train_ids, test_ids, strategy = split_target(w, a.seed, a.test_individuals)
    if strategy == "individual":
        test_w = w[w["animal_id"].astype(str).isin(test_ids)].reset_index(drop=True)
        inj_src = prep.clean[prep.clean["animal_id"].astype(str).isin(test_ids)]
    else:
        test_w = w[chronological_mask(w)].reset_index(drop=True)
        inj_src = prep.clean[prep.clean["animal_id"].astype(str).isin(set(w["animal_id"].astype(str)))]
    inj, events = inject(inj_src, a.inject_seed)
    inj_w = build_windows(inj, max_gap_min=max_gap)
    inj_w = inj_w[inj_w["scorable"]].reset_index(drop=True)
    if strategy != "individual":
        inj_w = inj_w[chronological_mask(inj_w)].reset_index(drop=True)
    y, _ = label_windows(inj_w, events)
    print(f"target: {w['animal_id'].nunique()} animals | split={strategy} | train pool {len(train_w):,} windows, "
          f"held-out test {len(test_w):,} real windows + {len(inj_w):,} injected windows "
          f"({int((y == 1).sum()):,} positive)")

    report = {"what": "base vs align vs adapted vs scratch on the same held-out target windows, per amount of target "
                      "training data. A = alert rates on real windows (no labels); B = SYNTHETIC injected anomalies "
                      "(sensitivity to defined patterns, not real-world accuracy).",
              "variants": {"base": "base model unchanged", "align": "target reference + recalibrated thresholds",
                           "adapted": "align + trees grown on target data", "scratch": "trained on target data only"},
              "base_model": f"{base_card['model_name']} {base_card['model_version']}",
              "data": a.data, "animals": a.animals, "split": strategy, "test_windows": int(len(test_w)),
              "synthetic_windows": int(len(inj_w)), "synthetic_positives": int((y == 1).sum()),
              "expected_if_calibrated": {"unusual_or_above_rate": 0.05, "anomalous_rate": 0.01}, "budgets": []}
    t0 = time.time()
    base_res = _evaluate(base_art["reference"], base_art["estimator"], base_art["thresholds"], test_w, inj_w, y)
    for days in a.budgets:
        tw = apply_budget(train_w, days or None)
        row = {"budget_days": days or "all", "train_windows": int(len(tw)), "train_seconds": {}, "results": {"base": base_res}}
        trees, note = effective_target_trees(base_art["estimator"], tw, a.target_trees)
        row["target_trees_used"], row["note"] = trees, note
        for name, k in (("align", 0), ("adapted", trees)):
            if name == "adapted" and k == 0:
                row["results"][name] = None                   # identical to align: too little data for new trees
                continue
            t1 = time.time()
            _, thr = calibrate(out_of_fold(tw, a.seed, fit_fn=partial(adapted_scores, base_art=base_art, target_trees=k)))
            ref, est = fit_adapted(base_art, tw, a.seed, k)
            row["train_seconds"][name] = round(time.time() - t1, 1)
            row["results"][name] = _evaluate(ref, est, thr, test_w, inj_w, y)
        t1 = time.time()
        _, thr = calibrate(out_of_fold(tw, a.seed))
        ref = fit_reference(tw)
        used, _ = resolve_reference(tw, ref)
        est = fit_estimator(scale(tw, used), a.seed, N_ESTIMATORS, MAX_SAMPLES)
        row["train_seconds"]["scratch"] = round(time.time() - t1, 1)
        row["results"]["scratch"] = _evaluate(ref, est, thr, test_w, inj_w, y)
        report["budgets"].append(row)
        print(f"\nbudget {row['budget_days']} days/animal: {len(tw):,} training windows"
              + (f"  [{note}]" if note else ""))
        print(f"  {'model':8s} {'unusual+':>9s} {'anomal.':>8s} {'ROC-AUC':>8s} {'PR-AUC':>7s} {'recall@u':>9s} {'FPR@u':>6s}")
        for v in VARIANTS:
            r = row["results"][v]
            if r is None:
                print(f"  {v:8s} (same as align)")
                continue
            print(f"  {v:8s} {r['unusual_or_above_rate']:9.2%} {r['anomalous_rate']:8.2%} {r['synthetic_roc_auc']:8.3f} "
                  f"{r['synthetic_pr_auc']:7.3f} {r['synthetic_recall_at_unusual']:9.3f} {r['synthetic_fpr_at_unusual']:6.3f}")
    tag = a.tag or (Path(a.data).stem if a.data != "kruger" else "kruger_standin")
    REPORTS.mkdir(parents=True, exist_ok=True)
    out = REPORTS / f"adaptation_study_{tag}.json"
    report["total_seconds"] = round(time.time() - t0, 1)
    out.write_text(json.dumps(report, indent=2, default=str), encoding="utf-8")
    print(f"\nwrote {out} ({report['total_seconds']}s)")


if __name__ == "__main__":
    main()
