# Fixes (20 Dec 2026)

This copy is the original `PYRASENSE.zip` with the fixes below. On 20 Dec, every file not listed at the
end was byte-for-byte the original. Later work is documented where it lives, for example the
multi-dataset wildlife model in `ai_engine/README.md`.

## 1. Wind model (Python engine 1.2)

| Bug | Fix | Regression test (`backend/tests/test_wind_shift.py`) |
|---|---|---|
| First dispatch planned around fires nobody had reported (`DEBUG_GUIDE.md` 4.1(2)) | `response.dispatch` plans only on the fire area nearest the alert | `test_first_dispatch_ignores_an_unreported_fire` |
| Replanner cost and threatened assets counted unreported fires | every replan forecast is masked to the known fronts' areas | `test_replan_ignores_an_unreported_fire` |
| Duplicate front ids when one reported fire splits (`DEBUG_GUIDE.md` 4.1(1)) | areas sharing their first alert are one front | `test_front_ids_stay_unique_when_a_fire_splits` |
| `reweather` slowed edges for lines finished after the fire left the cell | slowdown decided when the fire leaves the cell, as in normal spreading | `test_reweather_is_exact_when_a_line_was_finished_mid_edge` |
| `reweather` assumed all in-flight fire ran at the previous tick's weather | per-cell rate history; distance covered summed over the real rate segments | `test_reweather_keeps_each_edges_real_rate_history` |

All five tests fail on the original code and pass here.

`DEBUG_GUIDE.md` 4.3 (sealed fires): the Python engine does not seal fires. A line slows fire to 3 %
and does not block it, and containment is computed at the end of the run, so a regrowth after a wind
reversal moves the containment time later. The TS engine seals, so the two can differ after a reversal.

## 2. Running it locally

Run from a fresh copy of this folder on Windows 11 with Node 24.20 and Python 3.12:

| Part | Result |
|---|---|
| Website (`npm ci`, `npm run dev`) | every command-centre page loads with the database (top bar: REAL LANDSCAPE · SIMULATED EVENTS); a Wind Shift run and an Original vs Adaptive comparison are saved; no console errors |
| Website checks | `npm run build` (one chunk-size warning), `sim:test`, `db:test`, `wind:test`, `grid:test` pass |
| Backend | 69 tests pass; `uvicorn` starts; health, bootstrap, configs and the ML model answer |
| `ai_engine` | 20 tests pass |
| Data checks | 12 tests pass; both data packs report `VALID_DATA_PACK` |

Errors found and fixed:

| Error you would see | Cause | Fix |
|---|---|---|
| Opening http://127.0.0.1:8000, the address `uvicorn` prints, shows `{"error":{"code":"NOT_FOUND","message":"Not Found"}}` | nothing was served at `/` | `/` redirects to the API docs at `/docs` (`backend/app/main.py`; test `test_root_opens_the_api_docs`) |
| `validate_data.py data/prepared/nilgiris_public_2021` prints `INVALID` with `manifest: 'schema_version'` | the validator only knew the schema 1.0 manifest; the newer pack, which the database is built from, has the `prepare_public_data.py` format | `scripts/validate_data.py` reads both formats and also checks each file's declared row count; 3 new tests in `tests/test_data_contract.py` |
| `python ...` from the README prints "Python was not found; run without arguments to install from the Microsoft Store" | on Windows, `python` can be the Microsoft Store alias | `README.md` and `DEBUG_GUIDE.md` use `py -3.12` |

## 3. Website design

The story site and the command centre were reworked to drop the stock look (Geist with Instrument Serif,
near-black with an amber accent, tracked all-caps mono labels, numbered section markers, word-by-word
blur reveals, pill buttons with arrows). The direction is "a fire watch over the Blue Mountains":

- blue-slate surfaces from the Nilgiri ridges at dusk; colour kept for meaning (ember for fire, dry grass
  for unusual or simulated, sky for sensors, shola green for vegetation);
- one family, IBM Plex Sans (already a dependency), Light for headlines; Plex Mono only for coordinates;
- sentence-case labels; step numbers only where the content is a real sequence;
- one motion moment (the hero ridgelines rising); nothing else waits for scroll to appear;
- slogans rewritten as plain statements; the attention queue marks each item's kind with a left rule.

No data, engine or behaviour changed. All website checks still pass. Details: `frontend/README.md`,
"Design direction".

## 4. Wind model in the website's TypeScript engine (22 Dec 2026, browser engine 1.2)

The website runs its own TypeScript copy of the simulation (`frontend/src/sim/`). It had three of the
five bugs above; they are now fixed the same way as in Python.

| Bug | Fix | Check (`npm run wind:test`) |
|---|---|---|
| `replan.ts`: `planCost` and `threatenedMask` counted fires nobody had reported (fix 2 above) | every replan forecast is cut to the cells of known fronts; with no known front nobody is released | "the replanner ignores a fire nobody has reported" |
| `fire.ts` `reweather` slowed edges for lines finished after the fire left the cell (fix 4) | the slowdown is decided when the fire leaves the cell, as in `advance` | "reweather stays exact when a line is finished part-way across an edge" and "reweather with the same weather changes nothing ... with N line cells built" |
| `fire.ts` `reweather` used `before` for every in-flight edge (fix 5) | each cell's spreading weather and every earlier shift are recorded; the share covered is summed over those segments | "reweather uses each edge's real rate history" |

All four checks fail on the old code and pass on the fixed code. The other website checks still pass:
type check, `sim:test` (9), `db:test` (43), `grid:test` (73), and `wind:test` now has 21 checks. In
the Wind Shift runs the old re-timing counted about 1 ha as already burning when the wind changed; the
10-seed Original vs Adaptive medians are now 83 and 43 ha (were 82 and 42.5), adaptive still lower on
all 10 seeds. The first dispatch already planned only around the alert's own fire in this engine.

## 5. 3D views: WebGL contexts (22 Dec 2026)

The browser console showed "Too many active WebGL contexts. Oldest context will be lost." A page may hold
about 16 WebGL contexts, and the browser drops the oldest beyond that, which can blank a 3D view.

- Cause: three.js `renderer.dispose()` frees GPU memory but keeps the context until garbage collection, so
  each closed 3D view left one behind; every story map also ran a WebGL probe that never closed. In the dev
  server (React StrictMode mounts each view twice) the landing page alone opened 24 contexts.
- Fix (`frontend/src/utils/webgl.ts`): every 3D view releases its context when React unmounts it, and the
  probe runs once per page. Measured in the dev server: 6 live contexts on the landing page (one per 3D
  view) instead of the capped 16, 1 in the command centre after switching to 3D and back, no warnings.
- If the browser takes a context away anyway (a graphics driver reset), a story map switches to its flat
  version and the command centre's 3D view offers "Restart the 3D view". Both paths were tested by dropping
  a context on purpose. Its notes now sit in the part of the map no panel covers.

All website checks still pass: `npm run build` (same chunk-size warning), `sim:test`, `db:test`,
`grid:test`, `wind:test`.

## 6. The Nilgiris in 3D (22 Dec 2026)

The simple 3D model of the study area is replaced by the real landscape, and a new page shows the animals of the whole
district. How it works: `frontend/README.md`, "2D or 3D on every map page" and "The landscape".

- **Animals page** (`#/nilgiris`): 50 kinds of wild animals with the forest department's English and Tamil names, in 771
  simulated groups that follow daily routines.
- **Command centre:** the 3D view on every map page stands on the same landscape, with flames, smoke, burnt ground,
  vehicles, crews, cameras and herds. The plain model still opens for other regions and demo data.

Found and fixed on the way:

| Problem | Fix |
|---|---|
| At the end of a run the flames went out although the fire was still moving | cells just ahead of a moving front are dated by its pace (`render/burn.ts`); checked by `fire3d:test` |
| Search suggestions were cut off by the top bar; at about 1,024 px the bar was too full | suggestions may leave the bar; long texts appear only from 1,280 px |
| On phones, and in wider windows with side panels open, parts of the playback bar lay on top of each other, and "Show trends" lay on the legend | both follow the width of the dock, not of the window; where it is narrow, the time line moves to a second row |
| When a browser limits the frame rate, for example to save the battery, the picture was made less sharp for nothing | the sharpness comes back when lowering it did not help (`render/world.ts`) |
| "Skip to when it wakes" missed short flights and jumped almost a day | the next moment is searched minute by minute |

Checks: `npm run wildlife:test` (37) and `npm run fire3d:test` (25) are new; every other check still passes.

## 7. Maps (23 Dec 2026)

The 2D maps showed blocky, dark green ground, and the quick buttons existed only in the 3D view.

- **Ground:** every 2D map stands on a picture of our own 3D landscape from straight above, sharp enough to show single
  trees. It is not a satellite photograph: trees, tea and houses stand where the land cover and map data have them. The
  landing page uses the same picture, on its relief and on its flat maps.
- **3D first:** on computers the command centre opens in 3D, on touch devices with the lighter 2D map. The last choice is
  remembered.
- **Same controls on every map page, in 2D and in 3D:** Overview, Top, Fire, Animals and Labels, with clock, compass and
  wind. Each press of Fire or Animals goes to the next one and says what it is.
- **One camera:** both maps look at the same place, also after a switch, and a scenario's run moves them to its fire.

Found and fixed on the way:

| Problem | Fix |
|---|---|
| Labels could lie under the legend, the buttons or an open panel | they look for a free side; warnings, alerts and the selection are always shown |
| In a crowd an animal's badge covered the warning "no unit within 30 min", and in 3D a potential fire had no name | what needs the operator is named first and stays readable, in the same words in 2D and 3D; less important badges under it shrink to a dot |
| On laptop screens the open legend covered the west of the study area, with an alert in it | it starts folded where it would lie over the area |
| Fire flew to a small part of the front ("1 cell burning") | it goes to the middle of the whole fire (`components/maps/spots.ts`) |
| Changing page or running a scenario left the 3D camera deep in the forest | both maps follow one place (`command/goTo.ts`) |
| At about 768 px the folded legend lay under the zoom button | it gives way |
| On phones and upright tablets the 3D overview cut off the sides of the study area | the camera goes as far back as the area needs |
| In the landing page's chapters the right corner of the relief was cut off | the whole square fits |
| On phones and tablets the landing page's first words stood on bright hills, and its map cards lay on names and on each other | a soft shade as tall as the words; legend and source notes stand in one stack; names keep off the cards |

Checks: `npm run fire3d:test` has 14 new ones (39); every other check still passes.

## Changed files

- `backend/app/services/sim/fire.py`, `replan.py`, `response.py`, `params.py` (`ENGINE_VERSION` 1.2)
- `backend/app/services/sim/fronts.py` (new)
- `backend/app/main.py` (`/` opens the API docs)
- `backend/tests/test_wind_shift.py` (5 new tests), `backend/tests/test_api.py` (1 new test)
- `scripts/validate_data.py`, `tests/test_data_contract.py` (3 new tests)
- `docs/WIND_SHIFT.md` (new §4a, results re-measured with engine 1.2)
- `README.md`, `DEBUG_GUIDE.md` (run commands, test counts, engine version, fixed items)
- `frontend/src/` (design rework: tokens, fonts, story sections, command-centre shell and panels),
  `frontend/README.md`
- 22 Dec: `frontend/src/sim/fire.ts`, `replan.ts`, `engine.ts` (`ENGINE_VERSION` 1.2), `windtest.ts`
  (4 new or stronger checks); `frontend/README.md`, `DEBUG_GUIDE.md`, `docs/WIND_SHIFT.md`,
  `docs/PYRASENSE_HANDOFF.md`
- 22 Dec: `frontend/src/utils/webgl.ts` (new), `story/topo.ts`, `story/kit.tsx`, `story/TopoBackdrop.tsx`,
  `three/scene3d.ts`, `three/hud.tsx`, `three/Sim3D.tsx`, `three/Map3D.tsx` (WebGL contexts)
- 22 Dec, 3D: `frontend/src/nilgiris/` and `frontend/public/nilgiris/` (new); in `frontend/src/three/` the new
  `landscape.ts`, `open.ts`, `place.ts`, `study.ts`, `placetest.ts` and changes to `scene3d.ts`, `mapView.ts`, `hud.tsx`,
  `Sim3D.tsx`, `Map3D.tsx`; `components/maps/useCellClick.ts` and `command/goTo.ts` (new); `App.tsx`, `index.css`,
  `state/store.tsx`, `command/CommandApp.tsx`, `components/layout/`, `components/maps/`, `components/dock/Dock.tsx`,
  `modes/Simulation.tsx`, `ScenarioLab.tsx`, `Wildlife.tsx`, `story/`; `package.json` (two test scripts)
- 23 Dec, maps: new `frontend/public/nilgiris/aerial/`, `frontend/src/nilgiris/front.ts`, `three/built.ts`,
  `story/photo.ts`, and in `components/maps/` `aerial.ts`, `fireLayer.ts`, `pinHtml.ts`, `MapTools.tsx`, `spots.ts` and
  `look.ts`; changes in `components/maps/`, `components/dock/Dock.tsx`, `components/layout/Shell.tsx`, `command/`, `three/`,
  `nilgiris/render/`, `modes/Simulation.tsx`, `ScenarioLab.tsx`, `story/`, `state/store.tsx`, `utils/risk.ts`,
  `utils/format.ts`, `sim/world.ts` (one capital letter), `index.css`; `DEBUG_GUIDE.md`, `DESIGN.md`,
  `THIRD_PARTY_NOTICES.md`, `frontend/README.md`
- 22 Dec, documents: `README.md`, `DEBUG_GUIDE.md`, `DESIGN.md`, `THIRD_PARTY_NOTICES.md`, `docs/DATA_PLAN.md`,
  `frontend/README.md`
- `FIXES.md` (this file)

Simulation results only: the parameters are uncalibrated, and nothing here says anything about real fires.
