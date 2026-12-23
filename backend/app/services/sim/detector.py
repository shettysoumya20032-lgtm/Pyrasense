"""S.5.7 — rule-based wildlife anomaly detector (v1).

Interface for an ML replacement (Thakur): detect(window_obs, baselines, open_anomalies, tick, params)
    window_obs:     observations of the last window_ticks ticks: tick, camera_id, row, col, species,
                    species_confidence, count, heading. They carry NO ground-truth fields.
    baselines:      {species: {"per_day": float, "ranges": [polygon, ...]}}
    open_anomalies: [{"id", "species", "row", "col"}] (not dismissed / verified_incident)
    returns         [AnomalyUpdate dict] with "action" = "create" | "update".
It raises anomalies only. It never decides that something is a fire.
"""
from __future__ import annotations

import math

from ..common import clamp
from .geom import cell_in_polygon, circular_mean

TITLES = {"displacement": "{s} moving out of its usual range", "aggregation": "{s} gathering in one place",
          "direction_change": "{s} changing direction", "activity_spike": "Activity spike: {s}"}


def detect(window_obs: list[dict], baselines: dict, open_anomalies: list[dict], tick: int, params: dict) -> list[dict]:
    dp = params["detector"]
    updates = []
    for species in sorted({o["species"] for o in window_obs if o["species"]}):
        obs = [o for o in window_obs if o["species"] == species]
        if len(obs) < dp["min_detections"] or species not in baselines:
            continue
        base = baselines[species]
        per_day = max(base["per_day"], 1e-6)
        total = sum(o["count"] for o in obs)
        rate_ratio = total * (24 * 60 / (dp["window_ticks"] * 10)) / per_day        # 3 h -> per day (x8)
        outside = sum(1 for o in obs if not any(cell_in_polygon(o["row"], o["col"], p) for p in base["ranges"]))
        outside_frac = outside / len(obs)
        headings = [o["heading"] for o in obs if o["heading"] is not None]
        mean_heading, R = circular_mean(headings)
        if len(headings) < 3:
            R = 0.0
        recent = [o for o in obs if o["tick"] > tick - dp["agg_ticks"]]
        per_cam: dict[str, int] = {}
        for o in recent:
            per_cam[o["camera_id"]] = per_cam.get(o["camera_id"], 0) + o["count"]
        max_cam = max(per_cam.values(), default=0)
        agg = clamp((max_cam / max(1, per_day / 12) - 1) / 4, 0, 1)
        score = clamp(.35 * clamp((rate_ratio - 1) / 4, 0, 1) + .30 * outside_frac + .20 * R + .15 * agg, 0, 1)
        pattern = ("displacement" if outside_frac >= .5 else "aggregation" if agg >= .5
                   else "direction_change" if R >= .7 else "activity_spike")

        last_hour = [o for o in obs if o["tick"] > tick - dp["location_ticks"]] or obs
        w = sum(o["count"] for o in last_hour)
        loc = (round(sum(o["row"] * o["count"] for o in last_hour) / w),
               round(sum(o["col"] * o["count"] for o in last_hour) / w))
        track: list[tuple[list[int], int]] = []
        for o in obs:                                                   # already in time order
            cell = [o["row"], o["col"]]
            if not track or track[-1][0] != cell:
                track.append((cell, o["tick"]))
        track = track[-dp["track_len"]:]
        speed = None
        if len(track) >= 2:
            (a, ta), (b, tb) = track[0], track[-1]
            secs = (tb - ta) * 600
            if secs > 0:
                speed = round(math.hypot(a[0] - b[0], a[1] - b[1]) * 100 / secs, 3)

        fields = {
            "species": species, "score": round(score, 4), "pattern": pattern, "row": loc[0], "col": loc[1],
            "track": [t[0] for t in track], "heading": None if mean_heading is None else round(mean_heading, 1),
            "speed": speed, "detections": total, "baseline": base["per_day"], "outside_frac": outside_frac,
            "rate_ratio": rate_ratio, "species_confidence": round(sum(o["species_confidence"] for o in obs) / len(obs), 3),
            "title": TITLES[pattern].format(s=species), "obs_ids": [o["id"] for o in obs],
            "baseline_range": base["ranges"][0] if base["ranges"] else [],
        }
        match = None
        for a in open_anomalies:
            if a["species"] == species and math.hypot(a["row"] - loc[0], a["col"] - loc[1]) * 100 <= dp["merge_km"] * 1000:
                match = a
                break
        if match is not None:
            updates.append({"action": "update", "anomaly_id": match["id"], **fields})
        elif score >= dp["create"]:
            updates.append({"action": "create", **fields})
    return updates
