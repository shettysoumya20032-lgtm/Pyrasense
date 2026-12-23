"""Evaluate a saved model. Writes ai_engine/reports/evaluation_<version>.json.

    .venv\\Scripts\\python.exe -m ai_engine.evaluation.evaluate --model ai_engine\\saved_models\\wildlife_iforest\\1.0.0

A. Held-out REAL tracks (test animals never seen in training): alert rates, per animal, patterns.
   There are no ground-truth anomaly labels, so these are alert rates, not false-positive rates.
B. SYNTHETIC sensitivity test: anomalies injected into the held-out real tracks (inject.py); precision, recall,
   F1, false-positive rate, confusion matrix, ROC-AUC and PR-AUC on those synthetic labels.
C. REAL-WORLD WEAK VALIDATION (optional, --firms): are windows close to a NASA FIRMS MODIS fire detection in the
   previous 24 h scored higher? Correlational only (no labels, fires in Kruger are often prescribed burns).
   Uses (1) the saved model on test animals and (2) out-of-fold scores for all animals from the same pipeline.
"""
from __future__ import annotations

import argparse
import json
import time
from pathlib import Path

import numpy as np
import pandas as pd
from scipy.stats import mannwhitneyu
from sklearn.model_selection import GroupKFold

from ..config import REPORTS
from ..feature_engineering.trajectory import build_windows
from ..models.anomaly import load_artifact, score_windows, sha256_file
from ..pipeline import chronological_mask, load_table, prepare
from ..preprocessing.clean import EARTH_R
from ..training.train import fit_scores
from .inject import KINDS, inject, label_windows
from .metrics import binary_report


def wilson(k: int, n: int) -> list[float]:
    if n == 0:
        return [float("nan"), float("nan")]
    p, z = k / n, 1.96
    c = (p + z * z / (2 * n)) / (1 + z * z / n)
    h = z * np.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / (1 + z * z / n)
    return [round(c - h, 4), round(c + h, 4)]


def nearest_recent_fire_km(w: pd.DataFrame, fires: pd.DataFrame, lookback_h: float) -> np.ndarray:
    """Distance (km) from each window to the nearest fire detected within the previous lookback_h hours."""
    lat0, lon0 = float(w["lat"].median()), float(w["lon"].median())
    kx = EARTH_R * np.cos(np.radians(lat0))
    wx, wy = kx * np.radians(w["lon"].to_numpy() - lon0), EARTH_R * np.radians(w["lat"].to_numpy() - lat0)
    fx, fy = kx * np.radians(fires["lon"].to_numpy() - lon0), EARTH_R * np.radians(fires["lat"].to_numpy() - lat0)
    wt = w["t"].to_numpy()
    order = np.argsort(wt)
    ts = wt[order]
    best = np.full(len(w), np.inf)
    for ft, x, y in zip(fires["t"].to_numpy(), fx, fy):
        lo, hi = np.searchsorted(ts, ft, "left"), np.searchsorted(ts, ft + lookback_h * 3600, "right")
        if hi > lo:
            idx = order[lo:hi]
            best[idx] = np.minimum(best[idx], np.hypot(wx[idx] - x, wy[idx] - y) / 1000)
    return best


def fire_analysis(w: pd.DataFrame, score: np.ndarray, thr_u: float, thr_a: float, fires: pd.DataFrame) -> dict:
    out = {}
    for lookback in (24, 48):
        dist = nearest_recent_fire_km(w, fires, lookback)
        bins = [(0, 2), (2, 5), (5, 10), (10, 20), (20, np.inf)]
        rows = []
        for lo, hi in bins:
            m = (dist >= lo) & ((dist < hi) | np.isinf(hi))      # last bin includes "no fire in lookback"
            n, ku, ka = int(m.sum()), int((score[m] >= thr_u).sum()), int((score[m] >= thr_a).sum())
            rows.append({"distance_km": f"{lo}-{hi if np.isfinite(hi) else 'none within 20 / no fire'}", "windows": n,
                         "unusual_or_above_rate": round(ku / n, 4) if n else None, "unusual_rate_ci95": wilson(ku, n),
                         "anomalous_rate": round(ka / n, 4) if n else None, "anomalous_rate_ci95": wilson(ka, n)})
        near, far = dist < 5, dist >= 20
        res = {"by_distance": rows, "near_definition": "fire within 5 km", "far_definition": "no fire within 20 km"}
        if near.sum() >= 20:
            u = mannwhitneyu(score[near], score[far], alternative="greater")
            res["mann_whitney_near_gt_far"] = {"U": float(u.statistic), "p_value": float(u.pvalue),
                                               "n_near": int(near.sum()), "n_far": int(far.sum()),
                                               "median_score_near": round(float(np.median(score[near])), 5),
                                               "median_score_far": round(float(np.median(score[far])), 5)}
            month = pd.to_datetime(w["t"], unit="s", utc=True).dt.strftime("%Y-%m").to_numpy()
            diffs, weights = [], []
            for mo in np.unique(month[near]):
                mn, mf = near & (month == mo), far & (month == mo)
                if mn.sum() >= 30 and mf.sum() >= 30:
                    diffs.append((score[mn] >= thr_u).mean() - (score[mf] >= thr_u).mean())
                    weights.append(mn.sum())
            if diffs:
                res["month_matched_unusual_rate_difference"] = {
                    "near_minus_far": round(float(np.average(diffs, weights=weights)), 4),
                    "months_used": len(diffs), "note": "same-month comparison removes seasonal confounding"}
        out[f"lookback_{lookback}h"] = res
    return out


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--model", required=True, type=Path)
    ap.add_argument("--data", help="defaults to the training source recorded in the model card")
    ap.add_argument("--firms", action="store_true", help="run the FIRMS weak validation (Kruger data only)")
    ap.add_argument("--seed", type=int, default=1234, help="seed for synthetic injection")
    a = ap.parse_args()
    art, card = load_artifact(a.model)
    td = card["training_data"]
    data = a.data or td["source"]
    raw, path = load_table(data)
    report = {"model": f"{card['model_name']} {card['model_version']}", "data": data,
              "data_matches_training_file": bool(path and td["sha256"] == sha256_file(path))}
    mapping = {k: v for k, v in td["column_mapping"].items() if v != "<derived>"}
    opts = {k: v for k, v in (td.get("prepare_options") or {}).items() if v is not None}  # tz, crs, species, ...
    prep = prepare(raw, mapping, max_gap_min=card["feature_window"]["max_gap_minutes"], **opts)
    w = prep.windows[prep.windows["scorable"]].reset_index(drop=True)
    if td.get("animal_filter"):                     # adapted models trained on a subset of the file's animals
        keep = set(td["animal_filter"])
        w = w[w["animal_id"].astype(str).isin(keep)].reset_index(drop=True)
        prep.clean = prep.clean[prep.clean["animal_id"].astype(str).isin(keep)]
    split = card["split"]
    if split["strategy"] == "individual":
        test_ids = set(split["test_individuals"])
        test_mask = w["animal_id"].astype(str).isin(test_ids).to_numpy()
        test_clean = prep.clean[prep.clean["animal_id"].astype(str).isin(test_ids)]
    else:
        test_mask = chronological_mask(w)
        test_ids = set(w["animal_id"].astype(str))
        test_clean = prep.clean            # injection on whole tracks; only test-period windows are evaluated
    thr = art["thresholds"]

    # A. held-out real data
    t0 = time.time()
    sc = score_windows(art, w[test_mask].reset_index(drop=True), explain=True)
    infer_us = (time.time() - t0) / max(1, len(sc)) * 1e6
    cls = sc["classification"].value_counts().to_dict()
    report["A_heldout_real"] = {
        "what": "alert rates on real tracks of animals never seen in training (no labels: not a false-positive rate)",
        "test_individuals": sorted(test_ids), "windows": int(len(sc)),
        "classification_counts": {k: int(v) for k, v in cls.items()},
        "unusual_or_above_rate": round(float((sc["classification"] != "normal").mean()), 4),
        "anomalous_rate": round(float((sc["classification"] == "anomalous").mean()), 4),
        "expected_if_no_shift": {"unusual_or_above": 0.05, "anomalous": 0.01},
        "per_animal_unusual_or_above_rate": {str(k): round(float(v), 4) for k, v in
                                             sc.assign(f=sc["classification"] != "normal").groupby("animal_id")["f"].mean().items()},
        "pattern_counts_non_normal": {str(k): int(v) for k, v in sc["pattern"].value_counts().items()},
        "inference_us_per_window_with_explanations": round(infer_us, 1)}

    # B. synthetic injection into held-out real tracks
    inj, events = inject(test_clean, a.seed)
    wi = build_windows(inj)
    wi = wi[wi["scorable"]].reset_index(drop=True)
    if split["strategy"] != "individual":
        wi = wi[chronological_mask(wi)].reset_index(drop=True)
    y, kind = label_windows(wi, events)
    si = score_windows(art, wi, explain=False)["anomaly_score"].to_numpy()
    keep = (y >= 0) & np.isfinite(si)
    yk, sk, kk = y[keep], si[keep], kind[keep]
    report["B_synthetic_injection"] = {
        "what": "SYNTHETIC anomalies injected into real held-out tracks. Measures sensitivity to these defined "
                "patterns; it is not real-world accuracy.",
        "kinds": KINDS, "events": int(sum(len(v) for v in events.values())),
        "labels": "window positive if its 3 h window overlaps an event; next 24 h ignored; all else negative "
                  "(negatives are real data and may contain real anomalies)",
        "overall": binary_report(yk, sk, thr),
        "per_kind": {k: binary_report(np.where(kk == k, 1, 0)[(kk == k) | (yk == 0)], sk[(kk == k) | (yk == 0)], thr)
                     for k in sorted(set(kk) - {""})}}

    # C. FIRMS weak validation
    if a.firms:
        from ..datasets.loaders import load_firms
        bbox = (w["lat"].min() - .25, w["lat"].max() + .25, w["lon"].min() - .25, w["lon"].max() + .25)
        fires = load_firms(bbox)
        fires = fires[(fires["t"] >= w["t"].min() - 86400) & (fires["t"] <= w["t"].max())]
        test_w = w[test_mask].reset_index(drop=True)
        s_test = sc["anomaly_score"].to_numpy()
        groups = w["animal_id"].astype(str).to_numpy()
        oof = np.full(len(w), np.nan)
        for tr, va in GroupKFold(n_splits=7).split(w, groups=groups):
            oof[va] = fit_scores(w.iloc[tr], w.iloc[va], seed=42)
        q95, q99 = np.nanpercentile(oof, 95), np.nanpercentile(oof, 99)
        report["C_firms_weak_validation"] = {
            "what": "Correlational check against REAL satellite fire detections (NASA FIRMS MODIS C6.1, "
                    "confidence >= 30). Not labels: elephants may ignore or approach fires; many Kruger fires are "
                    "prescribed burns; MODIS sees ~4 overpasses/day at 1 km.",
            "fire_detections_used": int(len(fires)), "bbox": [round(b, 3) for b in bbox],
            "saved_model_on_test_animals": fire_analysis(test_w, s_test, thr["unusual"], thr["anomalous"], fires),
            "out_of_fold_all_animals": {"note": "same pipeline/hyperparameters, 7 folds of 2 animals; thresholds = "
                                                "pooled out-of-fold p95/p99",
                                        **fire_analysis(w, oof, q95, q99, fires)}}
    REPORTS.mkdir(parents=True, exist_ok=True)
    out = REPORTS / f"evaluation_{card['model_version']}.json"
    out.write_text(json.dumps(report, indent=2, default=str), encoding="utf-8")
    A, B = report["A_heldout_real"], report["B_synthetic_injection"]
    print(f"A held-out real: {A['windows']:,} windows, unusual+ {A['unusual_or_above_rate']:.2%}, anomalous "
          f"{A['anomalous_rate']:.2%} | per animal {A['per_animal_unusual_or_above_rate']}")
    print(f"  patterns: {A['pattern_counts_non_normal']} | {A['inference_us_per_window_with_explanations']} us/window")
    o = B["overall"]
    print(f"B synthetic: {B['events']} events, {o['positives']:,}/{o['n']:,} positive windows | ROC-AUC {o.get('roc_auc')} "
          f"PR-AUC {o.get('pr_auc')}")
    for name in ("unusual", "anomalous"):
        m = o[name]
        print(f"  at {name}: precision {m['precision']} recall {m['recall']} F1 {m['f1']} FPR {m['false_positive_rate']} "
              f"{m['confusion_matrix']}")
    for k, v in B["per_kind"].items():
        print(f"  {k:16s} ROC-AUC {v.get('roc_auc')} PR-AUC {v.get('pr_auc')} recall@unusual {v['unusual']['recall']} "
              f"recall@anomalous {v['anomalous']['recall']}")
    if "C_firms_weak_validation" in report:
        C = report["C_firms_weak_validation"]
        print(f"C FIRMS: {C['fire_detections_used']:,} detections")
        for scope in ("saved_model_on_test_animals", "out_of_fold_all_animals"):
            r = C[scope]["lookback_24h"]
            print(f"  {scope}: " + " | ".join(f"{b['distance_km']} km: n={b['windows']:,} unusual+={b['unusual_or_above_rate']}"
                                              for b in r["by_distance"]))
            if "mann_whitney_near_gt_far" in r:
                mw = r["mann_whitney_near_gt_far"]
                print(f"    Mann-Whitney near>far p={mw['p_value']:.3g} (median {mw['median_score_near']} vs "
                      f"{mw['median_score_far']}); month-matched diff {r.get('month_matched_unusual_rate_difference')}")
    print(f"wrote {out}")


if __name__ == "__main__":
    main()
