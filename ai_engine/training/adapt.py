"""Adapt the trained wildlife model to a new domain (other species, region or collar schedule) instead of
training a new one from scratch.

    # the organisers' surprise dataset (column names auto-detected, as in train.py)
    .venv\\Scripts\\python.exe -m ai_engine.training.adapt --data path\\to\\organisers.csv --version org-adapt-1.0.0 ^
        --tz Asia/Kolkata --default-species "Asian elephant"

    # stand-in with no download: the 4 Kruger elephants the base model never saw play the "new domain"
    .venv\\Scripts\\python.exe -m ai_engine.training.adapt --data kruger --animals AM110 AM254 AM255 AM307 ^
        --version adapt-kruger-1.0.0

Everything below is fitted on the TARGET data's training split only:
  1. Feature alignment. The per-species median / IQR reference is re-fitted on the target windows, so the target's
     typical movement lands in the same scaled space the base trees learned. Base species stay in the reference.
  2. Forest augmentation. The base Isolation Forest is kept as it is (its trees are not refitted) and
     --target-trees new trees are grown on the scaled target windows (scikit-learn warm_start). A score averages
     path lengths over all trees: the base trees carry what was learned from 200k+ real windows, the new trees the
     target's own structure. --target-trees 0 means alignment + recalibration only.
  3. Threshold recalibration. The p95 / p99 thresholds and the percentile table come from out-of-fold scores on
     the target training animals (steps 1-2 repeated inside every fold), so the ~5% / ~1% alert rates hold there.

Split: whole target animals are held out if there are >= 5, otherwise the last 30% of each track (same rule as
train.py). --budget-days N keeps only the first N days of each training animal, to rehearse a small dataset.
New trees need at least as many windows per fold as the base forest's max_samples (256); with less data the
command falls back to --target-trees 0 and says so. The result is a normal artefact: predict.py, evaluate.py and
the backend (WILDLIFE_MODEL_DIR) use it unchanged. Run ai_engine.evaluation.evaluate on it afterwards.
"""
from __future__ import annotations

import argparse
import copy
import json
import platform
import time
from datetime import datetime, timezone
from functools import partial
from pathlib import Path

import numpy as np
import pandas as pd
import sklearn
from sklearn.ensemble import IsolationForest
from sklearn.model_selection import GroupKFold

from .. import PIPELINE_VERSION
from ..config import (CONTEXT_STEPS, DEFAULT_MODEL_NAME, DEFAULT_MODEL_VERSION, GRID_MIN, SAVED_MODELS,
                      WINDOW_STEPS)
from ..models.anomaly import (FORMAT, FORMAT_VERSION, fit_reference, load_artifact, raw_scores, resolve_reference,
                              save_artifact, scale, sha256_file)
from ..pipeline import chronological_mask, load_table, parse_mapping, prepare, split_individuals
from .train import PCT_ANOMALOUS, PCT_UNUSUAL, fold_groups, out_of_fold

DEFAULT_TARGET_TREES = 300
N_SPLITS = 5


def target_reference(base_ref: dict, target_w: pd.DataFrame) -> dict:
    """Base reference with every target species (and the pooled __global__ fallback) re-fitted on target data."""
    ref = dict(base_ref)
    ref.update(fit_reference(target_w))
    return ref


def augment_forest(base_est: IsolationForest, Z: np.ndarray, target_trees: int, seed: int) -> IsolationForest:
    """Copy of base_est with target_trees extra trees grown on Z. The base trees are not touched."""
    est = copy.deepcopy(base_est)
    if target_trees <= 0:
        return est
    Z = Z[np.isfinite(Z).all(axis=1)]
    if len(Z) < est.max_samples_:
        # IsolationForest normalises every tree's path length by max_samples_; fitting on fewer rows would change
        # it and silently mis-scale the base trees.
        raise ValueError(f"{len(Z)} target windows < max_samples {est.max_samples_}: too few to grow new trees")
    est.set_params(warm_start=True, n_estimators=len(est.estimators_) + target_trees, random_state=seed)
    est.fit(Z)
    est.set_params(warm_start=False)
    return est


def fit_adapted(base_art: dict, train_w: pd.DataFrame, seed: int, target_trees: int) -> tuple[dict, IsolationForest]:
    ref = target_reference(base_art["reference"], train_w)
    used, _ = resolve_reference(train_w, ref)
    return ref, augment_forest(base_art["estimator"], scale(train_w, used), target_trees, seed)


def adapted_scores(train_w: pd.DataFrame, score_w: pd.DataFrame, seed: int, *, base_art: dict,
                   target_trees: int) -> np.ndarray:
    """Adapt on train_w, return raw scores of score_w (signature matches train.out_of_fold's fit_fn)."""
    ref, est = fit_adapted(base_art, train_w, seed, target_trees)
    used, _ = resolve_reference(score_w, ref)
    return raw_scores(est, scale(score_w, used))


def smallest_fold_train(train_w: pd.DataFrame) -> int:
    groups = fold_groups(train_w, N_SPLITS)
    k = min(N_SPLITS, len(set(groups)))
    if k < 2:
        return len(train_w)
    return min(len(tr) for tr, _ in GroupKFold(n_splits=k).split(train_w, groups=groups))


def effective_target_trees(base_est: IsolationForest, train_w: pd.DataFrame, requested: int) -> tuple[int, str | None]:
    if requested <= 0:
        return 0, None
    n = smallest_fold_train(train_w)
    if n < base_est.max_samples_:
        return 0, (f"only {n} windows in the smallest cross-validation fold (< {base_est.max_samples_}): no new trees "
                   "grown; using alignment + recalibration only. More target data enables forest augmentation.")
    return requested, None


def apply_budget(train_w: pd.DataFrame, days: float | None) -> pd.DataFrame:
    """Keep the first `days` days of each animal's training windows."""
    if not days:
        return train_w
    start = train_w.groupby("animal_id")["t"].transform("min")
    return train_w[train_w["t"] < start + days * 86400].reset_index(drop=True)


def calibrate(oof: np.ndarray) -> tuple[np.ndarray, dict]:
    oof = oof[np.isfinite(oof)]
    return (np.quantile(oof, np.linspace(0, 1, 1001)),
            {"unusual": float(np.percentile(oof, PCT_UNUSUAL)), "anomalous": float(np.percentile(oof, PCT_ANOMALOUS))})


def target_windows(prep, animals: list[str] | None) -> pd.DataFrame:
    w = prep.windows
    if w.empty or not w["scorable"].any():
        raise SystemExit("no scorable windows: tracks too short or fixes further apart than --max-gap-min")
    w = w[w["scorable"]]
    if animals:
        missing = sorted(set(animals) - set(w["animal_id"].astype(str)))
        if missing:
            raise SystemExit(f"--animals not found among scorable tracks: {missing}")
        w = w[w["animal_id"].astype(str).isin(animals)]
    return w.reset_index(drop=True)


def split_target(w: pd.DataFrame, seed: int, n_test: int | None):
    train_ids, test_ids, strategy = split_individuals(w["animal_id"].unique(), seed, n_test)
    if strategy == "individual":
        test_mask = w["animal_id"].astype(str).isin(test_ids).to_numpy()
    else:
        test_mask = chronological_mask(w)
    return w[~test_mask].reset_index(drop=True), int(test_mask.sum()), train_ids, test_ids, strategy


def adapt(args) -> dict:
    t_start = time.time()
    base_dir = Path(args.base)
    base_art, base_card = load_artifact(base_dir)
    if base_art.get("format_version") != FORMAT_VERSION:
        raise SystemExit(f"{base_card['model_name']} {base_card['model_version']} is a multi-dataset model: it already "
                         "compares each species with its own normal movement, so score your file with it directly "
                         "(ai_engine.inference.predict), or add your data as a population and retrain with "
                         "ai_engine.training.train_multi. adapt works on single-dataset models only.")
    max_gap = args.max_gap_min or base_card["feature_window"]["max_gap_minutes"]
    raw, path = load_table(args.data)
    mapping = parse_mapping(args.map)
    prep = prepare(raw, mapping or None, default_species=args.default_species, crs=args.crs, assume_tz=args.tz,
                   single_track=args.single_track, max_gap_min=max_gap)
    w = target_windows(prep, args.animals)
    train_w, n_test, train_ids, test_ids, strategy = split_target(w, args.seed, args.test_individuals)
    n_before = len(train_w)
    train_w = apply_budget(train_w, args.budget_days)
    trees, note = effective_target_trees(base_art["estimator"], train_w, args.target_trees)
    print(f"base: {base_card['model_name']} {base_card['model_version']} ({len(base_art['estimator'].estimators_)} trees, "
          f"trained on {', '.join(base_card['training_data']['species'])})")
    print(f"target: {w['animal_id'].nunique()} animals, {len(w):,} scorable windows | split={strategy}: adapt on "
          f"{len(train_w):,} windows{f' (budget {args.budget_days:g} days of {n_before:,})' if args.budget_days else ''}, "
          f"test {n_test:,} windows (held out, not used here)")
    if note:
        print(f"note: {note}")

    t0 = time.time()
    fit_fn = partial(adapted_scores, base_art=base_art, target_trees=trees)
    quantiles, thresholds = calibrate(out_of_fold(train_w, args.seed, N_SPLITS, fit_fn=fit_fn))
    print(f"out-of-fold target scores | thresholds p{PCT_UNUSUAL:g}={thresholds['unusual']:.4f} "
          f"p{PCT_ANOMALOUS:g}={thresholds['anomalous']:.4f} (base: {base_art['thresholds']['unusual']:.4f} / "
          f"{base_art['thresholds']['anomalous']:.4f}) ({time.time() - t0:.1f}s)")

    t0 = time.time()
    reference, est = fit_adapted(base_art, train_w, args.seed, trees)
    fit_s = time.time() - t0
    n_base = len(base_art["estimator"].estimators_)
    version = args.version
    art = {"format": FORMAT, "format_version": FORMAT_VERSION, "model_name": args.name, "model_version": version,
           "pipeline_version": PIPELINE_VERSION, "algorithm": "IsolationForest", "features": base_art["features"],
           "reference": reference, "estimator": est, "score_quantiles": quantiles, "thresholds": thresholds,
           "threshold_percentiles": {"unusual": PCT_UNUSUAL, "anomalous": PCT_ANOMALOUS}}
    base_params = base_card["algorithm"]["params"]
    target_species = sorted(map(str, train_w["species"].unique()))
    card = {
        "model_name": args.name, "model_version": version, "pipeline_version": PIPELINE_VERSION,
        "created_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "algorithm": {"name": "IsolationForest", "library": f"scikit-learn {sklearn.__version__}",
                      "params": {"n_estimators": len(est.estimators_), "base_trees": n_base, "target_trees": trees,
                                 "max_samples": base_params["max_samples"], "random_state": args.seed}},
        "task": "unsupervised anomaly detection on animal movement windows (no anomaly or fire labels used); "
                "domain-adapted from a base model",
        "output": base_card["output"],
        "features": base_art["features"],
        "feature_window": {"grid_minutes": GRID_MIN, "window_steps": WINDOW_STEPS, "context_steps": CONTEXT_STEPS,
                           "max_gap_minutes": max_gap},
        "adapted_from": {"model_name": base_card["model_name"], "model_version": base_card["model_version"],
                         "artifact_sha256": base_card["artifact_sha256"],
                         "training_species": base_card["training_data"]["species"],
                         "train_windows": base_card["split"]["train_windows"]},
        "adaptation": {
            "method": ["feature alignment: species reference statistics re-fitted on target training windows",
                       f"forest augmentation: {trees} new trees grown on target windows next to the {n_base} "
                       "unchanged base trees (scikit-learn warm_start)" if trees else
                       "forest augmentation: skipped (too little target data); base trees only",
                       "threshold recalibration: p95/p99 of out-of-fold target scores"],
            "target_trees_requested": args.target_trees, "target_trees_used": trees, "note": note,
            "budget_days": args.budget_days, "train_windows_before_budget": n_before},
        "training_data": {"source": args.data, "file": path.name if path else None,
                          "sha256": sha256_file(path) if path else None, "column_mapping": prep.schema.mapping,
                          "prepare_options": {"default_species": args.default_species, "crs": args.crs,
                                              "assume_tz": args.tz, "single_track": args.single_track},
                          "animal_filter": sorted(args.animals) if args.animals else None,
                          "mapping_warnings": prep.schema.warnings, "cleaning": prep.summary,
                          "species": target_species},
        "split": {"strategy": strategy, "seed": args.seed, "train_individuals": train_ids,
                  "test_individuals": test_ids if strategy == "individual" else "last 30% of each track",
                  "train_windows": int(len(train_w)), "test_windows": n_test},
        "thresholds": thresholds, "out_of_fold_windows": int(len(train_w)),
        "species_reference": {k: v["n_windows"] for k, v in reference.items()},
        "timing_seconds": {"total": round(time.time() - t_start, 1), "final_fit": round(fit_s, 2)},
        "environment": {"python": platform.python_version(), "numpy": np.__version__, "pandas": pd.__version__,
                        "scikit-learn": sklearn.__version__},
        "evaluation": "see ai_engine/reports/evaluation_<version>.json (run ai_engine.evaluation.evaluate)",
        "limitations": [
            "Learns what movement looked like in the base animals and the target training animals; flags departures "
            "from it. It cannot say why an animal moved unusually (fire, predators, people, weather, water, mating) "
            "and never indicates a fire.",
            "No ground-truth anomaly labels exist; thresholds are percentiles of target scores, so ~5% / ~1% of "
            "normal-looking target windows are flagged by design.",
            f"Base trees were learned on {', '.join(base_card['training_data']['species'])}; their notion of normal "
            "is carried into the target domain through the aligned scaling. Species not in the target or base data "
            "fall back to self or global reference.",
        ],
    }
    out = save_artifact(art, card, (args.output_dir or SAVED_MODELS) / args.name / version)
    print(f"saved {out} ({(out / 'model.joblib').stat().st_size:,} B, {len(est.estimators_)} trees) in "
          f"{time.time() - t_start:.1f}s")
    return card


def build_parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data", required=True, help="'kruger' or a path to a CSV/TSV/Parquet/JSON tracking file")
    ap.add_argument("--version", required=True, help="new model version; existing versions are never overwritten")
    ap.add_argument("--base", type=Path, default=SAVED_MODELS / DEFAULT_MODEL_NAME / DEFAULT_MODEL_VERSION,
                    help="base model folder (default: the released 1.0.0)")
    ap.add_argument("--name", default=DEFAULT_MODEL_NAME)
    ap.add_argument("--animals", nargs="*", help="use only these animal ids from --data as the target")
    ap.add_argument("--target-trees", type=int, default=DEFAULT_TARGET_TREES,
                    help=f"new trees grown on target data (default {DEFAULT_TARGET_TREES}; 0 = align + recalibrate only)")
    ap.add_argument("--budget-days", type=float, help="use only the first N days of each training animal")
    ap.add_argument("--map", nargs="*", metavar="FIELD=COLUMN",
                    help="explicit column mapping: animal_id, timestamp, lat, lon, species, observation_id")
    ap.add_argument("--default-species", help="species to use when the file has no species column")
    ap.add_argument("--crs", help="CRS of projected coordinates, e.g. EPSG:32643 (map lon=easting, lat=northing)")
    ap.add_argument("--tz", default="UTC", help="time zone of naive timestamps (default UTC)")
    ap.add_argument("--single-track", action="store_true", help="file has no animal id: treat it as one animal")
    ap.add_argument("--max-gap-min", type=float, help="default: the base model's value")
    ap.add_argument("--test-individuals", type=int, help="target animals to hold out (default 25%%)")
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--output-dir", type=Path, help="root for saved models (default ai_engine/saved_models)")
    return ap


def main() -> None:
    card = adapt(build_parser().parse_args())
    print(json.dumps({k: card[k] for k in ("model_version", "thresholds", "adaptation", "split")}, indent=2))


if __name__ == "__main__":
    main()
