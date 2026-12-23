"""Train the multi-dataset wildlife movement anomaly model (artefact format v2).

    .venv\\Scripts\\python.exe -m ai_engine.datasets.fetch                    # download + verify every dataset
    .venv\\Scripts\\python.exe -m ai_engine.training.train_multi --version 2.1.0
    .venv\\Scripts\\python.exe -m ai_engine.training.train_multi --version 2.0.0-repro --recipe quantile_pooled

What changes compared with train.py (one dataset):
  * Data: every population in datasets.sources.TRAINING_POPULATIONS (one species in one public GPS dataset).
  * Self-relative features: each population is scaled on its OWN distribution, so the forest learns what normal
    movement looks like relative to a population's own normal. Inference does the same ("self_first" reference
    policy) and falls back to pooled species / taxonomic-family / global statistics for inputs too small to
    describe themselves.
  * Balance: at most --cap training windows per population, drawn evenly over its animals.
  * Held-out animals: in every population whole animals (25%) are held out for evaluation; populations with fewer
    than 5 animals hold out the last 30% of each track. Nothing held out is used here.

Recipes (chosen by leave-one-population-out experiments, see ai_engine/README.md):
  robust_ensemble (default, 2.1.0): robust (x - median) / IQR features, which keep how far an extreme value lies
    from the bulk; one forest per population (--trees each), merged so every population counts equally;
    classes are percentiles of the reference population's own scores ("reference" calibration). On unseen
    populations this ranked injected events best (median synthetic ROC-AUC 0.904 vs 0.863 for quantile_pooled)
    and gives about 5% alerts on any input large enough to be its own reference.
  quantile_pooled (2.0.0): rank-normalised features, one pooled forest, fixed out-of-fold thresholds.
  robust_pooled: robust features, one pooled forest, fixed thresholds (comparison only: alert rates on unseen
    populations ranged 0.1%-13.5%).
Fixed thresholds (all recipes; used by "global" calibration and as a fallback): out-of-fold scores with whole
POPULATIONS held out, so the 95th/99th-percentile cut-offs describe data the forest has not seen.
"""
from __future__ import annotations

import argparse
import hashlib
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
from ..config import CONTEXT_STEPS, DEFAULT_MODEL_NAME, FEATURES, GRID_MIN, MAX_GAP_MIN, SAVED_MODELS, WINDOW_STEPS
from ..models.anomaly import (FORMAT, FORMAT_VERSION_MULTI, GLOBAL, GROUP_PREFIX, _stats, fit_estimator,
                              fit_reference, merge_forests, raw_scores, save_artifact, scale)
from ..preprocessing.taxonomy import canonical, group
from .multi import Population, balanced_sample, load_populations

MAX_SAMPLES = 256
PCT_UNUSUAL, PCT_ANOMALOUS = 95.0, 99.0
POP_CAP = 40_000
OOF_SPLITS = 5
QUANTILE_POINTS = 1001
REF_SCORE_CAP = 30_000             # training windows scored per reference entry for its score quantiles
RECIPES = {
    "robust_ensemble": {"normalisation": "robust", "model": "ensemble", "calibration": "reference", "trees": 60},
    "quantile_pooled": {"normalisation": "quantile", "model": "pooled", "calibration": "global", "trees": 300},
    "robust_pooled": {"normalisation": "robust", "model": "pooled", "calibration": "global", "trees": 300},
}
DEFAULT_RECIPE = "robust_ensemble"


def recipe_of(art: dict) -> str:
    """Recipe of a saved v2 artefact (2.0.0 predates the field: quantile normalisation, one pooled forest)."""
    if art.get("recipe"):
        return art["recipe"]
    return "quantile_pooled" if art.get("normalisation") == "quantile" else "robust_pooled"


def self_scaled(w: pd.DataFrame, normalisation: str) -> np.ndarray:
    """Model matrix with the population scaled on its own statistics (what inference does for a large input)."""
    st = _stats(w.assign(scorable=True), QUANTILE_POINTS if normalisation == "quantile" else 0)
    return scale(w, {sp: st for sp in w["species"].astype(str).unique()}, normalisation)


def training_matrices(pops: list[Population], cap: int, seed: int,
                      normalisation: str) -> list[tuple[str, pd.DataFrame, np.ndarray]]:
    out = []
    for i, p in enumerate(pops):
        tw = balanced_sample(p.train_windows(), cap, seed + i)
        out.append((p.key, tw, self_scaled(tw, normalisation)))
    return out


def oof_population_scores(mats, seed: int, n_estimators: int, max_samples: int, n_splits: int = OOF_SPLITS):
    """Raw scores for every training row from a forest that never saw that row's population."""
    groups = np.concatenate([np.full(len(Z), i) for i, (_, _, Z) in enumerate(mats)])
    Z_all = np.vstack([Z for _, _, Z in mats])
    oof = np.full(len(Z_all), np.nan)
    k = min(n_splits, len(mats))
    for tr, va in GroupKFold(n_splits=k).split(Z_all, groups=groups):
        est = fit_estimator(Z_all[tr], seed, n_estimators, max_samples)
        oof[va] = raw_scores(est, Z_all[va])
    return oof, groups


def fit_members(mats, seed: int, n_estimators: int, max_samples: int) -> list:
    """One forest per population, each on that population's self-scaled training windows."""
    return [fit_estimator(Z, seed + i, n_estimators, max_samples) for i, (_, _, Z) in enumerate(mats)]


def oof_member_scores(members: list, mats) -> tuple[np.ndarray, np.ndarray]:
    """Raw score of every training row from the merged forests of the OTHER populations only."""
    parts = [raw_scores(merge_forests([m for k, m in enumerate(members) if k != q]), Z)
             for q, (_, _, Z) in enumerate(mats)]
    groups = np.concatenate([np.full(len(Z), i) for i, (_, _, Z) in enumerate(mats)])
    return np.concatenate(parts), groups


def reference_score_quantiles(est, reference: dict, pooled: pd.DataFrame, normalisation: str, seed: int) -> dict:
    """For every reference entry (species, family, global): quantiles of the model's scores on the training
    windows it describes, scaled with that entry's statistics. Calibrates inputs too small to be their own
    reference, so they are classified against the population their features were compared with."""
    sp = pooled["species"].astype(str)
    canon, fam = sp.map(canonical).to_numpy(), sp.map(group).to_numpy()
    rng = np.random.default_rng(seed)
    out = {}
    for key, st in reference.items():
        if key == GLOBAL:
            idx = np.arange(len(pooled))
        elif key.startswith(GROUP_PREFIX):
            idx = np.flatnonzero(fam == key[len(GROUP_PREFIX):])
        else:
            idx = np.flatnonzero(canon == key)
        if len(idx) > REF_SCORE_CAP:
            idx = np.sort(rng.choice(idx, REF_SCORE_CAP, replace=False))
        w = pooled.iloc[idx]
        s = raw_scores(est, scale(w, {x: st for x in w["species"].astype(str).unique()}, normalisation))
        out[key] = np.quantile(s[np.isfinite(s)], np.linspace(0, 1, 1001)).astype(np.float32)
    return out


def fit_bundle(pops: list[Population], *, seed: int = 42, cap: int = POP_CAP, n_estimators: int | None = None,
               max_samples: int = MAX_SAMPLES, verbose: bool = True, recipe: str = DEFAULT_RECIPE) -> dict:
    """Everything a v2 artefact needs, fitted on the TRAINING animals of `pops`. n_estimators: trees of the pooled
    forest, or trees per population for the ensemble (default: the recipe's)."""
    t0 = time.time()
    r = RECIPES[recipe]
    norm, trees = r["normalisation"], n_estimators or r["trees"]
    mats = training_matrices(pops, cap, seed, norm)
    if r["model"] == "ensemble":
        members = fit_members(mats, seed, trees, max_samples)
        oof, groups = oof_member_scores(members, mats)
        est = merge_forests(members)
    else:
        oof, groups = oof_population_scores(mats, seed, trees, max_samples)
        est = None
    ok = np.isfinite(oof)
    thresholds = {"unusual": float(np.percentile(oof[ok], PCT_UNUSUAL)),
                  "anomalous": float(np.percentile(oof[ok], PCT_ANOMALOUS))}
    per_pop_rate = {mats[g][0]: round(float((oof[(groups == g) & ok] >= thresholds["unusual"]).mean()), 4)
                    for g in range(len(mats))}
    if verbose:
        print(f"[{recipe}] out-of-fold (population held out): {ok.sum():,} windows | p95={thresholds['unusual']:.4f} "
              f"p99={thresholds['anomalous']:.4f} ({time.time() - t0:.1f}s)")
    if est is None:
        est = fit_estimator(np.vstack([Z for _, _, Z in mats]), seed, trees, max_samples)
    pooled = pd.concat([w for _, w, _ in mats], ignore_index=True).assign(scorable=True)
    reference = fit_reference(pooled, canonical_keys=True, groups=True,
                              quantile_points=QUANTILE_POINTS if norm == "quantile" else 0)
    ref_scores = (reference_score_quantiles(est, reference, pooled, norm, seed)
                  if r["calibration"] == "reference" else None)
    return {"estimator": est, "thresholds": thresholds, "score_quantiles": np.quantile(oof[ok], np.linspace(0, 1, 1001)),
            "reference": reference, "reference_scores": ref_scores, "recipe": recipe, "normalisation": norm,
            "calibration": r["calibration"], "model": r["model"], "trees": trees,
            "members": [k for k, _, _ in mats] if r["model"] == "ensemble" else None,
            "oof_unusual_rate_by_population": per_pop_rate,
            "train_windows_used": {k: int(len(w)) for k, w, _ in mats}, "oof_windows": int(ok.sum()),
            "fit_seconds": round(time.time() - t0, 1)}


def artifact_core(b: dict, policy: str = "self_first") -> dict:
    """Artefact fields that depend only on a fitted bundle (shared by train, the generalization study and tests)."""
    core = {"format": FORMAT, "format_version": FORMAT_VERSION_MULTI, "pipeline_version": PIPELINE_VERSION,
            "algorithm": "IsolationForest", "features": FEATURES, "reference": b["reference"],
            "reference_policy": policy, "normalisation": b["normalisation"],
            "quantile_points": QUANTILE_POINTS if b["normalisation"] == "quantile" else 0,
            "estimator": b["estimator"], "score_quantiles": b["score_quantiles"], "thresholds": b["thresholds"],
            "threshold_percentiles": {"unusual": PCT_UNUSUAL, "anomalous": PCT_ANOMALOUS},
            "recipe": b["recipe"], "calibration": b["calibration"]}
    if b.get("reference_scores") is not None:
        core["reference_scores"] = b["reference_scores"]
    if b.get("members"):
        core["members"], core["trees_per_member"] = b["members"], b["trees"]
    return core


def combined_sha(pops: list[Population]) -> str:
    h = hashlib.sha256()
    for d in sorted({p.meta["sha256"] for p in pops}):
        h.update(d.encode())
    return h.hexdigest()


def train(args) -> dict:
    t_start = time.time()
    print("loading populations (cached after the first run):")
    pops = load_populations(args.populations, seed=args.seed)
    if len(pops) < 2:
        raise SystemExit("need at least two populations; run ai_engine.datasets.fetch first")
    b = fit_bundle(pops, seed=args.seed, cap=args.cap, n_estimators=args.trees, max_samples=args.max_samples,
                   recipe=args.recipe)
    version = args.version
    art = {**artifact_core(b), "model_name": args.name, "model_version": version, "populations": [p.key for p in pops]}
    ensemble = b["model"] == "ensemble"
    species = sorted({p.species for p in pops})
    datasets = [{"population": p.key, "source": p.source, "title": p.meta["title"], "doi": p.meta.get("doi"),
                 "licence": p.meta["licence"], "citation": p.meta.get("citation"), "file": p.file,
                 "sha256": p.meta["sha256"], "species": p.species, "group": p.meta["group"],
                 "animals": p.meta["animals"], "clean_fixes": p.meta["clean_fixes"], "windows": p.meta["windows"],
                 "median_fix_interval_min": p.meta["median_fix_interval_min"],
                 "period_utc": [p.meta["start_utc"], p.meta["end_utc"]], "lat_range": p.meta["lat_range"],
                 "lon_range": p.meta["lon_range"], "split": p.strategy,
                 "train_individuals": len(p.train_ids) if p.strategy == "individual" else "first 70% of each track",
                 "test_individuals": len(p.test_ids) if p.strategy == "individual" else "last 30% of each track",
                 "train_windows_used": b["train_windows_used"][p.key],
                 "oof_unusual_rate": b["oof_unusual_rate_by_population"][p.key]} for p in pops]
    kruger = next((p for p in pops if p.source == "kruger_elephants"), None)
    card = {
        "model_name": args.name, "model_version": version, "pipeline_version": PIPELINE_VERSION,
        "created_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "algorithm": {"name": "IsolationForest", "library": f"scikit-learn {sklearn.__version__}",
                      "params": {"n_estimators": b["trees"], "max_samples": args.max_samples,
                                 "random_state": args.seed},
                      **({"structure": f"one forest of {b['trees']} trees per training population ({len(pops)}), "
                                       "merged into one IsolationForest: the score averages tree depths over all "
                                       f"{b['trees'] * len(pops)} trees, so every population counts equally",
                          "members": b["members"]} if ensemble else {})},
        "recipe": args.recipe,
        "task": "unsupervised anomaly detection on animal movement windows (no anomaly or fire labels used)",
        "output": ("anomaly_score = -IsolationForest.score_samples (higher = more unusual); NOT a probability. "
                   + ("score_percentile = rank among the scores of the reference population: the species' own windows "
                      "in the input when it has at least 500 (self reference), otherwise the training windows of the "
                      "trained species, family or all training data. "
                      if b["calibration"] == "reference" else
                      "score_percentile = rank among out-of-fold scores of training populations the forest had not "
                      "seen. ")
                   + f"classification: normal < p{PCT_UNUSUAL:g} <= unusual < p{PCT_ANOMALOUS:g} <= anomalous."),
        "features": FEATURES,
        "feature_window": {"grid_minutes": GRID_MIN, "window_steps": WINDOW_STEPS, "context_steps": CONTEXT_STEPS,
                           "max_gap_minutes": MAX_GAP_MIN},
        "reference_policy": "self_first: a species with at least 500 scorable windows in the input is scaled on its "
                            "own data; smaller inputs use the trained species, then its taxonomic family, then all "
                            "training data",
        "normalisation": (f"quantile ({QUANTILE_POINTS} points): each feature becomes its percentile in the reference "
                          "population, expressed as a standard normal score, extended linearly beyond the observed range"
                          if b["normalisation"] == "quantile" else
                          "robust: (feature - median) / IQR of the reference population, so extreme values keep their "
                          "distance from the bulk"),
        "calibration": ("reference: classes are percentiles of the reference population's own scores, so any input "
                        "with at least 500 scorable windows per species has about 5% unusual and 1% anomalous windows "
                        "by design. The fixed thresholds below come from out-of-fold scores (whole populations held "
                        "out) and are a fallback only"
                        if b["calibration"] == "reference" else
                        "global: fixed thresholds from out-of-fold scores with whole populations held out"),
        "training_data": {"source": f"multi-dataset: {len(pops)} populations from {len({p.source for p in pops})} "
                                    "public GPS datasets", "file": None, "sha256": combined_sha(pops),
                          "column_mapping": kruger.meta["column_mapping"] if kruger else pops[0].meta["column_mapping"],
                          "species": species, "groups": sorted({p.meta["group"] for p in pops if p.meta["group"]}),
                          "animals": int(sum(p.meta["animals"] for p in pops)),
                          "clean_fixes": int(sum(p.meta["clean_fixes"] for p in pops)),
                          "windows": int(sum(p.meta["windows"] for p in pops)), "datasets": datasets},
        "split": {"strategy": "individual_per_population", "seed": args.seed,
                  "train_individuals": sorted(i for p in pops if p.strategy == "individual" for i in p.train_ids),
                  "test_individuals": sorted(i for p in pops if p.strategy == "individual" for i in p.test_ids),
                  "chronological_populations": [p.key for p in pops if p.strategy != "individual"],
                  "train_windows": int(sum(b["train_windows_used"].values())), "cap_per_population": args.cap},
        "thresholds": b["thresholds"], "out_of_fold_windows": b["oof_windows"],
        "out_of_fold": "GroupKFold over populations: every score comes from a forest that never saw that population",
        "species_reference": {k: v["n_windows"] for k, v in b["reference"].items()},
        "timing_seconds": {"total": round(time.time() - t_start, 1), "fit": b["fit_seconds"]},
        "environment": {"python": platform.python_version(), "numpy": np.__version__, "pandas": pd.__version__,
                        "scikit-learn": sklearn.__version__},
        "evaluation": f"see ai_engine/reports/evaluation_{version}.json and generalization_{version}.json",
        "limitations": [
            "Learns what movement looked like in the training animals; flags departures from it. It cannot say why "
            "an animal moved unusually (fire, predators, people, weather, water, mating) and never indicates a fire.",
            "No ground-truth anomaly labels exist; thresholds are percentiles, so roughly 5% / 1% of normal-looking "
            "windows are flagged by design.",
            *(["Classes are relative to the population in the input: if most of a file shows unusual movement, only "
               "its most unusual 5% is flagged. Score recent fixes together with at least ~10 days of history so that "
               "events are a small part of the file."] if b["calibration"] == "reference" else []),
            "Features are computed on a 30-minute grid and assume fixes at most 2 h apart; data recorded every 2 h or "
            "more is scored with low trust.",
            "No Nilgiris tracking data was available: Asian elephants, gaur, sambar, chital, tigers and leopards are "
            "represented by related species from Africa and the Americas, and by their own data when it is supplied.",
        ],
    }
    out = save_artifact(art, card, (args.output_dir or SAVED_MODELS) / args.name / version)
    print(f"saved {out} ({(out / 'model.joblib').stat().st_size:,} B) in {time.time() - t_start:.1f}s")
    return card


def build_parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--version", required=True, help="new model version; existing versions are never overwritten")
    ap.add_argument("--name", default=DEFAULT_MODEL_NAME)
    ap.add_argument("--populations", nargs="*", help="train on these population keys only (default: all)")
    ap.add_argument("--recipe", choices=sorted(RECIPES), default=DEFAULT_RECIPE,
                    help="training recipe (2.0.0 was quantile_pooled)")
    ap.add_argument("--cap", type=int, default=POP_CAP, help="max training windows per population")
    ap.add_argument("--trees", type=int, default=None,
                    help="trees of the pooled forest, or per population for the ensemble (default: the recipe's)")
    ap.add_argument("--max-samples", type=int, default=MAX_SAMPLES)
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--output-dir", type=Path, help="root for saved models (default ai_engine/saved_models)")
    return ap


def main() -> None:
    card = train(build_parser().parse_args())
    print(json.dumps({k: card[k] for k in ("model_version", "thresholds")}, indent=2))
    print(f"populations: {len(card['training_data']['datasets'])} | species: {card['training_data']['species']}")


if __name__ == "__main__":
    main()
