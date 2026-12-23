"""Drop-in runner: adapt the wildlife model to a new tracking file with ONE command.

    1. Put the file (CSV / TSV / Parquet / JSON with animal id, timestamp, lat, lon) in the  adapt_inbox  folder
       next to ai_engine\\ (created on first run), or pass its path.
    2. Run, from the folder that contains ai_engine\\:

         .venv\\Scripts\\python.exe -m ai_engine.adapt_my_data
         .venv\\Scripts\\python.exe -m ai_engine.adapt_my_data path\\to\\organisers.csv --tz Asia/Kolkata --species "Asian elephant"

What it does, stopping with a plain message if a step fails:
  check     can the file be used? (column mapping, data quality, scorable windows)
  compare   base vs align vs adapted vs scratch on held-out animals from the same file (adaptation_study)
  decide    adapted model if it is calibrated (2.5-7.5% unusual alerts) and not worse than the base model on the
            synthetic test; otherwise keep the base model (override with --force-adapt / --skip-compare)
  adapt     save the adapted model as a new version (training/adapt.py); never overwrites
  evaluate  held-out alert rates + synthetic sensitivity (evaluation/evaluate.py)
  report    ai_engine/reports/adapt_run_<version>.txt and the exact command to serve the model
Column names are auto-detected; see ai_engine/templates/tracking_template.csv for the simplest layout.
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
import time
from datetime import datetime
from pathlib import Path

from .config import DEFAULT_MODEL_NAME, DEFAULT_MODEL_VERSION, REPORTS, ROOT, SAVED_MODELS

INBOX = ROOT / "adapt_inbox"
DATA_SUFFIXES = {".csv", ".tsv", ".tab", ".txt", ".parquet", ".json", ".jsonl"}
INBOX_README = """Put ONE tracking file here (CSV, TSV, Parquet or JSON) and run, from the folder above:

    .venv\\Scripts\\python.exe -m ai_engine.adapt_my_data

It needs an animal id, a timestamp, latitude and longitude per row (column names are auto-detected).
The newest file in this folder is used. Files starting with README or TEMPLATE are ignored.
Template: ai_engine\\templates\\tracking_template.csv
"""
CALIBRATED = (0.025, 0.075)          # unusual+ alert rate band around the 5% design rate


def say(msg: str) -> None:
    print(f"\n=== {msg}", flush=True)


def ensure_inbox() -> None:
    INBOX.mkdir(exist_ok=True)
    readme = INBOX / "README.txt"
    if not readme.exists():
        readme.write_text(INBOX_README, encoding="utf-8")


def pick_inbox_file() -> Path:
    ensure_inbox()
    files = [p for p in INBOX.iterdir() if p.is_file() and p.suffix.lower() in DATA_SUFFIXES
             and not p.name.upper().startswith(("README", "TEMPLATE"))]
    if not files:
        raise SystemExit(f"No data file found. Put your tracking file in {INBOX} and run again, or pass its path.")
    return max(files, key=lambda p: p.stat().st_mtime)


def run_module(module: str, *args: str) -> None:
    cmd = [sys.executable, "-m", module, *args]
    if subprocess.run(cmd, cwd=ROOT).returncode != 0:
        raise SystemExit(f"step failed: python -m {module} (see the message above)")


def prep_args(a) -> list[str]:
    out = ["--tz", a.tz]
    if a.map:
        out += ["--map", *a.map]
    if a.species:
        out += ["--default-species", a.species]
    if a.crs:
        out += ["--crs", a.crs]
    if a.single_track:
        out.append("--single-track")
    return out


def decide(study: dict) -> tuple[bool, list[str]]:
    """(adapt?, reasons) from the study's largest-budget row."""
    row = study["budgets"][-1]
    res = row["results"]
    base, ad = res["base"], res["adapted"] or res["align"]
    name = "adapted" if res["adapted"] else "align (too little data for new trees)"
    lo, hi = CALIBRATED
    why = [f"held-out alert rate (unusual+, aim 5%): base {base['unusual_or_above_rate']:.1%}, "
           f"{name} {ad['unusual_or_above_rate']:.1%}"]
    if base["synthetic_pr_auc"] is not None and ad["synthetic_pr_auc"] is not None:
        why.append(f"synthetic PR-AUC: base {base['synthetic_pr_auc']:.3f}, {name} {ad['synthetic_pr_auc']:.3f}")
    if not lo <= ad["unusual_or_above_rate"] <= hi:
        why.append(f"{name} is not calibrated on held-out data (outside {lo:.1%}-{hi:.1%}): more data is needed")
        return False, why
    if (base["synthetic_pr_auc"] is not None and ad["synthetic_pr_auc"] is not None
            and ad["synthetic_pr_auc"] < base["synthetic_pr_auc"] - 0.01):
        why.append(f"{name} is worse than the base model on the synthetic test")
        return False, why
    sc = res["scratch"]
    if (sc["synthetic_pr_auc"] is not None and ad["synthetic_pr_auc"] is not None
            and sc["synthetic_pr_auc"] > ad["synthetic_pr_auc"] + 0.02 and lo <= sc["unusual_or_above_rate"] <= hi):
        why.append(f"note: a from-scratch model scored higher (PR-AUC {sc['synthetic_pr_auc']:.3f}); consider "
                   "python -m ai_engine.training.train with the same options")
    why.append(f"{name} is calibrated and at least as sensitive as the base model")
    return True, why


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("data", nargs="?", help=f"tracking file (default: newest file in {INBOX.name}\\)")
    ap.add_argument("--version", help="new model version (default org-adapt-<date>-<time>)")
    ap.add_argument("--tz", default="UTC", help="time zone of timestamps without one, e.g. Asia/Kolkata")
    ap.add_argument("--species", help="species name when the file has no species column, e.g. 'Asian elephant'")
    ap.add_argument("--map", nargs="*", metavar="FIELD=COLUMN", help="override detected columns, e.g. animal_id=Collar")
    ap.add_argument("--crs", help="CRS of projected coordinates, e.g. EPSG:32643")
    ap.add_argument("--single-track", action="store_true", help="the file has no animal id: treat it as one animal")
    ap.add_argument("--base", type=Path, default=SAVED_MODELS / DEFAULT_MODEL_NAME / DEFAULT_MODEL_VERSION)
    ap.add_argument("--skip-compare", action="store_true", help="adapt without running the comparison first")
    ap.add_argument("--force-adapt", action="store_true", help="save the adapted model even if the check says no")
    a = ap.parse_args()
    t0 = time.time()

    data = Path(a.data).resolve() if a.data else pick_inbox_file()
    if not data.is_file():
        raise SystemExit(f"file not found: {data}")
    version = a.version or f"org-adapt-{datetime.now():%Y%m%d-%H%M}"
    out_dir = SAVED_MODELS / DEFAULT_MODEL_NAME / version
    if out_dir.exists():
        raise SystemExit(f"version {version} already exists ({out_dir}); pass a new --version")
    print(f"data: {data}\nnew model version: {version}\nbase model: {a.base}")

    say("1/5 check the file")
    from .pipeline import load_table, parse_mapping
    from .preprocessing.inspect import inspect_table
    raw, _ = load_table(str(data))
    info = inspect_table(raw, parse_mapping(a.map) or None, default_species=a.species, crs=a.crs, assume_tz=a.tz,
                         single_track=a.single_track)
    if not info.get("usable"):
        print(json.dumps(info, indent=2, default=str))
        raise SystemExit("The file cannot be used yet: " + (info.get("problem") or " ".join(info.get("next_steps", []))))
    print(f"columns: {info['column_mapping']}\nanimals: {info['individuals']} | species: {info['species']} | "
          f"time span: {info['time_span_utc']} | fix interval: {info['fix_interval_minutes']} min | "
          f"scorable windows: {info['scorable_windows']:,}")
    for w in info.get("mapping_warnings") or []:
        print(f"warning: {w}")

    common = ["--data", str(data), "--base", str(a.base), *prep_args(a)]
    adapt_ok, reasons = True, ["comparison skipped (--skip-compare)"]
    if not a.skip_compare:
        say("2/5 compare base / align / adapted / scratch on held-out animals")
        run_module("ai_engine.evaluation.adaptation_study", *common, "--tag", version)
        study = json.loads((REPORTS / f"adaptation_study_{version}.json").read_text(encoding="utf-8"))
        adapt_ok, reasons = decide(study)
    say("3/5 decision")
    for r in reasons:
        print(f"- {r}")
    if not adapt_ok and not a.force_adapt:
        msg = (f"Keep serving the base model ({a.base.name}). Nothing was saved. Use --force-adapt to save the "
               "adapted model anyway.")
        print(msg)
        REPORTS.joinpath(f"adapt_run_{version}.txt").write_text(
            f"data: {data}\ndecision: keep base\n" + "\n".join(f"- {r}" for r in reasons) + f"\n{msg}\n", encoding="utf-8")
        return

    say("4/5 adapt and save")
    run_module("ai_engine.training.adapt", *common, "--version", version)
    say("5/5 evaluate the saved model")
    run_module("ai_engine.evaluation.evaluate", "--model", str(out_dir))

    rel = out_dir.relative_to(ROOT)
    serve = f'$env:WILDLIFE_MODEL_DIR = "{rel}"'
    summary = (f"data: {data}\nmodel: {rel}\ndecision: adapt" + (" (forced)" if not adapt_ok else "") + "\n"
               + "\n".join(f"- {r}" for r in reasons)
               + f"\nreports: ai_engine/reports/adaptation_study_{version}.json, evaluation_{version}.json\n"
               f"serve it: in the PowerShell that starts uvicorn run\n    {serve}\nthen restart the backend.\n")
    REPORTS.joinpath(f"adapt_run_{version}.txt").write_text(summary, encoding="utf-8")
    say(f"done in {time.time() - t0:.0f}s")
    print(summary + f"summary saved: ai_engine/reports/adapt_run_{version}.txt")


if __name__ == "__main__":
    main()
