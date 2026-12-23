"""S.8 — automatic operator, dispatch and unit movement.

Units move in a straight line from where they were dispatched (their position at that
moment, not their station) to the target, over the whole ETA, so they never move faster
than their speed and never jump. Cooldown is a clock: `available_at` (minutes from run
start) is when the unit can leave; the ETA adds only the cooldown still remaining.
A failed unit (disruption) keeps its position, loses its task and is never dispatched again.
"""
from __future__ import annotations

from ..allocation import eta_minutes
from ..spread import make_dispatch, place_optimised
from .fronts import masked, own_fire_mask

FRONTEND_STATUS = {"en_route": "en_route", "working": "assigned", "holding": "assigned"}


def init_units(unit_rows: list[dict], overrides: dict) -> list[dict]:
    units = []
    for u in sorted(unit_rows, key=lambda x: (x.get("ordinal", 0), x["id"])):
        ov = (overrides or {}).get(u["id"], {})
        cooldown = ov.get("cooldown_min", u["cooldown_min"])
        units.append({"id": u["id"], "name": u["name"], "kind": u["kind"], "base_row": u["row"], "base_col": u["col"],
                      "row": float(u["row"]), "col": float(u["col"]), "status": ov.get("status", u["status"]),
                      "speed_kmh": u["speed_kmh"], "cooldown_min": cooldown, "available_at": float(cooldown),
                      "failed": False, "active_min": 0.0, "active_after_min": 0.0, "front": None, "task": None})
    return units


def _busy(run, u: dict, T: float) -> None:
    """Count 10 minutes of travel or line building (holding a finished line counts as idle)."""
    u["active_min"] += 10
    if run.first_disruption_min is not None and T > run.first_disruption_min:
        u["active_after_min"] += 10


def unit_phase(u: dict) -> str | None:
    return None if u["task"] is None else u["task"]["phase"]


def frontend_status(u: dict) -> str:
    if u["failed"]:
        return "unavailable"
    return FRONTEND_STATUS.get(unit_phase(u), u["status"]) if u["task"] else u["status"]


def eta_view(u: dict, T: float) -> dict:
    """The unit as F.2's eta_minutes should see it at time T: only the cooldown still remaining."""
    return {**u, "cooldown_min": max(0.0, u["available_at"] - T)}


def unit_eta(u: dict, target: tuple[int, int], T: float, slope: list[float] | None) -> int:
    return eta_minutes(eta_view(u, T), target, slope)


def move_units(run, tick: int, T: float) -> None:
    """S.8.4: en_route -> working -> holding, positions for display and metrics."""
    for u in run.units:
        t = u["task"]
        if t is None:
            continue
        if T < t["arrival_min"]:
            span = max(t["arrival_min"] - t["t_dispatch"], 1e-9)
            f = max(0.0, min(1.0, (T - t["t_dispatch"]) / span))
            u["row"] = u["base_row"] + (t["target"][0] - u["base_row"]) * f
            u["col"] = u["base_col"] + (t["target"][1] - u["base_col"]) * f
            t["phase"] = "en_route"
            _busy(run, u, T)
            continue
        u["row"], u["col"] = float(t["target"][0]), float(t["target"][1])
        if not t["arrived"]:
            t["arrived"] = True
            run.emit("unit_arrived", "unit", u["id"], t["target"][0], t["target"][1],
                     {"arrival_min": t["arrival_min"], "incident_id": t["incident_id"]})
            run.emit("line_started", "unit", u["id"], t["target"][0], t["target"][1],
                     {"half_len": t["half_len"], "axis_deg": t["axis_deg"]})
            run.track_first("first_unit_arrival", t["arrival_min"])
        t["phase"] = "working"
        if T >= t["arrival_min"] + t["half_len"] * t["build_min_per_cell"]:
            t["phase"] = "holding"
            if not t["completed"]:
                t["completed"] = True
                run.emit("line_completed", "unit", u["id"], t["target"][0], t["target"][1], {})
        else:
            _busy(run, u, T)


def deployable(u: dict) -> bool:
    return not u["failed"] and u["status"] in ("available", "cooldown")


def budget(run) -> list[dict]:
    return [u for u in run.units if u["task"] is None and deployable(u)]


def assign(run, u: dict, d: dict, T: float, incident_id: str | None, front: str | None = None,
           event_extra: dict | None = None) -> None:
    """Give unit `u` the dispatch `d` from where it is now and register its line in the fire model."""
    u["base_row"], u["base_col"] = u["row"], u["col"]
    run.fire.add_line(tuple(d["target"]), d["axis_deg"], d["half_len"], d["build_min_per_cell"], d["arrival_min"],
                      unit_id=u["id"])
    u["task"] = {**d, "t_dispatch": T, "phase": "en_route", "arrived": False, "completed": False,
                 "incident_id": incident_id}
    u["front"] = front
    run.emit("dispatched", "unit", u["id"], d["target"][0], d["target"][1],
             {**d, "incident_id": incident_id, **(event_extra or {})})


def release(run, u: dict, T: float, why: str) -> tuple[int, int]:
    """Take a unit off its task at T: the built part of its line stays, the unbuilt part goes.
    Breaking off takes `redeploy_min` before it can leave again."""
    kept, dropped = run.fire.cut_line(u["id"], T)
    u["task"] = None
    u["front"] = None
    u["base_row"], u["base_col"] = u["row"], u["col"]
    u["available_at"] = max(u["available_at"], T + run.params["replan"]["redeploy_min"])
    run.emit("unit_released", "unit", u["id"], int(round(u["row"])), int(round(u["col"])),
             {"reason": why, "line_cells_kept": kept, "line_cells_dropped": dropped})
    return kept, dropped


def dispatch(run, tick: int, T: float, target: tuple[int, int], incident_id: str | None, weather: dict,
             units: list[dict] | None = None, front: str | None = None) -> list[dict]:
    """S.8.3 once per trigger. Lines are registered in the fire model right away."""
    strategy = run.policy["strategy"]
    pool = budget(run) if units is None else units
    if strategy == "none" or not pool:
        return []
    axis = (weather["wind_from_deg"] + 90) % 360
    views = [eta_view(u, T) for u in pool]
    if strategy == "baseline":
        disp = [make_dispatch(v, target, T + eta_minutes(v, target, run.slope), axis,
                              "Direct attack at the reported location") for v in views]
    else:
        # Plan only around the fire this alert came from: another fire may be burning that nobody
        # has reported, and its forecast must not move lines or flag assets (sim/fronts.py).
        forecast = masked(run.fire.forecast(T, run.params["response"]["forecast_min"], weather),
                          own_fire_mask(run, T, target))
        disp = place_optimised(views, target, forecast, T, weather["wind_from_deg"], run.risk_score,
                               run.assets, run.slope, t_now=T,
                               fallback_reason="No head position reachable in time; attacks at the reported location")
    by_id = {u["id"]: u for u in pool}
    for d in disp:
        assign(run, by_id[d["unit_id"]], d, T, incident_id, front=front)
    return disp


def operator_step(run, tick: int, T: float, weather: dict) -> list[dict]:
    """S.8.2 automatic operator, then dispatch for this tick's triggers.
    Returns the alerts an adaptive run left to the replanner (a new front after the first dispatch)."""
    op = run.policy["operator"]
    if op.get("auto"):
        delay = op.get("verify_delay_min", 10)
        for alert in list(run.alerts):
            if alert["state"] == "potential_fire" and T - alert["raised_tick"] * 10 >= delay:
                run.verify_alert(alert, "operator_policy", f"Verified by operator policy after {delay} min", tick)
        # Anomalies merged into an alert that is already verified follow it.
        for a in run.anomalies:
            if a["state"] == "potential_fire" and a["alert_id"]:
                al = run.alert_by_id[a["alert_id"]]
                if al["state"] == "verified_incident":
                    run.verify_anomaly(a, "operator_policy", "Linked alert already verified", tick)
        if op.get("dismiss_contradicted", True):
            opp = run.params["operator"]
            for a in run.anomalies:
                if a["state"] in ("dismissed", "verified_incident") or a["first_contra_tick"] is None:
                    continue
                if tick - a["first_contra_tick"] < opp["contradict_wait_ticks"]:
                    continue
                support_after = any(e["kind"] != "movement" and e["stance"] == "supports"
                                    and e["tick"] > a["first_contra_tick"] for e in a["evidence"])
                if not support_after:
                    run.dismiss_anomaly(a, "operator_policy", "Human activity", tick)

    trigger_state = "verified_incident" if run.policy["dispatch_on"] == "verified_incident" else "potential_fire"
    deferred = []
    for alert in run.alerts:
        if alert["dispatched"]:
            continue
        if trigger_state == "verified_incident" and alert["state"] != "verified_incident":
            continue
        if trigger_state == "potential_fire" and alert["state"] == "dismissed":
            continue
        alert["dispatched"] = True
        # Adaptive runs plan a later front together with the first (sim/replan.py) instead of
        # sending whatever is idle; the very first dispatch is the same in both modes.
        if run.policy.get("replan") == "adaptive" and run.plan_made:
            deferred.append(alert)
            continue
        # A front is named after its first alert (sim/replan.py), so this alert's id names the front.
        dispatch(run, tick, T, (alert["row"], alert["col"]), alert.get("incident_id"), weather, front=alert["id"])
        run.plan_made = run.plan_made or any(u["task"] for u in run.units)
    return deferred
