"""Pack the wildlife ML model with everything needed to run it into exports/pyrasense_ml_model.zip.

    .venv\\Scripts\\python.exe scripts\\package_model.py

Read-only on ai_engine/. The zip holds the whole ai_engine/ package (code, saved models with their model cards,
evaluation reports, docs, tests, requirements) plus a top-level README.txt. A model file alone is not usable:
the code turns raw GPS rows into the features the model scores. Excluded: __pycache__, .pytest_cache, *.pyc.
Training data is not included (public downloads, see ai_engine/DATASETS.md); scoring works without it.
Before writing, every saved model's SHA-256 is checked against its model card; after writing, every zip member
is checked byte-for-byte against its source. Git ignores exports/*.zip.
"""
from __future__ import annotations

import hashlib
import json
import zipfile
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PKG = ROOT / "ai_engine"
DEST = ROOT / "exports" / "pyrasense_ml_model.zip"
SKIP_DIRS = {"__pycache__", ".pytest_cache"}


def sha256(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


def collect() -> list[Path]:
    files = [p for p in sorted(PKG.rglob("*")) if p.is_file() and not SKIP_DIRS & set(p.relative_to(PKG).parts)
             and p.suffix != ".pyc"]
    if not files:
        raise SystemExit(f"nothing to pack under {PKG}")
    return files


def check_models() -> list[dict]:
    models = []
    for card_path in sorted((PKG / "saved_models").glob("*/*/model_card.json")):
        card = json.loads(card_path.read_text(encoding="utf-8"))
        art = card_path.parent / card["artifact_file"]
        digest = sha256(art.read_bytes())
        if digest != card["artifact_sha256"]:
            raise SystemExit(f"refusing to pack: {art.relative_to(ROOT)} does not match its model card")
        models.append({"name": card_path.parent.parent.name, "version": card_path.parent.name, "bytes": art.stat().st_size,
                       "sha256": digest, "algorithm": card.get("algorithm", {}).get("name", "")})
    if not models:
        raise SystemExit("no saved model found under ai_engine/saved_models")
    return models


def check_private(files: list[Path]) -> None:
    from privacy_check import scan_files     # scripts/privacy_check.py (this script's folder is on sys.path)
    hits = scan_files(files, ROOT)
    if hits:
        raise SystemExit("refusing to pack, local paths or personal data found:\n  " + "\n  ".join(hits))


def readme(models: list[dict], n_files: int) -> str:
    from importlib import import_module
    version = import_module("ai_engine").PIPELINE_VERSION
    lines = [
        "PyraSense wildlife movement anomaly model",
        "=" * 41,
        f"Packed {datetime.now(timezone.utc):%Y-%m-%d %H:%M} UTC by scripts/package_model.py. Pipeline {version}, "
        f"{n_files} files.",
        "",
        "Models in this zip (SHA-256 is checked again every time a model is loaded):",
        *[f"  {m['name']} {m['version']}  {m['algorithm']}  {m['bytes']:,} bytes  sha256 {m['sha256']}" for m in models],
        "",
        "What it is: an unsupervised Isolation Forest trained on real GPS tracks of African elephants (Kruger,",
        "2007-2009, CC0; see each model card for which animals were used for training and which were held out).",
        "It scores how unusual an animal's movement is. Scores are not probabilities, and an anomaly is never",
        "evidence of fire on its own. Full model card, evaluation, limitations and API notes: ai_engine/README.md.",
        "Dataset research: ai_engine/DATASETS.md. Metrics: ai_engine/reports/.",
        "",
        "Run it anywhere (Windows, Python 3.12). Extract this zip, open PowerShell in the extracted folder",
        "(the one that contains ai_engine\\), then:",
        "",
        "  py -3.12 -m venv .venv",
        "  .venv\\Scripts\\python.exe -m pip install -r ai_engine\\requirements.txt",
        "  .venv\\Scripts\\python.exe -m pytest ai_engine\\tests -q",
        "  .venv\\Scripts\\python.exe -m ai_engine.preprocessing.inspect --data your_tracks.csv",
        "  .venv\\Scripts\\python.exe -m ai_engine.inference.predict --data your_tracks.csv --out results.json",
        "",
        "Input: any CSV/TSV/Parquet/JSON with an animal id, timestamp, latitude and longitude. Column names are",
        "detected automatically; override with --map field=column, naive times with --tz, projected coordinates",
        "with --crs EPSG:xxxxx.",
        "",
        "Adapt the model to your own tracking file in one command: put the file in adapt_inbox\\ (created on the",
        "first run) or pass its path. It checks the file, compares base/adapted/scratch on held-out animals, saves",
        "the adapted model if it is better, evaluates it and prints how to serve it:",
        "",
        "  .venv\\Scripts\\python.exe -m ai_engine.adapt_my_data --tz Asia/Kolkata --species \"Asian elephant\"",
        "",
        "Simplest file layout: ai_engine\\templates\\tracking_template.csv. Adapting needs no public datasets.",
        "",
        "In the PyraSense repo this same folder is served by the backend at /api/v1/ml/wildlife/*.",
        "Retraining needs the public datasets (python -m ai_engine.datasets.fetch); they are not in this zip.",
        "",
    ]
    return "\n".join(lines)


def main() -> None:
    files = collect()
    models = check_models()
    check_private(files)
    import sys
    sys.path.insert(0, str(ROOT))
    text = readme(models, len(files) + 1)
    DEST.parent.mkdir(exist_ok=True)
    tmp = DEST.with_name(DEST.name + ".tmp")
    with zipfile.ZipFile(tmp, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        z.writestr("README.txt", text)
        for p in files:
            z.write(p, arcname=p.relative_to(ROOT).as_posix())
    with zipfile.ZipFile(tmp) as z:
        bad = z.testzip()
        for p in files:
            if sha256(z.read(p.relative_to(ROOT).as_posix())) != sha256(p.read_bytes()):
                bad = str(p)
        total = sum(i.file_size for i in z.infolist())
    if bad:
        tmp.unlink()
        raise SystemExit(f"zip member {bad} failed verification")
    tmp.replace(DEST)
    print(f"zip {DEST} ({DEST.stat().st_size:,} B compressed, {total:,} B unpacked, {len(files) + 1} files)")
    for m in models:
        print(f"  model {m['name']} {m['version']}: {m['bytes']:,} B, sha256 matches model card")
    print("  every member verified byte-for-byte; privacy check passed (user paths, emails, key-like values)")


if __name__ == "__main__":
    main()
