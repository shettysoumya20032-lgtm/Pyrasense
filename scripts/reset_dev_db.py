"""Safe reset of the DEVELOPMENT database (backend/pyrasense.db). Dry run by default.

    .venv\\Scripts\\python.exe scripts\\reset_dev_db.py                      # dry run: read-only report
    .venv\\Scripts\\python.exe scripts\\reset_dev_db.py --purge-runs --yes   # remove simulation/spread runs only
    .venv\\Scripts\\python.exe scripts\\reset_dev_db.py --rebuild --yes      # fresh DB: migrate, load, seed, warm-up

Rules:
- Stop uvicorn first (the script refuses if the database is locked).
- Every applying mode first writes a consistent copy with SQLite's backup API to
  backend/pyrasense.backup-<UTC time>.db (matched by the backend/*.db ignore rule).
- --purge-runs deletes in explicit foreign-key order inside one transaction, checks the
  demo snapshot is unchanged and PRAGMA foreign_key_check is clean, and rolls back otherwise.
  The audit_log is kept (it is the history of what ran); risk/allocation caches are kept
  (they are rebuilt on demand).
- Only SQLite is handled. It never touches a Postgres DATABASE_URL.
"""
from __future__ import annotations

import argparse
import sqlite3
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BACKEND = ROOT / "backend"
sys.path.insert(0, str(BACKEND))

RUN_TABLES = ["sim_frames", "sim_events", "sim_metrics", "sim_operator_actions", "sim_comparison_runs",
              "incidents", "fire_alerts", "wildlife_observations", "camera_captures", "monitoring_requests",
              "wildlife_anomalies", "sim_satellite_detections"]
ANOMALY_CHILDREN = ["anomaly_cameras", "evidence_items", "investigation_steps"]
SNAPSHOT_CHECKS = {
    "snapshot anomalies": "SELECT id || ':' || state FROM wildlife_anomalies WHERE run_id IS NULL ORDER BY id",
    "snapshot alerts": "SELECT id || ':' || state FROM fire_alerts WHERE run_id IS NULL ORDER BY id",
    "snapshot requests": "SELECT id || ':' || status FROM monitoring_requests WHERE run_id IS NULL ORDER BY id",
    "inventory": "SELECT (SELECT count(*) FROM cameras) || '/' || (SELECT count(*) FROM units) || '/' || "
                 "(SELECT count(*) FROM terrain_cells) || '/' || (SELECT count(*) FROM weather_hours) || '/' || "
                 "(SELECT count(*) FROM species_baselines) || '/' || (SELECT count(*) FROM sim_configs)",
}


def db_path() -> Path:
    from app.config import get_settings
    url = get_settings().database_url
    if not url.startswith("sqlite:///"):
        raise SystemExit(f"refusing: DATABASE_URL is not SQLite ({url.split(':')[0]}); this tool is for the dev DB only")
    p = Path(url[len("sqlite:///"):])
    return p if p.is_absolute() else (BACKEND / p).resolve()


def report(path: Path) -> dict:
    """Read-only (mode=ro): what --purge-runs would remove, and the snapshot fingerprint."""
    con = sqlite3.connect(f"file:{path.as_posix()}?mode=ro", uri=True)
    q = lambda sql: con.execute(sql).fetchall()  # noqa: E731
    out = {"runs": q("SELECT id, mode, status, seed, created_at FROM sim_runs ORDER BY created_at"),
           "counts": {}, "snapshot": {k: [r[0] for r in q(v)] for k, v in SNAPSHOT_CHECKS.items()}}
    for t in RUN_TABLES:
        out["counts"][t] = q(f"SELECT count(*) FROM {t} WHERE run_id IS NOT NULL")[0][0]
    run_anoms = "SELECT id FROM wildlife_anomalies WHERE run_id IS NOT NULL"
    for t in ANOMALY_CHILDREN:
        out["counts"][t] = q(f"SELECT count(*) FROM {t} WHERE anomaly_id IN ({run_anoms})")[0][0]
    out["counts"]["capture_detections"] = q(
        "SELECT count(*) FROM capture_detections WHERE capture_id IN "
        "(SELECT id FROM camera_captures WHERE run_id IS NOT NULL)")[0][0]
    out["counts"]["sim_runs"] = len(out["runs"])
    out["counts"]["sim_comparisons"] = q("SELECT count(*) FROM sim_comparisons")[0][0]
    out["counts"]["spread_runs"] = q("SELECT count(*) FROM spread_runs")[0][0]
    out["counts"]["spread_results"] = q("SELECT count(*) FROM spread_results")[0][0]
    out["kept"] = {"audit_log": q("SELECT count(*) FROM audit_log")[0][0],
                   "risk_runs (cache)": q("SELECT count(*) FROM risk_runs")[0][0],
                   "allocation_plans (cache)": q("SELECT count(*) FROM allocation_plans")[0][0],
                   "non-demo sim_configs": q("SELECT count(*) FROM sim_configs WHERE id <> 'CFG-DEMO-NE'")[0][0]}
    con.close()
    return out


def backup(path: Path) -> Path:
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    dest = path.with_name(f"{path.stem}.backup-{stamp}.db")
    src = sqlite3.connect(path, timeout=1)
    try:
        src.execute("BEGIN IMMEDIATE")      # fails fast if uvicorn or another writer holds the DB
        src.rollback()
    except sqlite3.OperationalError as exc:
        raise SystemExit(f"refusing: database is busy ({exc}); stop uvicorn first") from None
    dst = sqlite3.connect(dest)
    with dst:
        src.backup(dst)
    dst.close()
    src.close()
    print(f"backup written: {dest}")
    return dest


def purge_runs(before: dict) -> None:
    from sqlalchemy import delete, select, text

    from app import db as dbmod
    from app.models import (SimComparison, SimComparisonRun, SimEvent, SimFrame, SimMetric, SimOperatorAction,
                            SimRun, SpreadResult, SpreadRun)
    from app.services.sim import persist

    with dbmod.SessionLocal() as s:
        with s.begin():
            for rid in s.scalars(select(SimRun.id)).all():
                persist.delete_domain(s, rid)           # explicit FK order, as used by interactive runs
                for model in (SimFrame, SimEvent, SimMetric, SimOperatorAction, SimComparisonRun):
                    s.execute(delete(model).where(model.run_id == rid))
                s.execute(delete(SimRun).where(SimRun.id == rid))
            s.execute(delete(SimComparison))
            s.execute(delete(SpreadResult))
            s.execute(delete(SpreadRun))
            fk = s.execute(text("PRAGMA foreign_key_check")).all()
            snap = {k: [r[0] for r in s.execute(text(v))] for k, v in SNAPSHOT_CHECKS.items()}
            if fk or snap != before["snapshot"]:
                raise SystemExit(f"rolled back: foreign_key_check={fk[:3]} snapshot_changed={snap != before['snapshot']}")
    print("purge done; demo snapshot unchanged; foreign_key_check clean")


def rebuild(path: Path) -> None:
    from alembic import command
    from alembic.config import Config

    from app import db as dbmod
    from app.config import get_settings
    from app.services import loader, seed
    from app.services.sim import warmup

    dbmod.engine.dispose()
    for suffix in ("", "-wal", "-shm"):
        f = Path(str(path) + suffix)
        if f.exists():
            f.unlink()
    cfg = Config(str(BACKEND / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND / "alembic"))
    command.upgrade(cfg, "head")
    sid = get_settings().scenario_id
    for step in (lambda s: loader.load(s, get_settings().data_path, sid), lambda s: seed.seed(s, sid),
                 lambda s: warmup.run_warmup(s, sid)):
        with dbmod.SessionLocal() as s, s.begin():
            step(s)
    print("rebuild done: migrated, loaded, seeded, warm-up baselines stored")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    mode = ap.add_mutually_exclusive_group()
    mode.add_argument("--purge-runs", action="store_true", help="delete simulation runs, comparisons, spread runs")
    mode.add_argument("--rebuild", action="store_true", help="recreate the dev DB from the data pack + seed")
    ap.add_argument("--yes", action="store_true", help="actually apply (otherwise dry run)")
    args = ap.parse_args()

    path = db_path()
    if not path.exists():
        raise SystemExit(f"no database at {path}")
    r = report(path)
    print(f"database: {path}")
    print(f"simulation runs ({len(r['runs'])}):")
    for run in r["runs"]:
        print(f"  {run[0]}  {run[1]:11s} {run[2]:7s} seed={run[3]}  created {run[4]}")
    print("rows --purge-runs would delete:")
    for t, n in r["counts"].items():
        print(f"  {t:28s} {n}")
    print("kept:", ", ".join(f"{k}={v}" for k, v in r["kept"].items()))
    print("snapshot fingerprint:", r["snapshot"])
    if not (args.purge_runs or args.rebuild):
        print("\nDRY RUN: nothing changed. Add --purge-runs --yes or --rebuild --yes to apply.")
        return
    if not args.yes:
        print("\nDRY RUN (no --yes): nothing changed.")
        return
    backup(path)
    purge_runs(r) if args.purge_runs else rebuild(path)


if __name__ == "__main__":
    main()
