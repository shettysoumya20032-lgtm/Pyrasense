"""Export a shareable copy of the dev database and generate docs/DATABASE.md from the live schema.

    .venv\\Scripts\\python.exe scripts\\export_db.py               # exports + docs
    .venv\\Scripts\\python.exe scripts\\export_db.py --docs-only   # regenerate docs/DATABASE.md only

Read-only on the source (backend/pyrasense.db, opened with mode=ro). Writes:
    exports/pyrasense_demo.db       consistent single-file SQLite copy (git ignores *.db; share it directly)
    exports/pyrasense_demo.sql      full SQL dump of that copy (SQLite dialect)
    exports/pyrasense_schema.sql    schema only (SQLite dialect; for Postgres run `alembic upgrade head`)
    exports/README.md               contents, row counts, SHA-256, how to load
    docs/DATABASE.md                table-by-table reference (columns, keys, checks, indexes, row counts)
    exports/pyrasense_database.zip       the database: .db + .sql dump + README   (git ignores exports/*.zip)
    exports/pyrasense_database_docs.zip  the documentation: DATABASE.md + schema
The copy differs from the source in one field only: scenarios.data_dir (written by the loader, never read by
the app) is changed from the absolute local path to the repo-relative data/prepared/<scenario_id>.
"""
from __future__ import annotations

import argparse
import hashlib
import re
import sqlite3
import sys
import zipfile
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BACKEND = ROOT / "backend"
EXPORTS = ROOT / "exports"
DOC = ROOT / "docs" / "DATABASE.md"
sys.path.insert(0, str(BACKEND))

GROUPS = {
    "landscape": "Scenario and real landscape inputs, places, units",
    "cameras": "Cameras, heartbeats, captures, monitoring requests",
    "wildlife": "Herds, baselines, observations, anomalies, evidence, alerts, incidents",
    "prediction": "Risk, allocation and spread model outputs; audit log",
    "simulation": "Simulation configs, runs, frames, events, metrics, comparisons",
}
DESCRIPTIONS = {
    "scenarios": "One row per scenario: grid geometry (CRS, 64×64 cells of 100 m), data/time window, data-pack manifest.",
    "datasets": "Provenance of every loaded input: source, licence, file checksum, validation status.",
    "terrain_cells": "Real landscape per 100 m cell (elevation, slope, aspect, hillshade, land-cover shares, fuel). 4,096 per scenario, row-major.",
    "weather_hours": "Hourly area-wide weather (ERA5 via Open-Meteo): temperature, humidity, wind, precipitation, soil moisture.",
    "fire_observations": "Fire detections: recorded FIRMS detections and simulated demo detections, each with provenance.",
    "assets": "Places to protect (simulated).",
    "zones": "Response zones (lists of cells); a zone may protect one asset.",
    "units": "Firefighting unit inventory; start state of every simulation run.",
    "service_status": "Connection status rows shown on Data & Health (models, feeds).",
    "cameras": "Camera traps and thermal cameras; start state of every simulation run.",
    "camera_heartbeats": "Last packet and status per camera.",
    "camera_captures": "Camera captures (routine or requested). run_id NULL = demo snapshot.",
    "capture_detections": "What a capture detected (species, person, smoke, ...), with confidence.",
    "monitoring_requests": "Requests for cameras to watch an anomaly (pending / acknowledged / unreachable ...).",
    "wildlife_herds": "Simulated herds; start state of every simulation run.",
    "species_baselines": "Normal detection rate per species (demo seed and simulated warm-up).",
    "wildlife_observations": "Camera sightings: input of the wildlife anomaly detector. run_id NULL = demo snapshot.",
    "wildlife_anomalies": "Unusual wildlife movement and its investigation state (detected → ... → verified_incident / dismissed).",
    "anomaly_cameras": "Nearby cameras per anomaly, in order.",
    "evidence_items": "Evidence supporting or contradicting an anomaly.",
    "investigation_steps": "The investigation log of an anomaly: exactly 7 steps.",
    "fire_alerts": "Potential fires raised by the wildlife, camera or satellite pathway.",
    "incidents": "Created only after an operator verifies an alert/anomaly.",
    "risk_runs": "Cached runs of the rule-based fire-risk index (F.1) with their parameters.",
    "cell_risks": "Per-cell risk score and factor breakdown for a risk run (4,096 per run).",
    "allocation_plans": "Cached resource-allocation plans (F.2).",
    "plan_assignments": "Unit → zone assignments (with ETA) in a plan.",
    "plan_uncovered_zones": "Zones a plan could not cover, with the reason.",
    "spread_runs": "Scenario Lab spread requests (F.3) and their output.",
    "spread_results": "Per-strategy summary of a spread run (free burn / baseline / optimised).",
    "audit_log": "Every state change: who, what, which entity, before/after, reason.",
    "sim_configs": "Saved simulation configurations (ignition, weather, policy, signals).",
    "sim_runs": "One simulation run: config, seed, mode (batch/interactive), status, current tick.",
    "sim_frames": "One row per tick: compact state and state hash.",
    "sim_events": "Everything that happened in a run (kind, tick, entity).",
    "sim_operator_actions": "Replayable operator inputs (tick, action, target).",
    "sim_satellite_detections": "Simulated satellite fire detections in a run.",
    "sim_metrics": "Measured outcomes of a run (S.9 metrics).",
    "sim_comparisons": "Comparisons of policy variants over the same seeds.",
    "sim_comparison_runs": "Links a comparison to its runs (variant, seed).",
}


ZIPS = {  # zip name -> (what it is, repo-relative files; stored flat inside the zip)
    "pyrasense_database.zip": ("the database: ready-to-use SQLite file, full SQL dump, how to use them",
                               ["exports/pyrasense_demo.db", "exports/pyrasense_demo.sql", "exports/README.md"]),
    "pyrasense_database_docs.zip": ("the documentation: table-by-table reference and the schema",
                                    ["docs/DATABASE.md", "exports/pyrasense_schema.sql"]),
}


def make_zips() -> list[Path]:
    out = []
    for name, (_, files) in ZIPS.items():
        dest = EXPORTS / name
        tmp = dest.with_name(name + ".tmp")
        with zipfile.ZipFile(tmp, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as z:
            for rel in files:
                z.write(ROOT / rel, arcname=Path(rel).name)
        with zipfile.ZipFile(tmp) as z:
            bad = z.testzip()
            for rel in files:                      # every member decompresses to the exact source bytes
                if hashlib.sha256(z.read(Path(rel).name)).hexdigest() != sha256(ROOT / rel):
                    bad = rel
        if bad:
            tmp.unlink()
            raise SystemExit(f"{name}: member {bad} failed verification")
        tmp.replace(dest)
        out.append(dest)
    return out


def source_path() -> Path:
    from app.config import get_settings
    url = get_settings().database_url
    if not url.startswith("sqlite:///"):
        raise SystemExit(f"refusing: DATABASE_URL is not SQLite ({url.split(':')[0]})")
    p = Path(url[len("sqlite:///"):])
    return p if p.is_absolute() else (BACKEND / p).resolve()


def sha256(p: Path) -> str:
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest()


def tables(con) -> list[str]:
    return [r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' "
                                      "ORDER BY name")]


def counts(con) -> dict[str, int]:
    return {t: con.execute(f'SELECT count(*) FROM "{t}"').fetchone()[0] for t in tables(con)}


def make_copy(src: Path, dest: Path) -> list[str]:
    notes = []
    tmp = dest.with_suffix(".db.tmp")
    tmp.unlink(missing_ok=True)
    s = sqlite3.connect(f"file:{src.as_posix()}?mode=ro", uri=True)
    d = sqlite3.connect(tmp)
    with d:
        s.backup(d)
    s.close()
    rows = d.execute("SELECT scenario_id, data_dir FROM scenarios").fetchall()
    for sid, ddir in rows:
        if ddir and (re.match(r"^[A-Za-z]:[\\/]", ddir) or ddir.startswith("/")):
            d.execute("UPDATE scenarios SET data_dir = ? WHERE scenario_id = ?", (f"data/prepared/{sid}", sid))
            notes.append(f"scenarios.data_dir for {sid}: absolute local path -> data/prepared/{sid}")
    d.commit()
    d.execute("PRAGMA journal_mode=DELETE")          # single file, no -wal/-shm needed
    d.execute("VACUUM")
    ok = d.execute("PRAGMA integrity_check").fetchone()[0]
    fk = d.execute("PRAGMA foreign_key_check").fetchall()
    d.close()
    if ok != "ok" or fk:
        tmp.unlink()
        raise SystemExit(f"copy failed checks: integrity={ok} foreign_key_check={fk[:3]}")
    tmp.replace(dest)
    return notes


def write_dumps(copy: Path, header: str) -> tuple[Path, Path]:
    con = sqlite3.connect(copy)
    full, schema = EXPORTS / "pyrasense_demo.sql", EXPORTS / "pyrasense_schema.sql"
    with open(full, "w", encoding="utf-8", newline="\n") as f:
        f.write(header)
        for line in con.iterdump():
            f.write(line + "\n")
    stmts = [r[0] for r in con.execute("SELECT sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE "
                                       "'sqlite_%' ORDER BY CASE type WHEN 'table' THEN 0 ELSE 1 END, name")]
    schema.write_text(header + "\n".join(s + ";" for s in stmts) + "\n", encoding="utf-8", newline="\n")
    con.close()
    return full, schema


def verify_dump(full: Path, expected: dict[str, int]) -> None:
    mem = sqlite3.connect(":memory:")
    mem.executescript(full.read_text(encoding="utf-8"))
    got = counts(mem)
    if got != expected:
        diff = {t: (expected.get(t), got.get(t)) for t in set(expected) | set(got) if expected.get(t) != got.get(t)}
        raise SystemExit(f"dump does not reload to the same row counts: {diff}")
    if mem.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
        raise SystemExit("dump reload failed integrity_check")


def model_info():
    """table -> (module group, [check constraint texts]) from the SQLAlchemy models."""
    import app.models  # noqa: F401  (registers every table)
    from sqlalchemy import CheckConstraint
    from app.db import Base
    info = {}
    for m in Base.registry.mappers:
        t = m.local_table
        group = m.class_.__module__.rsplit(".", 1)[-1]
        checks = []
        for c in t.constraints:
            if isinstance(c, CheckConstraint):
                txt = re.sub(r"\s+", " ", str(c.sqltext))
                checks.append(txt)
        info[t.name] = (group, sorted(checks))
    return info


def write_doc(con, row_counts: dict[str, int], alembic: str, src_label: str) -> None:
    info = model_info()
    by_group = defaultdict(list)
    for t in tables(con):
        if t == "alembic_version":
            continue
        by_group[info.get(t, ("other", []))[0]].append(t)
    fks = {t: con.execute(f"PRAGMA foreign_key_list('{t}')").fetchall() for t in tables(con)}
    total = sum(v for k, v in row_counts.items() if k != "alembic_version")
    L = []
    w = L.append
    w("# PyraSense database reference\n")
    w(f"Generated by `scripts/export_db.py` on {datetime.now(timezone.utc):%Y-%m-%d %H:%M} UTC from {src_label}. "
      "Do not edit by hand: re-run the script after a schema change.\n")
    w("| | |\n|---|---|")
    w("| Engine | SQLite (dev, `backend/pyrasense.db`); the schema is Postgres-portable (TEXT + CHECK enums, JSON, UTC timestamps) |")
    w(f"| Migration | Alembic revision `{alembic}` (`backend/alembic/versions/`) |")
    w(f"| Tables | {len(row_counts) - 1} (+ `alembic_version`) |")
    w(f"| Rows | {total:,} (counts below are from this export) |")
    w("| Built by | `alembic upgrade head` → `python -m app.services.loader` → `python -m app.services.seed` → `python -m app.services.sim.warmup` (from `backend/`) |")
    w("| Reset | `scripts/reset_dev_db.py` (dry run by default; `--purge-runs --yes` or `--rebuild --yes`, backup first) |")
    w("| Shareable copy | `exports/` (see `exports/README.md`) |\n")
    from app.db import PROVENANCE
    w("**Conventions.**")
    w("- Every domain row has a `provenance` value: " + ", ".join(f"`{p}`" for p in PROVENANCE)
      + " (some tables allow fewer; see each table's checks).")
    w("- `run_id` NULL means the demo snapshot; otherwise the row belongs to that simulation run (`ON DELETE CASCADE`).")
    w("- Times are UTC. Cell lists are JSON arrays of `[row, col]`.\n")
    w("## Tables by area\n")
    w("| Area | Table | Rows | What it holds |\n|---|---|---|---|")
    for g in GROUPS:
        for t in sorted(by_group.get(g, [])):
            w(f"| {g} | [`{t}`](#{t}) | {row_counts[t]:,} | {DESCRIPTIONS.get(t, '')} |")
    w("\n## Relationships\n")
    w("Each line is a foreign key: one parent row (left) to many child rows (right), labelled with the child's "
      "column. Every table also has `scenario_id`; most event tables also have `run_id`.\n")
    w("```mermaid\nerDiagram")
    seen = set()
    for t in sorted(fks):
        for r in fks[t]:
            key = (r[2], t, r[3])
            if key not in seen and r[2] != t:
                seen.add(key)
                w(f'    {r[2]} ||--o{{ {t} : "{r[3]}"')
    w("```\n")
    for g in GROUPS:
        w(f"## {g.capitalize()}: {GROUPS[g]}\n")
        for t in sorted(by_group.get(g, [])):
            cols = con.execute(f"PRAGMA table_info('{t}')").fetchall()
            fk_by_col = defaultdict(list)
            for r in fks[t]:
                fk_by_col[r[3]].append(f"`{r[2]}.{r[4]}`" + (f" (on delete {r[6].lower()})" if r[6] != "NO ACTION" else ""))
            pk_cols = sorted((c for c in cols if c[5]), key=lambda c: c[5])
            w(f"### {t}\n")
            w(f"{DESCRIPTIONS.get(t, '')} **Rows: {row_counts[t]:,}.**"
              + (f" Primary key: ({', '.join(c[1] for c in pk_cols)})." if len(pk_cols) > 1 else "") + "\n")
            w("| Column | Type | Null | Key | References | Default |\n|---|---|---|---|---|---|")
            for cid, name, typ, notnull, default, pk in cols:
                key = "PK" if pk else ("FK" if name in fk_by_col else "")
                if pk and name in fk_by_col:
                    key = "PK, FK"
                w(f"| `{name}` | {typ or ''} | {'no' if notnull or pk else 'yes'} | {key} | "
                  f"{', '.join(fk_by_col.get(name, []))} | {'' if default is None else f'`{default}`'} |")
            idx = [r for r in con.execute(f"PRAGMA index_list('{t}')").fetchall() if not r[1].startswith("sqlite_autoindex")]
            if idx:
                parts = []
                for r in idx:
                    icols = [c[2] for c in con.execute(f"PRAGMA index_info('{r[1]}')").fetchall()]
                    parts.append(f"`{r[1]}` ({', '.join(icols)}){' unique' if r[2] else ''}")
                w("\nIndexes: " + "; ".join(parts) + ".")
            checks = info.get(t, ("", []))[1]
            if checks:
                w("\nChecks: " + "; ".join(f"`{c}`" for c in checks) + ".")
            w("")
    DOC.write_text("\n".join(L) + "\n", encoding="utf-8", newline="\n")


def contents(con, n: dict[str, int]) -> list[str]:
    """Describe the export from its own rows, so the README cannot drift from the data."""
    snap = "run_id IS NULL"
    anomalies = [f"{i} ({s})" for i, s in con.execute(f"SELECT id, state FROM wildlife_anomalies WHERE {snap} ORDER BY id")]
    alerts = [r[0] for r in con.execute(f"SELECT id FROM fire_alerts WHERE {snap} ORDER BY id")]
    runs = n.get("sim_runs", 0)
    run_actions = con.execute("SELECT count(*) FROM audit_log WHERE action IN ('sim_run','create_comparison','run_spread')"
                              ).fetchone()[0]
    out = [f"- **Demo snapshot** (rows with `run_id` NULL): real Nilgiris landscape ({n['terrain_cells']:,} terrain cells, "
           f"{n['weather_hours']:,} weather hours, {n['fire_observations']} fire observations); {n['cameras']} cameras, "
           f"{n['units']} units, {n['zones']} zones, {n['assets']} assets, {n['wildlife_herds']} herds; anomalies "
           f"{', '.join(anomalies) or 'none'} with their evidence and investigation logs; fire alerts "
           f"{', '.join(alerts) or 'none'}; {n['species_baselines']} species baselines."]
    if runs:
        out.append(f"- **{runs} simulation run(s)** with their frames, events and metrics.")
    else:
        out.append("- **No simulation runs.**" + (f" `audit_log` still records {run_actions} earlier run/comparison/spread "
                                                  "actions; history is kept on purpose." if run_actions else ""))
    out += [f"- Cached model outputs the API rebuilds on demand: {n['risk_runs']} risk run(s), "
            f"{n['allocation_plans']} allocation plan(s), {n['spread_runs']} spread run(s).",
            "- Everything except the landscape inputs is simulated. Report numbers as \"in this simulation\".\n"]
    return out


def write_readme(files: list[Path], row_counts: dict[str, int], alembic: str, notes: list[str], stamp: str,
                 summary: list[str]) -> None:
    L = ["# PyraSense database export\n",
         f"Exported {stamp} UTC by `scripts/export_db.py` from the dev database (`backend/pyrasense.db`), "
         f"Alembic revision `{alembic}`. Regenerate any time with `.venv\\Scripts\\python.exe scripts\\export_db.py`.\n",
         "| File | What | Bytes | SHA-256 |", "|---|---|---|---|"]
    what = {"pyrasense_demo.db": "ready-to-use SQLite database (single file). Git ignores `*.db`, so share it directly",
            "pyrasense_demo.sql": "full SQL dump of the same data (SQLite dialect)",
            "pyrasense_schema.sql": "schema only (SQLite dialect)"}
    for p in files:
        L.append(f"| `{p.name}` | {what[p.name]} | {p.stat().st_size:,} | `{sha256(p)}` |")
    L += ["\nThe same files are packed in two zips in `exports/`, for sending to teammates:\n",
          "| Zip | What | Files |", "|---|---|---|"]
    L += [f"| `{z}` | {what_z} | {', '.join(f'`{Path(f).name}`' for f in files)} |" for z, (what_z, files) in ZIPS.items()]
    L += ["\n## Contents\n", *summary, "| Table | Rows |", "|---|---|"]
    L += [f"| `{t}` | {n:,} |" for t, n in row_counts.items()]
    L += ["\n## Changes from the source database\n"]
    L += [f"- {n}" for n in notes] or ["- none"]
    L += ["\n## How to use it\n",
          "Point the backend at the copy with an absolute path, either in `backend/.env` "
          "(`DATABASE_URL=sqlite:///C:/path/to/exports/pyrasense_demo.db`) or for one shell session, then start "
          "uvicorn from `backend/` as usual. The backend writes to the database it is given, so copy the file "
          "first if you want to keep this one pristine:\n",
          "```powershell\n$env:DATABASE_URL = \"sqlite:///C:/path/to/exports/pyrasense_demo.db\"\n```\n",
          "Rebuild a database from the SQL dump without the sqlite3 command-line tool:\n",
          "```powershell\n.venv\\Scripts\\python.exe -c \"import sqlite3; c=sqlite3.connect('rebuilt.db'); "
          "c.executescript(open('exports/pyrasense_demo.sql', encoding='utf-8').read())\"\n```\n",
          "**Postgres:** the dumps are SQLite dialect. For Postgres, set `DATABASE_URL` to the Postgres URL and run "
          "`alembic upgrade head`, the loader, the seed and the warm-up (see the root README). That rebuilds the "
          "same contents from the data pack.\n",
          "Table reference: [`docs/DATABASE.md`](../docs/DATABASE.md)."]
    (EXPORTS / "README.md").write_text("\n".join(L) + "\n", encoding="utf-8", newline="\n")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--docs-only", action="store_true")
    a = ap.parse_args()
    src = source_path()
    if not src.exists():
        raise SystemExit(f"no database at {src}")
    if a.docs_only:
        con = sqlite3.connect(f"file:{src.as_posix()}?mode=ro", uri=True)
        alembic = con.execute("SELECT version_num FROM alembic_version").fetchone()[0]
        write_doc(con, counts(con), alembic, "the dev database")
        print(f"wrote {DOC}")
        return
    EXPORTS.mkdir(exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M")
    copy = EXPORTS / "pyrasense_demo.db"
    notes = make_copy(src, copy)
    con = sqlite3.connect(f"file:{copy.as_posix()}?mode=ro", uri=True)
    alembic = con.execute("SELECT version_num FROM alembic_version").fetchone()[0]
    row_counts = counts(con)
    header = (f"-- PyraSense database export ({stamp} UTC), Alembic revision {alembic}. SQLite dialect.\n"
              "-- Generated by scripts/export_db.py. Simulated data except the landscape inputs.\n")
    full, schema = write_dumps(copy, header)
    verify_dump(full, row_counts)
    write_doc(con, row_counts, alembic, "the exported copy")
    summary = contents(con, row_counts)
    con.close()
    write_readme([copy, full, schema], row_counts, alembic, notes, stamp, summary)
    zips = make_zips()
    src_ro = sqlite3.connect(f"file:{src.as_posix()}?mode=ro", uri=True)
    same = counts(src_ro) == row_counts
    src_ro.close()
    print(f"copy   {copy} ({copy.stat().st_size:,} B) | integrity ok | foreign keys ok | row counts match source: {same}")
    print(f"dump   {full} ({full.stat().st_size:,} B) | reloads to identical row counts")
    print(f"schema {schema} ({schema.stat().st_size:,} B)")
    print(f"docs   {DOC}")
    print(f"readme {EXPORTS / 'README.md'}")
    for zp in zips:
        with zipfile.ZipFile(zp) as z:
            members = ", ".join(f"{i.filename} ({i.file_size:,} B)" for i in z.infolist())
        print(f"zip    {zp} ({zp.stat().st_size:,} B): {members}")
    for n in notes:
        print(f"note   {n}")


if __name__ == "__main__":
    main()
