"""F.2 — unit-to-zone allocation (rule-based demo model).

Plan A "Nearest unit first" and Plan B "Risk-weighted". Units and zones must be
passed in seeded order (their `ordinal`): Plan A walks zones in that order and
ETA ties fall back to unit order, exactly as the TypeScript version does.
"""
from __future__ import annotations

import math

from .common import js_round
from .risk import RISK_ORDER, peak_class

DEPLOYABLE = {"available", "cooldown"}
TARGET_MIN = 30


def cell_distance_km(a: tuple[float, float], b: tuple[float, float]) -> float:
    return math.hypot(a[0] - b[0], a[1] - b[1]) * 100 / 1000


def eta_minutes(unit: dict, target: tuple[int, int], slope_deg: list[float] | None = None) -> int:
    """F.2 ETA. Pass slope_deg (row-major, 4096) to add the +12 min steep-slope term for wheeled units."""
    dist = cell_distance_km((unit["row"], unit["col"]), target)
    steep = 0
    if slope_deg is not None and unit["kind"] in ("engine", "water_tender"):
        if slope_deg[target[0] * 64 + target[1]] > 20:
            steep = 12
    return js_round(6 + unit["cooldown_min"] + (dist * 1.35 / unit["speed_kmh"]) * 60 + steep)


def zone_stats(zone: dict, risk: list[dict]) -> tuple[float, str]:
    cells = [risk[r * 64 + c] for r, c in zone["cells"]]
    scores = [x["score"] for x in cells]
    score = .6 * max(scores) + .4 * (sum(scores) / len(scores)) + (.15 if zone.get("asset") else 0)
    return score, peak_class(x["risk"] for x in cells)


def build_plans(units: list[dict], zones: list[dict], risk: list[dict], slope_deg: list[float]) -> list[dict]:
    """zones: [{id, name, cells, center:[r,c], asset: name|None}] in seeded order."""
    stats = {z["id"]: zone_stats(z, risk) for z in zones}
    hi_cells = [(x["row"], x["col"]) for x in risk if x["risk"] in ("high", "critical")]

    def plan(code: str) -> dict:
        pool = [u for u in units if u["status"] in DEPLOYABLE]
        if code == "A":
            order = list(zones)
        else:
            order = sorted(zones, key=lambda z: -stats[z["id"]][0])   # stable: ties keep seeded order
        assignments, uncovered = [], []
        for z in order:
            if not pool:
                uncovered.append({"zone_id": z["id"], "reason": "no unit left"})
                continue
            target = (z["center"][0], z["center"][1])
            peak = stats[z["id"]][1]
            cand = [{"u": u, "eta": eta_minutes(u, target, slope_deg)} for u in pool]
            if code == "A":
                ranked = sorted(cand, key=lambda c: c["eta"])
            else:
                def bonus(c):
                    b = -8 if (peak == "critical" and c["u"]["kind"] != "dozer") else 0
                    if c["u"]["kind"] == "water_tender" and z.get("asset"):
                        b += -6
                    return b
                ranked = sorted(cand, key=lambda c: c["eta"] + bonus(c))
            pick = ranked[0]
            nxt = ranked[1] if len(ranked) > 1 else None
            parts = [f"{peak} risk zone" + (f" protecting {z['asset'].lower()}" if z.get("asset") else ""),
                     f"ETA {pick['eta']} min",
                     f"next best {nxt['u']['name']} at {nxt['eta']} min" if nxt else "no other unit left"]
            if pick["u"]["status"] == "cooldown":
                parts.append(f"includes {js_round(pick['u']['cooldown_min'])} min cooldown")
            assignments.append({
                "unit_id": pick["u"]["id"], "zone_id": z["id"], "eta_min": pick["eta"],
                "rationale": " · ".join(parts),
                "next_best": {"unit_id": nxt["u"]["id"], "eta_min": nxt["eta"]} if nxt else None,
            })
            pool = [u for u in pool if u["id"] != pick["u"]["id"]]
        covered_zones = {a["zone_id"] for a in assignments if a["eta_min"] <= TARGET_MIN}
        for a in assignments:
            if a["eta_min"] > TARGET_MIN:
                uncovered.append({"zone_id": a["zone_id"], "reason": f"best ETA {a['eta_min']} min > 30 min target"})
        covered_cells = {tuple(c) for z in zones if z["id"] in covered_zones for c in z["cells"]}
        coverage = (sum(1 for c in hi_cells if c in covered_cells) / len(hi_cells)) if hi_cells else 0
        names = {"A": ("Nearest unit first", "Zones in listed order; each takes the closest free unit."),
                 "B": ("Risk-weighted", "Highest-risk zones first; water capacity goes to critical zones and assets.")}
        return {"id": code, "name": names[code][0], "description": names[code][1], "assignments": assignments,
                "uncovered_zone_ids": [u["zone_id"] for u in uncovered], "uncovered": uncovered,
                "coverage_30min_pct": coverage}

    return [plan("A"), plan("B")]


assert RISK_ORDER  # re-exported for callers
