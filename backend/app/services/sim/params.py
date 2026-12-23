"""S.10 — every engine constant in one dict. A config's `params` deep-merges over it.

NONE OF THESE NUMBERS ARE CALIBRATED. They are illustrative; label every result
as a simulation outcome.
"""
from __future__ import annotations

import copy

ENGINE_VERSION = "1.2"   # 1.1: disruptions (wind shift, unit failure, new ignition) and adaptive replanning
# 1.2: wind-model fixes. reweather keeps each edge's real rate history and the departure line rule;
#      dispatch and replanning ignore unreported fires; one front per first alert.

DEFAULT_PARAMS: dict = {
    "herds": {
        "species": {
            "Chital (spotted deer)": {"normal_speed_m_s": 0.15, "flee_speed_m_s": 0.60, "trigger_radius_m": 800,
                                      "activity_lambda": 1.5},
            "Gaur (Indian bison)": {"normal_speed_m_s": 0.10, "flee_speed_m_s": 0.40, "trigger_radius_m": 600,
                                    "activity_lambda": 1.0},
            "Asian elephant": {"normal_speed_m_s": 0.20, "flee_speed_m_s": 0.50, "trigger_radius_m": 1000,
                               "activity_lambda": 1.0},
            "Wild boar": {"normal_speed_m_s": 0.12, "flee_speed_m_s": 0.50, "trigger_radius_m": 700,
                          "activity_lambda": 1.2},
        },
        "activity": {"normal": 1.0, "fleeing": 2.5, "displaced": 1.3, "disturbed": 1.8, "aggregated": 3.0},
        "weather_activity_factor": 0.5,
        "flee_jitter_deg": 20, "disturbed_jitter_deg": 25, "walk_turn_deg": 40, "home_pull": 0.6,
        "smoke_cue_angle_deg": 45, "flee_centroid_radius_m": 2000, "clear_ticks_to_displaced": 3,
        "displaced_ticks": 18, "disturbance_buffer_m": 300,
        "disturbed_speed_x_flee": 0.5, "aggregated_speed_x_normal": 0.3,
    },
    "cameras": {
        "trap": {"range_m": 250, "p_normal": .55, "p_elevated": .85, "smoke_range_m": 1500, "fog_p": .01,
                 "fog_rh_pct": 90, "mislabel_p": .05, "person_p": .6, "vehicle_share": .3},
        "thermal": {"range_m": 2000, "scan_every": 3, "p": .9, "false_p": .002},
        "elevated_ticks": 18,
        "timeout_ticks": 2,
        "daylight_utc": ["00:30", "13:00"],
    },
    "satellite": {"times": {"Terra": ["05:24", "17:24"], "Aqua": ["08:24", "20:24"]}, "cloud": .2, "block": 10,
                  "min_burning": 3},
    "detector": {"window_ticks": 18, "agg_ticks": 12, "location_ticks": 6, "create": .5, "merge_km": 1.5,
                 "min_detections": 3, "track_len": 12,
                 # Deviation from S.5.7: an anomaly closed by the operator still absorbs matching updates for
                 # this many ticks, so the same herd cluster is not re-raised on every tick after a decision.
                 "suppress_after_final_ticks": 18},
    "investigation": {"nearby_km": 1.5, "satellite_km": 1.0},
    "alerts": {"camera_conf": .6, "merge_km": 1.0},
    "fire": {"burn_min": {"grass": 20, "shrub": 60, "tree": 180, "cropland": 30, "bare": 10, "built": 120},
             "milestone_ha": 25},
    "operator": {"contradict_conf": .7, "contradict_wait_ticks": 6},
    "response": {"forecast_min": 360},
    # Adaptive replanning (policy.replan = "adaptive"); see sim/replan.py.
    "replan": {
        "horizon_min": 180,          # forecast window the plan is scored on
        "wind_shift_deg": 45,        # a wind change at least this large (vs the last plan) triggers a replan
        "wind_speed_rel": 0.3,       # ... or a relative wind-speed change at least this large
        "asset_penalty_ha": 50,      # cost of letting the forecast reach an asset, in hectare-equivalents
        "min_gain_ha": 1.0,          # an assignment must cut the forecast cost by at least this much
        "reassign_extra_ha": 2.0,    # ... and moving a unit that already has a task must gain this much more
        "keep_margin_ha": 1.0,       # a committed unit is released only if its line saves less than this
        "redeploy_min": 10,          # time to break off a line and leave (crew, hose, equipment)
        "max_rounds": 8,             # greedy rounds per replan
        "front_link_km": 1.5,        # a burning area within this distance of a known alert is a known front
    },
}


def deep_merge(base: dict, override: dict) -> dict:
    out = copy.deepcopy(base)
    for k, v in (override or {}).items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = deep_merge(out[k], v)
        else:
            out[k] = copy.deepcopy(v)
    return out


def effective_params(overrides: dict | None) -> dict:
    return deep_merge(DEFAULT_PARAMS, overrides or {})
