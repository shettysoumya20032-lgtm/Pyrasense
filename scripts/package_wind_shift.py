"""Pack the Wind Shift model (adaptive multi-front replanning) into exports/pyrasense_wind_shift_model.zip.

    .venv\\Scripts\\python.exe scripts\\package_wind_shift.py

The replanner is not a file on its own: it runs inside the simulation engine, which needs the backend, the
database schema and the landscape data pack. The zip therefore holds what is needed to run, test and measure it,
under a top-level pyrasense_wind_shift/ folder:
    backend/app, backend/alembic, alembic.ini, requirements.txt   the API and engine (replanner: app/services/sim/replan.py)
    backend/tests/                  the backend tests, Wind Shift ones in test_wind_shift.py (the ML API test is left out)
    backend/pyrasense.db            a FRESH database built here (migrate, load, seed, warm-up): demo snapshot,
                                    CFG-WIND-SHIFT, no runs, no history; the API and the study run right away
    data/prepared/nilgiris_public_2021/   the public landscape data pack (with its licences in manifest.json)
    scripts/wind_shift_study.py, docs/WIND_SHIFT.md, README.txt
Not included: the ML wildlife model (its own zip: scripts/package_model.py), .venv, caches, .env files, the
dev database and its backups. Read-only on the project. Refuses to pack if any member fails
scripts/privacy_check.py or contains this machine's project path. Every member is verified byte-for-byte.
"""
from __future__ import annotations

import hashlib
import os
import sqlite3
import subprocess
import sys
import tempfile
import zipfile
from datetime import datetime, timezone
from pathlib import Path

from privacy_check import scan_bytes

ROOT = Path(__file__).resolve().parents[1]
BACKEND = ROOT / "backend"
DEST = ROOT / "exports" / "pyrasense_wind_shift_model.zip"
TOP = "pyrasense_wind_shift"
SKIP_DIRS = {"__pycache__", ".pytest_cache"}
SKIP_FILES = {"backend/tests/test_ml_api.py"}          # needs ai_engine/, which ships in the ML model zip
TREES = ["backend/app", "backend/alembic", "data/prepared/nilgiris_public_2021"]
FILES = ["backend/alembic.ini", "backend/requirements.txt", "backend/.env.example",
         "scripts/wind_shift_study.py", "docs/WIND_SHIFT.md"]
TEST_GLOB = "backend/tests/*.py"


def collect() -> dict[str, Path]:
    out: dict[str, Path] = {}
    for tree in TREES:
        for p in sorted((ROOT / tree).rglob("*")):
            if p.is_file() and not SKIP_DIRS & set(p.relative_to(ROOT).parts) and p.suffix != ".pyc":
                out[p.relative_to(ROOT).as_posix()] = p
    for rel in FILES:
        out[rel] = ROOT / rel
    for p in sorted(ROOT.glob(TEST_GLOB)):
        rel = p.relative_to(ROOT).as_posix()
        if rel not in SKIP_FILES:
            out[rel] = p
    return out


def build_db(tmp: Path) -> Path:
    """A clean database from the shipped code and data: the README's four setup steps, on a temp file."""
    db = tmp / "pyrasense.db"
    env = {**os.environ, "DATABASE_URL": f"sqlite:///{db.as_posix()}"}
    for step in (["-m", "alembic", "upgrade", "head"], ["-m", "app.services.loader"], ["-m", "app.services.seed"],
                 ["-m", "app.services.sim.warmup"]):
        r = subprocess.run([sys.executable, *step], cwd=BACKEND, env=env, capture_output=True, text=True)
        if r.returncode:
            raise SystemExit(f"building the database failed at {' '.join(step)}:\n{r.stderr[-2000:]}")
    con = sqlite3.connect(db)
    # The loader records the absolute data folder it read (provenance only; nothing reads it back). In the zip the
    # pack sits at this path relative to the package root, so record that instead of this machine's path.
    con.execute("UPDATE scenarios SET data_dir = ?", ("data/prepared/nilgiris_public_2021",))
    con.commit()
    con.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    con.execute("PRAGMA journal_mode=DELETE")              # one self-contained file, no -wal/-shm
    con.commit()
    checks = {
        "integrity": con.execute("PRAGMA integrity_check").fetchone()[0],
        "configs": sorted(r[0] for r in con.execute("SELECT id FROM sim_configs")),
        "runs": con.execute("SELECT count(*) FROM sim_runs").fetchone()[0],
        "version": con.execute("SELECT version_num FROM alembic_version").fetchone()[0],
    }
    con.execute("VACUUM")
    con.close()
    if checks["integrity"] != "ok" or "CFG-WIND-SHIFT" not in checks["configs"] or checks["runs"]:
        raise SystemExit(f"fresh database is not as expected: {checks}")
    print(f"  fresh database: migration {checks['version']}, configs {checks['configs']}, 0 runs, integrity ok")
    return db


def local_path_hits(label: str, data: bytes) -> list[str]:
    text = data.decode("latin-1").lower()
    for form in {str(ROOT).lower(), ROOT.as_posix().lower(), str(ROOT).lower().replace("\\", "\\\\")}:
        if form in text:
            return [f"{label}: this machine's project path"]
    return []


def readme(n_files: int) -> str:
    return "\n".join([
        "PyraSense: Wind Shift model (adaptive multi-front replanning)",
        "=" * 61,
        f"Packed {datetime.now(timezone.utc):%Y-%m-%d %H:%M} UTC by scripts/package_wind_shift.py: {n_files} files.",
        "",
        "What it is: the 12th-hour 'Wind Shift' mission. A running wildfire simulation takes a disruption (wind",
        "reversal and stronger wind, a unit failure, a second ignition) without restarting; the engine reassesses",
        "the fire and replans the units across several fronts; the original and adapted strategies can be compared",
        "under identical conditions. Design, API contract, results and limits: docs/WIND_SHIFT.md.",
        "",
        "Every number it produces is a SIMULATION result with uncalibrated parameters on one landscape. It",
        "compares strategies inside the simulation; it says nothing about real fires or real crews.",
        "",
        "Where the model is:",
        "  backend/app/services/sim/replan.py    the replanner (fronts, forecast cost, greedy assignment)",
        "  backend/app/services/sim/engine.py    disruptions applied to a running simulation, replan triggers",
        "  backend/app/services/sim/fire.py      re-timing the fire after a wind change, per-unit fire lines",
        "  backend/app/services/sim/params.py    every parameter (group 'replan'), all uncalibrated",
        "",
        "Quick start (Windows, PowerShell, inside this pyrasense_wind_shift folder; Python 3.12):",
        "  py -3.12 -m venv .venv",
        "  .venv\\Scripts\\python.exe -m pip install -r backend\\requirements.txt",
        "",
        "  Tests (they build their own throwaway database; Wind Shift ones are in tests/test_wind_shift.py):",
        "    cd backend; ..\\.venv\\Scripts\\python.exe -m pytest -q",
        "  The 30-seed original-vs-adaptive study (about 50 s, reads backend/pyrasense.db only):",
        "    .venv\\Scripts\\python.exe scripts\\wind_shift_study.py",
        "  The API (then open http://localhost:8000/docs; demo calls in docs/WIND_SHIFT.md section 1):",
        "    cd backend; ..\\.venv\\Scripts\\python.exe -m uvicorn app.main:app --port 8000",
        "",
        "backend/pyrasense.db is ready to use: built fresh from this code and data (migration, loader, seed,",
        "warm-up), with the demo snapshot and the CFG-WIND-SHIFT scenario, no simulation runs and no history.",
        "To rebuild it: delete it, then from backend/ run alembic upgrade head, python -m app.services.loader,",
        "python -m app.services.seed and python -m app.services.sim.warmup.",
        "",
        "Not included (on purpose):",
        "  the ML wildlife-movement model (ai_engine/; its own zip). The /api/v1/ml endpoints and the health",
        "    row 'Wildlife anomaly model' report it as missing; nothing else depends on it",
        "  .venv/, caches, .env files (copy backend/.env.example only to switch to Postgres)",
        "  the developers' working database and its backups",
        "",
        "Data: data/prepared/nilgiris_public_2021/ is derived from public sources (Copernicus DEM, ESA",
        "WorldCover, ERA5 via Open-Meteo, NASA FIRMS). Licences and attributions: its manifest.json.",
        "",
    ])


def main() -> None:
    members = collect()
    missing = [rel for rel, p in members.items() if not p.exists()]
    if missing:
        raise SystemExit(f"missing files: {missing}")
    n_tests_files = sum(1 for rel in members if rel.startswith("backend/tests/test_"))
    with tempfile.TemporaryDirectory() as td:
        print("building a fresh database ...")
        members["backend/pyrasense.db"] = build_db(Path(td))
        blobs = {rel: p.read_bytes() for rel, p in members.items()}
    hits = []
    for rel, data in blobs.items():
        hits += scan_bytes(rel, data) + local_path_hits(rel, data)
    if hits:
        raise SystemExit("refusing to pack, privacy check failed:\n  " + "\n  ".join(hits))
    text = readme(len(blobs) + 1)
    DEST.parent.mkdir(exist_ok=True)
    tmp = DEST.with_name(DEST.name + ".tmp")
    with zipfile.ZipFile(tmp, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        z.writestr(f"{TOP}/README.txt", text)
        for rel in sorted(blobs):
            z.writestr(f"{TOP}/{rel}", blobs[rel])
    bad = None
    with zipfile.ZipFile(tmp) as z:
        bad = z.testzip()
        for rel, data in blobs.items():
            if hashlib.sha256(z.read(f"{TOP}/{rel}")).digest() != hashlib.sha256(data).digest():
                bad = rel
        unpacked = sum(i.file_size for i in z.infolist())
    if bad:
        tmp.unlink()
        raise SystemExit(f"zip member {bad} failed verification")
    tmp.replace(DEST)
    print(f"zip {DEST} ({DEST.stat().st_size:,} B compressed, {unpacked:,} B unpacked, {len(blobs) + 1} files, "
          f"{n_tests_files} test files)")
    print("  every member verified byte-for-byte; privacy check passed")


if __name__ == "__main__":
    main()
