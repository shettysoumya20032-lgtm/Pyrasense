# PyraSense database export

Exported 2026-12-20 02:01 UTC by `scripts/export_db.py` from the dev database (`backend/pyrasense.db`), Alembic revision `5b1f3c9d2e7a`. Regenerate any time with `.venv\Scripts\python.exe scripts\export_db.py`.

| File | What | Bytes | SHA-256 |
|---|---|---|---|
| `pyrasense_demo.db` | ready-to-use SQLite database (single file). Git ignores `*.db`, so share it directly | 2,002,944 | `255da569d1c16ab3183a0b3c1dde215018bd09300b16f782d723fe908762a6dd` |
| `pyrasense_demo.sql` | full SQL dump of the same data (SQLite dialect) | 1,944,221 | `eaf76effb26b1d2a99fbf90072138c0526cf56ef0383c7a7d9016e1f2d21c997` |
| `pyrasense_schema.sql` | schema only (SQLite dialect) | 34,034 | `02bdadf2defd481d984887ba5cfdee500500b55a237f355c39e03f77d48aebf3` |

The same files are packed in two zips in `exports/`, for sending to teammates:

| Zip | What | Files |
|---|---|---|
| `pyrasense_database.zip` | the database: ready-to-use SQLite file, full SQL dump, how to use them | `pyrasense_demo.db`, `pyrasense_demo.sql`, `README.md` |
| `pyrasense_database_docs.zip` | the documentation: table-by-table reference and the schema | `DATABASE.md`, `pyrasense_schema.sql` |

## Contents

- **Demo snapshot** (rows with `run_id` NULL): real Nilgiris landscape (4,096 terrain cells, 1,416 weather hours, 4 fire observations); 13 cameras, 7 units, 4 zones, 3 assets, 5 herds; anomalies W-01 (potential_fire), W-03 (investigating), W-05 (dismissed), W-07 (detected) with their evidence and investigation logs; fire alerts FA-0001; 7 species baselines.
- **No simulation runs.** `audit_log` still records 9 earlier run/comparison/spread actions; history is kept on purpose.
- Cached model outputs the API rebuilds on demand: 1 risk run(s), 2 allocation plan(s), 0 spread run(s).
- Everything except the landscape inputs is simulated. Report numbers as "in this simulation".

| Table | Rows |
|---|---|
| `alembic_version` | 1 |
| `allocation_plans` | 2 |
| `anomaly_cameras` | 12 |
| `assets` | 3 |
| `audit_log` | 16 |
| `camera_captures` | 0 |
| `camera_heartbeats` | 13 |
| `cameras` | 13 |
| `capture_detections` | 0 |
| `cell_risks` | 4,096 |
| `datasets` | 7 |
| `evidence_items` | 10 |
| `fire_alerts` | 1 |
| `fire_observations` | 4 |
| `incidents` | 0 |
| `investigation_steps` | 28 |
| `monitoring_requests` | 2 |
| `plan_assignments` | 8 |
| `plan_uncovered_zones` | 2 |
| `risk_runs` | 1 |
| `scenarios` | 1 |
| `service_status` | 7 |
| `sim_comparison_runs` | 0 |
| `sim_comparisons` | 0 |
| `sim_configs` | 2 |
| `sim_events` | 0 |
| `sim_frames` | 0 |
| `sim_metrics` | 0 |
| `sim_operator_actions` | 0 |
| `sim_runs` | 0 |
| `sim_satellite_detections` | 0 |
| `species_baselines` | 7 |
| `spread_results` | 0 |
| `spread_runs` | 0 |
| `terrain_cells` | 4,096 |
| `units` | 7 |
| `weather_hours` | 1,416 |
| `wildlife_anomalies` | 4 |
| `wildlife_herds` | 5 |
| `wildlife_observations` | 0 |
| `zones` | 4 |

## Changes from the source database

- scenarios.data_dir for nilgiris_public_2021: absolute local path -> data/prepared/nilgiris_public_2021

## How to use it

Point the backend at the copy with an absolute path, either in `backend/.env` (`DATABASE_URL=sqlite:///C:/path/to/exports/pyrasense_demo.db`) or for one shell session, then start uvicorn from `backend/` as usual. The backend writes to the database it is given, so copy the file first if you want to keep this one pristine:

```powershell
$env:DATABASE_URL = "sqlite:///C:/path/to/exports/pyrasense_demo.db"
```

Rebuild a database from the SQL dump without the sqlite3 command-line tool:

```powershell
.venv\Scripts\python.exe -c "import sqlite3; c=sqlite3.connect('rebuilt.db'); c.executescript(open('exports/pyrasense_demo.sql', encoding='utf-8').read())"
```

**Postgres:** the dumps are SQLite dialect. For Postgres, set `DATABASE_URL` to the Postgres URL and run `alembic upgrade head`, the loader, the seed and the warm-up (see the root README). That rebuilds the same contents from the data pack.

Table reference: [`docs/DATABASE.md`](../docs/DATABASE.md).
