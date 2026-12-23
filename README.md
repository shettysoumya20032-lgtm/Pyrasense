# PYRASENSE (Ooty Hacks 2026)

Simulation-based wildfire monitoring. The **landscape is real public data** (Nilgiris, 64 × 64 cells of 100 m), and so is the fire of 7 March 2021 that the first page opens on;
every other fire, animal herds, cameras, satellite passes, operators and units are **simulated and uncalibrated**. Report every
simulation number as "in this simulation", never as real-world performance.

| Folder | What it is | Who |
|---|---|---|
| `frontend/` | The website: launch page, command centre with the realistic 3D landscape, the 50 animals of the Nilgiris in 3D, and the browser simulation engine 1.2 (with Wind Shift). Start here: [frontend/README.md](frontend/README.md) | frontend |
| `database/` | The SQLite database the website runs on (`pyrasense_demo.db`, Alembic revision `5b1f3c9d2e7a`), its SQL dump, schema and export notes | backend team |
| `backend/` | Python FastAPI backend: 40-table schema, loader, the Python simulation engine 1.2 with Wind Shift, API | backend team |
| `ai_engine/` | Wildlife-movement anomaly model (Isolation Forest on real elephant GPS tracks), its training code, reports and model card | backend team |
| `data/prepared/nilgiris_public_2021/` | The public data pack the database was built from | backend team |
| `data/prepared/nilgiris_public_2021_v1/` | The earlier data pack (schema 1.0), kept for `scripts/validate_data.py` and `tests/` | data starter |
| `docs/` | Build spec (`PYRASENSE_HANDOFF.md`), database reference (`DATABASE.md`), Wind Shift design (`WIND_SHIFT.md`), pre-integration audit, data plan | both |
| `scripts/`, `config/`, `tests/` | Data-pack builder, export and packaging scripts, organiser-data adapter and its tests. `scripts/earth/` makes the satellite pictures and checks the real fire of 7 March 2021; `scripts/preview/` photographs the command centre for the first page | both |
| `data/raw/` | The downloaded originals (62 MB; in the zip, **not in the git repository**): elephant GPS tracks of Kruger NP (Movebank, CC0), NASA FIRMS fire detections (India 2021, South Africa 2007 to 2009), heights, land cover and weather of the study area. Only needed to retrain the model or rebuild the data pack: [ai_engine/DATASETS.md](ai_engine/DATASETS.md) says how to fetch them again | backend team |
| `archive/before-backend-merge/` | Our files exactly as they were before the backend team's project was merged in | — |
| `DEBUG_GUIDE.md` | How to run and check everything, what was and was not tested, known problems | — |
| `brand/` | The logo: SVG marks and PNGs with the name, for light and dark backgrounds | frontend |
| `DESIGN.md` | The design system: colour, type, spacing and motion tokens, component rules and do's and don'ts (awesome-design-md format). Read before changing the UI | frontend |
| `docs/DESIGN_COMMAND_CENTRE.md` | The design system of the command centre and the animals page | frontend |
| `THIRD_PARTY_NOTICES.md` | Licences and credits: copied code, npm packages, map data, satellite pictures, 3D models, training data | — |

## Run the website (no Python needed)

```powershell
cd frontend
npm install
npm run dev
```

Then open http://127.0.0.1:5173. The dev server reads `database/pyrasense_demo.db` directly (Node's built-in
SQLite) and saves simulation runs into a local working copy, `database/pyrasense_local.db`. If that working copy is
from an older database revision, it is renamed to `pyrasense_local.before-<revision>.db` and a fresh copy is made.

Checks (from `frontend/`): `npm run build`, `npm run sim:test`, `npm run grid:test`, `npm run db:test`,
`npm run wind:test`, `npm run wildlife:test`, `npm run fire3d:test`, `npm run lang:check`.

The site speaks English and 11 Indian languages: open **Settings** (gear, top right). How to correct or add a text is in
`frontend/README.md`, under Languages.

## The website online

**https://pyrasense-nilgiris.web.app** (Firebase Hosting, free plan)

It is the same website with two differences, because a web host only sends files and runs no server: the build carries a
copy of the contents of `database/pyrasense_demo.db`, and a summary of each finished simulation run stays in the visitor's
own browser. Your local runs (`pyrasense_local.db`) are never published.

To publish a new version, from this folder (the first command opens a Google sign-in, once per computer):

```powershell
npx firebase-tools login
npx firebase-tools deploy --only hosting
```

On a slow connection the upload can stop with "Timeout reached". What was sent is kept, so just run it again with fewer files
at a time: first `$env:FIREBASE_HOSTING_UPLOAD_CONCURRENCY = 4`, then the `deploy` command.

`deploy` builds the site itself (`npm run build:online`) and uploads `frontend/dist-online`. The settings are in
`firebase.json`, the project's name in `.firebaserc`, and what is different online in `frontend/server/online.mjs`.

The free plan allows 10 GB of traffic a month; above that, after a short grace period, Firebase switches the site off
until the next month. A first visit
to every page downloads about 40 MB on a computer (the 3D landscape is 30 MB of it) and 7 MB on a phone, so that is roughly
250 full visits from computers. Files stay in a visitor's browser for a day.

## The backend (optional, Python)

The website does not need it: the browser runs its own TypeScript port of the simulation engine on the same
database. The backend is the backend team's code. It was not run during the merge; on 2026-12-20 it was run
from a fresh copy of this folder: 69 backend and 20 `ai_engine` tests pass and the server starts (see
`FIXES.md`). On 2026-12-22, with the later models, its authors report 71 and 41. To run it (Windows, PowerShell, from this folder):

```powershell
py -3.12 -m venv .venv
.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
cd backend
..\.venv\Scripts\python.exe -m uvicorn app.main:app --port 8000
```

`backend/pyrasense.db` is the same file as `database/pyrasense_demo.db` (same SHA-256). If it is missing, copy
`database\pyrasense_demo.db` to `backend\pyrasense.db`. No `.env` is needed; copy
`backend\.env.example` to `backend\.env` only to switch to PostgreSQL. API docs: http://localhost:8000/docs
(opening http://127.0.0.1:8000 also takes you there).
Rebuilding the database from the data pack, the seed and warm-up steps, and the Wind Shift endpoints are described
in [docs/DATABASE.md](docs/DATABASE.md) and [docs/WIND_SHIFT.md](docs/WIND_SHIFT.md).

## The wildlife movement model

Isolation Forest (scikit-learn, 300 trees) trained on 14 GPS-collared elephants in Kruger NP (Movebank, CC0,
283,688 fixes), with 4 animals held out. Its own evaluation reports: about 4.7 % of held-out windows flagged
unusual (5 % by design); ROC-AUC 0.870 on synthetic anomalies injected into real held-out tracks; and **no
reliable link** between scores and real NASA FIRMS fires (Mann–Whitney p = 0.88). It describes unusual
movement and never indicates a fire. It is **not connected to either simulation engine**: anomaly scores in the
simulation and the demo database are seeded (`model_name = demo_seed`). The website's Data page shows these
results, read from `ai_engine/reports/` and the model card. Details: [ai_engine/README.md](ai_engine/README.md).

## Data starter (earlier pipeline)

`scripts/validate_data.py`, `scripts/adapt_organizer.py` and `tests/` check and convert data packs. The
backend team's newer pack at `data/prepared/nilgiris_public_2021/` uses a different manifest from the schema 1.0
pack (`data/prepared/nilgiris_public_2021_v1/`) and is built by `scripts/prepare_public_data.py` (their version;
ours is kept as `scripts/legacy/prepare_public_data_v1.py`). `validate_data.py` reads both manifest formats. The two packs have the same land cover
and elevations within 1 m, but slope differs by up to 17° (the newer pack computes Horn slope at 20 m and averages it
to 100 m cells). The database, and so the website, matches the newer pack.

```powershell
py -3.12 -I -m unittest discover -s tests -v
py -3.12 -I scripts\validate_data.py data\prepared\nilgiris_public_2021
py -3.12 -I scripts\validate_data.py data\prepared\nilgiris_public_2021_v1
```

These use the `py` launcher because on many Windows machines `python` opens the Microsoft Store instead of
running Python. For organiser files, copy and fill in `config/organizer_mapping.example.json` from their actual
specification, then run `py -3.12 scripts\adapt_organizer.py config\organizer_mapping.json data\prepared\organizer`. The example
refuses to run until its placeholders are replaced and `template` is `false`, so guessed columns or units cannot
pass as the official schema.

These tests cover the data contract and adapters. They do not establish wildfire model accuracy.
