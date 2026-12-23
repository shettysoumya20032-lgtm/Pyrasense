"""S.4 — simulated herds: random walk with homing, flight from fire and smoke, reactions to disturbances."""
from __future__ import annotations

import math

import numpy as np

from .geom import angle_diff, bearing, point_in_polygon, reflect
from .rng import rng

N = 4096
CELL_R = np.arange(N) // 64 + 0.5
CELL_C = np.arange(N) % 64 + 0.5


def init_herds(seed: int, herd_rows: list[dict]) -> list[dict]:
    herds = []
    for i, h in enumerate(sorted(herd_rows, key=lambda x: x["id"])):
        herds.append({
            "id": h["id"], "idx": i, "species": h["species"], "group_size": h["group_size"],
            "row": float(h["start_row"]), "col": float(h["start_col"]),
            "prev_row": float(h["start_row"]), "prev_col": float(h["start_col"]),
            "heading": float(rng(seed, "herd", i, 0).uniform(0, 360)), "speed_m_s": 0.0, "state": "normal",
            "clear_ticks": 0, "displaced_left": 0, "weather_factor": 1.0,
            "home_range": h["home_range"], "home_center": (float(h["home_center_row"]), float(h["home_center_col"])),
        })
    return herds


def activity(herd: dict, params: dict) -> float:
    return params["herds"]["activity"][herd["state"]] * herd["weather_factor"]


def active_disturbances(disturbances: list[dict], t_min: float) -> list[tuple[int, dict]]:
    return [(i, d) for i, d in enumerate(disturbances) if d["at_min"] <= t_min < d["at_min"] + d["duration_min"]]


def _cells(speed_m_s: float) -> float:
    return speed_m_s * 600 / 100


def step_herds(run, tick: int, burning: np.ndarray, wind_from: float, t_mid: float) -> list[tuple[dict, str, str]]:
    """Move every herd one tick. Returns [(herd, old_state, new_state)] for state changes."""
    p = run.params["herds"]
    changes = []
    br, bc = CELL_R[burning], CELL_C[burning]
    wind_to = (wind_from + 180) % 360
    active = active_disturbances(run.disturbances, t_mid)
    for h in run.herds:
        sp = p["species"][h["species"]]
        g = rng(run.seed, "herd", h["idx"], tick)
        j_flee = g.normal(0, p["flee_jitter_deg"])
        j_dist = g.normal(0, p["disturbed_jitter_deg"])
        turn = g.normal(0, p["walk_turn_deg"])
        mul = g.uniform(0.5, 1.5)

        h["prev_row"], h["prev_col"] = h["row"], h["col"]
        old = h["state"]
        trig = sp["trigger_radius_m"]
        threatened, near2 = False, False
        if len(burning):
            d = np.hypot(br - h["row"], bc - h["col"]) * 100
            within2 = d <= 2 * trig
            near2 = bool(within2.any())
            threatened = bool((d <= trig).any())
            if not threatened and near2:
                for k in np.flatnonzero(within2):
                    b = bearing(h["row"] - br[k], h["col"] - bc[k])   # fire -> herd
                    if angle_diff(b, wind_to) < p["smoke_cue_angle_deg"]:
                        threatened = True
                        break
        h["weather_factor"] = 1.0
        if threatened:
            h["state"], h["clear_ticks"] = "fleeing", 0
            close = d <= p["flee_centroid_radius_m"]
            sel = close if close.any() else np.ones_like(d, dtype=bool)
            w = 1 / np.maximum(d[sel], 1.0)
            cr, cc = float((br[sel] * w).sum() / w.sum()), float((bc[sel] * w).sum() / w.sum())
            h["heading"] = (bearing(h["row"] - cr, h["col"] - cc) + j_flee) % 360
            h["speed_m_s"] = sp["flee_speed_m_s"]
        elif h["state"] == "fleeing":
            if not near2:
                h["clear_ticks"] += 1
            if h["clear_ticks"] >= p["clear_ticks_to_displaced"]:
                h["state"], h["displaced_left"] = "displaced", p["displaced_ticks"]
                h["heading"] = (h["heading"] + turn) % 360
                h["speed_m_s"] = sp["normal_speed_m_s"] * mul
            else:
                h["speed_m_s"] = sp["flee_speed_m_s"]
        elif h["state"] == "displaced":
            h["heading"] = (h["heading"] + turn) % 360          # does not head home
            h["speed_m_s"] = sp["normal_speed_m_s"] * mul
            h["displaced_left"] -= 1
            if h["displaced_left"] <= 0:
                h["state"] = "normal"
        else:
            near = [(i, dd) for i, dd in active
                    if math.hypot(dd["row"] + .5 - h["row"], dd["col"] + .5 - h["col"]) * 100
                    <= dd["radius_m"] + p["disturbance_buffer_m"]]
            kinds = {dd["kind"]: dd for _, dd in near}
            if "human" in kinds:
                dd = kinds["human"]
                h["state"] = "disturbed"
                h["heading"] = (bearing(h["row"] - (dd["row"] + .5), h["col"] - (dd["col"] + .5)) + j_dist) % 360
                h["speed_m_s"] = p["disturbed_speed_x_flee"] * sp["flee_speed_m_s"]
            elif "predator" in kinds:
                h["state"] = "aggregated"                         # holds its ground, small moves only
                h["heading"] = (h["heading"] + turn) % 360
                h["speed_m_s"] = p["aggregated_speed_x_normal"] * sp["normal_speed_m_s"]
            else:
                h["state"] = "normal"
                h["heading"] = (h["heading"] + turn) % 360
                if not point_in_polygon(h["row"], h["col"], h["home_range"]):
                    target = bearing(h["home_center"][0] - h["row"], h["home_center"][1] - h["col"])
                    diff = (target - h["heading"] + 540) % 360 - 180
                    h["heading"] = (h["heading"] + p["home_pull"] * diff) % 360
                h["speed_m_s"] = sp["normal_speed_m_s"] * mul
            if "weather" in kinds:
                h["weather_factor"] = run.params["herds"]["weather_activity_factor"]

        dist = _cells(h["speed_m_s"])
        hr = math.radians(h["heading"])
        nr, nc = h["row"] - math.cos(hr) * dist, h["col"] + math.sin(hr) * dist
        rr, cc2 = reflect(nr), reflect(nc)
        if rr != nr:
            h["heading"] = (180 - h["heading"]) % 360
        if cc2 != nc:
            h["heading"] = (360 - h["heading"]) % 360
        h["row"], h["col"] = rr, cc2
        if h["state"] != old:
            changes.append((h, old, h["state"]))
    return changes
