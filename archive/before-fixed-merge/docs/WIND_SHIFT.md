# The Wind Shift: adaptive replanning (12th-hour mission)

**What this is.** The backend side of the PS1 12th-hour mission. A running simulation takes a disruption
(wind reversal and stronger wind, a unit failure, a second ignition) without restarting. The engine
reassesses the fire and replans the units across several fronts. The original strategy can then be
compared with the adapted one under exactly the same disruption.

**Read every number here as "in this simulation".** The fire model, sensors and units are simulated
and uncalibrated. The results compare two strategies inside the simulation; they say nothing about real
fires or real crews.

---

## 1. Demo in three calls

Start the server as in the README (after `alembic upgrade head`; the dev DB is already upgraded).

```powershell
# A. The mission as a ready-made config: NE ridge fire, then at 240 min the wind reverses and rises to 8 m/s,
#    Engine 1 fails and a second fire starts south-west of the settlement. Adaptive replanning is on.
curl.exe -s -X POST http://localhost:8000/api/v1/sim-configs/CFG-WIND-SHIFT/runs -H "Content-Type: application/json" -d "{\"mode\":\"batch\",\"seed\":42}"

# B. Live: an interactive run, advance, then hit it with a disruption (no restart).
curl.exe -s -X POST http://localhost:8000/api/v1/sim-configs/CFG-DEMO-NE/runs -H "Content-Type: application/json" -d "{\"mode\":\"interactive\",\"policy\":{\"replan\":\"adaptive\",\"operator\":{\"auto\":true}}}"
curl.exe -s -X POST http://localhost:8000/api/v1/sim-runs/<run_id>/advance -H "Content-Type: application/json" -d "{\"ticks\":24}"
curl.exe -s -X POST http://localhost:8000/api/v1/sim-runs/<run_id>/disruptions -H "Content-Type: application/json" -d "{\"wind\":{\"shift_deg\":180,\"wind_speed_m_s\":8},\"unit_failures\":[\"E-1\"],\"ignitions\":[{\"row\":57,\"col\":43}]}"

# C. Original vs adapted strategy on identical conditions (two new batch runs from the same run).
curl.exe -s -X POST http://localhost:8000/api/v1/sim-runs/<run_id>/compare-strategies
```

Multi-seed study, 30 seeds and 6 disruption setups, about 50 s. It runs in memory and only reads the
database:

```powershell
.venv\Scripts\python.exe scripts\wind_shift_study.py
```

---

## 2. Mission requirements → where they are

| Requirement (PS1 brief) | Implementation | Test (`backend/tests/test_wind_shift.py`) |
|---|---|---|
| Dynamic simulation adaptation, state preserved | `Run.apply_disruption` changes the running engine. Wind goes through a shift layer on the weather series (`WeatherSeries.add_shift`). The fire's pending arrival times are recomputed from cells already burning (`FireModel.reweather`). Nothing restarts. | `test_disruption_is_applied_without_restart`, `test_reweather_with_unchanged_weather_is_exact` |
| Wind reversal, higher wind speed | `wind.shift_deg` (relative) or `wind.wind_from_deg` (absolute), plus `wind.wind_speed_m_s` or `wind.speed_factor`. Shifts are cumulative and apply from their tick onward. | `test_weather_shift_applies_from_its_tick_only`, `test_wind_reversal_turns_the_fire_and_never_unburns` |
| One unit failure | `unit_failures: [unit_id]`. The unit's built line stays, its unbuilt part is dropped, and its status becomes `unavailable` for good. | `test_failed_unit_is_never_reused_and_no_unit_is_added` |
| Secondary ignition, multiple fires | `ignitions: [{row, col}]`. The planner acts on the new fire only after a sensor detects it; it never plans for a fire nobody has reported. | `test_replans_respect_constraints_and_cover_both_fronts` |
| Predictive reassessment (propagation, vulnerable regions, ignition likelihood) | `GET /sim-runs/{id}/assessment` returns the fire forecast for the weather now in force, the zones and assets in its path with earliest arrival, the known fronts, and the risk index recomputed for that weather. **The risk index is a relative index, not a calibrated ignition probability** (no local fire records exist to calibrate one). | `test_assessment_endpoint` |
| Autonomous resource reallocation within movement, capacity and cooldown limits | `sim/replan.py`. It triggers itself on a disruption, a new alert, or a wind change since the last plan. Units leave from where they are, at their own speed, after their remaining cooldown plus a 10-min break-off. One task per unit. | `test_replans_respect_constraints_and_cover_both_fronts`, `test_units_never_teleport` |
| Multi-fire management | Fronts are the connected parts of the active fire, linked to known alerts. Each plan scores the forecast across all fronts together. | same, plus `fronts_planned_max` ≥ 2 |
| Dynamic strategy optimisation | Each replan simulates candidate line positions with the run's own fire model. It picks the assignments that most reduce new hectares plus a penalty per threatened asset over a 3 h horizon. | same |
| Real-time visualisation | Backend side only. `/state` adds `lines`, `fronts`, `disruptions`, `replans` and unit `failed` / `front`, and new event kinds are streamed through `/events`. Drawing them is Parth's frontend (not in this repo). | `test_disruption_endpoint_on_a_live_run` |
| Original vs adapted strategy under identical disruption | `POST /sim-runs/{id}/compare-strategies` (one seed, both branches stepped in lockstep), and `POST /sim-configs/{id}/comparisons` with `replan` variants (many seeds, median and IQR, plus replan wall-clock times). | `test_compare_strategies`, `test_multi_seed_comparison_original_vs_adaptive`, `test_adaptive_runs_are_deterministic_and_branch_at_the_disruption` |

## 3. Operational constraints → how they are enforced

| Constraint | Enforced by | Tested |
|---|---|---|
| No simulation restart | Disruptions change the live `Run` between ticks (`apply_now`). They are recorded in `sim_operator_actions` (action `disrupt`), so a replay or a server restart reaches the **same state hash**. | `test_live_injection_equals_replay`, the restart part of `test_disruption_endpoint_on_a_live_run` |
| Burned areas cannot be restored | `reweather` never touches a cell whose arrival time ≤ now. `cut_line` keeps every cell already built. | `test_disruption_is_applied_without_restart`, `test_wind_reversal_turns_the_fire_and_never_unburns` |
| Existing resource use is preserved | Lines already built stay. Remaining cooldown carries over (`available_at`, not a fresh full cooldown). Releasing a unit adds `redeploy_min`. | `test_disruption_is_applied_without_restart` |
| Failed units cannot be reused | `failed=True` sets status `unavailable` and excludes the unit from `budget`, the replanner pool and manual dispatch. A second failure of the same unit returns 409. | `test_failed_unit_is_never_reused_and_no_unit_is_added` |
| No additional resources | The unit list is fixed at run start. Units that are `assigned`, `unavailable` or `en_route` in the snapshot belong to other incidents and are never deployable here. | same |
| No teleporting | Units move from their current position at `speed_kmh` along the existing path model. A replan sets the new base to where the unit is now. | `test_units_never_teleport` (every tick, every unit, both strategies) |
| Runs reproducible | Replan wall-clock time is recorded but never fed back into the simulation. RNG is counter-based. Two adaptive runs with the same seed have identical hashes at every tick. | `test_adaptive_runs_are_deterministic_and_branch_at_the_disruption` |

## 4. How it works

**Timing.** A disruption scheduled at `at_min` (a multiple of 10) applies at the start of tick
`at_min/10 + 1`, after that tick's operator actions. An operator disruption via the API applies at the
start of the next tick, like every other live action. Events carry the tick's end time in `t_min`, as all
engine events do; the payload has the exact `at_min`.

**Wind and the fire.** `reweather(T, old, new)` drops every pending arrival time. Then, for each burning
cell *u* and unburned neighbour *v*:

```
covered = (T − arrival[u]) × ROS_old(u→v)            # distance already covered before the shift
arrival[v] = T + max(0, dist − covered) / ROS_new(u→v)
```

Then normal spreading continues. With unchanged weather this gives exactly the same arrival times as
not calling it (tested). Line slowdown uses the line's state at each moment.

**Lines.** Each line belongs to a unit, and its cells carry their build time. `cut_line(unit, T)` keeps the
cells built by T and drops the rest. That is what happens when a unit fails or is reassigned.

**Replan triggers** (adaptive only, once the first dispatch has happened):
- a disruption (wind shift or unit failure);
- a new alert (a new or growing front);
- the wind in force differing from the wind at the last plan by ≥ 45° (at ≥ 2 m/s) or ≥ 30 % in speed.

Before the first dispatch, both strategies behave identically. A new ignition alone does not trigger a
replan; its detection does.

**Replanner** (`sim/replan.py`; parameters in `sim/params.py` → `replan`, all uncalibrated):
1. Fronts: connected parts of the active fire, linked to known alerts within 1.5 km.
2. Cost of a plan: forecast the fire 180 min ahead with the current weather and planned lines. Cost =
   new hectares + 50 ha-equivalent per asset newly reached.
3. Releasable units: a committed unit whose unbuilt line saves < 1 ha in the forecast. A unit holding a
   finished line is always releasable, because the line stays anyway.
4. Greedy rounds (at most 8). For every free or releasable unit × front, try the 2 best reachable
   positions, scored by the F.3 head score using the unit's real ETA from where it is now. Simulate each
   and commit the best one. Moving a unit that already has a task needs 2 ha more gain than a free unit.
   Stop when the best gain is < 1 ha.
5. Released units break off: built line kept, 10 min before they can leave.

**New metrics** (deterministic; `GET /sim-runs/{id}/metrics`, comparisons):

| Metric | Meaning |
|---|---|
| `first_disruption_min` | minutes from the first ignition to the first disruption |
| `area_at_disruption_ha`, `area_added_after_disruption_ha` | burned area when the disruption hit, and the area added after it (the brief's "containment effectiveness") |
| `assets_reached_after_disruption` | assets first reached after the disruption |
| `units_failed`, `replans`, `units_reassigned`, `replan_evaluations` | resilience and effort (each evaluation is one forecast run) |
| `unit_busy_after_disruption_pct` | share of usable unit-time after the disruption spent travelling or building lines. Holding a finished line counts as idle. |
| `fronts_planned_max` | the most fronts planned for at once |
| `final_area_ha.detail.by_ignition` | burned area attributed to each ignition (by arrival order) |

Replanning wall-clock time is **not** a metric, because it is not reproducible. It is in each `replan`
event (`elapsed_ms`), in `compare-strategies` (`replan_ms`), and in comparison summaries
(`replan_elapsed_ms`).

## 5. Measured results: 30 seeds, paired (`scripts/wind_shift_study.py`)

Original = `replan: none`: the pre-disruption plan continues and only free units are dispatched to new
alerts. Adaptive = `replan: adaptive`. Both use the same seed, the same disruption, and the same
detections up to the disruption. Values are median [IQR] over seeds 1–30.

| Setup | Added after disruption, original (ha) | Added, adaptive (ha) | Paired diff (median) | Adaptive better / equal / worse | Runs with an asset reached after (orig / adapt) | Replan ms (median / max) |
|---|---|---|---|---|---|---|
| mission (CFG-WIND-SHIFT) | 135.0 [134.0–137.0] | 66.5 [62.0–69.5] | −69.5 | 30 / 0 / 0 | 30 / 30 | 16.2 / 28.2 |
| no unit failure | 135.0 [134.0–137.0] | 67.0 [62.0–69.8] | −69.0 | 30 / 0 / 0 | 30 / 30 | 19.1 / 33.8 |
| WT-1 fails instead of E-1 | 135.0 [134.0–137.0] | 67.0 [62.0–69.8] | −69.0 | 30 / 0 / 0 | 30 / 30 | 16.9 / 30.9 |
| plus E-2 fails mid-task at 300 min | 135.0 [134.0–137.0] | 70.0 [65.0–76.0] | −67.5 | 30 / 0 / 0 | 30 / 30 | 14.9 / 26.7 |
| disruption 1 h earlier | 168.0 [164.0–168.8] | 88.5 [73.0–92.8] | −86.5 | 30 / 0 / 0 | 30 / 30 | 19.6 / 34.5 |
| second fire at [30, 20] | 284.0 [283.0–286.0] | 130.0 [122.2–137.2] | −155.5 | 30 / 0 / 0 | 30 / 26 | 18.8 / 52.6 |

Further medians from the same study, mission setup:
- final area: 143 ha original vs 74.5 ha adaptive;
- assets reached after the disruption: 2 vs 1;
- adaptive: 6 replans, 5 reassignments, 19 % unit-time busy after the disruption.

What this does and does not show, in this simulation:
- **Why the original does so badly.** By 240 min all four deployable units have finished their lines on
  Front 1 and are holding. The original strategy only dispatches free units, so nobody goes to the second
  fire or to the turned head. That is what "keep the original plan" means here; it is not a straw man
  built for the comparison.
- **The unit failure at 240 min barely changes the outcome.** E-1 has already finished its line, which
  stays. E-1, WT-1 and DZ-1 are parked at the same spot, so the planner just uses another of them. A
  failure mid-task (E-2 at 300 min) costs about 3.5 ha more at the median, and the planner replans around
  it.
- **The settlement is still reached in every seed.** The second fire starts about 1 km from it with
  8 m/s of wind behind it, before any detection. Adaptive keeps the Shola forest patch out of the fire in
  19 of 30 seeds. The original reaches both assets in all 30.
- **Replanning efficiency:** every replan took under 53 ms on this laptop, with 10–25 forecast runs each.
- These are 30 seeds of **one** landscape and one parameter set. They show the planner does what it is
  designed to do; they are not evidence about real fire operations.

## 6. API contract (for the frontend)

`frontend/src/types/index.ts` is not in this repo. The names below are what the API returns today; add
them to the types file when wiring up. All responses carry `"provenance": "simulated"`.

### `POST /api/v1/sim-runs/{run_id}/disruptions`

Interactive runs that are not finished only. A batch run gets 409; put its disruptions in the config
instead.

```json
{ "wind": { "shift_deg": 180, "wind_speed_m_s": 8 },
  "unit_failures": ["E-1"],
  "ignitions": [{ "row": 57, "col": 43 }],
  "note": "Storm cell", "actor": "duty_operator" }
```

- `wind` takes one of `shift_deg` / `wind_from_deg`, and one of `wind_speed_m_s` (0–25) /
  `speed_factor` (0–5). `relative_humidity_pct` is optional.
- Every field is optional, but at least one is needed.
- Errors:
  - 422: empty body, or both members of a pair given;
  - 400: unknown unit, or a cell that cannot burn;
  - 409: unit already failed, cell already burning or queued, or a batch/finished run.

Response (trimmed):

```json
{ "disruption": {
    "id": "DSR-e8eabbbd-01", "tick": 25, "t_min": 240, "source": "operator", "actor": "duty_operator",
    "wind": { "spec": {"shift_deg": 180.0, "wind_speed_m_s": 8.0},
              "before": {"wind_from_deg": 38.75, "wind_speed_m_s": 1.62, "relative_humidity_pct": 26.0},
              "after":  {"wind_from_deg": 218.25, "wind_speed_m_s": 8.0, "relative_humidity_pct": 26.0},
              "cells_retimed": 14 },
    "unit_failures": [{ "unit_id": "E-1", "was": "assigned", "line_cells_kept": 25, "line_cells_dropped": 0 }],
    "ignitions": [{ "row": 57, "col": 43, "at_min": 240 }],
    "replan_id": "RP-e8eabbbd-01" },
  "replan": { "...": "same shape as a replan below, or null" },
  "current_tick": 24, "applied_at_tick": 25,
  "policy": { "strategy": "optimised", "replan": "adaptive" }, "provenance": "simulated" }
```

### Replan object

It appears in the disruption response, in `/state.replans[]`, and as the payload of `replan` events.

```json
{ "replan_id": "RP-e8eabbbd-03", "tick": 30, "t_min": 300,
  "reasons": ["new_alert: FA-e8eabbbd-03 at [50, 41]"],
  "weather": { "wind_from_deg": 211.17, "wind_speed_m_s": 8.0, "relative_humidity_pct": 25.58 },
  "fronts": [{ "id": "FA-e8eabbbd-03", "label": "Front 2", "alert_ids": ["FA-e8eabbbd-03"],
               "active_cells": 6, "centroid": [57, 44], "forecast_new_ha": 18, "units": ["WT-1"] }],
  "assignments": [{ "unit_id": "WT-1", "unit_name": "Water tender 1", "from": "reassigned",
                    "front": "FA-e8eabbbd-03", "front_label": "Front 2", "target": [54, 43],
                    "eta_min": 30, "arrival_min": 330, "gain_ha": 5,
                    "reason": "Replan: holds the line in front of settlement" }],
  "kept": ["E-2"], "horizon_min": 180.0,
  "before": { "cost": 138, "new_ha": 38, "assets_threatened": ["Settlement", "Shola forest patch"] },
  "after":  { "cost": 133, "new_ha": 33, "assets_threatened": ["Settlement", "Shola forest patch"] },
  "evaluations": 10, "elapsed_ms": 15.5 }
```

Field notes:
- `from` is `idle` or `reassigned`.
- `kept` lists committed units left in place because their line still pays off.
- `cost` = `new_ha` + 50 × newly threatened assets.
- `before` / `after` are forecasts, not outcomes.

### `GET /api/v1/sim-runs/{run_id}/state` (new keys)

```json
{ "units": [{ "id": "E-1", "row": 17.0, "col": 38.0, "status": "unavailable", "task": null, "target": null,
              "phase": null, "failed": true, "front": null },
            { "id": "E-2", "row": 12.82, "col": 49.59, "status": "en_route", "task": "line", "target": [12, 50],
              "phase": "en_route", "failed": false, "front": "FA-e8eabbbd-01" }],
  "lines":  [{ "unit_id": "WT-1", "cut_at": null, "built": [3302, 3303], "planned": [3238, 3301] }],
  "fronts": [{ "id": "FA-e8eabbbd-01", "label": "Front 1", "alert_ids": ["FA-e8eabbbd-01", "FA-e8eabbbd-02"],
               "active_cells": 15, "centroid": [15, 47], "units": ["DZ-1", "E-2"] }],
  "disruptions": ["... disruption records as above"],
  "replans": ["... replan objects"],
  "policy": { "strategy": "optimised", "replan": "adaptive" } }
```

Field notes:
- `lines[].built` / `planned` are cell indices (`row*64 + col`).
- A unit can own several lines over a run. Lines with `cut_at` set were abandoned at that minute; their
  built cells still slow the fire.

### `GET /api/v1/sim-runs/{run_id}/assessment?tick=&horizon_min=180`

`horizon_min` is 60–480. The response holds:
- `weather`: the weather in force, shifts included;
- `forecast_arrival_min[4096]`: values ≤ `t_min` are already burned, values within the horizon are the
  forecast, `null` means not reached within the horizon;
- `forecast_new_ha`;
- `fronts`;
- `zones[]` with `{id, name, cells, burned_cells, forecast_cells, earliest_arrival_min, status: affected|clear}`;
- `assets[]` with `{id, name, kind, status: safe|threatened|reached, earliest_arrival_min}`;
- `risk` with `{kind: "relative_risk_index", score[4096], class[4096], class_counts, class_counts_at_start,
  cells_raised_since_start, note}`.

In the example run, the reversal moved the index: 818 cells rose a class (critical 0 → 10, high 16 → 311).

### `POST /api/v1/sim-runs/{run_id}/compare-strategies`

The body is optional: `{ "disruption": {...same as above...}, "at_tick": 25 }`.
- With no body, both branches inherit the run's own recorded actions and disruptions.
- With a `disruption`, the same what-if is added to both branches.

The call creates two batch runs (they appear in `/sim-runs`) and returns:
- `identical_until_tick`: both branches have the same state hash up to this tick;
- `branches.original` / `branches.adaptive`, each with `run_id`, `policy`, `metrics` (flat
  name → value), `area_by_ignition`, `assets_reached` (names), `replans` (summary) and
  `replan_ms {max, mean, n}`;
- `difference_adaptive_minus_original`;
- `elapsed_ms`;
- `note`.

### Comparisons over many seeds

Use the existing `POST /sim-configs/{id}/comparisons` with variants
`{"name": "original", "policy": {"replan": "none"}}` and `{"name": "adaptive", "policy": {"replan": "adaptive"}}`.
The summary gains the new metrics and `replan_elapsed_ms` per variant.

### Config and events

- `SimConfig` gains `disruptions: [{at_min, wind?, unit_failures?, ignitions?, note?}]`. Each
  `at_min` must be a multiple of 10, ≥ 10 and < `duration_min`; units and cells are validated (422 with
  a field path).
- `policy.replan` is `"none"` (default) or `"adaptive"`.
- New event kinds: `disruption`, `wind_shift`, `unit_failed`, `secondary_ignition`, `replan`,
  `unit_released`. Filter them with `/events?kind=wind_shift,unit_failed,replan`.

## 7. Limitations (say these if asked)

- **Uncalibrated parameters.** All `replan.*` and fire parameters are design choices, not fitted values.
  The 50 ha-per-asset penalty is a value judgement.
- **Constant-weather forecasts.** The planner forecasts with the weather in force at the moment of
  planning. Later ERA5 drift or a second shift is handled by the next replan (the wind-change trigger),
  not foreseen.
- **Greedy, not optimal.** It tests 2 positions per unit × front and commits one assignment per round. It
  can move the same unit several times in a run when the forecast changes; each move is logged with its
  forecast gain and the line cells it abandons (`unit_released` events).
- **Detection gates the response.** A new fire is planned for only once a sensor raises an alert, so the
  first 30–50 min of a secondary fire go unanswered by design.
- **Four deployable units.** The snapshot has three units committed elsewhere. The mission says "no
  additional resources", so they stay out.
- **The risk index is not a probability.** The brief asks for "ignition probabilities". We return a
  relative rule-based index for the new weather and say so in the response.
- **One landscape** (Nilgiris 6.4 km grid, March 2021 ERA5). There is no real disruption data to check
  any of this against.

## 8. What changed (files)

- Engine:
  - `backend/app/services/sim/weather.py`: shift layer;
  - `fire.py`: `reweather`, per-unit lines, `cut_line`, forecast;
  - `response.py`: failed units, remaining cooldown, `release`, deferral to the planner;
  - `replan.py` (new);
  - `engine.py`: disruptions, triggers, state;
  - `metrics.py`: new metrics, area by ignition;
  - `params.py`: `replan` group, `ENGINE_VERSION` 1.1.
- API: `backend/app/schemas/sim.py`, `backend/app/services/sim/service.py`, `backend/app/routers/sim.py`.
- Database:
  - Alembic revision `5b1f3c9d2e7a_wind_shift` adds `sim_configs.disruptions` and allows `disrupt`
    in `sim_operator_actions.action` (SQLite table rebuild; downgrade tested);
  - `models/simulation.py`.
- Seed: `CFG-WIND-SHIFT` (`seed.upsert_wind_shift_config`, also run by the full seed).
- Tests: `backend/tests/test_wind_shift.py` (15). `test_database.py` and `test_sim_api.py` were updated
  for the second config and the new metrics.
- Study: `scripts/wind_shift_study.py`.
- Package: `scripts/package_wind_shift.py` builds `exports/pyrasense_wind_shift_model.zip`. It is
  self-contained: backend, 58 tests, data pack, a freshly built database, the study and this doc. The ML
  API test is left out, because the ML model ships in its own zip.
