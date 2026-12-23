"""Check whether a tracking file (e.g. the organisers' dataset) can be used, before scoring or retraining.

    .venv\\Scripts\\python.exe -m ai_engine.preprocessing.inspect --data path\\to\\file.csv
    .venv\\Scripts\\python.exe -m ai_engine.preprocessing.inspect --data file.csv --map animal_id="Collar" lat=Y lon=X --crs EPSG:32643

Prints the detected column mapping, data-quality counts, fix intervals, how much can be scored and what to do next.
"""
from __future__ import annotations

import argparse
import json

import numpy as np

from ..pipeline import load_table, parse_mapping, prepare
from .clean import epoch_s
from .schema import SchemaError


def inspect_table(raw, mapping=None, **kw) -> dict:
    out = {"rows": int(len(raw)), "columns": list(map(str, raw.columns))}
    try:
        prep = prepare(raw, mapping, **kw)
    except SchemaError as exc:
        out["usable"] = False
        out["problem"] = str(exc)
        return out
    c = prep.clean
    intervals = []
    for _, d in c.groupby("animal_id"):
        t = epoch_s(d["timestamp"])
        if len(t) > 1:
            intervals.append(np.diff(t) / 60)
    iv = np.concatenate(intervals) if intervals else np.array([])
    out |= {"usable": prep.summary["scorable_windows"] > 0, "column_mapping": prep.schema.mapping,
            "mapping_warnings": prep.schema.warnings, "data_quality": prep.summary["status_counts"],
            "individuals": prep.summary["individuals"], "species": prep.summary["species"],
            "time_span_utc": [str(c["timestamp"].min()), str(c["timestamp"].max())] if len(c) else None,
            "fix_interval_minutes": ({"median": round(float(np.median(iv)), 1),
                                      "p95": round(float(np.percentile(iv, 95)), 1)} if len(iv) else None),
            "grid_windows": prep.summary["grid_windows"], "scorable_windows": prep.summary["scorable_windows"]}
    try:
        from ..inference.predict import load_model
        art, card = load_model()
        known = set(art["reference"]) - {"__global__"}
        out["species_in_released_model"] = {s: s in known for s in prep.summary["species"]}
        out["released_model"] = f"{card['model_name']} {card['model_version']} (trained on {sorted(known)})"
    except Exception as exc:                      # inspection still works without a model
        out["released_model"] = f"not loaded: {exc}"
    nxt = []
    if not out["usable"]:
        nxt.append("No scorable windows: fixes must be <= 2 h apart with >= 6 h of history per animal "
                   "(try --max-gap-min in training if the file is coarser).")
    elif not all(out.get("species_in_released_model", {}).values()):
        nxt.append("Species not in the released model: score anyway (self/global reference, flagged) or retrain: "
                   "python -m ai_engine.training.train --data <file> --version <new> (same --map options).")
    else:
        nxt.append("Ready: python -m ai_engine.inference.predict --data <file> --out results.json")
    out["next_steps"] = nxt
    return out


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data", required=True)
    ap.add_argument("--map", nargs="*", metavar="FIELD=COLUMN")
    ap.add_argument("--default-species")
    ap.add_argument("--crs")
    ap.add_argument("--tz", default="UTC")
    ap.add_argument("--single-track", action="store_true")
    a = ap.parse_args()
    raw, _ = load_table(a.data)
    print(json.dumps(inspect_table(raw, parse_mapping(a.map) or None, default_species=a.default_species, crs=a.crs,
                                   assume_tz=a.tz, single_track=a.single_track), indent=2, default=str))


if __name__ == "__main__":
    main()
