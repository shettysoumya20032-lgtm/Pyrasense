"""Score wildlife observations with a saved model.

    .venv\\Scripts\\python.exe -m ai_engine.inference.predict --data path\\to\\file.csv --out results.json
    .venv\\Scripts\\python.exe -m ai_engine.inference.predict --data file.csv --map animal_id="Collar" --out results.csv

Every input row gets a result: scored rows carry anomaly_score (not a probability), score_percentile,
classification, pattern and the features behind it; rows that could not be scored say why in data_quality.
The model version comes from WILDLIFE_MODEL_DIR if set, else saved_models/wildlife_iforest/1.0.0.
"""
from __future__ import annotations

import argparse
import json
import os
from functools import lru_cache
from pathlib import Path

import numpy as np
import pandas as pd

from ..config import (DEFAULT_MODEL_NAME, DEFAULT_MODEL_VERSION, MIN_SELF_REFERENCE_WINDOWS, ROOT, SAVED_MODELS,
                      TRAINED_MAX_FIX_INTERVAL_MIN)
from ..feature_engineering.trajectory import attach_to_observations
from ..models.anomaly import load_artifact, score_windows
from ..pipeline import load_table, median_fix_interval_min, parse_mapping, prepare
from ..preprocessing.taxonomy import group

INTERPRETATION = ("anomaly_score ranks how unusual the movement is relative to the training animals; it is not a "
                  "probability and never indicates a fire on its own. Unusual movement can come from predators, "
                  "people, vehicles, water, weather, mating or fire: investigate with cameras/sensors.")
FEATURE_OUT = {"speed_now": ("speed_now_m_s", 4), "speed_mean_3h": ("speed_mean_3h_m_s", 4),
               "speed_max_3h": ("speed_max_3h_m_s", 4), "straightness_3h": ("straightness_3h", 3),
               "net_disp_3h": ("net_displacement_3h_m", 1), "dist_centroid_24h": ("distance_from_24h_centroid_m", 1),
               "range_ratio_24h": ("range_ratio_24h", 3), "speed_ratio_24h": ("speed_ratio_24h", 3),
               "solar_hour": ("local_solar_hour", 2)}


def default_model_dir() -> Path:
    env = os.environ.get("WILDLIFE_MODEL_DIR")
    if not env:
        return SAVED_MODELS / DEFAULT_MODEL_NAME / DEFAULT_MODEL_VERSION
    p = Path(env)
    return p if p.is_absolute() else ROOT / p          # relative paths are relative to the repository root


@lru_cache(maxsize=4)
def _load(path: str):
    return load_artifact(Path(path))


def load_model(model_dir: Path | None = None) -> tuple[dict, dict]:
    return _load(str(Path(model_dir or default_model_dir()).resolve()))


def _num(x, nd: int):
    try:
        x = float(x)
    except (TypeError, ValueError):
        return None
    return round(x, nd) if np.isfinite(x) else None


def _iso(ts) -> str | None:
    return None if ts is None or pd.isna(ts) else pd.Timestamp(ts).strftime("%Y-%m-%dT%H:%M:%SZ")


def recommendations(art: dict, card: dict, prep, ref_kind: dict, n_scored: int, include_normal: bool) -> list[str]:
    """Plain-language notes on how far to trust this result and what would improve it."""
    recs = []
    multi = art.get("reference_policy", "trained_first") == "self_first"
    clean_n = prep.summary["clean_rows"]
    if clean_n and n_scored / clean_n < 0.5 and include_normal:
        recs.append(f"Only {n_scored:,} of {clean_n:,} clean observations could be scored: movement features need "
                    f"fixes at most {card['feature_window']['max_gap_minutes']:g} min apart and 6 h of track history.")
    interval = median_fix_interval_min(prep.clean)
    if multi and np.isfinite(interval) and interval > TRAINED_MAX_FIX_INTERVAL_MIN:
        recs.append(f"Fixes are about {interval:g} min apart; the model was trained on tracks recorded every "
                    f"{TRAINED_MAX_FIX_INTERVAL_MIN} min or less, so movement features are coarser here. Treat flags "
                    "as low trust.")
    more = (f"Supplying at least {MIN_SELF_REFERENCE_WINDOWS} scorable windows of it (about 10 animal-days of fixes "
            "at most 2 h apart) lets it be compared with its own normal movement.")
    for sp, kind in sorted(ref_kind.items()):
        if kind == "global":
            if multi:
                recs.append(f"{sp}: too little data to describe its own normal movement and no related species in the "
                            f"training data, so it was compared with all training animals pooled (low trust). {more}")
            else:
                recs.append(f"{sp}: not in the training data and fewer than {MIN_SELF_REFERENCE_WINDOWS} scorable "
                            "windows, so it was scaled with the training species' statistics (low trust). Retrain on "
                            "this data: python -m ai_engine.training.train --data <file> --version <new>.")
        elif kind == "group":
            recs.append(f"{sp}: too little data to describe its own normal movement, so it was compared with trained "
                        f"species of the same family ({group(sp)}). {more}")
        elif kind == "self" and not multi:
            recs.append(f"{sp}: not in the training data; scaled on its own data (self reference). Retraining on "
                        "this data gives a dedicated model.")
    return recs


def score_table(raw: pd.DataFrame, *, model: tuple[dict, dict] | None = None, model_dir: Path | None = None,
                mapping: dict | None = None, default_species: str | None = None, crs: str | None = None,
                assume_tz: str = "UTC", single_track: bool = False, include_normal: bool = True,
                dayfirst: bool | None = None) -> dict:
    art, card = model or load_model(model_dir)
    version = f"{card['model_name']} {card['model_version']}"
    prep = prepare(raw, mapping, default_species=default_species, crs=crs, assume_tz=assume_tz, dayfirst=dayfirst,
                   single_track=single_track, max_gap_min=card["feature_window"]["max_gap_minutes"])
    results: list[dict] = []
    ref_kind: dict = {}
    if len(prep.clean) and len(prep.windows):
        scored = score_windows(art, prep.windows, explain=True)
        ref_kind = scored.groupby("species")["reference"].first().to_dict()
        obs = attach_to_observations(prep.clean, scored)
        cols = {c: obs[c].to_numpy() for c in obs.columns}
        for i in range(len(obs)):
            cls = cols["classification"][i] if isinstance(cols["classification"][i], str) else "not_scored"
            if cls == "normal" and not include_normal:
                continue
            scored_ok = cls != "not_scored"
            results.append({
                "source_row": int(cols["source_row"][i]),
                "observation_id": str(cols["observation_id"][i]),
                "animal_id": str(cols["animal_id"][i]), "species": str(cols["species"][i]),
                "timestamp": _iso(cols["timestamp"][i]),
                "location": {"lat": _num(cols["lat"][i], 6), "lon": _num(cols["lon"][i], 6)},
                "anomaly_score": _num(cols["anomaly_score"][i], 5) if scored_ok else None,
                "score_percentile": _num(cols["score_percentile"][i], 2) if scored_ok else None,
                "classification": cls,
                "pattern": cols["pattern"][i] if scored_ok and isinstance(cols["pattern"][i], str) else None,
                "model_version": version,
                "features": ({out: _num(cols[src][i], nd) for src, (out, nd) in FEATURE_OUT.items()}
                             | {"window_end_utc": _iso(pd.Timestamp(cols["t_window"][i], unit="s", tz="UTC"))}
                             if scored_ok else None),
                "top_deviations": list(cols["top_deviations"][i]) if scored_ok else [],
                "species_reference": ref_kind.get(str(cols["species"][i])) if scored_ok else None,
                "data_quality": "ok" if scored_ok else "insufficient_history_or_gap",
            })
    frame = prep.schema.frame
    dropped = prep.status[prep.status != "ok"]
    for src, reason in dropped.items():
        r = frame.iloc[int(src)]
        results.append({"source_row": int(src), "observation_id": str(r["observation_id"]),
                        "animal_id": None if pd.isna(r["animal_id"]) else str(r["animal_id"]),
                        "species": str(r["species"]), "timestamp": _iso(r["timestamp"]),
                        "location": {"lat": _num(r["lat"], 6), "lon": _num(r["lon"], 6)},
                        "anomaly_score": None, "score_percentile": None, "classification": "not_scored",
                        "pattern": None, "model_version": version, "features": None, "top_deviations": [],
                        "species_reference": None, "data_quality": reason})
    results.sort(key=lambda r: r["source_row"])
    counts = pd.Series([r["classification"] for r in results] or ["none"]).value_counts().to_dict()
    n_scored = sum(1 for r in results if r["anomaly_score"] is not None)
    recs = recommendations(art, card, prep, ref_kind, n_scored, include_normal)
    clean_n = prep.summary["clean_rows"]
    return {
        "model": {"name": card["model_name"], "version": card["model_version"], "algorithm": "IsolationForest",
                  "trained_on": card["training_data"]["species"], "thresholds": card["thresholds"],
                  "threshold_percentiles": art["threshold_percentiles"],
                  "calibration": art.get("calibration", "global")},
        "summary": {"input_rows": prep.summary["input_rows"], "clean_rows": clean_n, "scored_rows": n_scored,
                    "classification_counts": {str(k): int(v) for k, v in counts.items()},
                    "data_quality_counts": prep.summary["status_counts"], "individuals": prep.summary["individuals"],
                    "species": prep.summary["species"], "species_reference": ref_kind,
                    "column_mapping": prep.schema.mapping, "mapping_warnings": prep.schema.warnings,
                    "include_normal": include_normal, "recommendations": recs, "interpretation": INTERPRETATION},
        "results": results,
    }


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data", required=True)
    ap.add_argument("--model", type=Path, help="model directory (default: WILDLIFE_MODEL_DIR or v1.0.0)")
    ap.add_argument("--map", nargs="*", metavar="FIELD=COLUMN")
    ap.add_argument("--default-species")
    ap.add_argument("--crs")
    ap.add_argument("--tz", default="UTC", help="time zone of timestamps that carry none, e.g. Asia/Kolkata")
    order = ap.add_mutually_exclusive_group()
    order.add_argument("--dayfirst", dest="dayfirst", action="store_const", const=True,
                       help="read dates like 03/04/2021 as 3 April (default: detected from the data)")
    order.add_argument("--monthfirst", dest="dayfirst", action="store_const", const=False,
                       help="read dates like 03/04/2021 as 4 March")
    ap.add_argument("--single-track", action="store_true")
    ap.add_argument("--only-flagged", action="store_true", help="omit normal rows from the output")
    ap.add_argument("--out", type=Path, help=".json or .csv (default: print the summary only)")
    a = ap.parse_args()
    raw, _ = load_table(a.data)
    res = score_table(raw, model_dir=a.model, mapping=parse_mapping(a.map) or None, default_species=a.default_species,
                      crs=a.crs, assume_tz=a.tz, single_track=a.single_track, include_normal=not a.only_flagged,
                      dayfirst=a.dayfirst)
    print(json.dumps(res["summary"], indent=2))
    if a.out:
        if a.out.suffix.lower() == ".csv":
            flat = pd.json_normalize(res["results"])
            flat["top_deviations"] = flat["top_deviations"].apply(json.dumps)
            flat.to_csv(a.out, index=False)
        else:
            a.out.write_text(json.dumps(res, indent=1), encoding="utf-8")
        print(f"wrote {len(res['results']):,} results to {a.out}")


if __name__ == "__main__":
    main()
