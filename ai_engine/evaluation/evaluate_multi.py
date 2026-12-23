"""Evaluate a multi-dataset (format v2) model on held-out animals of every population.

    .venv\\Scripts\\python.exe -m ai_engine.evaluation.evaluate_multi --model ai_engine\\saved_models\\wildlife_iforest\\2.0.0

Writes ai_engine/reports/evaluation_<version>.json with the same top-level sections as evaluate.py, so the
backend's /ml/wildlife/model summary keeps working:

A. Held-out REAL tracks (animals never seen in training), per population and pooled: alert rates. No labels
   exist, so these are alert rates, not false-positive rates. Expected about 5% / 1% if nothing has shifted.
B. SYNTHETIC sensitivity test: anomalies injected into those held-out tracks (inject.py, with the fix interval
   taken into account). Precision, recall, ROC-AUC and PR-AUC on the synthetic labels, per population and pooled.
C. REAL-WORLD WEAK VALIDATION for the Kruger elephants against NASA FIRMS fire detections (as in evaluate.py),
   including out-of-fold scores for all 14 elephants.
D. The released single-dataset model 1.0.0 and this model on the SAME held-out Kruger elephants and the same
   injected events.
"""
from __future__ import annotations

import argparse
import json
import time
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.model_selection import GroupKFold

from ..config import DEFAULT_MODEL_NAME, REPORTS, SAVED_MODELS
from ..feature_engineering.trajectory import build_windows
from ..models.anomaly import fit_estimator, load_artifact, merge_forests, raw_scores, score_windows
from ..pipeline import chronological_mask
from ..training.multi import Population, balanced_sample, load_populations
from ..training.train_multi import RECIPES, recipe_of, self_scaled
from .evaluate import fire_analysis, wilson
from .inject import KINDS, inject, label_windows
from .metrics import binary_report

SYNTH_MAX_ANIMALS = 40          # per population, to bound run time on very large studies


def decision(art: dict, scored: pd.DataFrame) -> np.ndarray:
    """The score the classes are cut from: the percentile within the reference population ("reference"
    calibration, 2.1.0+) or the raw anomaly score (fixed thresholds: v1, 2.0.0)."""
    return scored["score_percentile" if art.get("calibration") == "reference" else "anomaly_score"].to_numpy(float)


def decision_thresholds(art: dict) -> dict:
    return dict(art["threshold_percentiles"]) if art.get("calibration") == "reference" else art["thresholds"]


def rates(classes: pd.Series) -> dict:
    n = int(len(classes))
    ku, ka = int((classes != "normal").sum()), int((classes == "anomalous").sum())
    return {"windows": n, "unusual_or_above_rate": round(ku / n, 4) if n else None,
            "unusual_or_above_ci95": wilson(ku, n), "anomalous_rate": round(ka / n, 4) if n else None,
            "anomalous_ci95": wilson(ka, n)}


def synthetic_set(art: dict, clean: pd.DataFrame, chronological: bool, seed: int, v1_settings: bool = False,
                  max_animals: int = SYNTH_MAX_ANIMALS):
    """Inject events into clean fixes, rebuild windows with the normal pipeline, score. Returns (y, decision score,
    kind); evaluate with decision_thresholds(art)."""
    ids = sorted(clean["animal_id"].astype(str).unique())
    if len(ids) > max_animals:
        keep = set(np.random.default_rng(seed).choice(ids, max_animals, replace=False))
        clean = clean[clean["animal_id"].astype(str).isin(keep)]
    if v1_settings:
        inj, events = inject(clean, seed)
    else:
        inj, events = inject(clean, seed, min_fixes=2, adaptive_speed=True)
    wi = build_windows(inj)
    if wi.empty:
        return np.array([]), np.array([]), np.array([])
    wi = wi[wi["scorable"]].reset_index(drop=True)
    if chronological:
        wi = wi[chronological_mask(wi)].reset_index(drop=True)
    y, kind = label_windows(wi, events)
    s = decision(art, score_windows(art, wi, explain=False))
    keep = (y >= 0) & np.isfinite(s)
    return y[keep], s[keep], kind[keep]


def synthetic_report(y, s, kind, thr) -> dict:
    if len(y) == 0 or (y == 1).sum() == 0:
        return {"n": int(len(y)), "positives": 0, "note": "no events could be injected (track too short or sparse)"}
    return {"overall": binary_report(y, s, thr),
            "per_kind": {k: binary_report(np.where(kind == k, 1, 0)[(kind == k) | (y == 0)], s[(kind == k) | (y == 0)], thr)
                         for k in sorted(set(kind) - {""})}}


def kruger_oof(pops: list[Population], art: dict, card: dict, seed: int = 42) -> tuple[pd.DataFrame, np.ndarray]:
    """Out-of-fold scores for ALL Kruger elephants: each fold's model saw the other populations' training animals
    and the other Kruger elephants, never the scored ones (7 folds of 2 elephants, as in evaluate.py)."""
    recipe = RECIPES[recipe_of(art)]
    norm, trees = recipe["normalisation"], card["algorithm"]["params"]["n_estimators"]
    ms = card["algorithm"]["params"]["max_samples"]
    kp = next(p for p in pops if p.source == "kruger_elephants")
    cap = card["split"]["cap_per_population"]
    others = [self_scaled(balanced_sample(p.train_windows(), cap, seed + i), norm) for i, p in enumerate(pops)
              if p.key != kp.key]
    members = ([fit_estimator(Z, seed + i, trees, ms) for i, Z in enumerate(others)]
               if recipe["model"] == "ensemble" else None)
    w = kp.windows.reset_index(drop=True)
    groups = w["animal_id"].astype(str).to_numpy()
    oof = np.full(len(w), np.nan)
    for tr, va in GroupKFold(n_splits=7).split(w, groups=groups):
        z_tr = self_scaled(balanced_sample(w.iloc[tr].reset_index(drop=True), cap, seed), norm)
        if members is not None:
            est = merge_forests(members + [fit_estimator(z_tr, seed + len(others), trees, ms)])
        else:
            est = fit_estimator(np.vstack(others + [z_tr]), seed, trees, ms)
        oof[va] = raw_scores(est, self_scaled(w.iloc[va].reset_index(drop=True), norm))
    return w, oof


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--model", required=True, type=Path)
    ap.add_argument("--seed", type=int, default=1234, help="seed for synthetic injection")
    ap.add_argument("--no-firms", action="store_true", help="skip the Kruger FIRMS check (C)")
    ap.add_argument("--baseline", type=Path, default=SAVED_MODELS / DEFAULT_MODEL_NAME / "1.0.0",
                    help="single-dataset model to compare on the Kruger elephants (D)")
    a = ap.parse_args()
    t_start = time.time()
    art, card = load_artifact(a.model)
    if art.get("format_version") != 2:
        raise SystemExit("this evaluates multi-dataset (v2) models; use ai_engine.evaluation.evaluate for v1")
    thr = decision_thresholds(art)
    calibrated = art.get("calibration") == "reference"
    pops = load_populations(art["populations"], seed=card["split"]["seed"], verbose=False)
    report = {"model": f"{card['model_name']} {card['model_version']}", "data": card["training_data"]["source"],
              "data_matches_training_file": True}

    # A + B per population
    per_pop_a, per_pop_b, all_cls, all_y, all_s, all_k = {}, {}, [], [], [], []
    test_ids, trained_cls = [], []
    for p in pops:
        tw = p.test_windows().assign(scorable=True)
        sc = score_windows(art, tw, explain=True)
        cls = sc["classification"]
        all_cls.append(cls)
        test_ids += p.test_ids if p.strategy == "individual" else []
        per_pop_a[p.key] = {"species": p.species, "split": p.strategy,
                            "test_animals": len(p.test_ids) if p.strategy == "individual" else p.meta["animals"],
                            "median_fix_interval_min": p.meta["median_fix_interval_min"],
                            "reference_used": sorted(set(sc["reference"].dropna())), **rates(cls),
                            "pattern_counts_non_normal": {str(k): int(v) for k, v in sc["pattern"].value_counts().items()}}
        if calibrated:      # self-referenced inputs are ~5% by design; the trained path shows real calibration
            tc = score_windows({**art, "reference_policy": "trained_first"}, tw, explain=False)["classification"]
            trained_cls.append(tc)
            per_pop_a[p.key]["trained_reference_path"] = rates(tc)
        y, s, k = synthetic_set(art, p.test_clean(), p.strategy != "individual", a.seed)
        per_pop_b[p.key] = synthetic_report(y, s, k, thr)
        all_y.append(y), all_s.append(s), all_k.append(k)
        ob = per_pop_b[p.key].get("overall", {})
        print(f"  {p.key:44s} A unusual+ {per_pop_a[p.key]['unusual_or_above_rate']:.3f} anomalous "
              f"{per_pop_a[p.key]['anomalous_rate']:.3f} | B ROC-AUC {ob.get('roc_auc')} recall@unusual "
              f"{ob.get('unusual', {}).get('recall')}", flush=True)
    cls = pd.concat(all_cls, ignore_index=True)
    macro_u = float(np.mean([v["unusual_or_above_rate"] for v in per_pop_a.values()]))
    macro_a = float(np.mean([v["anomalous_rate"] for v in per_pop_a.values()]))
    report["A_heldout_real"] = {
        "what": "alert rates on real tracks of animals never seen in training, in every population (no labels: not "
                "a false-positive rate)",
        "test_individuals": sorted(test_ids), "windows": int(len(cls)), **{k: v for k, v in rates(cls).items() if k != "windows"},
        "macro_average_over_populations": {"unusual_or_above_rate": round(macro_u, 4), "anomalous_rate": round(macro_a, 4)},
        "expected_if_no_shift": {"unusual_or_above": 0.05, "anomalous": 0.01},
        "classification_counts": {str(k): int(v) for k, v in cls.value_counts().items()},
        "per_population": per_pop_a}
    if calibrated:
        tc = pd.concat(trained_cls, ignore_index=True)
        tr_rates = [v["trained_reference_path"]["unusual_or_above_rate"] for v in per_pop_a.values()]
        report["A_heldout_real"]["calibration_note"] = (
            "This model classifies each species against its own scores when the input has at least 500 scorable "
            "windows of it, so the rates above are about 5% / 1% by design. trained_reference_path scores the same "
            "held-out animals against the TRAINED species' statistics and stored training scores instead (what "
            "happens to small inputs): those rates test whether that calibration transfers to unseen animals.")
        report["A_heldout_real"]["trained_reference_path"] = {
            **rates(tc), "per_population_range_unusual_or_above": [round(min(tr_rates), 4), round(max(tr_rates), 4)]}
    y, s, k = (np.concatenate(x) for x in (all_y, all_s, all_k))
    pooled = synthetic_report(y, s, k, thr)
    aucs = [v["overall"]["roc_auc"] for v in per_pop_b.values() if "overall" in v and "roc_auc" in v["overall"]]
    report["B_synthetic_injection"] = {
        "what": "SYNTHETIC anomalies injected into real held-out tracks of every population. Measures sensitivity to "
                "these defined patterns; it is not real-world accuracy.",
        "kinds": KINDS, "settings": "event needs >= 2 fixes; speeds relative to each animal's own 95th-percentile "
                                    "step speed at its own fix interval; at most 40 animals per population",
        "labels": "window positive if its 3 h window overlaps an event; next 24 h ignored; all else negative "
                  "(negatives are real data and may contain real anomalies)",
        "overall": pooled["overall"], "per_kind": pooled["per_kind"],
        "macro_roc_auc_over_populations": round(float(np.mean(aucs)), 4) if aucs else None,
        "per_population": per_pop_b}

    # C. FIRMS weak validation (Kruger only)
    kp = next((p for p in pops if p.source == "kruger_elephants"), None)
    if kp is not None and not a.no_firms:
        from ..datasets.loaders import load_firms
        w_all = kp.windows
        bbox = (w_all["lat"].min() - .25, w_all["lat"].max() + .25, w_all["lon"].min() - .25, w_all["lon"].max() + .25)
        fires = load_firms(bbox)
        fires = fires[(fires["t"] >= w_all["t"].min() - 86400) & (fires["t"] <= w_all["t"].max())]
        test_w = kp.test_windows().assign(scorable=True)
        s_test = decision(art, score_windows(art, test_w, explain=False))
        w_oof, oof = kruger_oof(pops, art, card)
        q95, q99 = np.nanpercentile(oof, 95), np.nanpercentile(oof, 99)
        report["C_firms_weak_validation"] = {
            "what": "Correlational check against REAL satellite fire detections (NASA FIRMS MODIS C6.1, confidence >= "
                    "30), Kruger elephants only. Not labels: elephants may ignore or approach fires; many Kruger fires "
                    "are prescribed burns; MODIS sees ~4 overpasses/day at 1 km.",
            "fire_detections_used": int(len(fires)), "bbox": [round(float(b), 3) for b in bbox],
            "saved_model_on_test_animals": fire_analysis(test_w, s_test, thr["unusual"], thr["anomalous"], fires),
            "out_of_fold_all_animals": {"note": "7 folds of 2 elephants; each fold's forest also saw every other "
                                                "population's training animals; thresholds = pooled out-of-fold p95/p99",
                                        **fire_analysis(w_oof, oof, q95, q99, fires)}}
        print("  C FIRMS done", flush=True)

    # D. single-dataset baseline on the same Kruger animals and events
    if kp is not None and a.baseline.exists():
        base_art, base_card = load_artifact(a.baseline)
        if set(base_card["split"]["test_individuals"]) == {i.split(":", 1)[1] for i in kp.test_ids}:
            test_w = kp.test_windows().assign(scorable=True)
            test_w_base = test_w.assign(animal_id=test_w["animal_id"].str.split(":", n=1).str[1])
            out = {}
            for name, model, w in (("1.0.0", base_art, test_w_base), (card["model_version"], art, test_w)):
                c = score_windows(model, w, explain=False)["classification"]
                clean = kp.test_clean()
                if name == "1.0.0":
                    clean = clean.assign(animal_id=clean["animal_id"].str.split(":", n=1).str[1])
                yy, ss, kk = synthetic_set(model, clean, False, a.seed, v1_settings=True)
                rep = synthetic_report(yy, ss, kk, decision_thresholds(model))
                out[name] = {**rates(c), "synthetic_roc_auc": rep["overall"].get("roc_auc"),
                             "synthetic_pr_auc": rep["overall"].get("pr_auc"),
                             "synthetic_recall_at_unusual": rep["overall"]["unusual"]["recall"],
                             "synthetic_precision_at_unusual": rep["overall"]["unusual"]["precision"],
                             "per_kind_roc_auc": {kind: v.get("roc_auc") for kind, v in rep["per_kind"].items()}}
            report["D_compare_with_1_0_0"] = {
                "what": "the released single-dataset model and this model on the SAME 4 held-out Kruger elephants and "
                        "the SAME synthetic events (v1 injection settings)", **out}
            print(f"  D Kruger: {json.dumps(out)}", flush=True)
    report["timing_seconds"] = round(time.time() - t_start, 1)
    REPORTS.mkdir(parents=True, exist_ok=True)
    path = REPORTS / f"evaluation_{card['model_version']}.json"
    path.write_text(json.dumps(report, indent=2, default=str), encoding="utf-8")
    A, B = report["A_heldout_real"], report["B_synthetic_injection"]
    print(f"A held-out real: {A['windows']:,} windows, unusual+ {A['unusual_or_above_rate']:.2%}, anomalous "
          f"{A['anomalous_rate']:.2%} | macro {A['macro_average_over_populations']}")
    o = B["overall"]
    print(f"B synthetic: {o['positives']:,}/{o['n']:,} positive windows | ROC-AUC {o.get('roc_auc')} PR-AUC "
          f"{o.get('pr_auc')} | macro ROC-AUC {B['macro_roc_auc_over_populations']}")
    for name in ("unusual", "anomalous"):
        m = o[name]
        print(f"  at {name}: precision {m['precision']} recall {m['recall']} FPR {m['false_positive_rate']}")
    print(f"wrote {path} in {report['timing_seconds']}s")


if __name__ == "__main__":
    main()
