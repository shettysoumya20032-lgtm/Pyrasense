"""Train and save a versioned wildlife movement anomaly model.

    # the released model (real Kruger elephant telemetry; fetch it first with ai_engine.datasets.fetch)
    .venv\\Scripts\\python.exe -m ai_engine.training.train --data kruger --version 1.0.0

    # any other tracking file, e.g. the organisers' data (column names are auto-detected; override with --map)
    .venv\\Scripts\\python.exe -m ai_engine.training.train --data path\\to\\file.csv --version org-1.0.0 ^
        --map animal_id="Collar ID" --default-species "Asian elephant"

Steps: load -> map columns -> clean -> features -> split by individual (whole animals held out; chronological
split if fewer than 5 animals) -> species reference statistics + Isolation Forest on training animals only ->
decision thresholds from out-of-fold scores (GroupKFold over training animals) -> save model.joblib + model_card.json.
Nothing in the test split is used here; run ai_engine.evaluation.evaluate afterwards.
"""
from __future__ import annotations

import argparse
import json
import platform
import time
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd
import sklearn
from sklearn.model_selection import GroupKFold

from .. import PIPELINE_VERSION
from ..config import (CONTEXT_STEPS, DEFAULT_MODEL_NAME, FEATURES, GRID_MIN, MAX_GAP_MIN, SAVED_MODELS,
                      WINDOW_STEPS)
from ..models.anomaly import (FORMAT, FORMAT_VERSION, fit_estimator, fit_reference, raw_scores, resolve_reference,
                              save_artifact, scale, sha256_file)
from ..pipeline import chronological_mask, load_table, parse_mapping, prepare, split_individuals

N_ESTIMATORS, MAX_SAMPLES = 300, 256
PCT_UNUSUAL, PCT_ANOMALOUS = 95.0, 99.0


def fit_scores(train_w: pd.DataFrame, score_w: pd.DataFrame, seed: int) -> np.ndarray:
    """Fit reference + forest on train_w, return raw scores for score_w (reference resolved as at inference)."""
    ref = fit_reference(train_w)
    used, _ = resolve_reference(train_w, ref)
    est = fit_estimator(scale(train_w, used), seed, N_ESTIMATORS, MAX_SAMPLES)
    used_s, _ = resolve_reference(score_w, ref)
    return raw_scores(est, scale(score_w, used_s))


def fold_groups(train_w: pd.DataFrame, n_splits: int = 5) -> np.ndarray:
    groups = train_w["animal_id"].astype(str).to_numpy()
    if len(set(groups)) < 2:                                   # one animal: contiguous time blocks as groups
        groups = pd.qcut(train_w["t"], q=n_splits, labels=False).astype(str).to_numpy()
    return groups


def out_of_fold(train_w: pd.DataFrame, seed: int, n_splits: int = 5, fit_fn=fit_scores) -> np.ndarray:
    """fit_fn(train_part, score_part, seed) -> raw scores of score_part (fit_scores, or adapt.adapted_scores)."""
    groups = fold_groups(train_w, n_splits)
    k = min(n_splits, len(set(groups)))
    oof = np.full(len(train_w), np.nan)
    for tr, va in GroupKFold(n_splits=k).split(train_w, groups=groups):
        oof[va] = fit_fn(train_w.iloc[tr], train_w.iloc[va], seed)
    return oof


def train(args) -> dict:
    t_start = time.time()
    raw, path = load_table(args.data)
    mapping = parse_mapping(args.map)
    prep = prepare(raw, mapping or None, default_species=args.default_species, crs=args.crs, assume_tz=args.tz,
                   single_track=args.single_track, max_gap_min=args.max_gap_min)
    w = prep.windows
    if w.empty or not w["scorable"].any():
        raise SystemExit("no scorable windows: tracks too short or fixes further apart than --max-gap-min")
    w = w[w["scorable"]].reset_index(drop=True)
    train_ids, test_ids, strategy = split_individuals(w["animal_id"].unique(), args.seed, args.test_individuals)
    if strategy == "individual":
        train_w = w[w["animal_id"].astype(str).isin(train_ids)].reset_index(drop=True)
        n_test = int(w["animal_id"].astype(str).isin(test_ids).sum())
    else:
        test_mask = chronological_mask(w)
        train_w = w[~test_mask].reset_index(drop=True)
        n_test = int(test_mask.sum())
    print(f"data: {prep.summary['clean_rows']:,} clean fixes, {prep.summary['individuals']} animals, "
          f"{len(w):,} scorable windows | split={strategy}: train {len(train_w):,} windows "
          f"({len(train_ids)} animals), test {n_test:,} windows (held out, not used here)")

    t0 = time.time()
    oof = out_of_fold(train_w, args.seed)
    oof = oof[np.isfinite(oof)]
    quantiles = np.quantile(oof, np.linspace(0, 1, 1001))
    thresholds = {"unusual": float(np.percentile(oof, PCT_UNUSUAL)), "anomalous": float(np.percentile(oof, PCT_ANOMALOUS))}
    print(f"out-of-fold scores: {len(oof):,} | thresholds p{PCT_UNUSUAL:g}={thresholds['unusual']:.4f} "
          f"p{PCT_ANOMALOUS:g}={thresholds['anomalous']:.4f} ({time.time() - t0:.1f}s)")

    t0 = time.time()
    reference = fit_reference(train_w)
    used, _ = resolve_reference(train_w, reference)
    est = fit_estimator(scale(train_w, used), args.seed, N_ESTIMATORS, MAX_SAMPLES)
    fit_s = time.time() - t0
    version = args.version
    art = {"format": FORMAT, "format_version": FORMAT_VERSION, "model_name": args.name, "model_version": version,
           "pipeline_version": PIPELINE_VERSION, "algorithm": "IsolationForest", "features": FEATURES,
           "reference": reference, "estimator": est, "score_quantiles": quantiles, "thresholds": thresholds,
           "threshold_percentiles": {"unusual": PCT_UNUSUAL, "anomalous": PCT_ANOMALOUS}}
    card = {
        "model_name": args.name, "model_version": version, "pipeline_version": PIPELINE_VERSION,
        "created_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "algorithm": {"name": "IsolationForest", "library": f"scikit-learn {sklearn.__version__}",
                      "params": {"n_estimators": N_ESTIMATORS, "max_samples": MAX_SAMPLES, "random_state": args.seed}},
        "task": "unsupervised anomaly detection on animal movement windows (no anomaly or fire labels used)",
        "output": "anomaly_score = -IsolationForest.score_samples (higher = more unusual); NOT a probability. "
                  "score_percentile = rank among out-of-fold training scores. classification: normal < "
                  f"p{PCT_UNUSUAL:g} <= unusual < p{PCT_ANOMALOUS:g} <= anomalous.",
        "features": FEATURES,
        "feature_window": {"grid_minutes": GRID_MIN, "window_steps": WINDOW_STEPS, "context_steps": CONTEXT_STEPS,
                           "max_gap_minutes": args.max_gap_min},
        "training_data": {"source": args.data, "file": path.name if path else None,
                          "sha256": sha256_file(path) if path else None, "column_mapping": prep.schema.mapping,
                          "prepare_options": {"default_species": args.default_species, "crs": args.crs,
                                              "assume_tz": args.tz, "single_track": args.single_track},
                          "mapping_warnings": prep.schema.warnings, "cleaning": prep.summary,
                          "species": sorted(map(str, train_w["species"].unique()))},
        "split": {"strategy": strategy, "seed": args.seed, "train_individuals": train_ids,
                  "test_individuals": test_ids if strategy == "individual" else "last 30% of each track",
                  "train_windows": int(len(train_w)), "test_windows": n_test},
        "thresholds": thresholds, "out_of_fold_windows": int(len(oof)),
        "species_reference": {k: v["n_windows"] for k, v in reference.items()},
        "timing_seconds": {"total": round(time.time() - t_start, 1), "final_fit": round(fit_s, 2)},
        "environment": {"python": platform.python_version(), "numpy": np.__version__, "pandas": pd.__version__,
                        "scikit-learn": sklearn.__version__},
        "evaluation": "see ai_engine/reports/evaluation_<version>.json (run ai_engine.evaluation.evaluate)",
        "limitations": [
            "Learns what movement looked like in the training animals; flags departures from it. It cannot say why "
            "an animal moved unusually (fire, predators, people, weather, water, mating) and never indicates a fire.",
            "No ground-truth anomaly labels exist; thresholds are percentiles, so ~5% / ~1% of normal-looking "
            "windows are flagged by design.",
            "Trained on the species/region listed under training_data; other species are scaled on their own data "
            "(self reference) or on the training statistics (global reference, low trust).",
        ],
    }
    out = save_artifact(art, card, (args.output_dir or SAVED_MODELS) / args.name / version)
    print(f"saved {out} ({(out / 'model.joblib').stat().st_size:,} B) in {time.time() - t_start:.1f}s")
    return card


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data", required=True, help="'kruger' or a path to a CSV/TSV/Parquet/JSON tracking file")
    ap.add_argument("--version", required=True, help="new model version; existing versions are never overwritten")
    ap.add_argument("--name", default=DEFAULT_MODEL_NAME)
    ap.add_argument("--map", nargs="*", metavar="FIELD=COLUMN",
                    help="explicit column mapping: animal_id, timestamp, lat, lon, species, observation_id")
    ap.add_argument("--default-species", help="species to use when the file has no species column")
    ap.add_argument("--crs", help="CRS of projected coordinates, e.g. EPSG:32643 (map lon=easting, lat=northing)")
    ap.add_argument("--tz", default="UTC", help="time zone of naive timestamps (default UTC)")
    ap.add_argument("--single-track", action="store_true", help="file has no animal id: treat it as one animal")
    ap.add_argument("--max-gap-min", type=float, default=MAX_GAP_MIN)
    ap.add_argument("--test-individuals", type=int, help="animals to hold out (default 25%%)")
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--output-dir", type=Path, help="root for saved models (default ai_engine/saved_models)")
    card = train(ap.parse_args())
    print(json.dumps({k: card[k] for k in ("model_version", "thresholds", "split")}, indent=2))


if __name__ == "__main__":
    main()
