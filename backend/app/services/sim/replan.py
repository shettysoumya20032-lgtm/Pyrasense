"""Adaptive multi-front replanning (Wind Shift mission). Used when policy.replan == "adaptive".

What it does at time T, with the weather in force at T:

1. Fronts. The active fire (burning cells plus the ignited perimeter) is split into
   connected areas. Only areas within `front_link_km` of a known alert (verified, or
   potential if dispatch_on = potential_fire) are planned for: the planner never acts on a
   fire nobody has reported. Every grid cell is attributed to its nearest area. Areas that
   share their first alert (one reported fire split by a line) form one front.
2. Cost. A plan is scored by simulating the fire forward `horizon_min` with the current
   weather and the planned lines: new hectares burned + `asset_penalty_ha` per asset the
   fire reaches in that window, counted only on cells attributed to known fronts (so an
   unreported fire changes neither the cost nor the threatened assets). This is the same
   fire model the run uses, not a proxy.
3. Releasable units. A committed unit whose unbuilt line saves less than `keep_margin_ha`
   (its target is already behind the fire, or the wind moved the head away) may be
   reassigned. The part of its line already built stays in place.
4. Greedy assignment. Each round tries, for every free or releasable unit and every known
   front, the two best-scoring reachable positions (the F.3 head-placement score, using the
   unit's real ETA from where it is now, remaining cooldown included), simulates each, and
   commits the single assignment that cuts the cost most. Moving a unit that already has a
   task must gain `reassign_extra_ha` more (switching costs). It stops when no assignment
   gains `min_gain_ha`.

Constraints held: units move from their current position at their own speed (no jumps);
cooldown and break-off time (`redeploy_min`) delay departure; one task per unit; failed
units and units never deployable are excluded; no unit is ever created; burned cells and
built lines are never undone.

The wall-clock time of each replan is recorded in the event payload (`elapsed_ms`) for the
"replanning efficiency" measure. It never feeds back into the simulation, so runs stay
reproducible.
"""
from __future__ import annotations

import math
import time

from ..allocation import eta_minutes
from ..spread import INF, N, make_dispatch, threatened_mask
from . import response
from .fronts import active_cells, attribute, components, masked

# Old private names, kept so existing imports keep working.
_components, _attribute = components, attribute


# ------------------------------------------------------------------ fronts
def known_alerts(run) -> list[dict]:
    ok = ("verified_incident",) if run.policy["dispatch_on"] == "verified_incident" \
        else ("verified_incident", "potential_fire")
    return sorted((al for al in run.alerts if al["state"] in ok), key=lambda a: (a["raised_tick"], a["n"]))


def fronts(run, T: float) -> tuple[list[dict], list[int]]:
    """Known fronts (sorted by their first alert) and the per-cell attribution to all fire areas.

    A front is named after its first alert. When one reported fire splits into several areas (a
    line cuts it, or two arms burn apart), the areas are merged into one front, so front ids are
    unique and the units listed under a front are listed once. Cells of a merged area carry the
    front's index in `label`.
    """
    comps = components(active_cells(run, T))
    label = attribute(comps) if comps else [-1] * N
    link = run.params["replan"]["front_link_km"] * 10            # cells of 100 m
    alerts = known_alerts(run)
    out: list[dict] = []
    by_id: dict[str, dict] = {}
    remap: dict[int, int] = {}
    for i, comp in enumerate(comps):
        linked = []
        for al in alerts:
            if any(math.hypot(al["row"] - r, al["col"] - c) <= link for r, c in (divmod(x, 64) for x in comp)):
                linked.append(al)
        if not linked:
            continue
        prev = by_id.get(linked[0]["id"])
        if prev is not None:
            prev["cells"] = sorted(prev["cells"] + comp)
            prev["alert_ids"] += [al["id"] for al in linked if al["id"] not in prev["alert_ids"]]
            prev["incident_id"] = prev["incident_id"] or next(
                (al["incident_id"] for al in linked if al["incident_id"]), None)
            remap[i] = prev["index"]
            continue
        f = {"index": i, "id": linked[0]["id"], "alert_ids": [al["id"] for al in linked],
             "incident_id": next((al["incident_id"] for al in linked if al["incident_id"]), None),
             "cells": comp, "first_tick": linked[0]["raised_tick"]}
        by_id[f["id"]] = f
        out.append(f)
    for f in out:
        rows = [x // 64 for x in f["cells"]]
        cols = [x % 64 for x in f["cells"]]
        f["centroid"] = (round(sum(rows) / len(rows)), round(sum(cols) / len(cols)))
    if remap:
        label = [remap.get(lab, lab) for lab in label]
    out.sort(key=lambda f: (f["first_tick"], f["id"]))
    for n, f in enumerate(out):
        f["label"] = f"Front {n + 1}"
    return out, label


def known_mask(fr: list[dict], label: list[int]) -> list[bool]:
    """Cells attributed to a known front. Forecasts outside it are fire nobody has reported."""
    idx = {f["index"] for f in fr}
    return [lab in idx for lab in label]


# ------------------------------------------------------------------ scoring
def plan_cost(run, f: list[float], T: float, H: float, reached_before: set[str]) -> tuple[float, int, list[str]]:
    end = T + H
    burned = sum(1 for a in f if T < a <= end)
    threatened = [a["name"] for a in run.assets if a["id"] not in reached_before
                  and any(f[r * 64 + c] <= end for r, c in a["cells"])]
    return burned + run.params["replan"]["asset_penalty_ha"] * len(threatened), burned, threatened


def _candidates(run, u: dict, front: dict, f: list[float], label: list[int], near: list, T: float,
                chosen: list[tuple[int, int]], w: dict, ready_at: float, k: int = 2) -> list[tuple[float, int, int]]:
    """Top-k (score, cell, eta) head positions for unit u on this front, reachable before the fire."""
    view = {**u, "cooldown_min": max(0.0, ready_at - T)}
    wt = math.radians(w["wind_from_deg"] + 180)
    sw, cw = math.sin(wt), math.cos(wt)
    orow, ocol = front["centroid"]
    scored = []
    for lo, hi in ((15, 75), (15, 150)):                        # head window first, then a wider flank window
        for cell in range(N):
            fc = f[cell]
            if fc == INF or fc <= T or label[cell] != front["index"]:
                continue
            kr, kc = divmod(cell, 64)
            if any(math.hypot(kr - tr, kc - tc) < 9 for tr, tc in chosen):
                continue
            eta = eta_minutes(view, (kr, kc), run.slope)
            rel = fc - T
            if not (eta + lo <= rel <= eta + hi):
                continue
            dr, dc = kr - orow, kc - ocol
            ln = math.hypot(dr, dc) or 1
            align = (sw * dc - cw * dr) / ln
            score = 2 * align + (1.6 if near[cell] else 0) + .3 * run.risk_score[cell] - eta / 120
            scored.append((score, cell, eta))
        if scored:
            break
    scored.sort(key=lambda s: (-s[0], s[1]))
    return scored[:k]


# ------------------------------------------------------------------ the replan
def replan(run, T: float, reasons: list[str]) -> dict:
    t_wall = time.perf_counter()
    P = run.params["replan"]
    H = float(P["horizon_min"])
    w = run.weather.for_tick(max(run.tick, 1))
    arr_now = run.fire.arrival
    reached_before = {a["id"] for a in run.assets if any(arr_now[r * 64 + c] <= T for r, c in a["cells"])}
    fr, label = fronts(run, T)
    known = known_mask(fr, label)
    evaluations = 0

    def forecast(extra=None, line_at=None):
        # Cost, threatened assets and head positions only count the known fronts' areas: growth of a
        # fire nobody has reported is not something the planner can know or act on.
        nonlocal evaluations
        evaluations += 1
        return masked(run.fire.forecast(T, H, w, extra_lines=extra, line_at=line_at), known)

    f_now = forecast()
    cost_now, burned_now, threat_now = plan_cost(run, f_now, T, H, reached_before)

    # Committed units whose unbuilt line no longer pays for itself may be reassigned.
    committed = [u for u in run.units if u["task"] is not None and not u["failed"]]
    releasable, kept = [], []
    for u in committed:
        f_wo = forecast(line_at=run.fire.line_at_if_cut({u["id"]}, T))
        value = plan_cost(run, f_wo, T, H, reached_before)[0] - cost_now
        # With no known front there is nothing to plan for, so nobody is released.
        (releasable if fr and value < P["keep_margin_ha"] else kept).append(u)
        u["_line_value"] = round(value, 2)

    idle = response.budget(run)
    pool = sorted(idle + releasable, key=lambda u: run.units.index(u))
    base_layout = run.fire.line_at_if_cut({u["id"] for u in releasable}, T)
    f_cur = forecast(line_at=base_layout) if releasable else f_now
    cost_cur = plan_cost(run, f_cur, T, H, reached_before)[0]
    plan: list[dict] = []
    picks: list[dict] = []
    chosen = [tuple(u["task"]["target"]) for u in kept]
    axis = (w["wind_from_deg"] + 90) % 360

    for _ in range(int(P["max_rounds"]) if fr else 0):
        near = threatened_mask(run.assets, f_cur)
        best = None
        for u in pool:
            ready_at = max(u["available_at"], T + P["redeploy_min"] if u["task"] else T)
            for front in fr:
                for score, cell, eta in _candidates(run, u, front, f_cur, label, near, T, chosen, w, ready_at):
                    kr, kc = divmod(cell, 64)
                    why = (f"Replan: holds the line in front of {near[cell].lower()}" if near[cell]
                           else f"Replan: cuts off the {front['label'].lower()} head")
                    d = make_dispatch(u, (kr, kc), T + eta, axis, why)
                    f_try = forecast(extra=plan + [d], line_at=base_layout)
                    c_try = plan_cost(run, f_try, T, H, reached_before)[0]
                    gain = cost_cur - c_try
                    net = gain - (P["reassign_extra_ha"] if u["task"] else 0.0)   # switching has a cost
                    if best is None or net > best["net"]:
                        best = {"unit": u, "front": front, "d": d, "gain": gain, "net": net, "cost": c_try,
                                "f": f_try, "eta": eta}
        if best is None or best["net"] < P["min_gain_ha"]:
            break
        plan.append(best["d"])
        picks.append(best)
        pool.remove(best["unit"])
        chosen.append(tuple(best["d"]["target"]))
        cost_cur, f_cur = best["cost"], best["f"]

    # The released units not picked keep their old tasks, so the final forecast is recomputed.
    picked_ids = {p["unit"]["id"] for p in picks}
    final_layout = run.fire.line_at_if_cut({u["id"] for u in releasable if u["id"] in picked_ids}, T)
    f_after = forecast(extra=plan, line_at=final_layout) if picks else f_now
    cost_after, burned_after, threat_after = plan_cost(run, f_after, T, H, reached_before)

    run.replan_count += 1
    rid = run.next_id("RP")
    assignments = []
    for p in picks:
        u, d, front = p["unit"], p["d"], p["front"]
        origin = "reassigned" if u["task"] is not None else "idle"
        if u["task"] is not None:
            response.release(run, u, T, f"Reassigned by {rid}")
        response.assign(run, u, d, T, front["incident_id"], front=front["id"],
                        event_extra={"replan_id": rid, "front": front["id"], "gain_ha": round(p["gain"], 2)})
        assignments.append({"unit_id": u["id"], "unit_name": u["name"], "from": origin, "front": front["id"],
                            "front_label": front["label"], "target": d["target"], "eta_min": p["eta"],
                            "arrival_min": d["arrival_min"], "gain_ha": round(p["gain"], 2), "reason": d["reason"]})
        if origin == "reassigned":
            run.units_reassigned += 1
    for u in committed:
        u.pop("_line_value", None)
    run.evaluations += evaluations
    run.plan_weather = dict(w)

    attributed = {}
    for cell in range(N):
        if T < f_after[cell] < INF and label[cell] >= 0:
            attributed[label[cell]] = attributed.get(label[cell], 0) + 1
    out = {
        "replan_id": rid, "tick": run.tick, "t_min": T, "reasons": reasons,
        "weather": {k: w[k] for k in ("wind_from_deg", "wind_speed_m_s", "relative_humidity_pct")},
        "fronts": [{"id": f["id"], "label": f["label"], "alert_ids": f["alert_ids"], "active_cells": len(f["cells"]),
                    "centroid": list(f["centroid"]), "forecast_new_ha": attributed.get(f["index"], 0),
                    "units": sorted(u["id"] for u in run.units if u["front"] == f["id"] and u["task"])}
                   for f in fr],
        "assignments": assignments,
        "kept": [u["id"] for u in kept],
        "horizon_min": H,
        "before": {"cost": round(cost_now, 2), "new_ha": burned_now, "assets_threatened": threat_now},
        "after": {"cost": round(cost_after, 2), "new_ha": burned_after, "assets_threatened": threat_after},
        "evaluations": evaluations,
        "elapsed_ms": round((time.perf_counter() - t_wall) * 1000, 1),
    }
    run.replans.append(out)
    run.emit("replan", "simulation", rid, None, None, out)
    return out
