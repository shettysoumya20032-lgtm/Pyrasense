# PYRASENSE — frontend

*See the signals before the flames.* Wildfire intelligence website for the Nilgiris study area: a scroll-driven story site and an operational command centre with a 2D map, a 3D view and a time-stepped simulation engine.

It runs on the **PYRASENSE database** (`../database/pyrasense_demo.db`, SQLite). Terrain, land cover and weather in it are real public data (Copernicus DEM GLO-30, ESA WorldCover 2021, ERA5 via Open-Meteo). Cameras, units, herds, anomalies and every simulation are simulated and labelled SIMULATED. No backend, API key or internet connection is needed: the local Vite server reads the database file itself.

## Run it

Needs Node.js 22.13 or newer (it uses the built-in `node:sqlite`). Tested on Node 24.

```powershell
cd frontend
npm install
npm run dev
```

Open http://127.0.0.1:5173. The top bar should say **REAL LANDSCAPE · SIMULATED EVENTS**. If it says **UI DEMO · SIMULATED DATA**, the database was not found; the Data page says why.

| Script | What it does |
|---|---|
| `npm run dev` | Development server, reads the database |
| `npm run build` | Type check + production build into `dist/` |
| `npm run preview` | Serves the production build, still reads the database |
| `npm run typecheck` | TypeScript check only |
| `npm run sim:test` | Simulation engine self-test on the demo data (9 checks) |
| `npm run grid:test` | Whole pipeline, including both 3D views, on 64×64, 40×90 and 100×72 maps with messy data |
| `npm run db:test` | Whole pipeline on a copy of the real database, including saving runs and a live disruption (43 checks) |
| `npm run wind:test` | Wind Shift on the real database: disruptions without a restart, replanning, determinism (17 checks). Add `-- --study` for the 10-seed original-vs-adaptive table |

## Where the data comes from

| Setting | Effect |
|---|---|
| default (`VITE_DATA_SOURCE=database`) | Reads the database through `/api/*` on the local server |
| `VITE_DATA_SOURCE=mock` in `frontend/.env` | Built-in demo data only (`src/data/mock.ts`) |
| `PYRASENSE_DB=<file>` in the shell | Use another SQLite file with the same schema |
| `PYRASENSE_SCENARIO=<id>` in the shell, or `?scenario=<id>` | Pick a scenario when a file holds several |

**Saving.** On first start the server copies `pyrasense_demo.db` to `pyrasense_local.db` and writes only to the copy, so the shipped file never changes. To start fresh, stop the server and delete `pyrasense_local.db`. If the copy is from an older database revision (its `alembic_version` differs), the server renames it to `pyrasense_local.before-<revision>.db` and makes a fresh copy, so saved runs are kept but never mixed into the new schema.

- **A run:** every run that finishes in **Simulate** is saved to `sim_runs`, `sim_frames`, `sim_events`, `sim_metrics` and `sim_operator_actions`.
- **A comparison:** every strategy comparison is saved to `sim_comparisons` and `sim_comparison_runs`.
- **Config ids:** a run of one of the database's own scenarios (`CFG-DEMO-NE`, `CFG-WIND-SHIFT`) is saved under that id. Built-in scenarios, or a moved fire start, are saved as `web-…` configs, with their scheduled disruptions in the `disruptions` column.
- **Live disruptions** you inject during a run are saved as `disrupt` rows in `sim_operator_actions`, with the full disruption in `payload`. An older database without that column or action is refused with a clear error instead of being written half-way.

Static hosting (only `dist/`, no Node server) has no database, so it shows the demo data and says so.

### Local API (server/pyrasenseDb.mjs)

| Route | Returns |
|---|---|
| `GET /api/health` | `{ ok, db_file, scenario, counts }` |
| `GET /api/bootstrap` | Everything the site needs: terrain, hillshade, weather for the replay window, detections, anomalies with evidence and history, cameras, units, zones, assets, datasets, services, herds, simulation configs, and `meta` (scenario, sources, row counts, saved runs) |
| `GET /api/sim-runs` | `{ runs, comparisons }`, newest first |
| `POST /api/sim-runs` | Saves one run. Body: `{ scenario_id, config, policy, seed, frames, events, metrics, operator_actions, fire_arrival_min, … }` → `{ run_id, config_id }` |
| `POST /api/sim-comparisons` | Saves a comparison. Body: `{ scenario_id, config, seeds, variants[{ name, policy, stats, runs }] }` → `{ comparison_id, runs }` |

Saves are one transaction each. The database's own constraints refuse bad rows (for example a run shorter than an hour), and a refused save leaves nothing behind. The save payload is built in one place, `src/sim/persist.ts`, which the website and `db:test` share.

**Every dataset is checked on load** (`src/utils/sanitize.ts`): unknown land, unit and camera names are mapped, gaps are filled, and anything outside the study area is dropped. Repairs are listed on the Data page. The real database needs none.

## Two experiences, one design system

| Route | What it is |
|---|---|
| `#/` (default) | **Story site**: a scroll-driven explanation of the whole system in 12 sections. Lives in `src/story/` and draws from the same data and models as the command centre. |
| `#/command/<mode>` | **Command centre**: the operational workspace. Lazy-loaded. |

### Motion

- GSAP + ScrollTrigger only read scroll progress and drive reveals. Pinning uses CSS `position: sticky`. Scroll is never hijacked.
- All motion is inside `gsap.matchMedia('(prefers-reduced-motion: no-preference)')`.
- Canvas stages redraw only when their scene changes and only animate while on screen.

### Design tokens (`src/index.css`, `src/theme.ts`)

- **Colours:** surfaces are near-black and graphite. Forest green, olive, stone and warm off-white are used for nature and text.
- **Functional colours, one meaning each:** cyan = cameras and monitoring, amber = warning and simulated, orange = elevated risk, red = critical or uncovered, blue = water and moisture, violet = model output.
- **Type:** Geist (UI), Geist Mono (data), Instrument Serif (display).

## Command centre modes (one persistent map)

| Key | Hash | Mode |
|---|---|---|
| 1 | `#/command/control` | Mission control: attention queue, highest-risk zones, camera network |
| 2 | `#/command/wildlife` | Wildlife early warning: anomaly list, evidence, 7-step investigation log, verify / dismiss |
| 3 | `#/command/fire` | Fire intelligence: click a cell to see why it got its risk class |
| 4 | `#/command/resources` | Resource command: plan A vs B, ETAs, assignment reasons, coverage gaps |
| 5 | `#/command/scenario` | Scenario lab: pick ignition, set weather, compare baseline vs optimised spread |
| 6 | `#/command/simulation` | Live simulation: the time-stepped engine (fire, herds, cameras, satellites, operator, units), 2D or 3D, Wind Shift disruptions and replanning, strategy comparison. Runs are saved to the database. |
| 7 | `#/command/data` | Data and system health: database, data check, provenance of every dataset, services, cameras, and the trained wildlife movement model's test results |

**2D or 3D on every map page.** The **2D map / 3D view** switch at the top left of the map works on every page except Data.
- **Live simulation:** the 3D view follows the engine, with real day and night lighting.
- **Other pages:** the 3D view (`src/three/Map3D.tsx`, built by `src/three/mapView.ts`) shows the same data as the 2D map and follows the same Layers panel and timeline:
  - the base layer is draped on the ground and tinted into the trees;
  - cameras, units and anomaly rings appear as on the 2D map;
  - detected animal groups stand at their anomaly locations, with tracks and usual ranges;
  - satellite footprints and zone outlines are drawn on the ground;
  - Units shows the selected plan's routes and coverage;
  - Scenario lab shows the predicted spread and fire lines at the playback minute.
- **Lighting on the other pages:** it never goes fully dark, so the data stays readable at night; the clock still says night.
- **Animal figures:** they mark where cameras detected a group. Their number is not a head count.

The built-in scenarios were written for the demo map. On the real terrain and weather, fires usually stay smaller, because humid nights and light wind slow them down. The night fire, for example, dies out at about 2 ha, so a run can differ from its description. The scenario panel says this. **Compare strategies** shows the range over many seeds.

## Wind Shift: disruptions mid-run and adaptive replanning

A port of the backend team's Python design ([docs/WIND_SHIFT.md](../docs/WIND_SHIFT.md)) into the browser engine (`ENGINE_VERSION` 1.1).

- **Scenario.** *Wind Shift: reversal, unit failure, second fire* comes from the database (`CFG-WIND-SHIFT`). At T+4:00 the wind reverses and rises to 8 m/s, Engine 1 fails, and a second fire starts south-west of the settlement. A built-in copy is used when the database has none.
- **Disrupt now.** During a run you can reverse or turn the wind, raise gusts, fail any working unit, or start a fire by clicking the 2D map. A disruption applies at the start of the next step. Nothing restarts: burned ground and built line stay, and a failed unit keeps the line it already built and is never sent again.
- **Replanning** (Setup › *When things change*). *Original plan*: units already working stay put; only idle units go to a new fire. *Adaptive*: after a wind change, a lost unit, a newly reported fire, or wind drift of 45° or 30 % since the last plan, the planner groups the reported fires into fronts, forecasts 3 hours ahead and moves units between fronts when that saves at least 1 ha (50 ha counted per newly threatened place). It only plans around fires the system has detected.
- **What you see.** *Fronts, disruptions and replans* lists each front with its units, each disruption (wind before and after, failed units, new fires) and each replan (who moved where, and the forecast before and after). Failed units stay on the 2D and 3D maps, marked failed. The fire chart marks the disruption.
- **Compare › Original vs Adaptive** runs the same scenario over many seeds with only the replanning changed, and counts seed by seed how often adaptive burned less after the disruption. On the Wind Shift scenario with seeds 1–10, this engine gives a median of 82 ha burned after the disruption with the original plan and 43 ha with adaptive, lower on all 10 seeds. These are results of this browser engine under its assumptions. The backend team's Python engine reports its own numbers in WIND_SHIFT.md; the two engines are not identical, so the numbers differ.

## Where things live

```
server/pyrasenseDb.mjs  local API: reads the SQLite database, saves runs (Vite plugin, plain JS)
src/
  config.ts            app name, study-area grid and time window (set from the database on load)
  types/index.ts       shared data types
  data/mock.ts         seeded demo data (fallback and tests)
  services/source.ts   loads the database once at start-up, or falls back to demo data
  services/api.ts      data check, peak risk, saving runs
  state/store.tsx      app state (mode, time, selections)
  sim/                 simulation engine, comparison, persist.ts (save payloads), tests
    replan.ts, fronts.ts  Wind Shift: fronts, forecasts and the adaptive replanner
  data/ml/             the wildlife model's results, extracted from ai_engine/ reports (Data page)
  three/               3D view (three.js)
  utils/               risk scoring, allocation, spread model, data check, geo helpers
  components/          ui kit, shell, map, map chrome, bottom dock
  modes/               one panel per command-centre mode
  story/               story site
```

## Honesty rules built into the UI

- Every dataset carries a provenance tag (`observed` / `modelled` / `historical` / `simulated`), and the UI shows it. With the database, terrain and land cover are `observed`, weather is `modelled` (ERA5) and everything else is `simulated`.
- Soil moisture is one area-wide ERA5 value, not a per-cell measurement, and the map legend says so.
- Risk class (fill colour) is shown separately from confidence (hatching / chip).
- A wildlife anomaly is never shown as a fire. It becomes "potential fire" only with corroborating evidence, and only an operator can verify an incident.
- Camera monitoring requests are simulated. No hardware is contacted.
- Resource shortages and uncovered zones are always shown.
- Wildlife anomaly scores in the simulation and the demo database are seeded values. The trained movement model is shown with its own test results on the Data page, including its main negative result (no reliable link to real fires), and is labelled as not connected to the simulation.

## Design credits

Interaction ideas were studied on [Animate UI](https://animate-ui.com) (word-by-word blur-in headline), [React Bits](https://reactbits.dev) (scroll-revealed text), [Bencho](https://bencho.dev) and [BoardUI](https://www.boardui.com) (dashboard density). Everything here was written from scratch; no component code from those libraries is included.

Several controls take their visual pattern from community components on [Uiverse](https://uiverse.io): the bevelled segmented control, the physical toggle switch, the flat option group, the radio rail and the radar loader. They were rewritten for this design system. No Uiverse code was copied.
