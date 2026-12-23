# PyraSense backend: pre-integration audit

Date: 2026-12-19. Scope: the backend in `C:\dev\pyrasense` after the "spread + engine" work, before the first
git commit. **Read-only audit.** No data was deleted, no database was reset, git was not initialised, and
nothing was committed. Two files were added: `scripts/reset_dev_db.py` (prepared, run in dry-run mode only)
and this report.

**Update after review (2026-12-19):**
- You approved "fixes + purge runs", and these have now been applied: the `.gitignore` additions,
  `sim/__init__.py`, the stale anomaly-service text, and the purge of the test runs from the dev database.
- Section 9 has the details and the verification results.
- Git is still **not** initialised, and nothing has been committed.

---

## 1. Changed files

`C:\dev\pyrasense` is not a git repository yet, so "changed" means files written in the spread + engine
step. That is **28 source files**, plus the dev database (`backend/pyrasense.db`, ignored by git). If your
count of 29 includes a different file, tell me which one and I will reconcile it.

| Group | Files | What they are |
|---|---|---|
| F.3 spread | `backend/app/services/spread.py`, `backend/app/routers/spread.py` | Grid arrival-time spread (free burn / baseline / optimised); `POST /scenarios/{sid}/spread`, `GET /spread-runs/{id}` |
| Engine (new package) | `backend/app/services/sim/` — `engine.py`, `params.py`, `rng.py`, `geom.py`, `weather.py`, `fire.py`, `wildlife.py`, `cameras.py`, `satellite.py`, `detector.py`, `response.py`, `metrics.py`, `world.py`, `warmup.py`, `persist.py`, `service.py` (16 files) | Part S: tick loop, counter-based RNG, herds, cameras, satellite, rule-based detector, operator policy and dispatch, metrics, persistence, run service, warm-up |
| API | `backend/app/routers/sim.py`, `backend/app/schemas/sim.py` (new); `backend/app/main.py`, `backend/app/routers/scenarios.py`, `backend/app/routers/anomalies.py` (edited) | D.6 endpoints; `bootstrap?run_id=&tick=`; run anomalies routed to the engine |
| Tests | `backend/tests/test_engine.py`, `backend/tests/test_sim_api.py` (new); `backend/tests/conftest.py`, `backend/tests/test_database.py` (edited) | Part H engine and API checks |
| Docs | `README.md` | Status, run steps (adds the warm-up), engine tour, deviations |
| Added by this audit | `scripts/reset_dev_db.py`, `docs/PRE_INTEGRATION_AUDIT.md` | Reset tool (dry run by default), this report |
| Applied after review | `.gitignore` (11 lines appended), `backend/app/services/sim/__init__.py` (new, empty), `backend/app/services/anomalies.py` (docstring and one error message) | Approved fixes from section 9 |

**Important for the first commit:** because there is no repository yet, the first commit will contain the
**whole project**, not just these files: 73 files, about 0.93 MB under the current `.gitignore`. Files added
later, such as the ML work, will add to that count. That includes
the earlier slice (models, migration, loader, seed, snapshot API), the data pack and `docs/PYRASENSE_HANDOFF.md`.
See section 7.

---

## 2. Tests: 43 passing, and what they cover

The full suite was re-run for this audit: **43 passed** (7.96 s). The only warning is Starlette's deprecation
notice about `httpx` in its TestClient, which is harmless for now.
Tests use a throwaway SQLite file built by the real migration, loader, seed and warm-up, never
`pyrasense.db`.

### 2.1 Per test

**`test_api.py` (9): demo-snapshot API, from the earlier slice**
| Test | Checks |
|---|---|
| `test_bootstrap_shape` | Bootstrap keys, 4,096 row-major terrain cells and shade values, 72 weather hours from 2021-03-12T00:00Z (index 62 = 14:00Z), 13 devices, zone/unit order, simulated detections, anomaly order |
| `test_anomaly_json_contract` | W-01 JSON shape: location, nearby devices, evidence E1–E5, log steps, `note` omitted when null |
| `test_monitoring_request_on_w07` | CT-15 unreachable, CT-09 requested, W-07 becomes `investigating`, requests stay `pending` |
| `test_verify_rules` | W-07 → 409; W-01 → 200 with INC-0001 and FA-0001, plus an audit row; a second verify → 409 |
| `test_dismiss_rules` | Bad reason → 422, already dismissed → 409, valid dismissal writes its log note |
| `test_not_found_uses_error_format` | `{"error":{"code","message"}}` on 404 |
| `test_cors_allows_vite` | `http://localhost:5173` is allowed |
| `test_health` | API connected with SQLite, risk model connected, static rows passed through |
| `test_risk_and_allocation_endpoints` | 4,096 risk cells (`modelled`), plans A and B, budget units only, hour 72 → 422 |

**`test_database.py` (8): schema, loader and seed**
| Test | Checks |
|---|---|
| `test_migration_created_every_table` | Alembic creates 40 tables (SQLite) |
| `test_counts_after_load` | Spec counts: 4,096 / 1,416 / 1 + 3 detections / 13 / 7 / 4 / 3 / 5 / 1 config / 4 anomalies / 28 steps (snapshot only) |
| `test_warmup_baselines` (new) | Four `simulated_warmup` baselines, one per species, each positive with a range |
| `test_each_anomaly_has_exactly_seven_steps` | Snapshot and run anomalies |
| `test_loader_and_seed_are_idempotent` | Loader + seed twice leaves the counts unchanged |
| `test_provenance_everywhere` | No null provenance in any table; seeded rows `simulated`, terrain `observed`, weather `modelled` |
| `test_cameras_only` | Only camera traps and thermal cameras; no `smoke`/`temperature` evidence; status mix 8/2/2/1 |
| `test_terrain_is_row_major_and_real` | Row-major order, hillshade and aspect ranges, class fractions sum to 1 |

**`test_models.py` (6): ported models**
| Test | Checks |
|---|---|
| `test_js_round_matches_javascript` | Half-up rounding like JS `Math.round` |
| `test_classify_thresholds` | Risk class boundaries |
| `test_risk_factors_sum_to_one_and_water_is_zero` | Factors sum to 1 and water scores 0, **on synthetic cells** |
| `test_eta_formula_and_slope_term` | F.2 ETA, +12 min on steep slope for engines and tenders only |
| `test_plans_respect_order_and_shortages` | Plan A order; uncovered zone reason |
| `test_state_machine` | Forward-only transitions, final states, contradiction doesn't promote |

**`test_engine.py` (13): Part S in memory, on the test DB's world**
| Test | Checks |
|---|---|
| `test_determinism_hash_events_metrics` | Two runs with seed 42 (different run ids): equal `state_hash()` at every tick, equal events and metrics |
| `test_seed_changes_the_world` | Seed 43 gives a different end state |
| `test_replay_with_operator_actions_in_memory` | Uneven steps (3, 1, 10, 5, 7, 9) with live verifies equal a replay that queues the same actions |
| `test_variant_isolation` | Four policy variants keep identical hashes until the first policy-driven event |
| `test_fire_exactness_against_f3_spread` | Engine fire = F.3 `spread()` within 1e-6 (override weather and soil, dispatches forced at minute 0) |
| `test_no_fire_no_fire_alarms` | No ignition → no satellite/thermal alerts, 0 ha, no satellite detection |
| `test_herds_flee` | H-1's distance to the fire grows over the 6 ticks after it starts fleeing |
| `test_satellite_timing` | Every satellite detection falls in a tick containing an overpass |
| `test_false_positive_disturbance` | Seeds 1–20: people detected; contradicted anomalies dismissed (`Human activity`) and counted false; no anomaly becomes a fire on movement alone |
| `test_signals_gate_pathways` | `signals=["satellite"]` → no anomalies, satellite-only alerts |
| `test_truth_isolation_grep` | `detector.py` never mentions truth fields |
| `test_performance_72_ticks` | 72 ticks in under 10 s (measured 0.04 s) |
| `test_spread_rejects_water_cells` | Water is unburnable and spread from water is empty, **on a synthetic grid** (see section 3) |

**`test_sim_api.py` (7): spread and simulation endpoints over HTTP**
| Test | Checks |
|---|---|
| `test_spread_valid_run` | Response keys, 4,096-long arrays with `null`, `areaByHour`, same budget for both strategies, `GET /spread-runs/{id}` round trip |
| `test_spread_validation` | Outside grid → 400; wind/RH/horizon bounds → 422; unknown run → 404 |
| `test_sim_config_list_and_validation` | Create → 201, duplicate → 409, and nine 422 cases each naming the field |
| `test_batch_run_persists_and_is_deterministic` | Batch done in under 10 s, metrics deterministic across runs, events equal, 73 frames, metrics shape, run listing, `state?tick=30`, tick out of range → 400, advance/verify on a batch run → 409 |
| `test_bootstrap_for_a_run` | Run bootstrap: 72 weather rows with NOW = the run's hour (09:00Z at tick 30), 13 devices, 7 units, `sim-run` dataset row, `sim` block |
| `test_interactive_run_actions_and_replay` | Interactive create, advance bound 37 → 422, verifying an alert and dismissing an anomaly through the public endpoints, repeat dismiss → 409, restart simulation (live engine dropped) → rebuilt by replay to the same hash, no duplicate events, run to done |
| `test_comparison_summary_n10` | Bad variant policy → 422; 4 variants × 10 seeds = 40 runs; a summary for every S.9 metric with `n = 10` (measured 2.4 s) |

### 2.2 Line coverage (measured)

Measured with Python's standard-library `trace` module, so no packages were installed and the output stayed
in the scratch folder. **`backend/app`: 4,075 of 4,342 executable lines = 93.9 %.** This is a line count only,
not branch coverage.

| Module | Covered |
|---|---|
| `sim/engine.py` | 90.4 % (490/542) |
| `sim/service.py` | 89.1 % (410/460) |
| `sim/cameras.py` | 94.1 % |
| `sim/wildlife.py`, `sim/detector.py`, `sim/persist.py`, `sim/response.py`, `sim/satellite.py`, `sim/metrics.py` | 98–99 % |
| `spread.py` | 93.9 % |
| `routers/scenarios.py` | 72.1 % |
| `routers/anomalies.py` | 83.3 % |
| models | ~99 % |

### 2.3 Not exercised by any test

From the coverage gaps:

- **Engine:**
  - satellite evidence attaching to an anomaly (`engine.py` 397–400)
  - monitoring requests to an **offline** camera inside a run (278–285)
  - **alert dismissal**, and the alert↔anomaly dismissal cascade (486–494)
  - operator `dispatch` and `set_strategy` actions (534–542). No endpoint exposes them yet.
  - camera fog false-positive smoke (`cameras.py` 156–163)
  - spread placement in front of a **threatened asset** (`spread.py` 132–138). No test fire reaches an asset.
- **API:**
  - `POST /sim-runs/{id}/alerts/{alert_id}/dismiss`
  - `POST /anomalies/{id}/monitoring-requests` on a **run** anomaly, including its 400 cases
  - `GET /scenarios/{sid}/audit`, `/anomalies`, `/cameras`, `/datasets`
- **Failure paths:**
  - a batch run that raises (stored as `failed`, returns 500)
  - a comparison that fails
- **Part H items not covered:**
  - TypeScript parity (needs Parth's frontend)
  - `alembic upgrade` on **Postgres** (no Postgres on this machine)
  - "risk factors sum to 1 for every cell": tested on synthetic cells, not all 4,096 real ones
  - "spread on water → 400" over HTTP: impossible on this map (section 3)
  - all end-to-end frontend checks

---

## 3. Water on the real map

**Finding: there is no water anywhere in the grid. This is a fact of the source data, not a masking bug.**

| Check | Result |
|---|---|
| Delivered `terrain.csv` | `water_fraction` max 0.000 (0 of 4,096 cells); `wetland_fraction` max 0.000. Majority classes: tree 3,685, grass 334, built 62, cropland 15 |
| Cached raw WorldCover window (grid + 600 m margin, 829 × 840 px at 10 m) | 2 water pixels in total, both in the margin outside the grid |
| Wider read-only look at the public ESA WorldCover 2021 COG (grid + 15 km, read in memory, nothing saved) | Nearest water pixel is **675 m** outside the grid's south-west edge (11.4658 N, 76.4280 E); 13 water pixels within 1 km, 356 within 5 km, ~98,700 within 15 km (a large water body 10–15 km away) |
| Processing | `prepare_public_data.py` reads WorldCover at 10 m with nearest-neighbour and computes per-cell class shares from 100 pixels. Any water pixel inside the grid would show as a non-zero `water_fraction`, so nothing is hidden by the majority rule. The script also fails on unknown codes or nodata (`0`), so there are no holes |

Grid extent: NW 11.5293 N 76.4305 E, SE 11.4712 N 76.4888 E.

**The water code paths exist, but nothing on this map can trigger them:**
- loader maps code 80 → `water`
- `BASE_ROS["water"] = 0` (cannot burn)
- risk `FUEL["water"] = 0`
- `POST /spread` returns 400 for an unburnable ignition
- sim-config create returns 422 for an unburnable ignition
- the seed moves ignitions off water

`test_spread_rejects_water_cells` checks the rule on a synthetic grid.

**Real limitation:** WorldCover only maps water bodies it can see at 10 m. Streams narrower than that, and
seasonal channels, are absent, so the simulated fire crosses them. Herds and units also ignore water (none exists).

**Options (team decision; none applied):**
1. **Accept and document** (recommended for the hackathon). Add an info-level `water_cells: 0` check to
   `validation_report.json`, so it is visible in Data & Health rather than discovered later.
2. **Move the grid** about 1 km south-west to include the water nearest the edge. This breaks every seeded
   position (cameras, herds, zones, assets, ignition) and the handoff's fixed values. Not recommended.
3. **Add a stream / fuel-break layer** from OpenStreetMap waterways. This is a new dataset with an ODbL
   licence, new loader columns and spread changes. A good post-hackathon improvement.

---

## 4. Wildlife anomaly model: why "not_connected", and the rule-based fallback

**Why it shows `not_connected`:**
- The seed writes the static `service_status` table **exactly as the handoff's E.3 table specifies**:
  `Wildlife anomaly model | model | not_connected | Scores are seeded demo values` (handoff line 1335).
- `health.py` only live-checks rows listed in `MODEL_PORTS`, which are currently `Fire risk model` and
  `Spread simulator`. Every other row is passed through unchanged.
- **That wording is still accurate for the demo snapshot.** W-01, W-03, W-05 and W-07 have seeded scores
  (`model_name = "demo_seed"`).
- It is **not** accurate for simulation runs. There, a real rule-based detector runs every tick and stores
  `model_name = "rule_based_detector"`, `model_version = "1.0"` on each run anomaly.

**The current fallback (`backend/app/services/sim/detector.py`, handoff S.5.7, rule-based v1):**
- **Input:** this run's camera-trap observations from the last 18 ticks (3 h), grouped by *labelled*
  species. Each observation carries tick, camera, cell, species, confidence, count and heading. It has **no
  ground-truth fields**; a test enforces this.
- **Baselines:** `species_baselines` rows with `method = 'simulated_warmup'`, from a 7-day no-fire run with
  seed 0 (`python -m app.services.sim.warmup`). The engine refuses to start if they are missing.
  Current values per day: elephant 10.86, chital 1.43, gaur 62.43, wild boar 31.14.
- **Score:** computed per species with at least 3 detections:
  ```
  rate_ratio   = (Σ count in 3 h × 8) / baseline_per_day
  outside_frac = share of detections outside every usual-range polygon
  R            = mean resultant length of headings (0 if < 3)
  agg          = clamp((max count at one camera in 2 h / max(1, baseline/12) − 1) / 4, 0, 1)
  score        = clamp(.35·clamp((rate_ratio−1)/4,0,1) + .30·outside_frac + .20·R + .15·agg, 0, 1)
  pattern      = displacement | aggregation | direction_change | activity_spike
  ```
- **Create / update:** an anomaly is created when `score ≥ 0.5` and no open anomaly of the same species lies
  within 1.5 km; otherwise the open one is updated. **Deviation:** an anomaly closed by the operator still
  absorbs matches for 18 ticks (`detector.suppress_after_final_ticks`). Without this, one herd cluster produced
  up to 14 anomalies in a 12 h run.
- **Never a fire on its own:** the detector only raises anomalies. Only camera smoke, thermal or satellite
  evidence can move an anomaly to `potential_fire`, and only an operator (or the operator policy in batch
  runs) can verify it.
- **Swap-in point for Thakur's ML model:** `detect(window_obs, baselines, open_anomalies, tick, params) ->
  list[AnomalyUpdate]`. **Note:** the handoff's signature has only the first three arguments. `tick` and
  `params` were added so the 1 h / 2 h sub-windows and thresholds stay configurable. An ML model can ignore
  them, or be wrapped.
- **Behaviour (simulation results, uncalibrated):** across seeds 1–20 of the default scenario, 0–4
  anomalies per run, and the first *true* anomaly (one containing a fleeing-herd detection) appears in only
  3 of 20 runs. In this camera layout, the fleeing herd mostly runs away from the camera traps.

**Proposed fix (not applied; your call):** add `"Wildlife anomaly model": "app.services.sim.detector"` to
`MODEL_PORTS`, with a detail such as *"Rule-based v1 (S.5.7) in simulation runs; demo-snapshot scores are
seeded; not trained"*. Alternatively, keep the spec's wording until Thakur's model lands. Changing it means
updating `test_health`.

---

## 5. Development database: leftover records and a safe reset

Inventory taken with SQLite opened **read-only** (`mode=ro`):

| Item | Value |
|---|---|
| File | `backend/pyrasense.db` 4.7 MB + 0.79 MB WAL; `PRAGMA integrity_check` ok; `foreign_key_check` 0 rows |
| Demo snapshot vs `seed.py` | **Unchanged.** W-01 potential_fire, W-03 investigating, W-05 dismissed, W-07 detected; FA-0001 open; the 2 pending W-03 requests; no snapshot incidents |
| Inventory | 13 cameras, 7 units, 4,096 cells, 1,416 weather hours, 7 baselines (3 demo + 4 warm-up), 1 config (CFG-DEMO-NE) |

**Leftover test records:** all created by my smoke scripts and the live check today, nothing else.

| What | Count | Origin |
|---|---|---|
| Simulation runs | 7 (5 batch, 1 interactive, all `done`) | 2× seed-42 batch, 1 interactive with 2 operator actions, 4 runs of a 2 × 2 "smoke test" comparison, 1 live-server smoke test |
| Comparison | 1 ("smoke test") | API smoke script |
| Spread run | 1 (+3 results) | Spread smoke script |
| Rows hanging off those runs | 511 frames, 950 events, 133 metrics, 641 captures + 641 detections, 81 observations, 5 anomalies (+10 camera links, 8 evidence, 35 steps), 11 alerts, 10 incidents, 10 requests, 5 satellite detections, 2 operator actions, 4 comparison links | — |
| Kept on purpose | 16 `audit_log` rows (history), 1 risk run + 2 allocation plans (caches rebuilt on demand) | — |

**Safe reset procedure: `scripts/reset_dev_db.py` (prepared; only its dry run was executed)**

| Command | Effect |
|---|---|
| `.venv\Scripts\python.exe scripts\reset_dev_db.py` | **Dry run** (default): read-only report of the runs, the rows a purge would delete, and a snapshot fingerprint |
| `... --purge-runs --yes` | Deletes all simulation runs, comparisons and spread runs in explicit foreign-key order (reusing `persist.delete_domain`) in **one transaction**. Rolls back if the snapshot fingerprint changes or `foreign_key_check` is not clean. Keeps the audit log and caches |
| `... --rebuild --yes` | Deletes the DB files, then `alembic upgrade head` → loader → seed → warm-up |

Safety rails:
- Both applying modes first write a consistent copy with SQLite's backup API to
  `backend/pyrasense.backup-<UTC>.db`. That name is ignored by git.
- Both refuse if the DB is locked (stop uvicorn first).
- Both refuse any non-SQLite `DATABASE_URL`.
- Without `--yes`, nothing changes.

Verification done for this audit:
- The dry run left the dev DB's SHA-256 unchanged and wrote no backup.
- **Both applying modes were run against throwaway copies in the scratch folder**, via `DATABASE_URL`:
  - purge removed exactly the counted rows, with an identical snapshot fingerprint and a clean FK check
  - rebuild produced a fresh DB with the same fingerprint
- The dev DB was not touched.

**Why not just `DELETE FROM sim_runs`?** Captures, anomalies and alerts are cross-referenced by foreign keys
**without** `ON DELETE CASCADE` (evidence → capture, alert → anomaly, incident → alert). Relying on cascade
order is fragile, and not portable to Postgres.

**Recommendation:** `--purge-runs` if you only want the test runs gone (keeps the history), or `--rebuild`
for a pristine demo database. Both need your approval.

**Applied after review: `--purge-runs` (2026-12-19 17:47 UTC)**
- Before applying, I confirmed that no Python or uvicorn process was running.
- The dry run showed exactly the counts above.
- Purge output: `backup written: backend\pyrasense.backup-20261219T174703Z.db` (5.1 MB, ignored by `*.db`),
  then `purge done; demo snapshot unchanged; foreign_key_check clean`.
- Dry run afterwards: 0 simulation runs, and 0 in every purge count, with an identical snapshot fingerprint.
  The fingerprint covers W-01 potential_fire, W-03 investigating, W-05 dismissed, W-07 detected,
  FA-0001 potential_fire, the 2 pending W-03 requests, and an inventory of 13/7/4096/1416/7/1.
- Kept as planned: 16 audit rows, 1 risk run, 2 allocation plans.
- Read-only `PRAGMA integrity_check` returned ok on both the purged DB and the backup. The backup still
  holds the 7 runs.
- `--rebuild` was not used.

---

## 6. Environment variables and secrets

| Variable (`backend/app/config.py`) | Default | Used by |
|---|---|---|
| `DATABASE_URL` | absolute `sqlite:///…/backend/pyrasense.db` | `db.py`, `alembic/env.py`, reset script |
| `DATA_DIR` | `../data/prepared/nilgiris_public_2021` (resolved from `backend/`) | loader, tests |
| `SCENARIO_ID` | `nilgiris_public_2021` | loader, seed, warm-up CLIs |
| `CORS_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173` | `main.py` (credentials off) |
| `MEDIA_DIR` | `./media` | **unused** (no images in v1) |
| `OPERATOR_DEFAULT` | `duty_operator` | **unused**: request schemas hard-code `"duty_operator"` |

`scripts/prepare_public_data.py` sets only `PROJ_NETWORK=OFF` and GDAL options; no keys are used.
The four sources need no API key: S3 COGs, the Open-Meteo archive, and the FIRMS country archive.

**Secrets scan** (all files outside `.venv` and `data/raw`):
- **No API keys, tokens, passwords, private keys or credential URLs.**
  - The one match is the placeholder `postgresql+psycopg://pyrasense:<password>@…` (commented out in
    `.env.example`).
  - `main.py` logs the DB URL with `hide_password=True`.
- **No personal data or machine paths** in files that would be committed. No name, email,
  `C:\Users\…`, OneDrive or `C:\dev` paths. `manifest.json` contains only public dataset URLs.
- No `.env` exists. The only `.env*` file is `backend/.env.example`. `alembic.ini` has no URL.

**Findings:**
- `.env.example` sets `DATABASE_URL=sqlite:///./pyrasense.db`. That path is **relative to the current
  directory**, so starting the app from the repo root with this `.env` creates `./pyrasense.db` **at the
  root**. Without a `.env`, the absolute default is safe.
  - *Update:* `.gitignore` now excludes `*.db` at any depth, so such a file can no longer be committed.
  - The relative path itself is still in `.env.example`; that is item 8 in section 8, which was not approved.
- A failing batch run returns the exception text in its 500 message, and stores it in `sim_runs.error`.
  That is fine for local development; trim it before any shared deployment.

---

## 7. `.gitignore`

**Confirmed:** `.env` is excluded at every depth (`.env`, `backend/.env`, `frontend/.env`). So are the dev DB
and its WAL/SHM files, the reset backups, `.venv/`, `__pycache__/`, `.pytest_cache/`, `data/raw/` (8.9 MB of
caches), `backend/media/`, `node_modules/` and `dist/`.

This was checked by evaluating the rules with git's matching semantics in a script, because git was not to be
run. Run `git check-ignore -v <path>` after initialising to confirm.

Under the current rules the first commit would contain **73 files, about 0.93 MB** (including the two audit
files and the new `sim/__init__.py`), with no binary or secret files.

**Gaps found: fixed after review.** I re-checked with the checker extended for `!` negation:
- The last matching pattern wins.
- A file inside an ignored directory cannot be re-included.

| Path | Ignored before | Ignored now (rule) | Risk that was closed |
|---|---|---|---|
| `.env.local`, `frontend/.env.local`, `backend/.env.production` | No | **Yes** (`.env.*`) | Vite's local env files would be committed |
| `backend/.env.example`, `frontend/.env.example` | No | **No, on purpose** (re-included by `!.env.example`) | — |
| `pyrasense.db` / `pyrasense.db-wal` at repo root, `scripts/pyrasense.db`, `backend/backups/old.db` | No | **Yes** (`*.db`, `*.db-*`) | A database could be committed (see the `.env.example` finding) |
| `.claude/settings.local.json` | No | **Yes** | Personal tool settings |
| `.vscode/`, `.idea/`, `*.log`, `.coverage`, `htmlcov/`, `*.sqlite` | No | **Yes** | Noise |

`.claude/settings.json` (shared project settings, if the team adds one) is deliberately still committed.

**Additions (applied after review; the original 12 lines are kept above them):**
```gitignore
.env.*
!.env.example
*.db
*.db-*
*.sqlite
*.log
.coverage
htmlcov/
.claude/settings.local.json
.vscode/
.idea/
```

---

## 8. Outstanding issues

**Before the first commit (recommended):**
1. ~~Extend `.gitignore` as in section 7.~~ **Fixed** (section 7).
2. ~~Add an empty `backend/app/services/sim/__init__.py`.~~ **Fixed.** Every other package has one. Before
   this, `sim` worked only as an implicit namespace package, which packaging tools (`find_packages`) and some
   type checkers skip.
3. Decide whether `docs/PYRASENSE_HANDOFF.md` (126 KB team spec) belongs in the repo. That is fine for a
   private team repo; check with the team if the repo will be public.
4. ~~Decide whether to reset the dev DB (section 5).~~ **Done:** `--purge-runs`, with a backup (section 5).

**Should fix soon:**
5. ~~Stale text in `backend/app/services/anomalies.py`.~~ **Fixed.** The docstring used to say run actions
   were "queued and applied at the next tick". It now says that `routers/anomalies.py` routes them to
   `sim.service.run_action`, and that the live engine applies each one at once, as tick current+1
   (`Run.apply_now`), recording it in `sim_operator_actions` for replay.
   `_snapshot_only`'s 409 `STATE_CONFLICT` message no longer claims interactive runs are unavailable. It now
   says run-anomaly actions are applied by the simulation engine through the `/anomalies/{id}/...` endpoints.
6. Wildlife health row wording (section 4).
7. Tests for the paths in section 2.3, especially alert dismissal, run monitoring requests through
   `/anomalies/…`, satellite evidence on anomalies, and an asset-threatening fire.
8. `.env.example` relative SQLite path (section 6). Make it absolute or drop the line, since the default works.
9. Unused settings `MEDIA_DIR` and `OPERATOR_DEFAULT`: wire them up or remove them.

**Known limits (document, don't block):**
10. **TS parity** and **Postgres migration** are untested here (no frontend, no Postgres on this machine).
11. **One process only:** live interactive runs and the replay cache live in process memory. Run uvicorn with
    one worker. A `--reload` restart is safe, because runs are rebuilt by replay (tested).
12. **Terrain caches:** `routers/spread.py` and `sim/world.py` cache terrain per process. Restart the server
    after re-running the loader.
13. **SQLite writes from a background comparison** contend with other writers. The 30 s busy timeout and WAL
    make this fine for a demo; Postgres removes it.
14. **No water on this map** (section 3). The wildlife pathway rarely detects the fire in the default layout
    (section 4). Both are simulation results under uncalibrated parameters.
15. Starlette's `httpx` TestClient deprecation warning. Harmless; revisit when upgrading Starlette.

---

## 9. Approvals

You approved "fixes + purge runs" on 2026-12-19. These were applied and verified:

- [x] Apply the `.gitignore` additions. The 12 original lines were kept and the 11 lines from section 7
      appended. Ignore check: 73 files to commit; `backend/.env.example` re-included; every gap in section 7
      now ignored.
- [x] Add `backend/app/services/sim/__init__.py` and fix the stale anomaly-service text. Full suite after the
      change: **43 passed**.
- [x] Reset the dev DB with `--purge-runs`. Backup at `backend/pyrasense.backup-20261219T174703Z.db`; 7 runs,
      1 comparison and 1 spread run removed; demo snapshot unchanged; foreign-key check clean. `--rebuild`
      was not used.
- [ ] Initialise git and make the first commit (73 files; `.env.example` only, never `.env`). **Not done:
      this still needs your approval.**

Still open, not approved: item 3 (handoff doc in the repo) and items 6–9 in section 8, which include the
wildlife health row wording and the `.env.example` relative path.
