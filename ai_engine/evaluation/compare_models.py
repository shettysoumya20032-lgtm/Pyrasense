"""Algorithm comparison on TRAINING animals only (the held-out test animals are never touched).

    .venv\\Scripts\\python.exe -m ai_engine.evaluation.compare_models --data kruger

GroupKFold over training animals. In every fold the candidates are fitted on the fold's training animals
(un-modified real data) and scored on the validation animals after synthetic anomalies were injected into their
real tracks (see inject.py). Reported: ROC-AUC and PR-AUC on the synthetic labels, fit and scoring time.
These numbers rank methods by sensitivity to the injected patterns; they are not real-world accuracy.
"""
from __future__ import annotations

import argparse
import json
import time

import numpy as np
from sklearn.covariance import EllipticEnvelope
from sklearn.ensemble import IsolationForest
from sklearn.model_selection import GroupKFold
from sklearn.neighbors import LocalOutlierFactor
from sklearn.svm import OneClassSVM

from ..config import REPORTS, SCALED_FEATURES
from ..feature_engineering.trajectory import build_windows
from ..models.anomaly import fit_reference, resolve_reference, scale
from ..pipeline import load_table, parse_mapping, prepare, split_individuals
from .inject import inject, label_windows
from .metrics import binary_report


def candidates(seed: int):
    rng = np.random.default_rng(seed)

    def sub(Z, n):
        return Z if len(Z) <= n else Z[rng.choice(len(Z), n, replace=False)]

    return {
        "isolation_forest": (lambda Z: IsolationForest(n_estimators=300, max_samples=256, random_state=seed).fit(Z),
                             lambda m, Z: -m.score_samples(Z)),
        "local_outlier_factor": (lambda Z: LocalOutlierFactor(n_neighbors=50, novelty=True).fit(sub(Z, 20000)),
                                 lambda m, Z: -m.score_samples(Z)),
        "one_class_svm": (lambda Z: OneClassSVM(nu=0.05, gamma="scale").fit(sub(Z, 5000)),
                          lambda m, Z: -m.score_samples(Z)),
        "robust_gaussian": (lambda Z: EllipticEnvelope(random_state=seed, support_fraction=0.9).fit(sub(Z, 20000)),
                            lambda m, Z: -m.score_samples(Z)),
        "robust_z_max_baseline": (lambda Z: None,
                                  lambda m, Z: np.abs(Z[:, :len(SCALED_FEATURES)]).max(axis=1)),
    }


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data", default="kruger")
    ap.add_argument("--map", nargs="*")
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--folds", type=int, default=5)
    a = ap.parse_args()
    raw, _ = load_table(a.data)
    prep = prepare(raw, parse_mapping(a.map) or None)
    train_ids, test_ids, strategy = split_individuals(prep.clean["animal_id"].unique(), a.seed)
    if strategy != "individual":
        raise SystemExit("comparison needs at least 5 animals")
    cdf = prep.clean[prep.clean["animal_id"].astype(str).isin(train_ids)]
    w_all = prep.windows[prep.windows["scorable"] & prep.windows["animal_id"].astype(str).isin(train_ids)]
    ids = np.array(sorted(train_ids))
    results = {name: [] for name in candidates(a.seed)}
    for fold, (tr_i, va_i) in enumerate(GroupKFold(n_splits=a.folds).split(ids, groups=ids)):
        tr_ids, va_ids = set(ids[tr_i]), set(ids[va_i])
        w_tr = w_all[w_all["animal_id"].astype(str).isin(tr_ids)].reset_index(drop=True)
        ref = fit_reference(w_tr)
        used, _ = resolve_reference(w_tr, ref)
        Z_tr = scale(w_tr, used)
        inj, events = inject(cdf[cdf["animal_id"].astype(str).isin(va_ids)], a.seed + fold)
        w_va = build_windows(inj)
        w_va = w_va[w_va["scorable"]].reset_index(drop=True)
        y, kind = label_windows(w_va, events)
        keep = y >= 0
        used_va, _ = resolve_reference(w_va, ref)
        Z_va = scale(w_va, used_va)[keep]
        y, kind = y[keep], kind[keep]
        n_ev = sum(len(v) for v in events.values())
        print(f"fold {fold}: train animals {sorted(tr_ids)} ({len(Z_tr):,} windows) | validation {sorted(va_ids)} "
              f"({len(Z_va):,} windows, {n_ev} injected events, {int(y.sum()):,} positive windows)")
        for name, (fit, score) in candidates(a.seed + fold).items():
            t0 = time.time()
            m = fit(Z_tr)
            fit_s = time.time() - t0
            t0 = time.time()
            s = score(m, Z_va)
            score_s = time.time() - t0
            rep = binary_report(y, s)
            per_kind = {k: binary_report(np.where(kind == k, 1, 0)[(kind == k) | (y == 0)], s[(kind == k) | (y == 0)])
                        for k in sorted(set(kind) - {""})}
            results[name].append({"fold": fold, "roc_auc": rep.get("roc_auc"), "pr_auc": rep.get("pr_auc"),
                                  "base_rate": rep["base_rate"], "fit_seconds": round(fit_s, 3),
                                  "score_us_per_window": round(score_s / len(Z_va) * 1e6, 2),
                                  "per_kind_roc_auc": {k: v.get("roc_auc") for k, v in per_kind.items()},
                                  "per_kind_pr_auc": {k: v.get("pr_auc") for k, v in per_kind.items()}})
            print(f"   {name:24s} ROC-AUC {rep.get('roc_auc')}  PR-AUC {rep.get('pr_auc')}  "
                  f"fit {fit_s:.2f}s  score {score_s / len(Z_va) * 1e6:.1f} us/window")
    summary = {}
    for name, folds in results.items():
        roc = np.array([f["roc_auc"] for f in folds], float)
        pr = np.array([f["pr_auc"] for f in folds], float)
        kinds = sorted(folds[0]["per_kind_roc_auc"])
        summary[name] = {"roc_auc_mean": round(roc.mean(), 4), "roc_auc_sd": round(roc.std(ddof=1), 4),
                         "pr_auc_mean": round(pr.mean(), 4), "pr_auc_sd": round(pr.std(ddof=1), 4),
                         "fit_seconds_mean": round(np.mean([f["fit_seconds"] for f in folds]), 3),
                         "score_us_per_window_mean": round(np.mean([f["score_us_per_window"] for f in folds]), 2),
                         "per_kind_roc_auc_mean": {k: round(np.mean([f["per_kind_roc_auc"][k] for f in folds]), 4)
                                                   for k in kinds}}
    report = {"what": "algorithm comparison on synthetic anomalies injected into real held-out-fold tracks "
                      "(training animals only; test animals untouched). Sensitivity ranking, not real-world accuracy.",
              "data": a.data, "seed": a.seed, "folds": a.folds, "train_individuals": sorted(train_ids),
              "test_individuals_excluded": sorted(test_ids),
              "notes": {"local_outlier_factor": "fitted on a 20,000-window random subsample",
                        "one_class_svm": "fitted on a 5,000-window random subsample (kernel cost)",
                        "robust_gaussian": "EllipticEnvelope (Minimum Covariance Determinant), 20,000-window subsample",
                        "robust_z_max_baseline": "no learning beyond species median/IQR: max |robust z| over features"},
              "summary": summary, "folds_detail": results}
    REPORTS.mkdir(parents=True, exist_ok=True)
    (REPORTS / "model_comparison.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print("\nmean over folds:")
    for name, s in sorted(summary.items(), key=lambda kv: -kv[1]["pr_auc_mean"]):
        print(f"  {name:24s} ROC-AUC {s['roc_auc_mean']:.3f} ± {s['roc_auc_sd']:.3f}   PR-AUC {s['pr_auc_mean']:.3f} ± "
              f"{s['pr_auc_sd']:.3f}   fit {s['fit_seconds_mean']:.2f}s   {s['score_us_per_window_mean']:.1f} us/window")
    print(f"wrote {REPORTS / 'model_comparison.json'}")


if __name__ == "__main__":
    main()
