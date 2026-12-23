# PYRASENSE — database and backend build specification

You are building the **database and backend API** for PYRASENSE, a wildfire monitoring web app. A React frontend already exists in `frontend/` and runs on mock data.

**PYRASENSE is simulation-based.** The landscape is real: terrain, land cover and hourly weather come from public datasets. Everything that *happens* on it is produced by a **time-stepped simulation engine** running in 10-minute steps:

- a fire ignites and spreads
- animal herds move and flee
- cameras detect animals, smoke and heat
- satellites pass overhead
- the system raises wildlife anomalies and fire alerts
- an operator verifies them
- firefighting units are dispatched and build fire lines

The database stores simulation **configurations**, **runs**, their **tick-by-tick state** and their **measured outcomes**, so different strategies can be compared on identical conditions. That comparison is the product's "measure the improvement" step.

Your job:

> **Update (2026-12-19): a working TypeScript engine now exists.** `frontend/src/sim/` runs the whole simulation in the browser (the **Live simulation** screen, key 6). It is the **reference implementation** for Part S: where this document and that code disagree on a number or rule, **the code wins**. Port it to Python file by file (`rng`, `fire`, `wildlife`, `cameras`, `satellite`, `detector`, `investigation`, `response`, `metrics`, `engine`, `compare`), keep `params.ts` values exactly, and match its outputs with `npm run sim:test` (in `frontend/`) as the oracle. Part A is already done.

> **Update (2026-12-20): backend merged.** The backend team's project is now in this repository: `backend/` (FastAPI, 40 tables, Alembic `5b1f3c9d2e7a`, Python engine 1.1), `ai_engine/` (wildlife movement model), the data pack the database was built from (`data/prepared/nilgiris_public_2021/`; the earlier schema-1.0 pack is `nilgiris_public_2021_v1/`) and `docs/DATABASE.md`, `docs/WIND_SHIFT.md`, `docs/PRE_INTEGRATION_AUDIT.md`. The website reads `database/pyrasense_demo.db` directly and does not need the backend running. Wind Shift (disruptions without a restart, adaptive multi-front replanning) is ported to the browser engine (`frontend/src/sim/replan.ts`, `fronts.ts`, `ENGINE_VERSION` 1.1) and tested by `npm run wind:test`. One difference from the Python engine: a first dispatch here plans only around the fire its alert came from, never around an unreported one. The two engines give different numbers on the same seed; report each engine's numbers as its own. The trained model's results are shown on the Data page; the model is not connected to either engine.

> **Update (2026-12-22): wind model fixed in both engines.** Both engines are now at 1.2 with the same wind-model fixes (`docs/WIND_SHIFT.md` §4a): first dispatches and replans plan only around reported fires, and a wind shift re-times fire already spreading between cells exactly. The first-dispatch difference noted above no longer exists. The two engines still give different numbers on the same seed.

1. Make the **cameras-only** change in the frontend (Part A). *(Done.)*
2. Build the **database** (Part C).
3. Build the **backend API** that serves it (Part D) in a new `backend/` folder.
4. Load the **real landscape and the demo entities** into it (Part E).
5. Port the **three models** to Python (Part F).
6. Build the **simulation engine** (Part S), the core of the backend.
7. **Connect the frontend** to the API (Part G).
8. Pass the **acceptance checks** (Part H).

Work in that order. Every part is written so you don't need to guess. Where something is not verified, it says so.

---

## Rules that apply to every line you write

1. **Provenance on everything.** Every row of every domain table has `provenance` ∈ `observed | historical | modelled | simulated`. Landscape inputs keep their real provenance: terrain is `observed`, ERA5 weather is `modelled`, and the FIRMS archive is `historical`. **Everything the simulation engine produces, and all demo entities, is `simulated`.**
2. **An animal anomaly is never a fire.** It moves through states (Part C.5), and only an operator can make it `verified_incident`. In batch runs the "operator" is a written policy (Part S.8), and it is recorded as `actor = 'operator_policy'`.
3. **Cameras are simulated devices.** Their acknowledgements, captures and detections come from the engine (Part S.5) and are labelled `simulated`. There is no real hardware anywhere in this system. Captures have no image file: they are synthetic records with detection labels.
4. **Risk class and confidence are separate fields.** Never merge them.
5. **Shortages are data.** Zones that no unit can reach within 30 minutes are stored and returned, never hidden.
6. **Keep recorded and simulated data apart.** The real FIRMS archive lives in `fire_observations`. Simulated satellite detections go in `sim_satellite_detections`. Never mix them.
7. **Runs are reproducible.** The same configuration and seed must give exactly the same run, event for event (Part S.2). Variants being compared share every input except the policy being tested.
8. **Results describe the simulation, not the real world.** Engine parameters are illustrative and uncalibrated. Report outcomes as "in this simulation", never as real-world performance.
9. **Field names in API JSON must match `frontend/src/types/index.ts` exactly.** That file is the contract.
10. Never claim a model's accuracy. There is no labelled data to measure it.
11. Check current documentation for FastAPI, SQLAlchemy 2, Alembic, Pydantic 2 and psycopg before writing code, because their APIs change. Pin the versions you actually install in `backend/requirements.txt`.
12. Don't commit secrets. `.env` files stay out of version control. Only commit `.env.example`.

---

## Part A — Cameras-only change in the frontend (do this first)

The device network is **cameras only**:

- `camera_trap`: visible or infrared trigger camera, used for species, people and vehicles.
- `thermal_camera`: used for hot spots.

**Remove** temperature sensors, smoke sensors and the weather station everywhere. Weather comes from the ERA5 dataset, not a device. Satellite detections stay as an evidence source.

### A.1 Types — `frontend/src/types/index.ts`

```ts
export type EvidenceKind = 'movement' | 'camera' | 'thermal' | 'satellite';   // line 69
export type DeviceKind = 'camera_trap' | 'thermal_camera';                     // line 113
```

### A.2 Demo cameras — `frontend/src/data/mock.ts`, replace the body of `generateDevices()`

Use exactly this list. The database seed in Part E uses the same list.

| id | kind | row | col | status | battery_pct | last packet (hour index, minute) | sampling |
|---|---|---|---|---|---|---|---|
| CT-02 | camera_trap | 22 | 40 | online | 71 | 62, 10 | normal |
| CT-04 | camera_trap | 17 | 38 | online | 64 | 62, 10 | elevated |
| CT-07 | camera_trap | 33 | 22 | online | 82 | 61, 10 | requested |
| CT-09 | camera_trap | 40 | 13 | idle | 55 | 58, 10 | normal |
| CT-11 | camera_trap | 50 | 41 | online | 90 | 62, 10 | normal |
| CT-13 | camera_trap | 8 | 26 | offline | 0 | 31, 10 | normal |
| CT-15 | camera_trap | 36 | 18 | no_response | 12 | 55, 10 | requested |
| CT-16 | camera_trap | 54 | 45 | online | 77 | 62, 10 | normal |
| CT-17 | camera_trap | 26 | 52 | no_response | 9 | 59, 10 | normal |
| TH-01 | thermal_camera | 13 | 48 | online | null | 62, 10 | elevated |
| TH-02 | thermal_camera | 30 | 30 | idle | null | 60, 10 | normal |
| TH-03 | thermal_camera | 47 | 56 | online | null | 62, 10 | normal |
| TH-04 | thermal_camera | 14 | 51 | online | null | 62, 10 | elevated |

That's 13 cameras: 8 online, 2 idle, 2 no_response, 1 offline. Hour index *h* means `2021-03-12T00:00:00Z + h hours` (`isoAtHour(h, min)`).

### A.3 Anomalies — `generateAnomalies()` in the same file

Change only these fields and leave everything else as it is:

- **W-01**
  - `nearby_device_ids: ['TH-01', 'CT-04', 'TH-04', 'CT-02']`
  - Evidence:
    - E1 movement: unchanged.
    - E2 TH-01 thermal: unchanged.
    - E3 → `ev('E3', 'CT-04 camera trap', 'camera', 62, 2, 0.55, 'supports', 'Smoke/flame detector flags a faint plume above the ridge in 2 of 6 frames.')`
    - E4 → `ev('E4', 'CT-02 camera trap', 'camera', 62, 0, 0.4, 'neutral', 'Deer crossing the frame; no smoke or flame visible.')`
    - E5 satellite: unchanged.
  - The log note "4 of 5 sources support" stays true: E1, E2, E3 and E5 support.
- **W-03**
  - `nearby_device_ids: ['CT-07', 'CT-15', 'TH-02']`
  - Log notes: `{ 3: 'Requested CT-07 burst mode and CT-15 short-interval capture.', 4: 'CT-15 has not responded (battery 12%).' }`
- **W-05**
  - `nearby_device_ids: ['CT-11', 'CT-16', 'TH-03']`
  - E3 → `ev('E3', 'TH-03 thermal camera', 'thermal', 58, 10, 0.77, 'contradicts', 'No hot spot in view.')`
- **W-07**
  - `nearby_device_ids: ['CT-09', 'CT-15']`

### A.4 Other demo data in `mock.ts`

- `generateDatasets()`, row `devices`: name `'Camera network (camera traps, thermal cameras)'`, timestamp `'13 cameras'`, missing `'Battery level not reported by 4 thermal cameras'`.
- `generateServices()`: rename `'Sensor telemetry'` to `'Camera telemetry'`, with detail `'Camera states are simulated'`.

### A.5 Risk confidence — `frontend/src/utils/risk.ts`

Delete `STATION` and the distance term, because there is no weather station any more. Replace `confidenceFor` with:

```ts
// Confidence from how mixed the cell's land cover is. Weather is one area-wide
// ERA5 series, so distance to a station no longer applies.
function confidenceFor(c: TerrainCell): Confidence {
  const purity = Math.max(c.tree_fraction, c.shrub_fraction, c.grass_fraction);
  if (purity < 0.45) return 'low';
  if (purity < 0.6) return 'medium';
  return 'high';
}
```

### A.6 Wording and rendering

| File:line | Change |
|---|---|
| `components/maps/MapCanvas.tsx:63` | Delete the `weather_station` case. Also delete any `temperature` / `smoke` marker cases. |
| `modes/Wildlife.tsx:75` | Delete the `smoke` and `temperature` icon keys, and their now-unused lucide imports. |
| `modes/Wildlife.tsx:78` | `'Sensor or model error'` → `'Camera or model error'` |
| `components/layout/Shell.tsx:95` | `sensors not responding` → `cameras not responding` |
| `components/layout/Shell.tsx:150` | KPI `'Sensors reporting'` → `'Cameras reporting'` |
| `modes/MissionControl.tsx:38` | `` `Sensor ${d.id}` `` → `` `Camera ${d.id}` `` |
| `modes/MissionControl.tsx:97` | `"Sensor network"` → `"Camera network"` |
| `modes/DataHealth.tsx:96` | `Sensor connectivity` → `Camera connectivity` |
| `components/maps/MapChrome.tsx:22` | Layer label `'Cameras and sensors'` → `'Cameras'` |
| `story/sections/Ecosystem.tsx:10-11` | Node label → `'Cameras'`. Title → `'Cameras look closer.'`. Body → `'Camera traps and thermal cameras near an anomaly are asked to capture more often. What they send back becomes evidence for or against a fire.'` |
| `story/sections/Ecosystem.tsx:13` | `a smoke reading` → `a camera frame` |
| `story/sections/Chapters.tsx:28,126` | `cameras and sensors` → `cameras` |
| `story/sections/Workflow.tsx:16-17` | Stage `'Sensor investigation'` → `'Camera investigation'`. `does: 'Asks nearby cameras for a closer look.'` |
| `story/sections/Closing.tsx:33` | `'Sensors reporting'` → `'Cameras reporting'` |
| `story/sections/Closing.tsx:68` | aria label: `sensors` → `cameras` |
| `story/sections/Closing.tsx:89` | `sensors silent` → `cameras silent` |
| `story/sections/Closing.tsx:114` | `'Camera traps and sensors'` → `'Camera traps and thermal cameras'` |
| `theme.ts` | Remove colour or icon entries for the deleted device kinds, if present. |

Then run `cd frontend; npx tsc --noEmit`. The compiler lists every leftover reference, so fix them all. Search the whole `frontend/src` for `sensor`, `smoke`, `temperature` (excluding `temperature_c`), `TMP-`, `SMK-` and `WS-01`, and fix any user-visible leftovers. "Smoke" is still fine where it describes what a camera sees.

---

## Part B — What already exists

```
ooty/
├── data/prepared/nilgiris_public_2021/   REAL data (Part E.1)
│   ├── manifest.json, terrain.csv, weather.csv, fire_observations.csv, validation_report.json
├── scripts/prepare_public_data.py        builds that pack (Python, rasterio, numpy)
├── scripts/validate_data.py              validates a pack
├── scripts/adapt_organizer.py            maps an organiser-supplied CSV dataset into the same format
├── requirements-data.txt                 numpy==2.5.5, rasterio==1.5.2 (Python 3.13)
├── tests/test_data_contract.py           9 tests for the data pack
├── docs/DATA_PLAN.md                     data sources, licences, limits
└── frontend/                             React app (Vite, React 19, TypeScript, Tailwind 4, MapLibre)
    ├── .env.example                      VITE_USE_MOCK=true, VITE_API_BASE_URL=
    └── src/
        ├── types/index.ts                THE API CONTRACT
        ├── services/api.ts               ONLY place that fetches data (mock today)
        ├── config.ts                     grid, HOURS=72, NOW_INDEX=62, SERIES_START_UTC=2021-03-12T00:00Z
        ├── data/mock.ts                  demo data generators
        ├── state/store.tsx               app state; calls services + models
        └── utils/{risk,allocation,spread,geo}.ts   models (Part F)
```

Run the frontend with `cd frontend; npm install; npm run dev`, then open `http://localhost:5173`. The command centre is at `#/command/control`.

**The map grid:** 64 rows × 64 columns of 100 m cells (6.4 km square). CRS EPSG:32643 (UTM 43N). The north-west corner is at easting 656000 m, northing 1274900 m. **Row 0 is north and rows run south; col 0 is west and columns run east.** Centre is about 11.50 N, 76.46 E. Cell `(row, col)` has array index `row * 64 + col`. Every per-cell array in the API must be **row-major, length 4096, in that order**, because the frontend indexes arrays that way.

**Other grid sizes are supported.** The demo pack is 64 × 64, but the frontend reads the size from `GRID.rows` / `GRID.cols` in `frontend/src/config.ts` (set it from `grid_rows` / `grid_cols` of the study area), and the 3D view, story canvas and simulation scale to it. The general rules: index = `row * grid_cols + col`, per-cell arrays have length `grid_rows * grid_cols`. Wherever this document says 64 or 4096, read it as the study area's own size. To try another size in the dev server, open `http://localhost:5173/?grid=40x90#/command/simulation` (dev builds only).

### Data check on load (`frontend/src/utils/sanitize.ts`)

Everything the API returns goes through `sanitizeData()` in `services/api.ts` before any page uses it. It repairs data instead of crashing, and lists each repair on the Data & System Health page and in the console. Send clean data anyway: a repair means the API is wrong. The names it accepts:

| Field | Canonical values (send these) | Also accepted and converted |
|---|---|---|
| `land_cover` | `tree`, `shrub`, `grass`, `cropland`, `built`, `bare`, `water` | forest, woodland, shola, scrub, shrubland, grassland, wetland, crop, agriculture, tea, urban, built_up, settlement, barren, rock, river, lake, ESA WorldCover codes 10–100. Anything else becomes `bare` with a warning |
| device `kind` | `camera_trap`, `thermal_camera` | camera, trap, trail_camera, thermal, ir_camera, flir. **Any other device (smoke, temperature sensors) is dropped**: the product is cameras-only |
| unit `kind` | `engine`, `water_tender`, `hand_crew`, `dozer` | fire_engine, fire_truck, tender, tanker, crew, ground_crew, bulldozer. Anything else becomes `engine` with a warning |
| animal `species` | the species in `sim/params.ts` | unknown species are drawn as chital in 3D |

Other repairs: terrain sorted into row-major order, missing cells filled as flat bare ground at the mean elevation, non-finite numbers filled, cells/cameras/places outside the grid dropped, units outside the grid moved to the edge, fractional cell positions rounded, weather gaps filled from the previous hour. Test it with `npm run grid:test` (64×64, 40×90 and 100×72 with deliberately messy data).

---

## Part C — Database

### C.1 Technology

- **PostgreSQL 16** (primary). For local development: `docker run --name pyrasense-db -e POSTGRES_USER=pyrasense -e POSTGRES_PASSWORD=<choose-a-dev-password> -e POSTGRES_DB=pyrasense -p 5432:5432 -d postgres:16`
- **SQLAlchemy 2** ORM + **Alembic** migrations + **psycopg 3** driver.
- **Fallback:** SQLite (if Docker/Postgres is unavailable). Same SQLAlchemy models, with `ARRAY` → `JSON` and `UUID` → `String(36)`. Write the models with types that work on both: a `JSON` column for coordinate lists, and `String(36)` for generated ids with Python-side `uuid4()`. That way the fallback costs nothing.
- **No PostGIS.** Locations are integer `(row, col)`, and "nearby" means `hypot(Δrow, Δcol) × 100 m`.
- **Captures are synthetic records.** The engine writes camera captures as rows with detection labels and no image file (`media_kind = 'synthetic'`, `media_path = NULL`). If images are ever uploaded (optional, Part F.4), they go on disk under `MEDIA_DIR` and the database stores only the path and SHA-256.

### C.2 Conventions

- Text ids where the UI shows them (`CT-04`, `W-01`, `E-1`, `Z-NE`, `A-1`). UUID strings for generated rows (runs, captures, requests). Inside a simulation run, generated anomaly ids are `W-<run short id>-<nn>`, e.g. `W-3f2a-01`.
- **`run_id` decides which world a row belongs to.** Tables that hold things that happen (anomalies, captures, requests, evidence, incidents and so on) have a nullable `run_id`. `run_id IS NULL` means the static **demo snapshot** seeded in Part E.3, which the frontend shows by default. A non-null `run_id` means the row was produced by that simulation run.
- Every domain table has `scenario_id` (FK to `scenarios`) and `provenance`.
- Times: `timestamptz`, UTC, serialised as `YYYY-MM-DDTHH:MM:SSZ`.
- Enums: `TEXT` + `CHECK`. Don't use Postgres ENUM types, which are painful to migrate.
- Cell lists (tracks, polygons, zone cells) are stored as JSON arrays of `[row, col]` pairs.
- Indexes: every FK column, plus `(scenario_id, timestamp_utc)` on time series.

### C.3 Entity map

```
scenarios ─┬─ datasets                      (the landscape: real inputs)
           ├─ terrain_cells                 4,096 per scenario
           ├─ weather_hours                 hourly, area-wide
           ├─ fire_observations             recorded FIRMS detections only
           ├─ assets ──┐
           ├─ zones ───┘ (zone may protect one asset)
           ├─ units                         inventory (start state of every run)
           ├─ cameras ── camera_heartbeats  inventory (start state of every run)
           ├─ wildlife_herds                simulated herds (start state of every run)
           ├─ species_baselines             normal behaviour (from a simulated warm-up)
           ├─ risk_runs ── cell_risks       4,096 per run
           ├─ allocation_plans ─┬─ plan_assignments
           │                    └─ plan_uncovered_zones
           ├─ spread_runs ── spread_results          Scenario Lab quick what-if (Part F.3)
           ├─ sim_configs ── sim_runs ─┬─ sim_frames               one row per tick
           │                           ├─ sim_events               everything that happened
           │                           ├─ sim_operator_actions     replayable operator inputs
           │                           ├─ sim_satellite_detections
           │                           ├─ sim_metrics              measured outcomes
           │                           └─ (run_id on every table below)
           ├─ sim_comparisons ── sim_comparison_runs   variants on identical inputs
           │
           │  things that happen — run_id NULL = demo snapshot, else = that run
           ├─ wildlife_observations         camera sightings (anomaly detector input)
           ├─ camera_captures ── capture_detections
           ├─ wildlife_anomalies ─┬─ anomaly_cameras        (nearby cameras)
           │                      ├─ monitoring_requests ── camera_captures
           │                      ├─ evidence_items
           │                      └─ investigation_steps    (exactly 7 rows)
           ├─ fire_alerts                   potential fires from wildlife, camera or satellite
           ├─ incidents                     only after operator verification
           ├─ service_status
           └─ audit_log                     every state change
```

### C.4 Full schema (PostgreSQL)

> **Not executed yet.** No database was available when this was written. Run it (via an Alembic migration) and fix any error before building on it.

```sql
-- ============ SCENARIO + METADATA ============
CREATE TABLE scenarios (
  scenario_id   TEXT PRIMARY KEY,                       -- 'nilgiris_public_2021'
  name          TEXT NOT NULL,
  source_kind   TEXT NOT NULL CHECK (source_kind IN ('public_sample','organizer','synthetic')),
  crs           TEXT NOT NULL,                          -- 'EPSG:32643'
  grid_rows     SMALLINT NOT NULL,                      -- 64
  grid_cols     SMALLINT NOT NULL,                      -- 64
  cell_size_m   REAL NOT NULL,                          -- 100
  west_m        DOUBLE PRECISION NOT NULL,              -- 656000
  north_m       DOUBLE PRECISION NOT NULL,              -- 1274900
  center_lon    DOUBLE PRECISION NOT NULL,              -- 76.46
  center_lat    DOUBLE PRECISION NOT NULL,              -- 11.50
  data_start_utc TIMESTAMPTZ NOT NULL,                  -- first weather hour in DB
  data_end_utc   TIMESTAMPTZ NOT NULL,
  window_start_utc TIMESTAMPTZ NOT NULL,                -- 2021-03-12T00:00Z (frontend replay start)
  window_hours  SMALLINT NOT NULL DEFAULT 72,           -- frontend HOURS
  now_index     SMALLINT NOT NULL DEFAULT 62,           -- frontend NOW_INDEX → now = window_start + 62 h
  data_dir      TEXT NOT NULL,
  manifest      JSONB NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE datasets (
  id            TEXT NOT NULL,
  scenario_id   TEXT NOT NULL REFERENCES scenarios ON DELETE CASCADE,
  name          TEXT NOT NULL,
  source        TEXT NOT NULL,
  provenance    TEXT NOT NULL CHECK (provenance IN ('observed','historical','modelled','simulated')),
  timestamp     TEXT NOT NULL,                          -- display text, e.g. 'Feb–Mar 2021'
  crs           TEXT NOT NULL,
  units         TEXT NOT NULL,
  validation    TEXT NOT NULL CHECK (validation IN ('valid','warnings','invalid','not_loaded')),
  missing       TEXT NOT NULL DEFAULT 'None',
  note          TEXT NOT NULL DEFAULT '',
  file_path     TEXT,
  file_sha256   TEXT,
  PRIMARY KEY (scenario_id, id)
);

CREATE TABLE service_status (
  name          TEXT PRIMARY KEY,
  kind          TEXT NOT NULL CHECK (kind IN ('api','model','feed')),
  status        TEXT NOT NULL CHECK (status IN ('connected','mock','not_connected','degraded')),
  detail        TEXT NOT NULL,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============ LANDSCAPE (real data) ============
CREATE TABLE terrain_cells (
  scenario_id   TEXT NOT NULL REFERENCES scenarios ON DELETE CASCADE,
  row           SMALLINT NOT NULL CHECK (row >= 0),
  col           SMALLINT NOT NULL CHECK (col >= 0),
  elevation_m   REAL NOT NULL,
  slope_deg     REAL NOT NULL,
  aspect_deg    REAL NOT NULL,                          -- computed by loader (Part E.2)
  hillshade     REAL NOT NULL,                          -- 0..1, computed by loader
  land_cover_code SMALLINT NOT NULL,                    -- ESA WorldCover code
  land_cover    TEXT NOT NULL CHECK (land_cover IN ('tree','shrub','grass','cropland','built','bare','water')),
  tree_fraction REAL NOT NULL, shrub_fraction REAL NOT NULL, grass_fraction REAL NOT NULL,
  cropland_fraction REAL NOT NULL, built_fraction REAL NOT NULL, bare_fraction REAL NOT NULL,
  snow_fraction REAL NOT NULL, water_fraction REAL NOT NULL, wetland_fraction REAL NOT NULL,
  mangrove_fraction REAL NOT NULL, moss_lichen_fraction REAL NOT NULL,
  provenance    TEXT NOT NULL DEFAULT 'observed',
  PRIMARY KEY (scenario_id, row, col)
);

CREATE TABLE weather_hours (
  scenario_id   TEXT NOT NULL REFERENCES scenarios ON DELETE CASCADE,
  timestamp_utc TIMESTAMPTZ NOT NULL,
  scope         TEXT NOT NULL DEFAULT 'scenario',        -- one value for the whole area
  temperature_c REAL NOT NULL,
  relative_humidity_pct REAL NOT NULL,
  precipitation_previous_hour_mm REAL NOT NULL,
  wind_speed_m_s REAL NOT NULL,
  wind_from_deg REAL NOT NULL,
  soil_moisture_0_7cm_m3_m3 REAL NOT NULL,              -- soil water; NOT fuel moisture
  provenance    TEXT NOT NULL DEFAULT 'modelled',        -- ERA5 is reanalysis = modelled
  PRIMARY KEY (scenario_id, timestamp_utc, scope)
);

CREATE TABLE fire_observations (
  id            TEXT PRIMARY KEY,
  scenario_id   TEXT NOT NULL REFERENCES scenarios ON DELETE CASCADE,
  timestamp_utc TIMESTAMPTZ NOT NULL,
  latitude      DOUBLE PRECISION NOT NULL,
  longitude     DOUBLE PRECISION NOT NULL,
  row           SMALLINT,                               -- NULL if outside grid
  col           SMALLINT,
  sensor        TEXT NOT NULL,                          -- 'MODIS'
  satellite     TEXT NOT NULL,                          -- 'Aqua' | 'Terra'
  confidence_pct REAL,
  frp_mw        REAL,
  scan_km       REAL,
  track_km      REAL,
  type_code     SMALLINT,
  source_version TEXT,
  provenance    TEXT NOT NULL CHECK (provenance IN ('historical','simulated'))
);
CREATE INDEX ix_fire_obs_time ON fire_observations (scenario_id, timestamp_utc);

-- ============ PLACES ============
CREATE TABLE assets (
  id            TEXT PRIMARY KEY,                       -- 'A-1'
  scenario_id   TEXT NOT NULL REFERENCES scenarios ON DELETE CASCADE,
  name          TEXT NOT NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('settlement','habitat','infrastructure')),
  cells         JSONB NOT NULL,                         -- [[row,col],...]
  provenance    TEXT NOT NULL
);

CREATE TABLE zones (
  id            TEXT PRIMARY KEY,                       -- 'Z-NE'
  scenario_id   TEXT NOT NULL REFERENCES scenarios ON DELETE CASCADE,
  name          TEXT NOT NULL,
  cells         JSONB NOT NULL,                         -- [[row,col],...]
  center_row    SMALLINT NOT NULL,
  center_col    SMALLINT NOT NULL,
  asset_id      TEXT REFERENCES assets,                 -- API returns asset NAME as `asset`
  provenance    TEXT NOT NULL
  -- `peak_risk` is NOT stored: it depends on the hour. API computes it from the risk run.
);

-- ============ RESOURCES ============
CREATE TABLE units (
  id            TEXT PRIMARY KEY,                       -- 'E-1'
  scenario_id   TEXT NOT NULL REFERENCES scenarios ON DELETE CASCADE,
  name          TEXT NOT NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('engine','water_tender','hand_crew','dozer')),
  row           SMALLINT NOT NULL,
  col           SMALLINT NOT NULL,
  status        TEXT NOT NULL CHECK (status IN ('available','assigned','en_route','cooldown','unavailable')),
  capacity      TEXT NOT NULL,
  speed_kmh     REAL NOT NULL CHECK (speed_kmh > 0),
  cooldown_min  REAL NOT NULL DEFAULT 0,
  limitation    TEXT NOT NULL,
  provenance    TEXT NOT NULL
);

-- ============ SIMULATION ENGINE (core) ============
CREATE TABLE sim_configs (
  id            TEXT PRIMARY KEY,                       -- 'CFG-DEMO-NE' or uuid4
  scenario_id   TEXT NOT NULL REFERENCES scenarios ON DELETE CASCADE,
  name          TEXT NOT NULL,
  description   TEXT NOT NULL DEFAULT '',
  start_utc     TIMESTAMPTZ NOT NULL,                   -- must lie inside weather_hours
  duration_min  INT NOT NULL CHECK (duration_min BETWEEN 60 AND 1440),
  step_seconds  INT NOT NULL DEFAULT 600 CHECK (step_seconds = 600),  -- data pack step
  ignitions     JSONB NOT NULL,                         -- [{"row":16,"col":47,"at_min":60}]
  disturbances  JSONB NOT NULL DEFAULT '[]',            -- non-fire events (Part S.4)
  weather       JSONB NOT NULL DEFAULT '{"mode":"era5"}', -- or {"mode":"override","wind_speed_m_s":..,...}
  unit_overrides   JSONB NOT NULL DEFAULT '{}',         -- {"DZ-1":{"status":"available"}}
  camera_overrides JSONB NOT NULL DEFAULT '{}',         -- {"CT-13":{"status":"online"}}
  params        JSONB NOT NULL DEFAULT '{}',            -- engine parameter overrides (Part S.10)
  policy        JSONB NOT NULL,                         -- default policy (Part S.8)
  seed          BIGINT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  provenance    TEXT NOT NULL DEFAULT 'simulated'
);

CREATE TABLE sim_runs (
  id            TEXT PRIMARY KEY,                       -- uuid4
  config_id     TEXT NOT NULL REFERENCES sim_configs ON DELETE CASCADE,
  mode          TEXT NOT NULL CHECK (mode IN ('batch','interactive')),
  policy        JSONB NOT NULL,                         -- config.policy merged with overrides
  params        JSONB NOT NULL,                         -- effective engine parameters (Part S.10)
  seed          BIGINT NOT NULL,
  engine_version TEXT NOT NULL,                         -- '1.0'
  status        TEXT NOT NULL CHECK (status IN ('running','paused','done','failed')),
  current_tick  INT NOT NULL DEFAULT 0,
  total_ticks   INT NOT NULL,
  fire_arrival_min JSONB,                               -- 4096 numbers row-major, null = never; set when done
  error         TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at   TIMESTAMPTZ,
  provenance    TEXT NOT NULL DEFAULT 'simulated'
);

CREATE TABLE sim_satellite_detections (                 -- simulated overpass detections; NOT fire_observations
  id            TEXT PRIMARY KEY,                       -- 'SAT-<run short>-<nn>'
  run_id        TEXT NOT NULL REFERENCES sim_runs ON DELETE CASCADE,
  tick          INT NOT NULL,
  timestamp_utc TIMESTAMPTZ NOT NULL,
  satellite     TEXT NOT NULL CHECK (satellite IN ('Terra','Aqua')),
  row           SMALLINT NOT NULL,                      -- centre cell of the ~1 km pixel
  col           SMALLINT NOT NULL,
  footprint     JSONB NOT NULL,                         -- the 10x10 block of cells [[r,c],...]
  confidence_pct REAL NOT NULL,
  frp_mw        REAL NOT NULL,
  provenance    TEXT NOT NULL DEFAULT 'simulated'
);

-- ============ CAMERAS ============
CREATE TABLE cameras (
  id            TEXT PRIMARY KEY,                       -- 'CT-04', 'TH-01'
  scenario_id   TEXT NOT NULL REFERENCES scenarios ON DELETE CASCADE,
  kind          TEXT NOT NULL CHECK (kind IN ('camera_trap','thermal_camera')),
  row           SMALLINT NOT NULL,
  col           SMALLINT NOT NULL,
  view_heading_deg REAL,                                -- lens direction, optional (engine ignores it in v1)
  view_range_m  REAL NOT NULL,                          -- animal/heat detection range; defaults in Part S.5
  status        TEXT NOT NULL CHECK (status IN ('online','idle','no_response','offline')),  -- start state of every run
  battery_pct   REAL,                                   -- NULL = not reported
  last_packet_utc TIMESTAMPTZ NOT NULL,
  sampling      TEXT NOT NULL DEFAULT 'normal' CHECK (sampling IN ('normal','requested','elevated')),
  provenance    TEXT NOT NULL DEFAULT 'simulated'
);

CREATE TABLE camera_heartbeats (
  id            BIGSERIAL PRIMARY KEY,
  camera_id     TEXT NOT NULL REFERENCES cameras ON DELETE CASCADE,
  at_utc        TIMESTAMPTZ NOT NULL,
  status        TEXT NOT NULL CHECK (status IN ('online','idle','no_response','offline')),
  battery_pct   REAL,
  provenance    TEXT NOT NULL
);

CREATE TABLE wildlife_herds (                           -- simulated animal groups (Part S.4)
  id            TEXT PRIMARY KEY,                       -- 'H-1'
  scenario_id   TEXT NOT NULL REFERENCES scenarios ON DELETE CASCADE,
  species       TEXT NOT NULL,
  group_size    SMALLINT NOT NULL,
  home_center_row REAL NOT NULL,
  home_center_col REAL NOT NULL,
  home_range    JSONB NOT NULL,                         -- polygon [[row,col],...]
  start_row     REAL NOT NULL,                          -- position at t = 0
  start_col     REAL NOT NULL,
  provenance    TEXT NOT NULL DEFAULT 'simulated'
);
CREATE INDEX ix_heartbeat_cam_time ON camera_heartbeats (camera_id, at_utc);

CREATE TABLE monitoring_requests (
  id            TEXT PRIMARY KEY,                       -- uuid4 string
  run_id        TEXT REFERENCES sim_runs ON DELETE CASCADE, -- NULL = demo snapshot
  tick          INT,                                    -- tick the request was made (runs only)
  anomaly_id    TEXT NOT NULL,                          -- FK added after wildlife_anomalies
  camera_id     TEXT NOT NULL REFERENCES cameras,
  mode          TEXT NOT NULL CHECK (mode IN ('burst','thermal_scan','short_interval')),
  requested_at_utc TIMESTAMPTZ NOT NULL,
  requested_by  TEXT NOT NULL,                          -- 'system', 'operator_policy' or operator id
  status        TEXT NOT NULL CHECK (status IN ('pending','acknowledged','unreachable','timed_out','completed')),
  responded_at_utc TIMESTAMPTZ,
  note          TEXT,
  provenance    TEXT NOT NULL DEFAULT 'simulated'
);

CREATE TABLE camera_captures (
  id            TEXT PRIMARY KEY,                       -- uuid4 string
  run_id        TEXT REFERENCES sim_runs ON DELETE CASCADE, -- NULL = demo snapshot / upload
  tick          INT,
  camera_id     TEXT NOT NULL REFERENCES cameras,
  request_id    TEXT REFERENCES monitoring_requests,    -- NULL = routine trigger
  captured_at_utc TIMESTAMPTZ NOT NULL,
  media_kind    TEXT NOT NULL CHECK (media_kind IN ('synthetic','image','ir_image','thermal_frame','burst')),
  media_path    TEXT,                                   -- NULL for synthetic captures
  media_sha256  TEXT,
  max_temp_c    REAL,                                   -- thermal only
  background_temp_c REAL,                               -- thermal only
  provenance    TEXT NOT NULL DEFAULT 'simulated'
);
CREATE INDEX ix_capture_cam_time ON camera_captures (camera_id, captured_at_utc);

CREATE TABLE capture_detections (
  id            TEXT PRIMARY KEY,
  capture_id    TEXT NOT NULL REFERENCES camera_captures ON DELETE CASCADE,
  model_name    TEXT NOT NULL,                          -- 'simulator' for engine-made detections
  model_version TEXT NOT NULL,
  label         TEXT NOT NULL,                          -- 'animal','person','vehicle','smoke','flame','hot_spot' or a species name
  label_kind    TEXT NOT NULL CHECK (label_kind IN ('object','species','fire_sign','hot_spot')),
  confidence    REAL NOT NULL CHECK (confidence BETWEEN 0 AND 1),
  bbox          JSONB,                                  -- {"x":0..1,"y":0..1,"w":0..1,"h":0..1}
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  provenance    TEXT NOT NULL DEFAULT 'modelled'
);

-- ============ WILDLIFE ============
CREATE TABLE wildlife_observations (
  id            TEXT PRIMARY KEY,
  run_id        TEXT REFERENCES sim_runs ON DELETE CASCADE, -- NULL = demo snapshot
  tick          INT,
  scenario_id   TEXT NOT NULL REFERENCES scenarios ON DELETE CASCADE,
  source        TEXT NOT NULL CHECK (source IN ('camera_trap','thermal_camera','patrol')),
  camera_id     TEXT REFERENCES cameras,
  capture_id    TEXT REFERENCES camera_captures,
  observed_at_utc TIMESTAMPTZ NOT NULL,
  row           SMALLINT NOT NULL,
  col           SMALLINT NOT NULL,
  species       TEXT,                                   -- NULL = not classified
  species_confidence REAL,
  count         SMALLINT NOT NULL DEFAULT 1,
  heading_deg   REAL,
  truth_herd_id TEXT REFERENCES wildlife_herds,         -- ground truth for evaluation ONLY; the detector must never read it
  provenance    TEXT NOT NULL DEFAULT 'simulated'
);
CREATE INDEX ix_wobs_time ON wildlife_observations (run_id, observed_at_utc);

CREATE TABLE species_baselines (
  id            TEXT PRIMARY KEY,
  scenario_id   TEXT NOT NULL REFERENCES scenarios ON DELETE CASCADE,
  species       TEXT NOT NULL,
  baseline_detections_per_day REAL NOT NULL,            -- across the whole camera network
  usual_range   JSONB NOT NULL,                         -- LIST of polygons [[[row,col],...], ...]
  period_start_utc TIMESTAMPTZ,
  period_end_utc TIMESTAMPTZ,
  method        TEXT NOT NULL CHECK (method IN ('demo_seed','simulated_warmup')),
  provenance    TEXT NOT NULL DEFAULT 'simulated',
  UNIQUE (scenario_id, species, method)
);

CREATE TABLE wildlife_anomalies (
  id            TEXT PRIMARY KEY,                       -- 'W-01' (snapshot) or 'W-3f2a-01' (run)
  run_id        TEXT REFERENCES sim_runs ON DELETE CASCADE, -- NULL = demo snapshot
  scenario_id   TEXT NOT NULL REFERENCES scenarios ON DELETE CASCADE,
  title         TEXT NOT NULL,
  state         TEXT NOT NULL CHECK (state IN ('detected','investigating','corroborated','dismissed','potential_fire','verified_incident')),
  species       TEXT,
  species_confidence REAL,
  detections    INT NOT NULL,
  baseline_detections_per_day REAL NOT NULL,
  heading_deg   REAL,
  speed_m_s     REAL,
  anomaly_score REAL NOT NULL CHECK (anomaly_score BETWEEN 0 AND 1),
  pattern       TEXT NOT NULL CHECK (pattern IN ('displacement','aggregation','direction_change','activity_spike')),
  row           SMALLINT NOT NULL,                      -- API: location {row, col}
  col           SMALLINT NOT NULL,
  track         JSONB NOT NULL,                         -- [[row,col],...]
  baseline_range JSONB NOT NULL,                        -- polygon [[row,col],...]
  first_seen_utc TIMESTAMPTZ NOT NULL,
  last_seen_utc TIMESTAMPTZ NOT NULL,
  first_seen_tick INT,                                  -- runs only
  dismiss_reason TEXT,
  model_name    TEXT,
  model_version TEXT,
  provenance    TEXT NOT NULL
);
ALTER TABLE monitoring_requests
  ADD CONSTRAINT fk_req_anomaly FOREIGN KEY (anomaly_id) REFERENCES wildlife_anomalies ON DELETE CASCADE;

CREATE TABLE anomaly_cameras (
  anomaly_id    TEXT NOT NULL REFERENCES wildlife_anomalies ON DELETE CASCADE,
  camera_id     TEXT NOT NULL REFERENCES cameras,
  distance_m    REAL NOT NULL,
  ordinal       SMALLINT NOT NULL,                      -- keeps nearby_device_ids order
  PRIMARY KEY (anomaly_id, camera_id)
);

CREATE TABLE evidence_items (
  anomaly_id    TEXT NOT NULL REFERENCES wildlife_anomalies ON DELETE CASCADE,
  id            TEXT NOT NULL,                          -- 'E1', unique per anomaly
  source        TEXT NOT NULL,                          -- display text 'TH-01 thermal camera'
  kind          TEXT NOT NULL CHECK (kind IN ('movement','camera','thermal','satellite')),
  capture_id    TEXT REFERENCES camera_captures,        -- for camera / thermal
  fire_observation_id TEXT REFERENCES fire_observations,-- satellite, demo snapshot
  sim_satellite_detection_id TEXT REFERENCES sim_satellite_detections, -- satellite, inside a run
  timestamp_utc TIMESTAMPTZ NOT NULL,
  confidence    REAL NOT NULL CHECK (confidence BETWEEN 0 AND 1),
  stance        TEXT NOT NULL CHECK (stance IN ('supports','contradicts','neutral')),
  summary       TEXT NOT NULL,
  provenance    TEXT NOT NULL,
  PRIMARY KEY (anomaly_id, id)
);

CREATE TABLE investigation_steps (
  anomaly_id    TEXT NOT NULL REFERENCES wildlife_anomalies ON DELETE CASCADE,
  step          SMALLINT NOT NULL CHECK (step BETWEEN 1 AND 7),
  label         TEXT NOT NULL,
  status        TEXT NOT NULL CHECK (status IN ('done','active','pending','skipped')),
  at_utc        TIMESTAMPTZ,
  actor         TEXT CHECK (actor IN ('system','operator','operator_policy')),
  note          TEXT,
  PRIMARY KEY (anomaly_id, step)
);

CREATE TABLE fire_alerts (                              -- a POTENTIAL fire, from any detection pathway
  id            TEXT PRIMARY KEY,                       -- 'FA-<run short>-<nn>' or 'FA-0001'
  run_id        TEXT REFERENCES sim_runs ON DELETE CASCADE, -- NULL = demo snapshot
  source_kind   TEXT NOT NULL CHECK (source_kind IN ('wildlife_anomaly','camera','thermal','satellite')),
  anomaly_id    TEXT REFERENCES wildlife_anomalies,     -- when source_kind = wildlife_anomaly
  capture_id    TEXT REFERENCES camera_captures,        -- when camera / thermal
  sim_satellite_detection_id TEXT REFERENCES sim_satellite_detections, -- when satellite
  row           SMALLINT NOT NULL,
  col           SMALLINT NOT NULL,
  raised_tick   INT,
  raised_at_utc TIMESTAMPTZ NOT NULL,
  state         TEXT NOT NULL CHECK (state IN ('potential_fire','verified_incident','dismissed')),
  resolved_tick INT,
  resolved_by   TEXT,                                   -- operator id or 'operator_policy'
  dismiss_reason TEXT,
  provenance    TEXT NOT NULL DEFAULT 'simulated'
);

CREATE TABLE incidents (                                -- only created by operator verification
  id            TEXT PRIMARY KEY,                       -- 'INC-0001' or 'INC-<run short>-<nn>'
  run_id        TEXT REFERENCES sim_runs ON DELETE CASCADE,
  alert_id      TEXT NOT NULL UNIQUE REFERENCES fire_alerts,
  anomaly_id    TEXT REFERENCES wildlife_anomalies,     -- set when the alert came from a wildlife anomaly
  verified_tick INT,
  verified_at_utc TIMESTAMPTZ NOT NULL,
  verified_by   TEXT NOT NULL,
  row           SMALLINT NOT NULL,
  col           SMALLINT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','contained','closed')),
  note          TEXT,
  provenance    TEXT NOT NULL DEFAULT 'simulated'
);

-- ============ PREDICTION ============
CREATE TABLE risk_runs (
  id            TEXT PRIMARY KEY,
  scenario_id   TEXT NOT NULL REFERENCES scenarios ON DELETE CASCADE,
  weather_timestamp_utc TIMESTAMPTZ NOT NULL,
  model_name    TEXT NOT NULL,                          -- 'rule_based_index'
  model_version TEXT NOT NULL,                          -- '1.0'
  params        JSONB NOT NULL,                         -- weights + thresholds used
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  provenance    TEXT NOT NULL DEFAULT 'modelled',
  UNIQUE (scenario_id, weather_timestamp_utc, model_name, model_version)
);

CREATE TABLE cell_risks (
  run_id        TEXT NOT NULL REFERENCES risk_runs ON DELETE CASCADE,
  row           SMALLINT NOT NULL,
  col           SMALLINT NOT NULL,
  score         REAL NOT NULL CHECK (score BETWEEN 0 AND 1),
  risk          TEXT NOT NULL CHECK (risk IN ('low','moderate','high','critical')),
  confidence    TEXT NOT NULL CHECK (confidence IN ('low','medium','high')),
  f_fuel        REAL NOT NULL,
  f_slope       REAL NOT NULL,
  f_weather     REAL NOT NULL,
  f_moisture    REAL NOT NULL,                          -- four shares sum to 1
  PRIMARY KEY (run_id, row, col)
);

-- ============ ALLOCATION ============
CREATE TABLE allocation_plans (
  id            TEXT PRIMARY KEY,
  scenario_id   TEXT NOT NULL REFERENCES scenarios ON DELETE CASCADE,
  risk_run_id   TEXT NOT NULL REFERENCES risk_runs ON DELETE CASCADE,
  code          TEXT NOT NULL CHECK (code IN ('A','B')), -- API `id` field = this code
  name          TEXT NOT NULL,
  description   TEXT NOT NULL,
  coverage_30min_pct REAL NOT NULL,                     -- 0..1
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  provenance    TEXT NOT NULL DEFAULT 'modelled'
);

CREATE TABLE plan_assignments (
  plan_id       TEXT NOT NULL REFERENCES allocation_plans ON DELETE CASCADE,
  ordinal       SMALLINT NOT NULL,
  unit_id       TEXT NOT NULL REFERENCES units,
  zone_id       TEXT NOT NULL REFERENCES zones,
  eta_min       REAL NOT NULL,
  rationale     TEXT NOT NULL,
  next_best_unit_id TEXT REFERENCES units,
  next_best_eta_min REAL,
  PRIMARY KEY (plan_id, unit_id)
);

CREATE TABLE plan_uncovered_zones (
  plan_id       TEXT NOT NULL REFERENCES allocation_plans ON DELETE CASCADE,
  zone_id       TEXT NOT NULL REFERENCES zones,
  reason        TEXT NOT NULL,                          -- 'no unit left' | 'best ETA 70 min > 30 min target'
  PRIMARY KEY (plan_id, zone_id)
);

-- ============ SCENARIO LAB QUICK SPREAD (Part F.3; not the full engine) ============
CREATE TABLE spread_runs (
  id            TEXT PRIMARY KEY,
  scenario_id   TEXT NOT NULL REFERENCES scenarios ON DELETE CASCADE,
  ignition_row  SMALLINT NOT NULL,
  ignition_col  SMALLINT NOT NULL,
  wind_speed_m_s REAL NOT NULL,
  wind_from_deg REAL NOT NULL,
  rh_pct        REAL NOT NULL,
  horizon_min   INT NOT NULL CHECK (horizon_min BETWEEN 60 AND 720),
  weather_timestamp_utc TIMESTAMPTZ NOT NULL,            -- risk computed at this hour
  budget_unit_ids JSONB NOT NULL,                        -- same units for every strategy
  model_name    TEXT NOT NULL DEFAULT 'grid_arrival_time',
  model_version TEXT NOT NULL DEFAULT '1.0',
  status        TEXT NOT NULL CHECK (status IN ('running','done','failed')),
  error         TEXT,
  free_burn_ha  REAL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  provenance    TEXT NOT NULL DEFAULT 'simulated'
);

CREATE TABLE spread_results (
  run_id        TEXT NOT NULL REFERENCES spread_runs ON DELETE CASCADE,
  strategy      TEXT NOT NULL CHECK (strategy IN ('free_burn','baseline','optimised')),
  label         TEXT NOT NULL,
  final_area_ha REAL NOT NULL,
  contained_min REAL,                                    -- NULL = not contained in horizon
  area_by_hour  JSONB NOT NULL,                          -- [ha at h0, h1, ...]
  arrival_min   JSONB NOT NULL,                          -- 4096 numbers, row-major; null = never reached
  dispatch      JSONB NOT NULL,                          -- Dispatch[] (Part F.3)
  assets_lost   JSONB NOT NULL,                          -- asset names
  assets_protected JSONB NOT NULL,
  high_risk_burned INT NOT NULL,
  uncovered_high_risk INT NOT NULL,
  PRIMARY KEY (run_id, strategy)
);

-- ============ SIMULATION ENGINE (runtime + outcomes) ============
CREATE TABLE sim_frames (                               -- one row per tick, for playback
  run_id        TEXT NOT NULL REFERENCES sim_runs ON DELETE CASCADE,
  tick          INT NOT NULL,
  t_min         INT NOT NULL,                           -- tick * 10
  timestamp_utc TIMESTAMPTZ NOT NULL,
  weather       JSONB NOT NULL,                         -- WeatherHour-shaped values used this tick
  burning_cells INT NOT NULL,
  burned_cells  INT NOT NULL,
  line_cells    INT NOT NULL,
  herds         JSONB NOT NULL,                         -- [{"id","species","row","col","heading_deg","speed_m_s","state"}]
  units         JSONB NOT NULL,                         -- [{"id","row","col","status","task","target"}]
  cameras       JSONB NOT NULL,                         -- [{"id","status","sampling"}]
  PRIMARY KEY (run_id, tick)
);

CREATE TABLE sim_events (                               -- append-only log of everything that happened
  id            BIGSERIAL PRIMARY KEY,
  run_id        TEXT NOT NULL REFERENCES sim_runs ON DELETE CASCADE,
  tick          INT NOT NULL,
  t_min         INT NOT NULL,
  kind          TEXT NOT NULL,                          -- see Part S.9 for the list
  entity_type   TEXT,
  entity_id     TEXT,
  row           SMALLINT,
  col           SMALLINT,
  payload       JSONB NOT NULL DEFAULT '{}'
);
CREATE INDEX ix_sim_events ON sim_events (run_id, tick);

CREATE TABLE sim_operator_actions (                     -- inputs of interactive runs, replayed to rebuild state
  id            BIGSERIAL PRIMARY KEY,
  run_id        TEXT NOT NULL REFERENCES sim_runs ON DELETE CASCADE,
  tick          INT NOT NULL,                           -- applied at the START of this tick
  action        TEXT NOT NULL CHECK (action IN ('request_monitoring','verify','dismiss','dispatch','set_strategy')),
  target_id     TEXT NOT NULL,                          -- anomaly / alert / unit id
  payload       JSONB NOT NULL DEFAULT '{}',
  actor         TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE sim_metrics (
  run_id        TEXT NOT NULL REFERENCES sim_runs ON DELETE CASCADE,
  metric        TEXT NOT NULL,                          -- see Part S.9
  value         REAL,                                   -- NULL = did not happen in the run
  unit          TEXT NOT NULL,                          -- 'min','ha','count'
  detail        JSONB,
  PRIMARY KEY (run_id, metric)
);

CREATE TABLE sim_comparisons (
  id            TEXT PRIMARY KEY,
  config_id     TEXT NOT NULL REFERENCES sim_configs ON DELETE CASCADE,
  name          TEXT NOT NULL,
  seeds         JSONB NOT NULL,                         -- [1,2,...,20]
  variants      JSONB NOT NULL,                         -- [{"name":"Satellite only","policy":{...}}, ...]
  status        TEXT NOT NULL CHECK (status IN ('running','done','failed')),
  summary       JSONB,                                  -- per-variant median / p25 / p75 of each metric
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE sim_comparison_runs (
  comparison_id TEXT NOT NULL REFERENCES sim_comparisons ON DELETE CASCADE,
  run_id        TEXT NOT NULL REFERENCES sim_runs ON DELETE CASCADE,
  variant_name  TEXT NOT NULL,
  seed          BIGINT NOT NULL,
  PRIMARY KEY (comparison_id, run_id)
);

-- ============ AUDIT ============
CREATE TABLE audit_log (
  id            BIGSERIAL PRIMARY KEY,
  at_utc        TIMESTAMPTZ NOT NULL DEFAULT now(),
  actor         TEXT NOT NULL,                          -- 'system', 'operator_policy' or operator id
  run_id        TEXT,                                   -- NULL = outside any run
  action        TEXT NOT NULL,                          -- see C.6
  entity_type   TEXT NOT NULL,                          -- 'anomaly','camera','simulation',...
  entity_id     TEXT NOT NULL,
  before        JSONB,
  after         JSONB,
  reason        TEXT
);
CREATE INDEX ix_audit_entity ON audit_log (entity_type, entity_id, at_utc);
```

### C.5 Anomaly state machine (enforce in the API)

```
detected ──► investigating ──► corroborated ──► potential_fire ──► verified_incident
   │              │                 │                 │
   └──────────────┴─────────────────┴─────────────────┴──► dismissed  (operator, with reason)
```

| Transition | Who | Condition |
|---|---|---|
| → `detected` | system | Anomaly created (model or seed) |
| `detected` → `investigating` | system | First `monitoring_requests` row created for it |
| `investigating` → `corroborated` | system | At least one evidence item with `kind ≠ 'movement'` and `stance = 'supports'` |
| `corroborated` → `potential_fire` | system | Corroborated **and** at least one *fire sign*: a thermal evidence item that supports, a capture detection with `label_kind = 'fire_sign'` and confidence ≥ 0.5, or a satellite evidence item that supports |
| `potential_fire` or `corroborated` → `verified_incident` | **operator only** (a person, or `operator_policy` in batch runs) | Verifies the linked fire alert and creates an `incidents` row. Anything else returns 409. |
| any non-final → `dismissed` | **operator only** (a person, or `operator_policy`) | `reason` required, one of: `Human activity`, `Predator presence`, `Weather event`, `Normal seasonal movement`, `Camera or model error` |

`verified_incident` and `dismissed` are final. Put the rule in one function, `services/state_machine.py::next_state(anomaly, evidence, detections) -> state`, and call it after every evidence change. Every transition writes `audit_log`, and inside a run it also writes a `sim_events` row.

**Fire alerts.** A fire alert is a *potential fire*, whatever raised it. It has its own small state machine: `potential_fire → verified_incident | dismissed`, with the same operator-only rule. It is raised in three ways:

| Pathway | Raised when | `source_kind` |
|---|---|---|
| Wildlife | A wildlife anomaly reaches `potential_fire` | `wildlife_anomaly` (linked `anomaly_id`) |
| Camera | A camera capture has a `fire_sign` detection with confidence ≥ 0.6, or a thermal `hot_spot` with confidence ≥ 0.6, and no open alert lies within 1 km | `camera` / `thermal` |
| Satellite | A simulated satellite detection, with no open alert within 1 km | `satellite` |

Which pathways are switched on is decided by the run's policy (`signals`, Part S.8). That is how the comparison "satellite only" vs "cameras" vs "full PYRASENSE" is made. Verifying an anomaly verifies its alert, and verifying an alert raised from a wildlife anomaly sets that anomaly to `verified_incident`. Two open alerts within 1 km of each other are merged into the older one, and the merge is recorded as an `alert_merged` event.

**The seven investigation steps.** Each anomaly always has exactly these seven:

1. Anomaly detected
2. Nearby devices identified
3. Monitoring requested
4. Device response received
5. Evidence analysed
6. Event classified
7. Operator notified

The label text "devices" stays as-is because the frontend shows these labels. Status rules: `done` with time and actor once it has happened; the first step not done is `active`; the rest are `pending`.

### C.6 Audit actions

`create_anomaly`, `state_change`, `request_monitoring`, `monitoring_response`, `capture_ingested`, `evidence_added`, `raise_alert`, `verify`, `dismiss`, `dispatch`, `run_simulation`, `run_spread`, `create_config`, `create_comparison`, `seed`, `load_data`.

Inside runs, the fine-grained history is in `sim_events`. `audit_log` holds one row per operator or API action.

---

## Part D — Backend API

### D.1 Layout

```
backend/
├── app/
│   ├── main.py              FastAPI app, CORS, routers, startup check
│   ├── config.py            settings from env (pydantic-settings)
│   ├── db.py                engine, SessionLocal, Base
│   ├── models/              SQLAlchemy models, one file per area (landscape, cameras, wildlife, resources, prediction, simulation, audit)
│   ├── schemas/             Pydantic models mirroring frontend/src/types/index.ts
│   ├── routers/             scenarios.py, anomalies.py, cameras.py, spread.py, sim.py, health.py
│   └── services/
│       ├── loader.py        real data pack → DB (Part E.1–E.2)
│       ├── seed.py          demo entities → DB (Part E.3)
│       ├── risk.py          Part F.1
│       ├── allocation.py    Part F.2
│       ├── spread.py        Part F.3
│       ├── state_machine.py Part C.5
│       ├── media.py         optional uploads (Part F.4)
│       └── sim/             THE SIMULATION ENGINE (Part S)
│           ├── engine.py        Run object: init, step(), state_at(), replay
│           ├── rng.py           per-entity, per-tick random streams (S.2)
│           ├── weather.py       S.3
│           ├── fire.py          incremental arrival-time spread (S.6)
│           ├── wildlife.py      herd movement + disturbances (S.4)
│           ├── cameras.py       detections, requests, captures (S.5)
│           ├── satellite.py     overpasses (S.7)
│           ├── detector.py      wildlife anomaly detector (S.5.7)
│           ├── response.py      operator policy, dispatch, units, fire lines (S.8)
│           ├── metrics.py       S.9
│           ├── persist.py       write frames / events / metrics / domain rows
│           └── params.py        all engine constants in one dict (S.10)
├── alembic/ + alembic.ini
├── tests/                   pytest (Part H)
├── requirements.txt         pinned after install
└── .env.example
```

### D.2 Environment (`backend/.env.example`)

```
DATABASE_URL=postgresql+psycopg://pyrasense:<password>@localhost:5432/pyrasense
# SQLite fallback: DATABASE_URL=sqlite:///./pyrasense.db
DATA_DIR=../data/prepared/nilgiris_public_2021
SCENARIO_ID=nilgiris_public_2021
MEDIA_DIR=./media
CORS_ORIGINS=http://localhost:5173,http://127.0.0.1:5173
OPERATOR_DEFAULT=duty_operator
```

### D.3 Commands

```powershell
cd backend
python -m venv .venv; .venv\Scripts\Activate.ps1
pip install fastapi "uvicorn[standard]" sqlalchemy alembic "psycopg[binary]" pydantic-settings numpy python-multipart pytest httpx
pip freeze > requirements.txt
alembic upgrade head
python -m app.services.loader      # real data
python -m app.services.seed        # demo entities + default sim config
python -m app.services.sim.warmup   # species baselines from a 7-day no-fire run (S.4.5)
uvicorn app.main:app --reload --port 8000
```

### D.4 Response conventions

- JSON keys are exactly the frontend type field names.
- Errors use `{"error": {"code": "STATE_CONFLICT", "message": "…"}}` with status 400 (bad input), 404 (not found), 409 (state rule violated) or 422 (validation).
- Floats are plain numbers. `Infinity` is not valid JSON, so use `null` and the frontend converts it back.
- Lists of cells come in row-major order.

### D.5 Endpoints

Base URL: `http://localhost:8000/api/v1`

#### `GET /health`
Returns `ServiceStatus[]`. The `Backend API` row is `connected`. The DB status comes from a live `SELECT 1`. Model rows say `connected` when the Python port is in use.

```json
[{"name":"Backend API","kind":"api","status":"connected","detail":"FastAPI on :8000, Postgres OK"},
 {"name":"Fire risk model","kind":"model","status":"connected","detail":"rule_based_index 1.0 (not trained)"},
 {"name":"Camera telemetry","kind":"feed","status":"not_connected","detail":"Camera states are simulated"}]
```

#### `GET /scenarios/{sid}/bootstrap?run_id=&tick=`  ← the most important endpoint
Without parameters, it returns the **demo snapshot** (`run_id IS NULL` rows). With `run_id` (and optionally `tick`, default = the run's current or last tick), it returns the **state of that simulation run at that tick in the same shape**, so the whole command centre can display any run without component changes (Part S.11 explains the mapping). Returns exactly the `Bootstrap` interface from `frontend/src/services/api.ts`:

```ts
{ terrain: TerrainCell[]; shade: number[]; weather: WeatherHour[]; detections: FireObservation[];
  anomalies: WildlifeAnomaly[]; devices: Device[]; units: Unit[]; zones: Zone[]; assets: Asset[];
  datasets: Dataset[]; services: ServiceStatus[] }
```

| Key | How to build it |
|---|---|
| `terrain` | 4096 objects, row-major: `{row, col, elevation_m, slope_deg, aspect_deg, land_cover, tree_fraction, shrub_fraction, grass_fraction, soil_moisture}`. **`soil_moisture`** is the area-wide `soil_moisture_0_7cm_m3_m3` at the "now" hour (`window_start + now_index` h), the same value for every cell. Add the dataset note "Soil moisture is one area-wide ERA5 value, not per cell." |
| `shade` | 4096 numbers, row-major, from `terrain_cells.hillshade` |
| `weather` | **exactly `window_hours` (72) objects** from `window_start_utc` hourly, each `{timestamp_utc, temperature_c, relative_humidity_pct, precipitation_previous_hour_mm, wind_speed_m_s, wind_from_deg, soil_moisture_0_7cm_m3_m3}`. The frontend uses array position as the hour index, with "now" at index 62. Return 404 if any hour is missing. |
| `detections` | `FireObservation[]` in the window: `{id, timestamp_utc, latitude, longitude, row, col, satellite, confidence_pct, frp_mw, scan_km, track_km, provenance}`. Skip rows with null row/col. **Real data has no detection in 12–14 March 2021** (its only detection is 2021-02-08). Also return the seeded simulated detections (Part E.3) so the demo has something to show. They are labelled `simulated`. |
| `anomalies` | `WildlifeAnomaly[]` (shape below) |
| `devices` | `Device[]` from `cameras`: `{id, kind, row, col, status, battery_pct, last_packet_utc, sampling, provenance}` |
| `units` | `Unit[]`: `{id, name, kind, row, col, status, capacity, speed_kmh, cooldown_min, limitation, provenance}` |
| `zones` | `Zone[]`: `{id, name, cells, center:[center_row,center_col], peak_risk, asset}`, where `asset` is the asset **name** or null, and `peak_risk` is the highest class among the zone's cells in the risk run for the "now" hour |
| `assets` | `Asset[]`: `{id, name, kind, cells}` |
| `datasets` | `Dataset[]` for this scenario |
| `services` | same as `/health` |

`WildlifeAnomaly` JSON:

```json
{
  "id": "W-01", "title": "Spotted deer moving away from the NE ridge", "state": "potential_fire",
  "provenance": "simulated", "species": "Chital (spotted deer)", "species_confidence": 0.88,
  "detections": 23, "baseline_detections_per_day": 6, "heading_deg": 228, "speed_m_s": 1.9,
  "anomaly_score": 0.86, "pattern": "displacement", "location": {"row": 22, "col": 38},
  "last_seen_utc": "2021-03-14T14:04:00Z",
  "track": [[13,47],[15,45],[16,43],[18,42],[19,40],[21,39],[22,38]],
  "baseline_range": [[9,44],[9,52],[16,54],[19,49],[15,43]],
  "nearby_device_ids": ["TH-01","CT-04","TH-04","CT-02"],
  "evidence": [{"id":"E1","source":"Movement model","kind":"movement","provenance":"simulated",
                "timestamp_utc":"2021-03-14T13:38:00Z","confidence":0.86,"stance":"supports",
                "summary":"23 detections in 3 h against a baseline of about 6 per day. Herd left its usual range heading SW."}],
  "log": [{"step":1,"label":"Anomaly detected","status":"done","at_utc":"2021-03-14T13:00:00Z","actor":"system"}]
}
```

`nearby_device_ids` comes from `anomaly_cameras` ordered by `ordinal`. Evidence is ordered by id. Leave `log[].note` out when it's null.

#### `GET /scenarios/{sid}/anomalies` and `GET /anomalies/{id}`
List or single `WildlifeAnomaly`, same shape. List order: `potential_fire`, `corroborated`, `investigating`, `detected`, `verified_incident`, `dismissed`, then by `last_seen_utc` descending.

#### `POST /anomalies/{id}/monitoring-requests`
Body: `{"camera_ids": ["TH-01","CT-04"], "mode": "burst", "requested_by": "duty_operator"}`. If `camera_ids` is omitted, use every camera in `anomaly_cameras`. Mode defaults to `burst` for camera traps and `thermal_scan` for thermal cameras.

Logic depends on which world the anomaly belongs to.

**Demo snapshot** (`run_id IS NULL`). Nothing advances time here:
- A camera with status `offline` or `no_response` is **unreachable**: create a request with `status = 'unreachable'`.
- Every other camera gets `status = 'pending'` and the camera's `sampling` becomes `'requested'`. With no engine advancing time, these stay pending.

**Inside an interactive run:**
- Write a `sim_operator_actions` row (`request_monitoring`, applied at the start of the next tick).
- The engine then handles the requests exactly as in Part S.5.3: online and idle cameras acknowledge in the next tick and start elevated sampling; `no_response` cameras time out after 2 ticks; `offline` cameras are unreachable straight away.
- In the response, `requested` and `unreachable` are the expected outcome based on camera status right now.

**Both:**
- Steps: step 2 → `done` (system) if it isn't already. Step 3 → `done` (operator), note `"Requested CT-04, TH-01 (simulated)"`.
- State: `detected` → `investigating`.
- Audit: `request_monitoring`.

Response, which matches the frontend's `requestMonitoring` return:
```json
{"requested": ["TH-01","CT-04"], "unreachable": ["CT-15"], "anomaly": { …updated WildlifeAnomaly… }}
```

#### `POST /anomalies/{id}/verify`
Body: `{"operator": "duty_operator", "note": "Confirmed by field call"}`. Allowed only from `potential_fire` or `corroborated`, otherwise 409 `STATE_CONFLICT`. If the anomaly has no fire alert yet (state `corroborated`), create one with `source_kind = 'wildlife_anomaly'`. The alert → `verified_incident`, and an `incidents` row is created (`INC-0001`, numbered in order) at the anomaly location. Inside an interactive run, this is also written as a `sim_operator_actions` row, so the run's response policy dispatches units from the next tick (Part S.8). Step 7 → `done` (operator) with the note. State → `verified_incident`. Audit: `verify`. Returns the updated `WildlifeAnomaly` plus `"incident_id"`.

#### `POST /anomalies/{id}/dismiss`
Body: `{"operator": "duty_operator", "reason": "Human activity"}`. The reason must be one of the five allowed values (422 otherwise). Not allowed from a final state (409). Stores `dismiss_reason`, and dismisses the linked fire alert if there is one. Inside a run, it is also written as a `sim_operator_actions` row. Step 7 → `done` (operator), note `"Dismissed: <reason>"`. State → `dismissed`. Audit: `dismiss`. Returns the updated anomaly.

#### `GET /scenarios/{sid}/cameras`
`Device[]`.

#### `POST /cameras/{id}/captures` (multipart, optional: Part F.4)
Only needed if someone wants to run the image models on real image files. The simulation engine never uses this endpoint: it writes synthetic captures directly. Fields:
- `file` (image)
- `media_kind`
- `captured_at_utc`
- `request_id` (optional)
- `max_temp_c` and `background_temp_c` (optional, thermal only)

Saves to `MEDIA_DIR/<camera_id>/<uuid>.<ext>` and stores the SHA-256. Set `provenance = 'simulated'`, because the cameras are simulated devices even when a real photo is attached; record the file's origin in `note` if it matters. If `request_id` is given, that request becomes `completed` with `responded_at_utc`. Runs the image models (Part F.4) when available, and writes `capture_detections`. If the request belongs to an anomaly, it creates an evidence item from the strongest detection (F.4 rule), re-runs the state machine, and updates steps 4 and 5. Returns `{capture_id, detections: [...], evidence_id | null}`.

#### `GET /captures/{id}/media`
Streams the file with the correct content type. Returns 404 for synthetic captures (no file) or a missing file.

#### `GET /scenarios/{sid}/risk?hour=<0..71>`
`CellRisk[]`, 4096 items row-major: `{row, col, risk, score, confidence, factors:{fuel,slope,weather,moisture}, provenance:"modelled"}`. Reuses a cached `risk_runs` row for that hour, or computes and stores one. Optional for the frontend, since it computes risk itself today.

#### `GET /scenarios/{sid}/allocation?hour=<0..71>`
`AllocationPlan[]` (A and B): `{id:"A", name, description, assignments:[{unit_id, zone_id, eta_min, rationale, next_best:{unit_id, eta_min}|null}], uncovered_zone_ids, coverage_30min_pct}`. Stored in the allocation tables. Optional for the frontend.

#### `POST /scenarios/{sid}/spread` — Scenario Lab quick what-if
This is the fast, static spread comparison (Part F.3): the ignition is known and units are dispatched at minute 0. It is **not** the full engine. The full time-stepped engine with detection-driven response is in D.6. Body (`SimParams` plus hour):
```json
{"ignition": [48, 32], "wind_speed_m_s": 3.9, "wind_from_deg": 248, "rh_pct": 44, "horizon_min": 360, "hour": 62}
```
Validation:
- ignition is inside the grid
- the ignition cell is not water
- `0 ≤ wind ≤ 25`
- `0 ≤ dir < 360`
- `5 ≤ rh ≤ 100`
- `horizon_min ∈ {120, 240, 360, 480}`

It runs synchronously (the TypeScript version runs in about 33 ms in the browser; the Python port should still finish under a few seconds, so use numpy if it doesn't), stores the run in `spread_runs` and three rows in `spread_results`, and writes an audit entry (`run_spread`).

Response = the frontend `ScenarioOutput` shape, with **camelCase keys exactly as in `spread.ts`**:
```json
{
  "run_id": "…",
  "baseline":  {"strategy":"baseline","label":"Baseline · direct attack","arrival":[0, 12.4, null, …4096],
                "dispatch":[{"unit_id":"E-1","unit_name":"Engine 1","target":[48,32],"arrival_min":21,
                             "half_len":6,"build_min_per_cell":6,"axis_deg":338,"reason":"Direct attack at the point of origin"}],
                "areaByHour":[1,5,…],"finalAreaHa":0,"containedMin":null,"assetsLost":[],"assetsProtected":[],
                "highRiskBurned":0,"uncoveredHighRisk":0},
  "optimised": { …same shape… },
  "freeBurnHa": 0,
  "freeArrival": [ …4096, null = never… ],
  "budget": ["Engine 1","Engine 2","Water tender 1","Dozer 1"],
  "provenance": "simulated"
}
```

#### `GET /spread-runs/{id}`
Returns the same stored output.

#### `GET /scenarios/{sid}/datasets`
`Dataset[]`.

#### `GET /scenarios/{sid}/audit?entity_type=&entity_id=`
The audit list, newest first, for debugging and demos.

### D.6 Simulation engine endpoints

All of these return `provenance: "simulated"` on every object they produce. Ticks are 10 minutes, and `t_min = tick × 10`.

#### `GET /scenarios/{sid}/sim-configs` · `GET /sim-configs/{id}` · `POST /scenarios/{sid}/sim-configs`
List, read or create a configuration (the `sim_configs` columns). The seed creates `CFG-DEMO-NE` (Part E.3).

Validation on create:
- `start_utc` plus `duration_min` lies inside the loaded weather hours.
- Every ignition is inside the grid, on a burnable cell, with `0 ≤ at_min < duration_min`.
- Disturbance kinds are from S.4.3.
- Unit and camera ids in the overrides exist.
- The policy passes the S.8 schema.

Return 422 with a field path on any error.

#### `POST /sim-configs/{id}/runs`
Body:
```json
{"mode": "batch", "seed": 42, "policy": {"strategy": "baseline"}}
```
- `seed` defaults to the config's seed.
- `policy` is merged over the config policy.
- **batch:** runs every tick now (synchronously, with a target under 10 s for 12 h), persists everything, and returns:
  ```json
  {"run_id":"…","status":"done","total_ticks":72,"metrics":{"verified_min":64,"final_area_ha":212,"…":"…"}}
  ```
- **interactive:** creates the run at tick 0 and returns `{"run_id":"…","status":"paused","current_tick":0,"total_ticks":72}`. Time only moves when `/advance` is called.

#### `POST /sim-runs/{id}/advance`
Body `{"ticks": 1}`, with 1 ≤ ticks ≤ 36. Interactive runs only (409 otherwise). Applies queued operator actions, steps the engine, persists the new frames and events, and returns:
```json
{"current_tick": 7, "t_min": 70, "timestamp_utc": "2021-03-14T05:40:00Z",
 "events": [{"tick":7,"t_min":70,"kind":"camera_detection","entity_type":"camera","entity_id":"CT-04","row":17,"col":38,
             "payload":{"label":"Chital (spotted deer)","count":4,"confidence":0.81}}],
 "status": "paused"}
```
When the last tick is reached, the status becomes `done`, metrics are computed, and `fire_arrival_min` is stored.

#### `GET /sim-runs/{id}` · `GET /scenarios/{sid}/sim-runs?config_id=`
Run row plus config name and metrics (when done).

#### `GET /sim-runs/{id}/state?tick=`
The full world state at a tick, for playback:
```json
{
  "run_id":"…","tick":12,"t_min":120,"timestamp_utc":"2021-03-14T06:30:00Z",
  "weather":{"temperature_c":27.1,"relative_humidity_pct":46,"wind_speed_m_s":3.6,"wind_from_deg":251,"soil_moisture_0_7cm_m3_m3":0.161},
  "fire":{"state":[0,0,1,2,3,…4096],"burning_ha":14,"burned_ha":9,"line_cells":6},
  "herds":[{"id":"H-1","species":"Chital (spotted deer)","row":19.4,"col":41.2,"heading_deg":232,"speed_m_s":1.9,"state":"fleeing"}],
  "units":[{"id":"E-2","row":12.0,"col":30.5,"status":"en_route","task":"line","target":[18,44]}],
  "cameras":[{"id":"CT-04","status":"online","sampling":"elevated"}],
  "anomalies":[…WildlifeAnomaly as of this tick…],
  "alerts":[{"id":"FA-3f2a-01","source_kind":"wildlife_anomaly","state":"potential_fire","row":22,"col":38,"raised_tick":11}],
  "satellite":[…detections up to this tick…]
}
```
`fire.state` codes: 0 = unburned, 1 = burning, 2 = burned out, 3 = protected by a finished fire line (and unburned).

For a finished run, rebuild a past tick from `fire_arrival_min`, `sim_frames` and the domain rows filtered by `tick ≤ T`. For an interactive run in progress, use the in-memory engine. If it is missing (for example after a restart), rebuild it by **replay** (S.2).

#### `GET /sim-runs/{id}/frames?from=&to=`
`sim_frames` rows (at most 144 per call) for a timeline scrubber.

#### `GET /sim-runs/{id}/events?from=&to=&kind=`
`sim_events`, in tick order.

#### `GET /sim-runs/{id}/metrics`
`sim_metrics` as `{metric: {value, unit, detail}}`.

#### `POST /sim-runs/{id}/alerts/{alert_id}/verify` · `/dismiss`
The same rules as the anomaly versions, for camera- and satellite-raised alerts.

#### `POST /sim-configs/{id}/comparisons`
Body:
```json
{"name": "Does the wildlife signal help?", "seeds": [1,2,3,4,5,6,7,8,9,10],
 "variants": [
   {"name": "Satellite only · baseline response", "policy": {"signals": ["satellite"], "strategy": "baseline"}},
   {"name": "Cameras · baseline response", "policy": {"signals": ["satellite","camera"], "strategy": "baseline"}},
   {"name": "PYRASENSE · baseline response", "policy": {"signals": ["satellite","camera","wildlife"], "strategy": "baseline"}},
   {"name": "PYRASENSE · optimised response", "policy": {"signals": ["satellite","camera","wildlife"], "strategy": "optimised"}}]}
```
- Variants may differ **only** in `policy`. The config, seeds, ignitions, weather and inventory are shared, and the API enforces this.
- It runs `len(seeds) × len(variants)` batch runs in a background task, returning `{"comparison_id":"…","status":"running","runs":40}` at once.

#### `GET /sim-comparisons/{id}`
Status, and when done the `summary`: for every variant and metric in S.9, the `median`, `p25`, `p75`, `n_happened` (runs where it happened) and `n`. Plus the per-run table:
```json
{"status":"done","summary":{"PYRASENSE · optimised response":{"verified_min":{"median":58,"p25":49,"p75":71,"n_happened":10,"n":10},
  "final_area_ha":{"median":184,"p25":150,"p75":240,"n_happened":10,"n":10}}},
 "runs":[{"run_id":"…","variant_name":"…","seed":1,"metrics":{"…":"…"}}]}
```
The numbers in these examples are placeholders, not results.

---

## Part E — Loading data

### E.1 Real data pack → DB (`services/loader.py`)

Source folder: `DATA_DIR` = `data/prepared/nilgiris_public_2021/`. Make the loader **idempotent**: delete this scenario's rows and reinsert them, inside one transaction.

1. **`manifest.json` → `scenarios`.** `grid.rows/cols/cell_size_m/crs/west_m/north_m` come from it. `center_lon = 76.46`, `center_lat = 11.50`. `data_start_utc` / `data_end_utc` = the first and last weather timestamps. `window_start_utc = 2021-03-12T00:00:00Z`, `window_hours = 72`, `now_index = 62`. Store the whole manifest in `manifest`.
2. **`terrain.csv` → `terrain_cells`.** The file has 4,096 rows and these columns:
   `row,col,elevation_m,slope_deg,land_cover_code,tree_fraction,shrub_fraction,grass_fraction,cropland_fraction,built_fraction,bare_fraction,snow_fraction,water_fraction,wetland_fraction,mangrove_fraction,moss_lichen_fraction`.
   Map `land_cover_code` to `land_cover`:

   | code | WorldCover class | `land_cover` |
   |---|---|---|
   | 10 | Tree cover | tree |
   | 20 | Shrubland | shrub |
   | 30 | Grassland | grass |
   | 40 | Cropland | cropland |
   | 50 | Built-up | built |
   | 60 | Bare / sparse | bare |
   | 70 | Snow and ice | bare |
   | 80 | Permanent water | water |
   | 90 | Herbaceous wetland | grass (note it in the dataset row) |
   | 95 | Mangroves | tree |
   | 100 | Moss and lichen | bare |

   Fail loudly on any other code.
3. **`aspect_deg` and `hillshade`** are not in the CSV, so compute them (E.2).
4. **`weather.csv` → `weather_hours`.** Columns: `timestamp_utc,scope,temperature_c,relative_humidity_pct,precipitation_previous_hour_mm,wind_speed_m_s,wind_from_deg,soil_moisture_0_7cm_m3_m3`. 1,416 hourly rows, 2021-02-01 to 2021-03-31. Provenance `modelled`.
5. **`fire_observations.csv` → `fire_observations`.** Columns: `timestamp_utc,latitude,longitude,row,col,sensor,satellite,confidence_pct,frp_mw,scan_km,track_km,type_code,source_version`. There is 1 row. id = `FIRMS-<yyyymmddHHMM>-<row>-<col>`. Provenance `historical`.
6. **`datasets` rows** for terrain, weather, fire_observations and the pack, with real sources:
   - Terrain: ESA WorldCover 2021 v200 + Copernicus DEM GLO-30 (a surface model, not bare earth).
   - Weather: ERA5-Seamless via Open-Meteo, area-wide hourly.
   - Fire: NASA FIRMS MODIS 2021, ~1 km footprint, not ignition truth.

   Set `crs`, `units` and SHA-256 of each file, and `validation` from `validation_report.json`.
7. Audit: `load_data`.

### E.2 Aspect and hillshade (the same formulas as the frontend mock)

With `e[r][c]` = elevation in metres, the 100 m grid, and edges clamped:

```
dzdx = (e[r][min(c+1,63)] - e[r][max(c-1,0)]) / 200
dzdy = (e[max(r-1,0)][c] - e[min(r+1,63)][c]) / 200        # north positive
aspect_deg = (degrees(atan2(-dzdx, -dzdy)) + 360) % 360     # direction the slope faces
s = radians(slope_deg) (use the CSV slope), a = radians(aspect_deg)
az = radians(315), alt = radians(45)
hillshade = max(0, sin(alt)*cos(s) + cos(alt)*sin(s)*cos(az - a))
```

### E.3 Demo entities → DB (`services/seed.py`)

All of these are `provenance = 'simulated'`. Cameras and units are also the **starting inventory of every simulation run**. Anomalies, evidence, requests and detections listed here are the **demo snapshot** (`run_id = NULL`). Ids and values match `frontend/src/data/mock.ts` after Part A, so the frontend's text (and the story page) still match. Time "hour *h*, minute *m*" = `2021-03-12T00:00:00Z + h hours + m minutes`.

**Cameras:** the 13 rows in Part A.2.

**Units:**

| id | name | kind | row | col | status | capacity | speed_kmh | cooldown_min | limitation |
|---|---|---|---|---|---|---|---|---|---|
| E-1 | Engine 1 | engine | 60 | 30 | available | 3,000 L water · 4 crew | 28 | 0 | Road access only; cannot climb slopes above 20° |
| E-2 | Engine 2 | engine | 6 | 4 | available | 3,000 L water · 4 crew | 28 | 0 | Road access only |
| WT-1 | Water tender 1 | water_tender | 58 | 58 | available | 9,000 L water | 22 | 0 | Heavy; main roads only |
| HC-A | Hand crew A | hand_crew | 30 | 32 | assigned | 10 crew · hand tools | 4 | 0 | On foot; reaches any terrain |
| HC-B | Hand crew B | hand_crew | 32 | 3 | unavailable | 8 crew · hand tools | 4 | 0 | Mandatory crew rest until 18:00 UTC |
| DZ-1 | Dozer 1 | dozer | 61 | 12 | cooldown | Firebreak 200 m/h | 8 | 40 | Refuelling; available in 40 min |
| E-3 | Engine 3 | engine | 46 | 60 | en_route | 3,000 L water · 4 crew | 28 | 0 | Returning from a call; 25 min to station |

**Assets.** The cells are every grid cell with `hypot(r - cr, c - cc) <= radius` inside the grid:

| id | name | kind | centre (r, c) | radius |
|---|---|---|---|---|
| A-1 | Settlement | settlement | 52, 49 | 4 |
| A-2 | Shola forest patch | habitat | 8, 50 | 4 |
| A-3 | Forest rest house | infrastructure | 26, 12 | 1.5 |

**Zones.** The cells are the inclusive rectangle `rows r0..r1 × cols c0..c1`:

| id | name | rows | cols | centre | asset |
|---|---|---|---|---|---|
| Z-NE | NE ridge grassland | 9–20 | 40–53 | 15, 46 | A-2 (Shola forest patch) |
| Z-C | Central grass slope | 23–31 | 26–36 | 27, 31 | — |
| Z-SE | Settlement edge | 44–51 | 38–47 | 47, 43 | A-1 (Settlement) |
| Z-W | West valley scrub | 34–43 | 4–12 | 38, 8 | — |

**Simulated satellite detections** (`fire_observations`, provenance `simulated`; compute lat/lon from the cell centre in E.4):

| id | row | col | hour, min | confidence_pct | frp_mw | satellite | scan_km | track_km |
|---|---|---|---|---|---|---|---|---|
| DET-0314-A | 15 | 45 | 56, 25 | 62 | 18.4 | Aqua | 1.1 | 1.0 |
| DET-0314-B | 19 | 50 | 62, 5 | 48 | 9.7 | Terra | 1.1 | 1.0 |
| DET-0313-C | 44 | 54 | 33, 40 | 31 | 4.1 | Terra | 1.1 | 1.0 |

Use `sensor = 'MODIS'`.

**Anomalies.** Copy every field from `generateAnomalies()` in `frontend/src/data/mock.ts` after Part A.3: title, species, scores, track, baseline range, evidence and log notes. The fixed parts:

| id | state | species | detections / baseline | heading, speed | score | pattern | location | last seen (h, m) |
|---|---|---|---|---|---|---|---|---|
| W-01 | potential_fire | Chital (spotted deer), 0.88 | 23 / 6 | 228°, 1.9 | 0.86 | displacement | 22, 38 | 62, 4 |
| W-03 | investigating | Gaur (Indian bison), 0.74 | 11 / 3 | 160°, 0.6 | 0.64 | aggregation | 34, 20 | 61, 48 |
| W-05 | dismissed | Asian elephant, 0.93 | 7 / 4 | 75°, 0.9 | 0.57 | direction_change | 47, 45 | 58, 20 |
| W-07 | detected | — (null) | 9 / 5 | null, null | 0.51 | activity_spike | 40, 10 | 62, 1 |

- **Evidence timestamps** are the `(h, m)` arguments of each `ev(...)` call.
- **Investigation steps:** with `log(doneUpTo, startHour, notes, active)`, steps 1..doneUpTo are `done` at `startHour + (i×4) min` with actor `system`. If `active` is true, step `doneUpTo+1` is `active`. The rest are `pending`. Notes come from the `notes` map.
- **W-05's step 7** is `done` at hour 58, minute 30, by the operator, with the note "Dismissed: human activity". Its `dismiss_reason` = `Human activity`.
- **`anomaly_cameras`:** compute `distance_m = hypot(Δrow, Δcol) × 100` and keep the list order as `ordinal`.

**Species baselines** (simulated):

| species | baseline_detections_per_day | usual_range (stored as a one-polygon list) |
|---|---|---|
| Chital (spotted deer) | 6 | W-01 baseline range |
| Gaur (Indian bison) | 3 | W-03 baseline range |
| Asian elephant | 4 | W-05 baseline range |

Use `method = 'demo_seed'`. These belong to the snapshot. The engine uses the `simulated_warmup` baselines (S.4.5).

**Camera heartbeats:** one row per camera at its `last_packet_utc` with its status.

**`service_status`:**

| name | kind | status | detail |
|---|---|---|---|
| Backend API | api | connected | |
| Fire risk model | model | connected | |
| Spread simulator | model | connected | |
| Wildlife anomaly model | model | not_connected | Scores are seeded demo values |
| Camera image classifier | model | not_connected until F.4 exists | |
| Satellite detection feed | feed | not_connected | |
| Camera telemetry | feed | not_connected | Camera states are simulated |

**Datasets rows** for the simulated groups:
- wildlife: `warnings`, missing "Speed and species missing for W-07"
- cameras: `warnings`, "Battery level not reported by 4 thermal cameras"
- units: `valid`, note "No real unit inventory; simulated"

**Wildlife herds** (`wildlife_herds`, simulated; used by the engine). The home ranges reuse the snapshot's baseline ranges, so the story and the simulation agree. Start positions are the home centres.

| id | species | group_size | home centre (r, c) | home_range |
|---|---|---|---|---|
| H-1 | Chital (spotted deer) | 24 | 12.5, 48.5 | `[[9,44],[9,52],[16,54],[19,49],[15,43]]` |
| H-2 | Gaur (Indian bison) | 9 | 34.5, 18.5 | `[[30,14],[29,22],[36,25],[40,18],[37,12]]` |
| H-3 | Asian elephant | 7 | 45.0, 39.0 | `[[40,32],[41,42],[48,44],[50,36]]` |
| H-4 | Wild boar | 12 | 40.0, 9.5 | `[[36,5],[36,14],[44,14],[44,5]]` |
| H-5 | Chital (spotted deer) | 18 | 26.0, 30.5 | `[[22,26],[22,35],[30,35],[30,26]]` |

**Default simulation config** (`sim_configs`, id `CFG-DEMO-NE`, name "NE ridge afternoon ignition"):

```json
{
  "start_utc": "2021-03-14T04:30:00Z",
  "duration_min": 720,
  "step_seconds": 600,
  "ignitions": [{"row": 16, "col": 47, "at_min": 60}],
  "disturbances": [
    {"kind": "human",    "row": 47, "col": 44, "radius_m": 500, "at_min": 120, "duration_min": 90},
    {"kind": "predator", "row": 34, "col": 20, "radius_m": 300, "at_min": 200, "duration_min": 60}
  ],
  "weather": {"mode": "era5"},
  "unit_overrides": {},
  "camera_overrides": {},
  "params": {},
  "policy": {
    "signals": ["satellite", "camera", "wildlife"],
    "auto_request_monitoring": true,
    "operator": {"verify_delay_min": 10, "dismiss_contradicted": true},
    "dispatch_on": "verified_incident",
    "strategy": "optimised"
  },
  "seed": 42
}
```

- `04:30 UTC` is 10:00 IST, so the ignition at minute 60 is at 11:00 IST, heading into the hottest part of the day.
- If cell [16, 47] is not burnable in the loaded terrain, move the ignition to the nearest burnable cell (by grid distance, ties broken by lower row then lower col) and log a warning.
- The human disturbance near the settlement is a deliberate **false-positive test**. It should make the elephants (H-3) look anomalous without any fire, and the cameras should contradict it.

Finally, write an audit entry: `seed`.

### E.4 Cell centre → lat/lon

Accurate method: the centre in UTM is `x = west_m + (col + 0.5) × 100`, `y = north_m − (row + 0.5) × 100`, converted from EPSG:32643 to EPSG:4326 with `pyproj`. If you don't want to add pyproj, use the frontend's approximation (`frontend/src/utils/geo.ts`): `LAT_PER_CELL = 100/110574`, `LON_PER_CELL = 100/(111320·cos(11.5°))`, with the grid centred on 76.46 E, 11.50 N. Use the same method everywhere.

---

## Part F — Models (port from TypeScript exactly)

Port these into `backend/app/services/` **line for line**. Then test that Python and TypeScript give the same numbers on the same input (Part H). The TypeScript files are the reference: `frontend/src/utils/risk.ts`, `allocation.ts`, `spread.ts`, `geo.ts`. Label them in the UI and API as **rule-based / uncalibrated demo models**, not trained AI.

### F.1 Risk index (`risk.py`)

```
FUEL = {grass:.92, shrub:.78, tree:.55, cropland:.38, bare:.08, built:.12, water:0}
classify(s): s>=.76 critical; s>=.64 high; s>=.46 moderate; else low
weatherDryness(w) = .35*clamp((T-14)/22,0,1) + .4*(1-RH/100) + .25*min(1, wind/9)

for each cell:
  fuel  = FUEL[land_cover]
  slope = min(1, slope_deg/32)
  aspectDry = .5 + .5*cos(radians(aspect_deg - 225))          # S/W faces dry faster
  moisture = clamp(1 - (soil_moisture - .07)/.26, 0, 1) * (.75 + .25*aspectDry)
  parts = {fuel:.36*fuel, slope:.16*slope, moisture:.20*moisture, weather:.28*wx}
  raw   = 0 if fuel==0 else sum(parts)
  score = min(1, raw * (.55 + .6*fuel))
  factors = parts[k]/sum(parts)   (sum(parts) or 1)
  confidence: purity=max(tree_f, shrub_f, grass_f); <.45 low; <.6 medium; else high   # Part A.5 version
```

Landscape summary (`summarize`), for the KPIs: `crit = n_critical/n`, `hi = (n_high + n_critical)/n`. The overall class is `critical` if crit > .08, else `high` if hi > .2, else `moderate` if hi > .06, else `low`.

Save `params` (all weights and thresholds) in `risk_runs.params`.

### F.2 Allocation (`allocation.py`)

```
DEPLOYABLE = {available, cooldown}
cellDistanceKm(a,b) = hypot(Δrow,Δcol) * 100 / 1000
eta(unit, target) = round(6 + cooldown_min + (dist_km*1.35 / speed_kmh)*60
                          + (12 if unit.kind in {engine, water_tender} and slope_deg[target] > 20 else 0))
zoneScore(z) = .6*max(score in z) + .4*mean(score in z) + (.15 if z.asset else 0)
zonePeak(z)  = highest risk class in z

Plan A "Nearest unit first"  — "Zones in listed order; each takes the closest free unit."
   order = zones as seeded (Z-NE, Z-C, Z-SE, Z-W); sort candidates by eta
Plan B "Risk-weighted"       — "Highest-risk zones first; water capacity goes to critical zones and assets."
   order = zones by zoneScore desc; sort by eta + bonus, where
   bonus = (-8 if zonePeak=='critical' and kind!='dozer' else 0) + (-6 if kind=='water_tender' and zone.asset else 0)

for zone in order:
   if pool empty: uncovered += zone; continue
   pick = ranked[0]; next = ranked[1] or None
   rationale = " · ".join([f"{peak} risk zone" + (f" protecting {asset.lower()}" if asset else ""),
                           f"ETA {pick.eta} min",
                           f"next best {next.name} at {next.eta} min" if next else "no other unit left",
                           f"includes {cooldown} min cooldown" if pick.status=='cooldown' else None])  # drop None
   remove pick from pool
coverage_30min_pct = |high/critical cells inside zones whose assignment eta <= 30| / |all high/critical cells|  (0 if none)
uncovered also gets every assigned zone with eta > 30
```

For `plan_uncovered_zones.reason`, write `"no unit left"` or `f"best ETA {eta} min > 30 min target"`.

### F.3 Spread simulator (`spread.py`)

- **Rate of spread by land cover (m/min):** `BASE_ROS = {grass:6, shrub:3.5, tree:1.2, cropland:2, bare:.2, built:.4, water:0}`.
- **Neighbours:** 8-connected. Distance is 100 m orthogonal and 141.4 m diagonal.
- **Dijkstra on arrival time.** Start at the ignition with t = 0. If the ignition cell's ROS is 0, nothing burns.
- **For a step u → v**, skipping v if BASE_ROS[v] = 0:

  ```
  base    = (ROS[v] + ROS[u]) / 2
  bearing = degrees(atan2(dc, -dr))                    # compass bearing of the step
  windTo  = (wind_from_deg + 180) % 360
  align   = cos(radians(bearing - windTo))
  windF   = 1 + .22*wind*align                if align >= 0
            max(.25, 1 + .08*wind*align)      otherwise
  slopeF  = clamp(exp(3*(elev[v]-elev[u])/dist), .5, 3.5)
  moistF  = clamp(1.5 - soil_moisture[v]*4, .4, 1.3)
  rhF     = clamp((100 - rh_pct)/55, .4, 1.6)
  ros     = base*windF*slopeF*moistF*rhF;  if t >= lineAt[v]: ros *= .03
  nt      = t + dist / max(ros, .05)
  ```

  Skip popped entries with `t > arrival[u]` or `t > horizon`. At the end, every arrival greater than the horizon becomes ∞ (returned as `null` in JSON).
- **Fire lines** (`lineAt`). For each dispatch with axis bearing `a` (degrees): `ur = -cos(a)`, `uc = sin(a)`. For cells within `half_len + 2` of the target:
  - `along = dr*ur + dc*uc`
  - `across = |dr*uc - dc*ur|`
  - include the cell if `|along| <= half_len` and `across <= 1`
  - `lineAt = min(lineAt, arrival_min + |along|*build_min_per_cell)`
- **Line building rate by unit kind** (half-length in cells, minutes per cell): engine 6 / 6, water_tender 7 / 5, hand_crew 5 / 10, dozer 9 / 4.
- **Budget:** units with status in DEPLOYABLE. **Every strategy uses the same budget, weather and ignition.**
- **free_burn:** no lines.
- **baseline:** every budget unit goes to the ignition. `arrival_min = eta(unit, ignition)`. Axis = `(wind_from_deg + 90) % 360`. Reason: "Direct attack at the point of origin".
- **optimised:**
  - Rank units by `eta(unit, ignition)`, without the slope term. The TypeScript code calls `etaMinutes` without terrain here, so reproduce that.
  - "Threatened" assets are those the free burn reaches.
  - For each unit, scan every cell k reached by the free burn with `eta + 15 <= free[k] <= eta + 75`, at least 9 cells from targets already chosen. Then:

    ```
    align = (sin(windToRad)*dc - cos(windToRad)*dr)/len    # windToRad = radians(wind_from_deg+180); dr,dc from ignition; len = hypot or 1
    nearAsset = a threatened asset with any cell within 5 cells
    score = 2*align + (1.6 if nearAsset else 0) + .3*risk_score[k] - eta/120
    ```

  - Take the best cell. Reason: "Holds the line in front of <asset lowercased>" or "Cuts off the downwind head before it arrives".
  - If no cell qualifies, use the baseline dispatch with reason "No head position reachable in time; attacks at origin".
- **Summaries:**
  - `areaByHour[h]` = cells with arrival ≤ h×60 (1 cell = 1 ha), for h = 0..ceil(horizon/60).
  - `finalAreaHa` = the last value.
  - **Contained hour:** the first h in 1..hours-1 where `areaByHour[h] > 0` and every later hour k satisfies `areaByHour[k] - areaByHour[k-1] <= max(2, .03*areaByHour[k-1])`. `containedMin = h*60`, or null.
  - `assetsLost`: assets with any burned cell. The rest are `assetsProtected`.
  - `highRiskBurned`: high or critical cells burned.
  - `uncoveredHighRisk`: burned high or critical cells with no dispatch target within `half_len + 3` cells.
  - `freeBurnHa`: the number of finite free-burn cells.
  - `budget`: the unit names.
- **Risk** for the run is F.1 at the requested `hour`, using that hour's weather, with `soil_moisture` = that hour's area-wide value.

### F.4 Camera image models (optional)

Run these only if time allows. The pipeline is `camera_captures` → models → `capture_detections` → evidence → state machine. Candidates are listed below; verify their current licence and how well they perform before you use them, and don't quote accuracy:

- Animal / person / vehicle detector on camera-trap images (e.g. MegaDetector).
- Species classifier on animal crops (e.g. Google SpeciesNet).
- Smoke / flame detector (e.g. a YOLO model fine-tuned on a public wildfire-smoke dataset). False positives from fog and cloud are likely, so keep the operator in the loop.
- **Thermal rule:** hot spot if `max_temp_c - background_temp_c >= 20` → `capture_detections(label='hot_spot', label_kind='hot_spot', confidence=min(1, delta/50))`.

**Evidence rule.** From one capture, take the highest-confidence detection:

| Detection | Evidence |
|---|---|
| `fire_sign` or `hot_spot` with confidence ≥ 0.5 | kind = `camera` / `thermal`, stance `supports` |
| `person` / `vehicle` with confidence ≥ 0.6 and no fire sign | stance `contradicts`, summary "Human activity in frame" |
| otherwise | stance `neutral` |

If no model is available, leave the seeded evidence as it is, and keep "Camera image classifier" as `not_connected`.

---

## Part S — The simulation engine (`backend/app/services/sim/`)

> **Reference implementation: `frontend/src/sim/`.** The design below was written before that code. During the build, several values and rules changed after test runs. Use the code's values. The main differences:
>
> - Camera-trap smoke range is **600 m**, and thermal-camera range is **1.5 km**.
> - The detector compares sightings with **each camera's own normal count**, from a 28-day warm-up run with no fire. It also flags species that are rarely seen at that camera.
> - When an anomaly opens, it **reviews the last 3 h of frames** from nearby cameras, so people seen earlier count as contradicting evidence.
> - **Containment:** a fire is contained once the line built by its units equals its open edge. Edges against water, bare ground or a finished line count as already closed. A contained fire is sealed and stops spreading.
> - **Operator policy:** an anomaly is dismissed when people explain it (contradicting evidence of at least 0.7 and no support for 1 h), or when 3 h of closer looks find no fire sign.
> - Alerts **merge** when a new signal is within 1 km of any point already in an open alert, so one spreading fire stays one alert.
> - Herds pushed by people **keep reacting for 1 h** after leaving the disturbed area.
> - There are five scenarios: camera-gap, ridge, night, false-alarm and two-fires. Their default seeds are in `params.ts`. The camera-gap and false-alarm seeds were picked to show their story; the comparison shows the spread across seeds.

This is the core of the backend. It turns a configuration into a reproducible, tick-by-tick world: fire, animals, cameras, satellites, the PYRASENSE detection pipeline, an operator and a firefighting response. The outcomes can then be measured and compared.

### S.1 Time and tick order

- One tick = **10 minutes** (`step_seconds = 600`, the data pack's step). `total_ticks = duration_min / 10`.
- **State at tick *k*** = the world at `t = 10·k` minutes after `start_utc`. Tick 0 is the initial state, persisted when the run is created. Advancing from *k−1* to *k* processes the interval `[10(k−1), 10k)`.
- Inside each advance, do these steps **in this exact order** (the order is part of determinism):

| # | Step | Module |
|---|---|---|
| 1 | Apply operator actions queued for this tick (interactive), in `(tick, id)` order | `engine.py` |
| 2 | Weather for the interval (S.3) | `weather.py` |
| 3 | Ignite every configured ignition with `at_min` in the interval (S.6) | `fire.py` |
| 4 | Advance the fire to `10k` (S.6) | `fire.py` |
| 5 | Move units and update their tasks (S.8.4) | `response.py` |
| 6 | Move herds, using the fire state at `10k` and active disturbances (S.4) | `wildlife.py` |
| 7 | Cameras: process requests, then detect animals, smoke, heat and people (S.5) | `cameras.py` |
| 8 | Satellite overpass, if one falls in the interval (S.7) | `satellite.py` |
| 9 | Wildlife anomaly detector, if `"wildlife"` is in `signals` (S.5.7) | `detector.py` |
| 10 | Investigation: nearby cameras, auto-requests, evidence, state machine, alerts (S.5.8) | `engine.py` |
| 11 | Operator policy: verify or dismiss, then dispatch (S.8) | `response.py` |
| 12 | Persist frame *k*, the events and the domain rows (S.12) | `persist.py` |

### S.2 Determinism and replay

- **Never** use Python's `random`, `hash()`, set iteration order, dict order from unsorted input, or the wall clock inside the engine. Sort entities by id and use their index.
- All randomness comes from **counter-based streams**:
  ```python
  # rng.py
  STREAM = {"weather": 1, "herd": 2, "camera": 3, "satellite": 4, "disturbance": 5, "misc": 9}
  def rng(seed: int, stream: str, *keys: int) -> np.random.Generator:
      return np.random.default_rng([seed, STREAM[stream], *keys])
  # usage: u = rng(seed, "camera", cam_index, tick, herd_index).random()
  ```
  Draws are keyed by **(entity, tick, purpose)**, not by how many numbers were drawn before. So two variants of a comparison see the **same random numbers for the same event**, and their worlds stay identical until a policy decision changes something.
- **Replay.** The state of any run at any tick can be rebuilt by creating the run from its config, seed and policy, then stepping to that tick while applying `sim_operator_actions` in `(tick, id)` order. This is how you:
  - rebuild a past tick for `GET /state?tick=`
  - restore an interactive run after a server restart
  - test determinism (H)
- **State hash:** `engine.state_hash()` returns a SHA-256 over the fire arrays, herd positions (rounded to 1e-6), unit states, camera states, and the ids and states of anomalies and alerts. Tests compare these hashes.

### S.3 Weather

- `weather.mode = "era5"`: interpolate the hourly `weather_hours` rows linearly at the interval midpoint (`10k − 5` min) for `temperature_c`, `relative_humidity_pct`, `wind_speed_m_s` and `soil_moisture_0_7cm_m3_m3`. Interpolate wind direction as a vector: convert *from*-directions to unit vectors, interpolate, then `atan2` back to degrees in `[0, 360)`.
- `weather.mode = "override"`: any of `temperature_c`, `relative_humidity_pct`, `wind_speed_m_s`, `wind_from_deg` and `soil_moisture_0_7cm_m3_m3` given in the config replaces the ERA5 value for the whole run. Missing keys still come from ERA5.
- Clamp RH to 5–100 and wind speed to 0–25.
- Weather is area-wide: one value per tick for every cell. Store the values used in `sim_frames.weather`.

### S.4 Wildlife (herds)

#### S.4.1 Representation
Each herd has a float position `(row, col)` in cell units (cell centre = `r + 0.5`), a heading (compass degrees), a state and a `fleeing_clear_ticks` counter. Herds start at `start_row/start_col` with heading drawn as `rng(seed,"herd",h,0).uniform(0,360)`.

#### S.4.2 Species parameters (illustrative, in `params.py`)

| species | normal speed m/s | flee speed m/s | fire trigger radius m | activity λ (normal) |
|---|---|---|---|---|
| Chital (spotted deer) | 0.15 | 0.60 | 800 | 1.5 |
| Gaur (Indian bison) | 0.10 | 0.40 | 600 | 1.0 |
| Asian elephant | 0.20 | 0.50 | 1000 | 1.0 |
| Wild boar | 0.12 | 0.50 | 700 | 1.2 |

Distance per tick = `speed × 600 / 100` cells.

#### S.4.3 Movement rules per tick
Let `g = rng(seed, "herd", herd_index, tick)`.

1. **Fire check** (uses the fire state at `10k`):
   - `d_f` = distance in metres from the herd to the nearest *burning* cell.
   - **Smoke cue:** a burning cell within `2 × trigger radius` that lies **upwind** of the herd. That means the angle between the vector fire → herd and the wind's *to*-direction is under 45°.
   - If `d_f ≤ trigger radius` or there is a smoke cue: state = `fleeing` and `fleeing_clear_ticks = 0`.
   - **Flee heading** = the direction *away* from the 1/d-weighted centroid of burning cells within 2 km, plus jitter `g.normal(0, 20)`. **Speed** = flee speed.
   - A fleeing herd with no burning cell within `2 × trigger radius` increments `fleeing_clear_ticks`. At 3 it becomes `displaced`, which moves at normal speed and does not head home for 18 ticks (3 h). After that it returns to `normal`.
2. **Disturbances** (if not fleeing). For each disturbance active at `t` (`at_min ≤ t < at_min + duration_min`) whose centre is within `radius_m + 300` m of the herd:
   - `human`: state `disturbed`. Heading is away from the disturbance centre ± `g.normal(0,25)`, speed `0.5 × flee speed`.
   - `predator`: state `aggregated`. Speed `0.3 × normal`, and the herd keeps its position.
   - `weather`: speed `normal`, activity `× 0.5`.
3. **Normal**: heading += `g.normal(0, 40)`. If the herd is outside its home-range polygon, rotate the heading 60% of the way toward the home centre. Step length = normal distance × `g.uniform(0.5, 1.5)`.
4. Move along the heading (`drow = −cos(h)·d`, `dcol = sin(h)·d`). **Reflect** at the grid edges, so position stays in `[0, grid_rows)` × `[0, grid_cols)`. Herd homes and ranges written for 64 × 64 are clamped into smaller grids. Water doesn't block movement in v1.
5. Record `herd_state_change` events when the state changes.

**Activity multiplier** (scales how many animals a camera sees): normal 1.0, fleeing 2.5, displaced 1.3, disturbed 1.8, aggregated 3.0. A `weather` disturbance halves it.

#### S.4.4 Point-in-polygon
Use even-odd ray casting on the `[row, col]` polygon, testing the cell centre.

#### S.4.5 Warm-up baselines (`python -m app.services.sim.warmup`)
Run the herd and camera-trap models alone, without any fire, disturbances or alerts, for **7 days (1,008 ticks)** with seed `0`. All cameras are treated as `online` with `normal` sampling. Weather doesn't affect herds in v1, so none is needed.

For each species:
- `baseline_detections_per_day` = total camera-trap detection count ÷ 7.
- `usual_range` = the list of home-range polygons of that species' herds.

Store them in `species_baselines` with `method = 'simulated_warmup'` and `period_*` NULL. Re-run the warm-up whenever herds, cameras or S.4/S.5 parameters change. The detector refuses to run if the baselines are missing.

### S.5 Cameras

#### S.5.1 Status
Each camera starts from `cameras.status`, with `camera_overrides` applied. Status is constant during a run in v1 (no battery drain). `offline` and `no_response` cameras produce nothing. `idle` cameras produce nothing unless they are `elevated`.

#### S.5.2 Sampling
- `normal` by default.
- `requested` from the moment a request is made until it is acknowledged.
- `elevated` for **18 ticks (3 h)** after acknowledgement, then back to `normal`. Each new acknowledgement restarts the 18 ticks.

#### S.5.3 Monitoring requests
For a request made at tick *k*:

| Camera status | Result |
|---|---|
| `offline` | `unreachable` at once (event `monitoring_unreachable`) |
| `no_response` | `pending`, then `timed_out` at tick *k+2* (event `monitoring_timeout`) |
| `online` / `idle` | `acknowledged` at tick *k+1*, sampling → `elevated` (event `monitoring_ack`) |

A request becomes `completed` when the camera produces its first capture after acknowledgement. Requests for the same camera and anomaly are not duplicated while one is pending or acknowledged.

#### S.5.4 Animal detections (camera traps only)
For each camera trap `c` that can produce, and each herd `h`:
- Path = the segment from the herd's position at the start of the tick to its position at the end.
- `dmin` = the minimum distance in metres from the camera's cell centre to that segment.
- If `dmin ≤ view_range_m` (default 250 m), draw `u = rng(seed,"camera",c,tick,h).random()` and detect if `u < p`, where `p = 0.55` (normal) or `0.85` (elevated).

Each detection creates:
- `count = min(group_size, 1 + Poisson(λ × activity))`, using the same generator.
- Species label = the true species with confidence `uniform(0.70, 0.95)`. With probability 0.05 it is mislabelled as another species in the herd list, with confidence `uniform(0.40, 0.60)`.
- Heading = herd heading + `normal(0, 15)` if count ≥ 2 or sampling is elevated, otherwise null.

It writes:
- `camera_captures` (`media_kind='synthetic'`)
- `capture_detections` (`label=species`, `label_kind='species'`, `model_name='simulator'`)
- `wildlife_observations` (with `truth_herd_id`)
- the event `camera_detection`

#### S.5.5 Smoke (camera traps, daylight only)
Daylight is 00:30–13:00 UTC (06:00–18:30 IST). Let `B` = burning cells within 1,500 m of the camera.
- If `B > 0`: `p = min(0.9, 0.12·√B)`, multiplied by 1.6 when elevated (capped at 0.95).
- A hit creates a `fire_sign` detection `label='smoke'` with confidence `uniform(0.5, 0.9)`.
- **False smoke (fog):** if `RH ≥ 90`, with probability 0.01 per camera per daylight tick, add `label='smoke'` with confidence `uniform(0.40, 0.60)`.

Events: `camera_fire_sign`.

#### S.5.6 Heat (thermal cameras, day and night)
- Thermal cameras scan when `(tick + camera_index) % 3 == 0` (normal), or every tick when elevated.
- If burning cells lie within `view_range_m` (default 2,000 m): with probability 0.9, create a `thermal_frame` capture.
  - `background_temp_c` = the tick's air temperature.
  - `max_temp_c = background + 15 + 8·ln(1 + B)`.
  - The detection is `label='hot_spot'`, `label_kind='hot_spot'`, `confidence = min(1, (max − background)/50)`.
- **False hot spot** (sun-heated rock): probability 0.002 per scan, with delta `uniform(12, 20)`, so confidence ≤ 0.4.
- Line of sight is ignored in v1.

Events: `thermal_hot_spot`.

#### S.5.6b People (camera traps)
While a `human` disturbance is active and its centre is within `view_range_m` of a camera trap, in daylight, with probability 0.6 per tick: create a detection `label='person'` (or `'vehicle'` with probability 0.3), `label_kind='object'`, confidence `uniform(0.7, 0.95)`.

#### S.5.7 Wildlife anomaly detector (rule-based v1, `detector.py`)
It runs every tick, on `wildlife_observations` of this run from the last **3 h (18 ticks)**, grouped by the *labelled* species. It **never reads `truth_herd_id`**. For each species with at least 3 detections in the window:

```
rate_ratio   = (Σ count in window × 8) / baseline_detections_per_day      # 3 h → per-day
outside_frac = share of detections whose cell is outside every usual_range polygon of that species
R            = mean resultant length of the reported headings (0 if fewer than 3)
agg          = clamp((max count at one camera in last 2 h / max(1, baseline/12) − 1) / 4, 0, 1)
score        = clamp(0.35·clamp((rate_ratio − 1)/4, 0, 1) + 0.30·outside_frac + 0.20·R + 0.15·agg, 0, 1)
pattern      = displacement if outside_frac ≥ 0.5 else aggregation if agg ≥ 0.5
               else direction_change if R ≥ 0.7 else activity_spike
```

- `location` = the count-weighted centroid of detections in the last hour (rounded).
- `track` = detection cells in time order (consecutive duplicates removed, last 12 kept).
- `heading_deg` = circular mean of the headings (null if none).
- `speed_m_s` = the distance between the first and last track cells ÷ elapsed seconds (null if under 2 cells).
- `detections` = the count in the window. `baseline_detections_per_day` = the baseline.
- **Create** an anomaly when `score ≥ 0.5` and no open anomaly (not `dismissed` / `verified_incident`) of the same species lies within 1.5 km. Otherwise **update** the open one (score, detections, track, heading, location, `last_seen_utc`).
- Title by pattern: `"<species> moving out of its usual range"`, `"<species> gathering in one place"`, `"<species> changing direction"`, `"Activity spike: <species>"`.
- The detector raises anomalies only. It never decides that something is a fire.
- Thakur can swap in an ML detector with the same interface: `detect(window_obs, baselines, open_anomalies) -> list[AnomalyUpdate]`.

#### S.5.8 Investigation automation
Only when `"wildlife"` is in `signals`.

- **On creation:**
  - Step 1 is `done` (system).
  - Step 2: cameras within 1.5 km of the location, of any status, go into `anomaly_cameras` ordered by distance, then id. Step 2 is `done`.
  - If `auto_request_monitoring`: request every nearby camera (`requested_by='system'`). Step 3 is `done`. State → `investigating`.
  - Evidence `E1` = kind `movement`, source `"Movement model"`, stance `supports`, confidence = score. Its summary is generated, for example `"23 detections in 3 h against a baseline of about 6 per day; 70% outside the usual range."`. E1 is updated in place as the score changes.
- **Step 4** is `done` at the first acknowledgement or capture from a requested camera.
- **New evidence.** Every capture *after* the anomaly was created, from a camera in `anomaly_cameras`, is classified with the F.4 rule:

  | Capture | Evidence |
  |---|---|
  | `fire_sign` / `hot_spot` with confidence ≥ 0.5 | `supports` (kind `camera` / `thermal`) |
  | `person` / `vehicle` with confidence ≥ 0.6 and no fire sign | `contradicts`, "Human activity in frame" |
  | only species labels | `neutral`, "Animals in frame; no smoke or flame" (at most one per camera per anomaly) |

  Every simulated satellite detection whose footprint lies within 1 km of the location gives `supports`, kind `satellite`, confidence = `confidence_pct/100`. Ids are `E2`, `E3`, … in order of creation.
- **Step 5** is `done` at the first non-movement evidence.
- After each evidence change, apply the C.5 state machine.
  - **Step 6** is `done` when the state first reaches `corroborated` or `potential_fire`, with a note such as `"Classified as potential fire: 3 of 4 sources support."`.
  - On `potential_fire`, raise a fire alert (`wildlife_anomaly`) and set step 7 to `active`.
- **Step 7** is `done` when an operator (or `operator_policy`) verifies or dismisses.

### S.6 Fire (incremental arrival-time spread)

This is the F.3 model, made incremental so it can run alongside everything else.

- **State:** `arrival[4096] = ∞`, `line_at[4096] = ∞`, a min-heap of `(time, cell)`, and `BURN_MIN` (how long a cell burns):

  | land cover | grass | shrub | tree | cropland | bare | built | water |
  |---|---|---|---|---|---|---|---|
  | minutes | 20 | 60 | 180 | 30 | 10 | 120 | — |

- `ignite(cell, at_min)`: if the cell is burnable and `at_min < arrival[cell]`, set `arrival = at_min` and push. Event: `ignition`.
- `advance(t_end)`: while the heap's smallest time is `< t_end`, pop `(t, u)`. Skip it if `t > arrival[u]`. Otherwise relax all 8 neighbours with the **exact F.3 rate formula**, using the weather of the tick that contains `t` (wind speed and direction, RH, and the area-wide soil moisture). The fire-line rule is also unchanged: `ros × 0.03` when `t ≥ line_at[v]`.
- **Cell state at time `T`:**
  - `burning` if `arrival ≤ T < arrival + BURN_MIN`
  - `burned` if `T ≥ arrival + BURN_MIN`
  - `line` if unburned and `line_at ≤ T`
  - otherwise `unburned`
- **Lines** are registered when a unit is dispatched, with the F.3 geometry and build rates: `line_at = min(line_at, arrival_min + |along| × build_min_per_cell)`, where `arrival_min` is the unit's absolute arrival time in the run.
- **Exactness.** Units are dispatched at the end of a tick and leave the next tick, so every new `line_at` is later than every time already popped. The incremental result therefore equals the batch F.3 spread with the same dispatches and constant weather. Test this (H).
- Events: `asset_reached` (the first burning cell of each asset) and `fire_area_milestone` (every 25 ha burned).

### S.7 Satellite overpasses (illustrative)

- **Overpass times (UTC) every day:** Terra 05:24 and 17:24, Aqua 08:24 and 20:24. These are approximations of the nominal local equator-crossing times for 76.46 E, not orbital predictions.
- In the tick that contains an overpass, draw `u = rng(seed,"satellite",pass_index).random()`. If `u < 0.2` the pass is **cloudy**: event `satellite_pass` with `cloudy: true` and no detections.
- Otherwise, split the grid into **10 × 10-cell blocks** (about 1 km pixels; the last row and column of blocks are 4 cells wide). For each block with `B ≥ 3` burning cells, detect with `p = min(0.95, 0.3 + 0.05·B)` at the block's centre cell:
  - `confidence_pct = clamp(30 + 4·B, 30, 95)`
  - `frp_mw = 0.8·B × uniform(0.8, 1.2)`
  - footprint = the block's cells
- Write `sim_satellite_detections` and the event `satellite_detection`. If `"satellite"` is in `signals`, raise a fire alert (C.5).

### S.8 Policy, operator and response

#### S.8.1 Policy schema (validate with Pydantic)
```json
{
  "signals": ["satellite", "camera", "wildlife"],
  "auto_request_monitoring": true,
  "operator": {"auto": true, "verify_delay_min": 10, "dismiss_contradicted": true},
  "dispatch_on": "verified_incident",
  "strategy": "optimised"
}
```

| Field | Values |
|---|---|
| `signals` | A non-empty subset of `satellite` / `camera` / `wildlife`. It controls which pathways may raise fire alerts, and whether the wildlife detector and investigation run. Cameras and satellites always *operate*; signals only decide whether their findings are *acted on*. |
| `operator.auto` | Defaults to `true` for batch runs and `false` for interactive runs. With `false`, only API calls verify or dismiss. |
| `dispatch_on` | `verified_incident` (default) or `potential_fire` (pre-positioning on an unverified alert) |
| `strategy` | `baseline`, `optimised` or `none` (no response, the free-burn reference) |

#### S.8.2 Automatic operator (`operator.auto = true`)
- **Verify:** any fire alert in `potential_fire` for at least `verify_delay_min` → `verified_incident` (actor `operator_policy`, note `"Verified by operator policy after N min"`). For a wildlife alert, the anomaly also becomes `verified_incident`.
- **Dismiss** (`dismiss_contradicted`): an anomaly with contradicting evidence of confidence ≥ 0.7, and no supporting non-movement evidence for the following 6 ticks → `dismissed`, reason `Human activity` (actor `operator_policy`).
- The automatic operator never verifies an anomaly below `potential_fire`.

#### S.8.3 Dispatch
This happens once per incident, at the end of the tick in which the trigger occurs. Later incidents get the units still unassigned.

- **Budget:** units whose status, after overrides, is `available` or `cooldown`. For cooldown units the ETA includes `cooldown_min` (F.2 formula).
- **baseline:** every budget unit targets the incident cell.
  - `arrival_min = t_dispatch + eta(unit, target)` (F.2 ETA, slope term included)
  - axis = `(wind_from_deg + 90) % 360` at dispatch
  - line half-length and rate from the F.3 `LINE` table
  - reason `"Direct attack at the reported location"`
- **optimised:**
  - **Forecast:** copy the fire state and advance it with no new lines, holding the dispatch tick's weather constant, up to `t_dispatch + 360`. This gives forecast arrival `f[k]`.
  - Apply the **F.3 optimised placement rule** with times relative to now. A cell is a candidate if `eta + 15 ≤ f[k] − t_dispatch ≤ eta + 75` and it is at least 9 cells from targets already chosen.
  - `align` is measured from the **incident cell**. The engine's response doesn't know the true ignition; only the evaluation does.
  - Threatened assets = those the forecast reaches.
  - The score is the F.3 score.
  - Fall back to a baseline target with reason `"No head position reachable in time; attacks at the reported location"`.
- **none:** no dispatch.
- Register each line in `fire.line_at` at dispatch. Events: `dispatched` (payload = the F.3 `Dispatch` object, with absolute `arrival_min`).

#### S.8.4 Unit movement (display and metrics)
- **en_route:** the position moves linearly from base to target between `t_dispatch` and `arrival_min`.
- **working:** at the target from arrival until `arrival_min + half_len × build_min_per_cell` (lines are built outward in both directions at once, as in F.3). Events `unit_arrived` and `line_started`.
- **holding:** at the target after that. Event `line_completed`.

For the frontend, map `en_route → en_route`, `working`/`holding` → `assigned`, and unassigned units keep their inventory status.

### S.9 Events and metrics

**Event kinds** (`sim_events.kind`):

| Group | Kinds |
|---|---|
| Run | `run_started`, `run_finished` |
| Fire | `ignition`, `fire_area_milestone`, `asset_reached`, `contained` |
| Wildlife | `herd_state_change` |
| Cameras | `camera_detection`, `camera_fire_sign`, `thermal_hot_spot`, `person_detected` |
| Monitoring | `monitoring_requested`, `monitoring_ack`, `monitoring_timeout`, `monitoring_unreachable` |
| Satellite | `satellite_pass`, `satellite_detection` |
| Detection pipeline | `anomaly_created`, `anomaly_state_change`, `evidence_added`, `alert_raised`, `alert_merged`, `verified`, `dismissed` |
| Response | `dispatched`, `unit_arrived`, `line_started`, `line_completed` |

**Metrics** (`sim_metrics`). Minutes are measured **from the first ignition**. A value of NULL means it never happened.

| metric | unit | definition |
|---|---|---|
| `first_wildlife_anomaly_min` | min | first anomaly created |
| `first_true_anomaly_min` | min | first anomaly whose window, at creation, contains a detection of a **fleeing** herd (uses truth; evaluation only) |
| `first_camera_fire_sign_min` | min | first smoke detection with confidence ≥ 0.5 |
| `first_thermal_hot_spot_min` | min | first hot spot with confidence ≥ 0.5 |
| `first_satellite_detection_min` | min | first simulated satellite detection |
| `first_alert_min` | min | first fire alert raised (`detail.source_kind`) |
| `verified_min` | min | first incident verified (`detail.source_kind` of its alert) |
| `detection_lead_vs_satellite_min` | min | `first_satellite_detection_min − first_alert_min` (positive = earlier than satellite; NULL if either is NULL) |
| `first_unit_arrival_min` | min | first `unit_arrived` |
| `containment_min` | min | F.3 containment rule applied to the hourly burned area (burning + burned) counted from the first ignition |
| `final_area_ha` | ha | cells with `arrival < run end` (1 cell = 1 ha) |
| `peak_burning_ha` | ha | max burning cells in any frame |
| `assets_reached` | count | assets with any burned cell (`detail.names`) |
| `high_risk_burned` | count | burned cells classed high or critical by F.1 at the run's start hour |
| `false_anomalies` | count | anomalies with no fleeing-herd detection in their creation window (truth) |
| `false_anomalies_dismissed` | count | of those, dismissed |
| `false_alerts` | count | alerts raised more than 1 km from any cell burning at that moment |
| `monitoring_requests` / `unreachable_requests` | count | — |

`contained` event: emitted at the containment hour, if any.

### S.10 Parameters (`params.py`)

Every constant in S.3–S.8 lives in one dict, `DEFAULT_PARAMS`, with the defaults stated above. A config's `params` overrides it with a deep merge. Store the **effective** params in `sim_runs.params`, so every run documents the numbers it used.

Group keys: `herds.species.<name>.*`, `herds.activity.*`, `cameras.trap.*` (range 250, p_normal .55, p_elevated .85, smoke_range 1500, fog_p .01), `cameras.thermal.*` (range 2000, scan_every 3, p .9, false_p .002), `cameras.elevated_ticks` (18), `satellite.*` (times, cloud .2, block 10, min_burning 3), `detector.*` (window_ticks 18, create .5, merge_km 1.5), `alerts.*` (camera_conf .6, merge_km 1), `fire.burn_min.*`, `operator.*`.

**None of these numbers are calibrated.** Label every result as a simulation outcome.

### S.11 Showing a run in the existing frontend (`bootstrap?run_id=&tick=`)

| Bootstrap key | From the run at tick *T* |
|---|---|
| `terrain`, `shade`, `zones`, `assets` | Same as the snapshot. `zones[].peak_risk` uses the risk at the run's hour. |
| `weather` | 72 hourly rows with `window_start = floor_hour(run time at T) − 62 h`, so the frontend's `NOW_INDEX = 62` is the run's current hour. 404 if outside the loaded weather. |
| `detections` | `sim_satellite_detections` up to *T*, as `FireObservation` |
| `anomalies` | The run's anomalies as they were at *T* (rebuild by replay for past ticks), as `WildlifeAnomaly` |
| `devices` | Cameras with their status and sampling at *T*. `last_packet_utc` = the last capture time, or the run start. |
| `units` | Inventory with positions rounded to whole cells, and status as mapped in S.8.4 |
| `datasets` | The snapshot rows plus one row: `{id:"sim-run", name:"Simulation run <short id>", source:"PYRASENSE engine 1.0", provenance:"simulated", ...}` |
| `services` | As usual |
| **extra** `sim` | `{run_id, tick, t_min, timestamp_utc, fire_state:[4096], herds:[…], alerts:[…]}`. The current frontend ignores it; Part G.9 shows how to draw it. |

### S.12 Persistence and performance

- **Batch:** keep everything in memory and write in **one transaction** at the end:
  - frames 0..N
  - events
  - captures, detections, observations, requests, anomalies, cameras-near, evidence, steps
  - alerts, incidents
  - satellite detections
  - metrics
  - `fire_arrival_min`
- **Interactive:** persist the new frames, events and changed rows after each `/advance`. Keep the live engine in a process-level dict keyed by `run_id`, and rebuild it by replay if it is missing.
- **Past ticks** (`/state?tick=`, `bootstrap?run_id&tick`): rebuild by replay to *T*, and cache the last 8 rebuilt states.
- **Targets:**
  - a 72-tick run in under 10 s in plain Python (use `heapq`; vectorise distance checks with numpy if needed)
  - replay to any tick in under 3 s
  - a 40-run comparison in under 5 minutes in the background
- Indexes: `(run_id, tick)` on every table that has both.

---

## Part G — Connect the frontend

> **Status (2026-12-20): the website already runs on the exported database.**
>
> - **Where it reads from:** `database/pyrasense_demo.db` is read by the Vite dev/preview server through `frontend/server/pyrasenseDb.mjs`, which uses Node's built-in `node:sqlite`. There is no FastAPI process yet.
> - **Local routes:** `GET /api/health`, `GET /api/bootstrap`, `GET /api/sim-runs`, `POST /api/sim-runs`, `POST /api/sim-comparisons`. Shapes are in `frontend/README.md` and `frontend/server/pyrasenseDb.d.mts`.
> - **Where it writes:** finished runs and comparisons go to the `sim_*` tables of a working copy, `database/pyrasense_local.db`. The shipped file is never written.
> - **Who runs the simulation:** the browser engine (`frontend/src/sim/`), so S.11 playback is already done in the UI. The backend engine in Part S is still the plan for server-side runs.
> - **When FastAPI exists:** keep the `/api/bootstrap` response shape, or adapt `frontend/src/services/source.ts`, which is the only place that fetches it.
> - **Check:** `npm run db:test` runs the whole pipeline against a copy of the database.
> - **Two rules the export relies on:**
>   - `service_status` must not claim "Backend API connected" while no backend runs. The local server replaces that row.
>   - `zones` carry no `peak_risk`; the website computes it from the risk model at the "now" hour.

Steps 1–8 edit only `frontend/src/services/api.ts` and `frontend/src/state/store.tsx`. Don't touch the components for them. Step 9 (simulation playback) is the only one that adds UI.

1. In `api.ts`, add `const base = \`${API_BASE_URL}/api/v1\`` and a `getJSON` / `postJSON` helper that throws the API's `error.message`.
2. Real `loadBootstrap()` → `GET /scenarios/nilgiris_public_2021/bootstrap`. Put the scenario id in `config.ts` as `SCENARIO_ID`.
3. Real `requestMonitoring(deviceIds)`: change its signature to `requestMonitoring(anomalyId, deviceIds)` → `POST /anomalies/{id}/monitoring-requests`, and return `{requested, unreachable}`. Update the one caller in `store.tsx` (`requestMonitoringFor`, around line 201). When the response includes `anomaly`, replace that anomaly in state instead of patching its steps locally.
4. Add `verifyAnomaly(id, note)` and `dismissAnomaly(id, reason)`. In the store, `setAnomalyState` (around line 190) should call them when `!USE_MOCK`, then replace the anomaly with the response. Keep the current local behaviour when `USE_MOCK`.
5. Real `runSimulation(...)` → `POST /scenarios/{sid}/spread` with `{...params, hour}`. The caller is around `store.tsx:224`; pass the current `hour`. Convert `arrival` / `freeArrival` arrays to `Float64Array`, with `null` → `Infinity`, so the existing code works.
6. Risk and allocation stay computed in the browser. The Python versions are for the API and for tests.
7. `frontend/.env` (not committed): `VITE_USE_MOCK=false` and `VITE_API_BASE_URL=http://localhost:8000`.
8. Keep mock mode working. `VITE_USE_MOCK=true` must behave exactly as before.
9. **Simulation playback.** This is the minimum UI needed to show the engine; build it after 1–8 work.
   - **API functions:** add `listSimConfigs`, `createSimRun(configId, mode, policy?)`, `advanceSimRun(runId, ticks)`, `getSimState(runId, tick)`, `getSimMetrics(runId)`, `createComparison(...)` and `getComparison(id)` to `api.ts`.
   - **URL:** `#/command/<mode>?run=<run_id>&tick=<n>` makes `loadBootstrap()` call `bootstrap?run_id=&tick=`. The whole command centre then shows that run at that tick with no component changes.
   - **Map layers:** draw `sim.fire_state` (unburned / burning / burned / line) and `sim.herds` (a dot plus a heading arrow, coloured by state) as two new layers in `components/maps/MapCanvas.tsx`. Reuse how the Scenario Lab already draws `arrival` arrays.
   - **Timeline:** in `components/dock/Dock.tsx`, when a run is loaded, the scrubber steps through ticks 0..N (10 min each) instead of hours, and shows the events of the current tick.
   - **Runs and comparison:** a small panel in the Scenario Lab mode with "Run default scenario" (batch), the run's metrics table, and a "Compare strategies" button that creates the default four-variant comparison (D.6) and shows the summary table (median and interquartile range).
   - Label every number "Simulation result", with a SIMULATED chip. Never show these numbers as real-world performance.

---

## Part H — Acceptance checks

### Database and loader
- [ ] `alembic upgrade head` succeeds on an empty Postgres (and on SQLite if you use it).
- [ ] After loading: 4,096 `terrain_cells` and 1,416 `weather_hours` for the scenario; `fire_observations` has 1 historical and 3 simulated rows; 13 cameras; 7 units; 4 zones; 3 assets; 5 herds; 1 sim config; 4 snapshot anomalies, each with exactly 7 investigation steps; after the warm-up, 4 `simulated_warmup` baselines (one per species).
- [ ] With the real API connected, the Data & System Health page says "No repairs needed" (the data check found nothing to fix), and `npm run grid:test` still passes.
- [ ] Every row in every domain table has a non-null `provenance`, and every seeded row is `simulated`.
- [ ] Running the loader and seed twice gives the same counts (idempotent).
- [ ] No camera has `kind` other than `camera_trap` / `thermal_camera`, and no evidence has `kind` `smoke` / `temperature`.

### Models (pytest)
- [ ] **Parity with TypeScript.** Write a small Node script in `frontend/` that runs `computeRisk`, `buildPlans` and `runScenario` on the bootstrap JSON from the API and writes the output to a JSON file. The pytest test runs the Python versions on the same input and asserts:
  - risk scores within 1e-6, with identical classes and confidence
  - plan assignments identical (unit, zone, eta)
  - simulation `finalAreaHa`, `areaByHour` and `containedMin` identical for ignition [48, 32], wind 3.9 from 248°, RH 44, 360 min.
- [ ] Risk factors sum to 1 (± 1e-6) for every cell with fuel > 0.
- [ ] Baseline and optimised runs use the same `budget`.

### API (pytest + httpx)
- [ ] `/bootstrap` returns 4,096 terrain cells, row-major (`terrain[i].row*64 + terrain[i].col == i`), 4,096 shade values, 72 weather hours starting `2021-03-12T00:00:00Z`, and 13 devices.
- [ ] `POST monitoring-requests` on snapshot anomaly W-07 returns CT-15 in `unreachable`, moves W-07 to `investigating`, and creates `pending` requests (no engine runs on the snapshot, so none become `acknowledged`).
- [ ] `POST verify` on W-07 (state `investigating`) → 409. On W-01 (`potential_fire`) → 200, with an incident created and an audit row.
- [ ] `POST dismiss` with a reason not in the list → 422. On a dismissed anomaly → 409.
- [ ] `POST spread` with an ignition on water → 400. A valid run returns 4,096-long `arrival` arrays with `null` for unburned cells.
- [ ] CORS allows `http://localhost:5173`.

### Simulation engine (pytest)
- [ ] **Determinism:** two batch runs of `CFG-DEMO-NE` with seed 42 give identical `state_hash()` at every tick, identical `sim_events` (kind, tick, entity) and identical metrics.
- [ ] **Replay:** an interactive run advanced in uneven steps (3, 1, 10, …) with operator actions at known ticks gives the same state hash at the end as a replay to the same tick.
- [ ] **Variant isolation:** in a comparison, all variants have an identical state hash at every tick **before the first tick where policy acts differently** (the first auto-request, alert or dispatch).
- [ ] **Fire exactness:** with `weather.mode = "override"` (constant wind 3.9 from 248°, RH 44) and dispatches forced at minute 0, `fire_arrival_min` equals the Python F.3 `spread()` output for the same dispatches, within 1e-6.
- [ ] **No fire, no alarms from fire:** a config with no ignitions produces 0 `alert_raised` events from the `satellite` and `thermal` pathways (rare false camera smoke stays below the 0.6 alert threshold by construction), and `final_area_ha = 0`.
- [ ] **Herds flee:** in the default run, H-1's distance from the nearest burning cell grows over the 6 ticks after it first enters the `fleeing` state.
- [ ] **Satellite timing:** every `satellite_detection` event falls in a tick containing an overpass time.
- [ ] **False-positive test:** the human disturbance near the settlement produces `person_detected` events. Any anomaly it causes is dismissed by the automatic operator and is counted in `false_anomalies`.
- [ ] **Signals gate pathways:** with `signals = ["satellite"]`, there are no `anomaly_created` events and every alert has `source_kind = 'satellite'`.
- [ ] **Truth isolation:** `detector.py` never references `truth_herd_id`. A grep test enforces this.
- [ ] **Performance:** one 72-tick batch run finishes in under 10 s on the dev machine. Record the time in the test output.
- [ ] `GET /sim-comparisons/{id}` for the four default variants × 10 seeds returns a summary for every metric in S.9, with `n = 10` per variant.

### End to end
- [ ] `npx tsc --noEmit` and `npm run build` pass in `frontend/`.
- [ ] With `VITE_USE_MOCK=false` and the backend running, the command centre (`http://localhost:5173/#/command/control`) loads with no console errors.
  - The map shows the **real** terrain: land cover now comes from WorldCover, so it will look different from the mock.
  - The Wildlife mode lists 4 anomalies.
  - "Request monitoring", "Verify as incident" and "Dismiss with reason" all persist after a page reload.
  - The Scenario lab runs.
  - `#/command/control?run=<id>&tick=30` shows the run's anomalies, cameras and units at tick 30, and (after G.9) its fire and herds.
  - Data & Health shows the real dataset rows with correct provenance.
- [ ] With `VITE_USE_MOCK=true`, everything still works offline as before.
- [ ] The story page (`http://localhost:5173/`) still renders. It uses mock data on purpose, so check its wildlife chapter mentions only cameras.

---

## Part I — Known limits (state these honestly in the UI and any demo)

- **PYRASENSE is a simulation.** The landscape (terrain, land cover, weather) is real public data. Fires, animals, cameras, satellite passes, operators and units are simulated by the engine. Present results as "in this simulation".
- Engine parameters (animal speeds and reactions, camera ranges and probabilities, satellite thresholds, burn times) are **illustrative and uncalibrated**. Comparisons show how strategies differ *under these assumptions*, not real-world performance.
- The real data contains no wildlife, camera, unit or ignition records, and only **one** recorded satellite detection (2021-02-08). It is kept as historical context and never mixed with simulated detections.
- Weather and soil moisture are **one value for the whole area** per hour (ERA5 reanalysis). Soil moisture is **not** fuel moisture.
- The DEM is a surface model (it includes tree canopy), not bare-earth terrain.
- The risk index is **rule-based**, and the spread model is **uncalibrated**. Neither has been validated, so never quote accuracy.
- Cameras are simulated devices with synthetic captures (no images). Line of sight, battery drain and night-time camera-trap limits beyond the daylight rule are not modelled in v1.
- Herd behaviour is a simple rule set (random walk, flee from fire and smoke, react to disturbances). It is a stand-in for real behavioural data, which this project does not have.
- The schema SQL in C.4 has not been executed yet. Fix any errors when you first run it.
