"""F.3 — grid arrival-time spread simulator (uncalibrated demo model).

`SpreadGrid` holds the per-edge constants of the F.3 rate formula. Both the
Scenario Lab quick what-if (`run_scenario`) and the simulation engine's
incremental fire (sim/fire.py) relax edges through `SpreadGrid.relax`, so the
two give identical arrival times for the same inputs by construction.
"""
from __future__ import annotations

import heapq
import math

from .allocation import DEPLOYABLE, eta_minutes
from .common import clamp

N = 4096
INF = math.inf
BASE_ROS = {"grass": 6.0, "shrub": 3.5, "tree": 1.2, "cropland": 2.0, "bare": .2, "built": .4, "water": 0.0}
LINE = {"engine": (6, 6), "water_tender": (7, 5), "hand_crew": (5, 10), "dozer": (9, 4)}  # half_len cells, min/cell
DIRS = [(-1, -1), (-1, 0), (-1, 1), (0, -1), (0, 1), (1, -1), (1, 0), (1, 1)]
BEARING = [math.degrees(math.atan2(dc, -dr)) for dr, dc in DIRS]
LINE_SLOWDOWN = .03
MIN_ROS = .05

LABELS = {"free_burn": "Free burn · no response", "baseline": "Baseline · direct attack",
          "optimised": "Optimised · cut off the head"}


class SpreadGrid:
    def __init__(self, land_cover: list[str], elevation: list[float]):
        self.ros = [BASE_ROS[lc] for lc in land_cover]
        self.edges: list[list[tuple[int, float, int, float]]] = [[] for _ in range(N)]
        for u in range(N):
            if self.ros[u] == 0:
                continue
            r, c = divmod(u, 64)
            for d, (dr, dc) in enumerate(DIRS):
                rr, cc = r + dr, c + dc
                if not (0 <= rr < 64 and 0 <= cc < 64):
                    continue
                v = rr * 64 + cc
                if self.ros[v] == 0:
                    continue
                dist = 141.4 if dr and dc else 100.0
                base = (self.ros[v] + self.ros[u]) / 2
                slope_f = clamp(math.exp(3 * (elevation[v] - elevation[u]) / dist), .5, 3.5)
                self.edges[u].append((v, dist, d, base * slope_f))

    def burnable(self, cell: int) -> bool:
        return self.ros[cell] > 0

    @staticmethod
    def factors(wind: float, wind_from: float, rh: float, soil: float) -> tuple[list[float], float]:
        wind_to = (wind_from + 180) % 360
        wf = []
        for b in BEARING:
            align = math.cos(math.radians(b - wind_to))
            wf.append(1 + .22 * wind * align if align >= 0 else max(.25, 1 + .08 * wind * align))
        moist_f = clamp(1.5 - soil * 4, .4, 1.3)
        rh_f = clamp((100 - rh) / 55, .4, 1.6)
        return wf, moist_f * rh_f

    def relax(self, u: int, t: float, arrival: list[float], line_at: list[float], heap: list,
              wf: list[float], m: float) -> None:
        for v, dist, d, const in self.edges[u]:
            ros = const * wf[d] * m
            if t >= line_at[v]:
                ros *= LINE_SLOWDOWN
            nt = t + dist / max(ros, MIN_ROS)
            if nt < arrival[v]:
                arrival[v] = nt
                heapq.heappush(heap, (nt, v))


def spread(grid: SpreadGrid, ignition: int, wind: float, wind_from: float, rh: float, soil: float,
           horizon: float, line_at: list[float] | None = None) -> list[float]:
    """Dijkstra on arrival time from one ignition at t = 0. Cells later than the horizon are INF."""
    arrival = [INF] * N
    if not grid.burnable(ignition):
        return arrival
    line_at = line_at or [INF] * N
    wf, m = grid.factors(wind, wind_from, rh, soil)
    arrival[ignition] = 0.0
    heap = [(0.0, ignition)]
    while heap:
        t, u = heapq.heappop(heap)
        if t > horizon:
            break
        if t > arrival[u]:
            continue
        grid.relax(u, t, arrival, line_at, heap, wf, m)
    return [a if a <= horizon else INF for a in arrival]


def line_cells(target: tuple[int, int], axis_deg: float, half_len: int) -> list[tuple[int, float]]:
    """Cells of a fire line through `target` along compass bearing `axis_deg`: [(cell, |along|)]."""
    a = math.radians(axis_deg)
    ur, uc = -math.cos(a), math.sin(a)
    reach = half_len + 2
    out = []
    for dr in range(-reach, reach + 1):
        for dc in range(-reach, reach + 1):
            r, c = target[0] + dr, target[1] + dc
            if not (0 <= r < 64 and 0 <= c < 64):
                continue
            along = dr * ur + dc * uc
            across = abs(dr * uc - dc * ur)
            if abs(along) <= half_len and across <= 1:
                out.append((r * 64 + c, abs(along)))
    return out


def apply_dispatch_lines(line_at: list[float], dispatches: list[dict]) -> None:
    for d in dispatches:
        for cell, along in line_cells(tuple(d["target"]), d["axis_deg"], d["half_len"]):
            line_at[cell] = min(line_at[cell], d["arrival_min"] + along * d["build_min_per_cell"])


def make_dispatch(unit: dict, target: tuple[int, int], arrival_min: float, axis_deg: float, reason: str) -> dict:
    half, rate = LINE[unit["kind"]]
    return {"unit_id": unit["id"], "unit_name": unit["name"], "target": [int(target[0]), int(target[1])],
            "arrival_min": arrival_min, "half_len": half, "build_min_per_cell": rate, "axis_deg": axis_deg,
            "reason": reason}


def threatened_mask(assets: list[dict], reached: list[float], radius: float = 5) -> list[str | None]:
    """For every cell, the first threatened asset (reached by `reached`) with a cell within `radius` cells."""
    out: list[str | None] = [None] * N
    for a in assets:
        if not any(reached[r * 64 + c] < INF for r, c in a["cells"]):
            continue
        rad = int(math.ceil(radius))
        for ar, ac in a["cells"]:
            for dr in range(-rad, rad + 1):
                for dc in range(-rad, rad + 1):
                    r, c = ar + dr, ac + dc
                    if 0 <= r < 64 and 0 <= c < 64 and out[r * 64 + c] is None and math.hypot(dr, dc) <= radius:
                        out[r * 64 + c] = a["name"]
    return out


def place_optimised(units: list[dict], origin: tuple[int, int], forecast: list[float], t_offset: float,
                    wind_from: float, risk_score: list[float], assets: list[dict], slope: list[float],
                    t_now: float = 0.0, fallback_reason: str = "No head position reachable in time; attacks at origin"
                    ) -> list[dict]:
    """F.3 optimised placement. `forecast` arrival times are absolute; candidates use (f - t_offset).

    Units are ranked by ETA without the slope term (the TypeScript calls etaMinutes without terrain here).
    `t_now` is added to arrival_min (0 in the Scenario Lab, the dispatch time in the engine).
    """
    near = threatened_mask(assets, forecast)
    wt = math.radians(wind_from + 180)
    sw, cw = math.sin(wt), math.cos(wt)
    axis = (wind_from + 90) % 360
    ranked = sorted(units, key=lambda u: eta_minutes(u, origin))
    chosen: list[tuple[int, int]] = []
    out = []
    for u in ranked:
        eta = eta_minutes(u, origin)
        best, best_score = None, -INF
        for k in range(N):
            f = forecast[k]
            if f == INF:
                continue
            rel = f - t_offset
            if not (eta + 15 <= rel <= eta + 75):
                continue
            kr, kc = divmod(k, 64)
            if any(math.hypot(kr - tr, kc - tc) < 9 for tr, tc in chosen):
                continue
            dr, dc = kr - origin[0], kc - origin[1]
            ln = math.hypot(dr, dc) or 1
            align = (sw * dc - cw * dr) / ln
            score = 2 * align + (1.6 if near[k] else 0) + .3 * risk_score[k] - eta / 120
            if score > best_score:
                best, best_score = k, score
        if best is not None:
            kr, kc = divmod(best, 64)
            reason = (f"Holds the line in front of {near[best].lower()}" if near[best]
                      else "Cuts off the downwind head before it arrives")
            d = make_dispatch(u, (kr, kc), t_now + eta, axis, reason)
        else:
            d = make_dispatch(u, origin, t_now + eta_minutes(u, origin, slope), axis, fallback_reason)
        chosen.append(tuple(d["target"]))
        out.append(d)
    return out


def contained_hour(area_by_hour: list[float]) -> int | None:
    hours = len(area_by_hour) - 1
    for h in range(1, hours):
        if area_by_hour[h] <= 0:
            continue
        if all(area_by_hour[k] - area_by_hour[k - 1] <= max(2, .03 * area_by_hour[k - 1])
               for k in range(h + 1, hours + 1)):
            return h
    return None


def summarize(strategy: str, arrival: list[float], dispatch: list[dict], horizon: float, assets: list[dict],
              risk_class: list[str]) -> dict:
    hours = math.ceil(horizon / 60)
    area = [sum(1 for a in arrival if a <= h * 60) for h in range(hours + 1)]
    ch = contained_hour(area)
    burned = [i for i, a in enumerate(arrival) if a < INF]
    hi = [i for i in burned if risk_class[i] in ("high", "critical")]
    lost = [a["name"] for a in assets if any(arrival[r * 64 + c] < INF for r, c in a["cells"])]

    def covered(i):
        r, c = divmod(i, 64)
        return any(math.hypot(r - d["target"][0], c - d["target"][1]) <= d["half_len"] + 3 for d in dispatch)

    return {"strategy": strategy, "label": LABELS[strategy], "arrival": [None if a == INF else a for a in arrival],
            "dispatch": dispatch, "areaByHour": area, "finalAreaHa": area[-1],
            "containedMin": ch * 60 if ch is not None else None, "assetsLost": lost,
            "assetsProtected": [a["name"] for a in assets if a["name"] not in lost],
            "highRiskBurned": len(hi), "uncoveredHighRisk": sum(1 for i in hi if not covered(i))}


def run_scenario(grid: SpreadGrid, units: list[dict], assets: list[dict], risk: list[dict], slope: list[float],
                 ignition: tuple[int, int], wind: float, wind_from: float, rh: float, soil: float,
                 horizon: int) -> dict:
    """Free burn, baseline and optimised on the same budget, weather and ignition."""
    ig = ignition[0] * 64 + ignition[1]
    budget = [u for u in units if u["status"] in DEPLOYABLE]
    risk_class = [c["risk"] for c in risk]
    risk_score = [c["score"] for c in risk]
    free = spread(grid, ig, wind, wind_from, rh, soil, horizon)
    axis = (wind_from + 90) % 360
    base_disp = [make_dispatch(u, ignition, eta_minutes(u, ignition, slope), axis,
                               "Direct attack at the point of origin") for u in budget]
    opt_disp = place_optimised(budget, ignition, free, 0.0, wind_from, risk_score, assets, slope)

    def with_lines(disp):
        la = [INF] * N
        apply_dispatch_lines(la, disp)
        return spread(grid, ig, wind, wind_from, rh, soil, horizon, la)

    free_s = summarize("free_burn", free, [], horizon, assets, risk_class)
    base_s = summarize("baseline", with_lines(base_disp), base_disp, horizon, assets, risk_class)
    opt_s = summarize("optimised", with_lines(opt_disp), opt_disp, horizon, assets, risk_class)
    return {"baseline": base_s, "optimised": opt_s, "free_burn": free_s,
            "freeBurnHa": sum(1 for a in free if a < INF), "freeArrival": free_s["arrival"],
            "budget": [u["name"] for u in budget], "provenance": "simulated"}
