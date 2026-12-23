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
| `npm run wind:test` | 21 checks pass. Wind Shift on the real database: no restart, burned cells never come back, exact re-timing at a wind change (with lines, drifting weather and repeated shifts), unreported fires ignored by the replanner, failed unit never reused, no teleporting, unique front ids, determinism, live = scheduled disruption |
| `npm run wind:test -- --study` | Adds the 10-seed Original vs Adaptive table |
| `npm run grid:test` | 73 checks pass, on 64×64, 40×90 and 100×72 maps with deliberately messy data, both plain 3D views included |
| `npm run wildlife:test` | 37 checks pass. The animals page's simulation on the real map of the Nilgiris |
| `npm run lang:check` | All 11 language files are complete (1 line each), then a list of what still shows in English |
| `npm run fire3d:test` | 39 checks pass. The realistic 3D view shows what the simulation says, the buttons over the maps go where they say, and warnings stay readable in a crowd |

These were run on this machine on 2026-12-20, from a fresh unzip of the previous zip with identical code. Since then only this guide and two README lines changed, and `backend/pyrasense.db` was added to the zip.

Re-run on 2026-12-22 after the wind-model fixes in the browser engine (4.1): `npm run build` (same chunk-size warning), `sim:test`, `db:test`, `grid:test` and `wind:test` (21 checks) pass.

Re-run the same evening with the realistic 3D view and the animals page: all of the above pass, and so do 71 backend tests, 41 `ai_engine` tests and the 12 data checks.

Re-run on 2026-12-23 with the new maps, and again after the merge (1a): the build and every website check above pass, and the 12 data checks.
The Python backend and `ai_engine` tests were not run after the merge; their files are exactly those of the 3D version.

### Backend (Python, optional)

This is the backend team's code. It was not run during the merge. On 2026-12-20 it was run from a fresh copy of this folder: 69 backend and 20 `ai_engine` tests pass, the server starts, and the API answers (see `FIXES.md` for what was fixed then).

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
py -3.12 -I -m unittest discover -s tests -v
```

12 tests pass. They check both data packs (see 4.4 below). Use the `py` launcher: on many Windows machines `python` opens the Microsoft Store instead of running Python.

## 1a. The merge of 23 December 2026

Two versions of this project were joined. **From the 3D version** (`PYRASENSE_Nilgiris_3D.zip`): the whole command centre with
the realistic landscape, the animals page, the simulation engine 1.2, the newer AI engine (models 2.0.0 and 2.1.0) and the raw
data. **From ours:** the launch page, the 12 languages, the settings window and the logo. The version before the merge is kept
outside this zip as `PYRASENSE_before_3D_merge.zip`.

- **Two designs, one app.** Both used the same class names for different looks. `frontend/src/dress.ts` therefore puts exactly one
  style sheet into the page (`story/sheet.css` or `command/sheet.css`) and swaps it in the same moment as the page. If something
  looks wrong only after moving between the launch page and the command centre, look there first.
- **Checked against both originals**, picture by picture: 54 of 57 screens of the launch page are unchanged; the other three show the
  new pictures of the command centre and two corrected notes. Below the top bar the 2D map pages are identical to the 3D version.
- **Fixed on the way:**
  - A browser without WebGL 2 got an empty page instead of the command centre. It now says what is missing and the panels keep
    working (`components/maps/MapGuard.tsx`).
  - The story "Two fires, not enough units" had a preset seed (42) with which nobody notices either fire; that happens in about 1 run
    in 40. It now uses the middle run of 40, seed 39.
  - Windows ("Verify", "Dismiss", "How to read") keep the keyboard inside, close with Escape and stand above the whole page, not
    inside the panel (`useDialog` and `Modal` in `components/ui/index.tsx`).
  - On a phone, lifting the finger after "hold to verify" no longer presses what took the button's place (`HoldButton.tsx`).
- **On this laptop** (AMD Radeon 740M, 1536 x 760 at 125 %, medium quality) the 3D view of the command centre runs at 70 to 90 frames a
  second and the animals page at 70 to 130. The first picture needs about 24 MB: open it once before a demo.

## 1b. Scrolling on the launch page, 22 December 2026

The page stuttered while scrolling. Measured with a real mouse wheel down the whole page (46,000 px) in Chrome, 1536 x 760 at 125 %,
on a laptop with an AMD Radeon 740M and a 144 Hz screen. Frames that took longer than 34 ms, and the longest one:

| | before | after |
|---|---|---|
| Finished build, start after 5 s | 29, longest 138 ms | 1, longest 35 ms |
| Finished build, start after 1 s (first 45 % of the page) | 29, longest 278 ms | 4, longest 56 ms |
| `npm run dev`, start after 5 s | 86, longest 430 ms | 3, longest 91 ms |

What caused it, and what to keep in mind:

- **Maps were built in the middle of a scroll** (65 to 113 ms each, and 300 ms for the trees around the fire). They are now built in steps of a few milliseconds, while the page
  stands still if possible (`story/lazy.ts`: `whenNeeded`, `later`, `byFrames`). Write a heavy build as a generator and `yield`.
- **Big pictures went to the graphics card whole** (45 to 180 ms). `story/gpu.ts` sends them in strips (`inStrips`) and gets shaders
  ready in the background (`shadersReady`). The Earth draws every new part once, unseen, before it is needed (`rehearse`).
- **The chapter maps repainted their ground for every bit of a fade** (19 ms, 30 times a second). The painter now paints each layer
  once and the shader mixes them (`layers()` in `story/topo.ts`, `parts()` in `story/stage.ts`).
- **The hills had half a million triangles from any height.** Four versions, picked by distance (`hillDetail` in `EarthStage.ts`).
- **The page was measured or restyled on every frame**: the top bar, the labels, the page colour (ten tall sections repainting; now one
  fixed sheet, `.tint` in `day.css`). Blurred glass over moving pictures cost a tenth of the frames; those panels are solid now.

The very first visit on a computer is rougher, because Chrome and the graphics driver compile and keep what the page needs. Open it
once before a demo. `checkShaderErrors` is off in the launch page's 3D; turn it on while changing a shader.

## 1c. The online version, 23 December 2026

`npm run build:online` (Vite mode `online`) makes the version for Firebase Hosting; the README says how to publish it.

- **Data.** There is no `/api` online. `server/online.mjs` turns the shipped database into a virtual module
  (`virtual:pyrasense-snapshot`), and `services/source.ts` loads it instead of asking the server. In every other build that
  module is empty. `config.ts` › `DATA_SOURCE` says which of the three sources is used.
- **Saving.** `sourceInfo().savesIn` is `'database'`, `'browser'` or `null`. In the browser only the summary the Data page lists is
  kept (`localStorage`, key `pyrasense-runs`, newest 25 runs and 10 comparisons), not the frames and events.
- **Tests.** Section 3c of `npm run db:test`: the online copy holds exactly what the local server sends, it comes from the shipped file
  and not from your own runs, and a run kept in the browser is listed just like the same run in the database.
- **Trying it here.** `npx firebase-tools emulators:start --only hosting --project demo-pyrasense` serves `frontend/dist-online` on port 5000
  without a sign-in. With firebase-tools 15.37.0 on Node 24.19 it did not send the `headers` of `firebase.json`. The real
  site does (checked on 23 December 2026).
- **Checked on the live site** the same day: all three pages on a computer and the command centre at phone size, the launch page scrolled to its
  end and in Tamil, one simulation run saved and still there after a reload, and the link opened in a background tab. No failed downloads.

## 2. How the pieces fit

```
data/prepared/nilgiris_public_2021/  --(backend loader)-->  database/pyrasense_demo.db  (SQLite, Alembic 5b1f3c9d2e7a, 40 tables)
                                                                    |
                         frontend/server/pyrasenseDb.mjs  <---------+  reads bootstrap, writes sim_runs / sim_frames / sim_events /
                         (Vite plugin, /api/*)                         sim_metrics / sim_operator_actions / sim_comparisons
                                   |
frontend/src/services/source.ts -> api.ts (data check: utils/sanitize.ts) -> state/store.tsx -> modes/*, components/maps/*, three/*
                                   |
frontend/src/sim/  browser simulation engine, ENGINE_VERSION 1.2 (a TypeScript port of backend/app/services/sim/, with the Python 1.2 wind-model fixes, docs/WIND_SHIFT.md §4a)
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
| Realistic 3D view | `frontend/src/three/landscape.ts` (what is shown), `place.ts` (where things stand), `open.ts` (falls back to the plain model), `frontend/src/nilgiris/render/` (how it is drawn; `burn.ts` and `blaze.ts` are the fire) |
| 2D map and the buttons over both maps | `frontend/src/components/maps/` (`MapCanvas.tsx`, `aerial.ts`, `MapTools.tsx`, `spots.ts`, `look.ts`), `frontend/src/command/goTo.ts` (one camera for 2D and 3D) |
| Launch page | `frontend/src/story/` (its own style sheet, colours and 3D: `sheet.css`, `theme.ts`, `earth/`, `topo.ts`) |
| Languages | `frontend/src/i18n/`, `frontend/src/components/Settings.tsx` |
| Animals page | `frontend/src/nilgiris/` (`species.ts`, `wildlife.ts`, `view.ts`, `Nilgiris.tsx`) |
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
- **Compare › Original vs Adaptive** (10 seeds): median burned after the disruption is 82 ha with the original plan and 43 ha with adaptive, lower on 10 of 10 seeds. This is the browser engine's result only. The comparison is saved to the database. (That was engine 1.1. With engine 1.2, `npm run wind:test -- --study` gives 83 ha and 43 ha, still lower on 10 of 10 seeds.)
- **Data page:** the wildlife model section renders.
- **Story site:** the architecture section renders.
- **Console:** no errors from fresh page loads after the final fix. One React duplicate-key warning (front id `FA-02`) was found and fixed (see 4.2).

## 4. Known problems and suspects

### 4.1 Python engine: two bugs, now fixed in both engines

Fixed in the Python engine on 2026-12-20 (engine 1.2), with three more wind-model bugs found while checking; see `FIXES.md` and `docs/WIND_SHIFT.md` §4a. Those three (the replanner counting unreported fires, and two `reweather` timing errors) were also in the TypeScript engine; they were fixed there on 2026-12-22 (browser engine 1.2), with checks in `npm run wind:test` that fail on the old code. The original notes follow.

1. **Duplicate front ids.** In `backend/app/services/sim/replan.py`, `fronts()` names each burning component after its first linked alert (`"id": linked[0]["id"]`). When a fire line splits a fire, two components link to the same alert, so two fronts share an id. Unit `front` fields and the UI key on that id.
   - The TypeScript fix merges components with the same first alert into one front and remaps the cell attribution label.
   - See `findFronts()` in `frontend/src/sim/replan.ts`.
2. **First dispatch sees unreported fires.** In `backend/app/services/sim/response.py`, `dispatch()` passes the whole forecast to `place_optimised`. Line positions and threatened assets can come from a second fire that no camera or satellite has detected yet, which leaks simulation truth.
   - The TypeScript fix limits the forecast and the asset check to the burning component nearest the alert.
   - See `ownFireMask()` in `frontend/src/sim/fronts.ts`, and its use in `dispatch()` in `frontend/src/sim/response.ts`.

Both now have regression tests in `backend/tests/test_wind_shift.py`.

### 4.2 Fixed during the merge (check they stay fixed)

- **Duplicate React keys** (`FA-02`) in the fronts list and the map markers. The cause is 4.1(1) in the TypeScript engine. Covered by the "front ids are unique at every step" check in `npm run wind:test`.
- **First dispatch planned around the unreported second fire.** The cause is 4.1(2) in the TypeScript engine. It changed the Wind Shift results: before the fix, the two strategies differed by at most 1 ha on every one of the 10 seeds.
- **"Too many active WebGL contexts. Oldest context will be lost."** (fixed 2026-12-22). A browser lets a page hold about 16 WebGL contexts. Closed 3D views kept theirs until garbage collection (three.js `renderer.dispose()` does not release the context), and every story map ran a WebGL probe that never closed. In the dev server (StrictMode mounts each view twice) the older landing page alone opened 24 contexts, so the browser dropped the oldest; every 2D/3D switch added more. Now every 3D view releases its context when it closes and the probe runs once (`frontend/src/utils/webgl.ts`, used by `story/topo.ts` and `three/scene3d.ts`). Measured in the dev server: 6 live contexts on the landing page (one per 3D view), 1 in the command centre after switching to 3D and back, no warnings. If the browser still takes a context away (a graphics driver reset), a story map switches to its flat version and the command centre's 3D view shows **Restart the 3D view**; both were tested by dropping a context on purpose.

### 4.3 Differences between the two engines (not necessarily bugs; worth checking)

- **Sealed fires.** The TypeScript engine *seals* a fire once its built line covers its open edge (containment), so a later wind reversal cannot re-open it. Check what the Python engine does. This changes how strongly the wind reversal matters.
- **Numbers.** `docs/WIND_SHIFT.md` reports the Python engine's study numbers. The website reports its own. Do not mix them.
- **Unit movement.** A unit's position is a straight line from where it was dispatched (`from`) toward its target. `wind:test` checks that no unit moves faster than its speed (the worst case is 91 % of the allowed distance). Road or terrain routing is not modelled.

### 4.4 Data

- **Two data packs.**
  - `data/prepared/nilgiris_public_2021/` is the newer pack. The database was built from it, and it matches the database cell for cell.
  - `data/prepared/nilgiris_public_2021_v1/` is the older pack (manifest schema 1.0). It has the same land cover and elevations within 1 m, but slope differs by up to 17°.
  - `scripts/validate_data.py` reads both manifest formats (fixed 2026-12-20; it used to mark the newer pack INVALID with `manifest: 'schema_version'`). Both packs report `VALID_DATA_PACK`.
- **Seeded wildlife scores.** Anomaly scores in the database and the simulation are seeded (`wildlife_anomalies.model_name = 'demo_seed'`). The trained model in `ai_engine/` is not connected to either engine. The UI says so.
- **Upgrades of the working copy.** If `database/pyrasense_local.db` has a different Alembic revision from the demo file, the server renames it to `pyrasense_local.before-<revision>.db` and makes a new copy. On Windows this only works while no server has the file open.

### 4.5 UI limits

- **Start a fire, 3D view.** Clicking works on the 2D map and in the realistic 3D view (checked 2026-12-22). In the plain 3D model, which opens for demo data and other regions, only the 2D map can be clicked; the button says so.
- **3D view in a background tab.** Browsers slow down pages that are not in front, so a run seems to stand still there. It goes on when the tab is shown again.
- **3D view, first picture.** It downloads about 24 MB. With a slow connection, open it once before a demo; the browser keeps the files.
- **Fractional counts.** In comparisons, the median of a count can be fractional (for example "0.5 places reached" over 10 seeds).
- **Old-load 400 error.** One "Failed to load resource: 400" console error appeared, marked "from an earlier page load", from before the dev server was restarted on the new database. Its cause was not confirmed. It did not recur on fresh loads; saves worked.
- **No linter.** There is no ESLint setup. `npm run typecheck` (strict TypeScript, `noUnusedLocals`) is the only static check.

### 4.6 Not covered by any test

- The Python backend together with the website: the website never calls it, so nothing tests the two side by side.
- The website against PostgreSQL. Only SQLite is used.
- Phones. The command centre was checked in emulated windows from 325 to 1440 px wide, in 2D and 3D, and the animals page at 390 × 844 (2026-12-22), not on a real phone.
- The speed of the 3D views on integrated graphics.
- A live disruption while the operator is set to "You decide".

## 5. Not in this zip

| Left out | Why | How to get it back |
|---|---|---|
| `frontend/node_modules/` | installed packages | `npm ci` |
| `.venv/` | Python environment | see 1, Backend |
| `design-refs/` | design repositories used as references | links in `THIRD_PARTY_NOTICES.md` |
| `ml_audit/` (581 MB) | an earlier, separate ML audit: its own Python runtime and raw datasets, including one under a non-commercial licence | not needed for the project |
| `database/pyrasense_local*.db` | local working copies with test runs | made on first start |
| `.env` files | secrets never ship | copy `backend/.env.example` if needed |
| `tmp/`, root screenshots, the preparation PDF | not part of the code | — |

`archive/before-backend-merge/` *is* included: the files exactly as they were before the backend team's project was merged in, so you can diff what changed.
