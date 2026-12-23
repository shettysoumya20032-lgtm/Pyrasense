# PYRASENSE: debugging guide

This is for whoever debugs the project next. It lists how to run everything, what was checked and how, what was not checked, and the known problems and suspects. Read [README.md](README.md) first for the folder map.

PYRASENSE is a wildfire monitoring demo for a 24-hour hackathon. The landscape is real public data (Nilgiris, India, 64 × 64 cells of 100 m). Everything that happens on it (fires, animal herds, cameras, satellite passes, alerts, operators, fire crews) comes from a **simulation**. Keep that honest while you fix things:

- Every simulated value is labelled SIMULATED in the UI.
- Never present a simulation number as real-world performance. Write "in this simulation".
- Do not invent data, model accuracy or test results.
- Never commit `.env` files. Only the `.env.example` files are meant to ship.

## 1. Run it

### Website (Node only, no Python)

The tested Node version is v24 (it needs the built-in `node:sqlite`).

```powershell
cd frontend
npm ci
npm run dev
```

Then open http://127.0.0.1:5173.

- The dev server reads `database/pyrasense_demo.db` through `frontend/server/pyrasenseDb.mjs`, a Vite plugin serving `/api/*`.
- It writes runs only to a working copy, `database/pyrasense_local.db`, which it creates on first start.
- Delete that copy to start fresh.

| Check (from `frontend/`) | Result on the zipped code |
|---|---|
| `npm run build` | passes: type check plus build. Vite warns that one chunk is over 500 kB (three.js); that is a warning, not an error |
| `npm run sim:test` | 9 checks pass. Engine self-test on the built-in demo data: determinism, fire exactness, alert pathways |
| `npm run db:test` | 43 checks pass. Whole pipeline on a copy of the real database: load, every scenario, saving runs, comparisons, a live disruption, bad saves refused |
| `npm run wind:test` | 17 checks pass. Wind Shift on the real database: no restart, burned cells never come back, failed unit never reused, no teleporting, unique front ids, determinism, live = scheduled disruption |
| `npm run wind:test -- --study` | Adds the 10-seed Original vs Adaptive table |
| `npm run grid:test` | 73 checks pass, on 64×64, 40×90 and 100×72 maps with deliberately messy data, both 3D views included |

These were run on this machine on 2026-12-20, from a fresh unzip of the previous zip with identical code. Since then only this guide and two README lines changed, and `backend/pyrasense.db` was added to the zip.

### Backend (Python, optional)

This is the backend team's code, merged in unchanged. **It was not run or tested during the merge.** Their README says 63 backend and 15 `ai_engine` tests pass; nobody here has checked that.

```powershell
py -3.12 -m venv .venv
.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
cd backend
..\.venv\Scripts\python.exe -m pytest -q
..\.venv\Scripts\python.exe -m uvicorn app.main:app --port 8000
```

Notes:

- `backend/pyrasense.db` is the same file as `database/pyrasense_demo.db` (same SHA-256 hash).
- No `.env` is needed.
- API docs are at http://localhost:8000/docs.
- The `ai_engine` tests run from the repo root: `.venv\Scripts\python.exe -m pytest ai_engine\tests -q`.

### Older data checks (Python standard library only)

```powershell
python -I -m unittest discover -s tests -v
```

9 tests pass. They check `data/prepared/nilgiris_public_2021_v1/`, the older pack (see 4.4 below).

## 2. How the pieces fit

```
data/prepared/nilgiris_public_2021/  --(backend loader)-->  database/pyrasense_demo.db  (SQLite, Alembic 5b1f3c9d2e7a, 40 tables)
                                                                    |
                         frontend/server/pyrasenseDb.mjs  <---------+  reads bootstrap, writes sim_runs / sim_frames / sim_events /
                         (Vite plugin, /api/*)                         sim_metrics / sim_operator_actions / sim_comparisons
                                   |
frontend/src/services/source.ts -> api.ts (data check: utils/sanitize.ts) -> state/store.tsx -> modes/*, components/maps/*, three/*
                                   |
frontend/src/sim/  browser simulation engine, ENGINE_VERSION 1.1 (a TypeScript port of backend/app/services/sim/, Python 1.1)
```

- The website never calls the Python backend. Both engines read the same database.
- The two engines are meant to follow the same rules but are **not numerically identical**. The same seed gives different numbers in each.

### Key files

| Area | Files |
|---|---|
| Engine step order | `frontend/src/sim/engine.ts` (`step()`, `applyDisruption()`, `tickWeather()`) |
| Fire spread | `frontend/src/sim/fire.ts` (arrival-time heap; `reweather`, `cutLine`, `forecast`) |
| Crews and dispatch | `frontend/src/sim/response.ts` (`dispatch`, `assignUnit`, `releaseUnit`, `failUnit`, `moveUnits`) |
| Fronts and replanning | `frontend/src/sim/fronts.ts`, `frontend/src/sim/replan.ts` |
| Parameters | `frontend/src/sim/params.ts` (`PARAMS.replan`, scenarios, comparison variants) |
| Metrics | `frontend/src/sim/metrics.ts` |
| Live UI and saving | `frontend/src/sim/SimProvider.tsx`, `frontend/src/modes/Simulation.tsx`, `frontend/src/sim/persist.ts` |
| Database server | `frontend/server/pyrasenseDb.mjs` (+ `.d.mts` types) |
| Model results page | `frontend/src/modes/ModelResults.tsx`, `frontend/src/data/ml/wildlifeModel.json` (extracted from `ai_engine/` reports) |
| Python engine | `backend/app/services/sim/` (`engine.py`, `response.py`, `replan.py`, `fire.py`, `metrics.py`) |
| Specs | `docs/PYRASENSE_HANDOFF.md` (build spec), `docs/WIND_SHIFT.md`, `docs/DATABASE.md`, `docs/PRE_INTEGRATION_AUDIT.md` |

## 3. What was checked in the browser

These were done by hand in the dev server on 2026-12-20:

- **Simulate › Wind Shift, run to the end:**
  - the disruption at T+4:00 applies;
  - 3 replans run, and 2 crews move;
  - Engine 1 shows as failed on the map;
  - 79 ha burns;
  - the run is saved.
- **Live disruption:** "Fail unit" (Dozer 1) mid-run applies at the next step. It is stored as a `disrupt` row in `sim_operator_actions`.
- **Compare › Original vs Adaptive** (10 seeds): median burned after the disruption is 82 ha with the original plan and 43 ha with adaptive, lower on 10 of 10 seeds. This is the browser engine's result only. The comparison is saved to the database.
- **Data page:** the wildlife model section renders.
- **Story site:** the architecture section renders.
- **Console:** no errors from fresh page loads after the final fix. One React duplicate-key warning (front id `FA-02`) was found and fixed (see 4.2).

## 4. Known problems and suspects

### 4.1 Python engine: two bugs, fixed only in the TypeScript port

1. **Duplicate front ids.** In `backend/app/services/sim/replan.py`, `fronts()` names each burning component after its first linked alert (`"id": linked[0]["id"]`). When a fire line splits a fire, two components link to the same alert, so two fronts share an id. Unit `front` fields and the UI key on that id.
   - The TypeScript fix merges components with the same first alert into one front and remaps the cell attribution label.
   - See `findFronts()` in `frontend/src/sim/replan.ts`.
2. **First dispatch sees unreported fires.** In `backend/app/services/sim/response.py`, `dispatch()` passes the whole forecast to `place_optimised`. Line positions and threatened assets can come from a second fire that no camera or satellite has detected yet, which leaks simulation truth.
   - The TypeScript fix limits the forecast and the asset check to the burning component nearest the alert.
   - See `ownFireMask()` in `frontend/src/sim/fronts.ts`, and its use in `dispatch()` in `frontend/src/sim/response.ts`.

Both need a regression test in `backend/tests/` once fixed.

### 4.2 Fixed during the merge (check they stay fixed)

- **Duplicate React keys** (`FA-02`) in the fronts list and the map markers. The cause is 4.1(1) in the TypeScript engine. Covered by the "front ids are unique at every step" check in `npm run wind:test`.
- **First dispatch planned around the unreported second fire.** The cause is 4.1(2) in the TypeScript engine. It changed the Wind Shift results: before the fix, the two strategies differed by at most 1 ha on every one of the 10 seeds.

### 4.3 Differences between the two engines (not necessarily bugs; worth checking)

- **Sealed fires.** The TypeScript engine *seals* a fire once its built line covers its open edge (containment), so a later wind reversal cannot re-open it. Check what the Python engine does. This changes how strongly the wind reversal matters.
- **Numbers.** `docs/WIND_SHIFT.md` reports the Python engine's study numbers. The website reports its own. Do not mix them.
- **Unit movement.** A unit's position is a straight line from where it was dispatched (`from`) toward its target. `wind:test` checks that no unit moves faster than its speed (the worst case is 91 % of the allowed distance). Road or terrain routing is not modelled.

### 4.4 Data

- **Two data packs.**
  - `data/prepared/nilgiris_public_2021/` is the newer pack. The database was built from it, and it matches the database cell for cell.
  - `data/prepared/nilgiris_public_2021_v1/` is the older pack (manifest schema 1.0). It has the same land cover and elevations within 1 m, but slope differs by up to 17°.
  - `scripts/validate_data.py` only understands the v1 manifest and marks the newer pack INVALID (`manifest: 'schema_version'`). Making the validator accept both formats is open work.
- **Seeded wildlife scores.** Anomaly scores in the database and the simulation are seeded (`wildlife_anomalies.model_name = 'demo_seed'`). The trained model in `ai_engine/` is not connected to either engine. The UI says so.
- **Upgrades of the working copy.** If `database/pyrasense_local.db` has a different Alembic revision from the demo file, the server renames it to `pyrasense_local.before-<revision>.db` and makes a new copy. On Windows this only works while no server has the file open.

### 4.5 UI limits

- **Start a fire, 3D view.** "Start a fire" in the Disrupt now panel works only by clicking the **2D** map. The 3D view has no cell picking.
- **Fractional counts.** In comparisons, the median of a count can be fractional (for example "0.5 places reached" over 10 seeds).
- **Old-load 400 error.** One "Failed to load resource: 400" console error appeared, marked "from an earlier page load", from before the dev server was restarted on the new database. Its cause was not confirmed. It did not recur on fresh loads; saves worked.
- **No linter.** There is no ESLint setup. `npm run typecheck` (strict TypeScript, `noUnusedLocals`) is the only static check.

### 4.6 Not covered by any test

- The Python backend and `ai_engine` (not run here).
- The website against PostgreSQL. Only SQLite is used.
- Mobile layouts of the new Wind Shift panels. They were checked only at a narrow desktop pane and at 1400 × 900.
- A live disruption while the operator is set to "You decide".

## 5. Not in this zip

| Left out | Why | How to get it back |
|---|---|---|
| `frontend/node_modules/` | installed packages | `npm ci` |
| `.venv/` | Python environment | see 1, Backend |
| `ml_audit/` (581 MB) | an earlier, separate ML audit: its own Python runtime and raw datasets, including one under a non-commercial licence | not needed for the project |
| `database/pyrasense_local*.db` | local working copies with test runs | made on first start |
| `.env` files | secrets never ship | copy `backend/.env.example` if needed |
| `tmp/`, root screenshots, the preparation PDF | not part of the code | — |

`archive/before-backend-merge/` *is* included: the files exactly as they were before the backend team's project was merged in, so you can diff what changed.
