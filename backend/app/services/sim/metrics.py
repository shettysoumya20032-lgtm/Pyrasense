"""S.9 — measured outcomes of a run. Minutes count from the first ignition; None = never happened.

Wind Shift additions (None when the run had no disruption): the area at the first
disruption and the area added after it ("containment effectiveness"), units lost,
replans and reassignments, how busy the remaining units were after the disruption
("resource efficiency"), the number of fronts planned for, and the final area per
ignition. All values are deterministic; replan wall-clock time lives in the replan events.
"""
from __future__ import annotations

import numpy as np

from ..spread import INF, N, contained_hour

N8 = [(-1, -1), (-1, 0), (-1, 1), (0, -1), (0, 1), (1, -1), (1, 0), (1, 1)]


def area_by_ignition(run, end: float) -> list[dict]:
    """Attribute every burned cell to an ignition: each cell takes the source of its earliest-burning
    neighbour that burned before it (cells are processed in arrival order)."""
    arr = run.fire.arrival
    src = [-1] * N
    origin = {}
    for i, ig in enumerate(run.ignitions):
        cell = ig["row"] * 64 + ig["col"]
        if arr[cell] < INF and abs(arr[cell] - ig["at_min"]) < 1e-9 and cell not in origin:
            origin[cell] = i
    for cell in sorted((c for c in range(N) if arr[c] < end), key=lambda c: (arr[c], c)):
        if cell in origin:
            src[cell] = origin[cell]
            continue
        r, c = divmod(cell, 64)
        best = None
        for dr, dc in N8:
            rr, cc = r + dr, c + dc
            if 0 <= rr < 64 and 0 <= cc < 64:
                v = rr * 64 + cc
                if src[v] >= 0 and arr[v] < arr[cell] and (best is None or arr[v] < arr[best]):
                    best = v
        src[cell] = src[best] if best is not None else -1
    out = []
    for i, ig in enumerate(run.ignitions):
        out.append({"row": ig["row"], "col": ig["col"], "at_min": ig["at_min"],
                    "area_ha": sum(1 for s in src if s == i)})
    return out


def compute(run) -> dict:
    end = run.total_ticks * 10
    ign = run.first_ignition_min
    arr = run.fire.arrival_np()

    def rel(t):
        return None if t is None or ign is None else round(t - ign, 2)

    m: dict[str, tuple] = {}
    first_anom = min((a["created_tick"] * 10 for a in run.anomalies), default=None)
    first_true = min((a["created_tick"] * 10 for a in run.anomalies if a["true"]), default=None)
    m["first_wildlife_anomaly_min"] = (rel(first_anom), "min", None)
    m["first_true_anomaly_min"] = (rel(first_true), "min", None)
    m["first_camera_fire_sign_min"] = (rel(run.firsts.get("camera_fire_sign")), "min", None)
    m["first_thermal_hot_spot_min"] = (rel(run.firsts.get("thermal_hot_spot")), "min", None)
    first_sat = min((d["tick"] * 10 for d in run.sat_detections), default=None)
    m["first_satellite_detection_min"] = (rel(first_sat), "min", None)
    first_alert = min(run.alerts, key=lambda a: a["raised_tick"], default=None)
    m["first_alert_min"] = (rel(first_alert["raised_tick"] * 10) if first_alert else None, "min",
                            {"source_kind": first_alert["source_kind"]} if first_alert else None)
    first_inc = min(run.incidents, key=lambda i: i["verified_tick"], default=None)
    src = run.alert_by_id[first_inc["alert_id"]]["source_kind"] if first_inc else None
    m["verified_min"] = (rel(first_inc["verified_tick"] * 10) if first_inc else None, "min",
                         {"source_kind": src} if first_inc else None)
    fa, fs = m["first_alert_min"][0], m["first_satellite_detection_min"][0]
    m["detection_lead_vs_satellite_min"] = (None if fa is None or fs is None else round(fs - fa, 2), "min", None)
    m["first_unit_arrival_min"] = (rel(run.firsts.get("first_unit_arrival")), "min", None)

    contained = None
    if ign is not None:
        hours = int((end - ign) // 60)
        area = [int(((arr <= ign + h * 60)).sum()) for h in range(hours + 1)]
        ch = contained_hour(area)
        contained = ch * 60 if ch is not None else None
    m["containment_min"] = (contained, "min", None)
    final_area = float((arr < end).sum())
    m["final_area_ha"] = (final_area, "ha", {"by_ignition": area_by_ignition(run, end)})
    m["peak_burning_ha"] = (float(max((f["burning_cells"] for f in run.frames), default=0)), "ha", None)
    reached = [a["name"] for a in run.assets if any(arr[r * 64 + c] < end for r, c in a["cells"])]
    m["assets_reached"] = (float(len(reached)), "count", {"names": reached})
    hi = np.array([c in ("high", "critical") for c in run.risk_class])
    m["high_risk_burned"] = (float(((arr < end) & hi).sum()), "count", None)
    false_anoms = [a for a in run.anomalies if not a["true"]]
    m["false_anomalies"] = (float(len(false_anoms)), "count", {"ids": [a["id"] for a in false_anoms]})
    m["false_anomalies_dismissed"] = (float(sum(1 for a in false_anoms if a["state"] == "dismissed")), "count", None)
    m["false_alerts"] = (float(sum(1 for a in run.alerts if a["false"])), "count", None)
    m["monitoring_requests"] = (float(len(run.requests)), "count", None)
    m["unreachable_requests"] = (float(sum(1 for r in run.requests if r["status"] == "unreachable")), "count", None)

    # ---- Wind Shift
    td = run.first_disruption_min
    at_d = float((arr <= td).sum()) if td is not None else None
    m["first_disruption_min"] = (rel(td), "min", None)
    m["area_at_disruption_ha"] = (at_d, "ha", None)
    m["area_added_after_disruption_ha"] = (None if at_d is None else final_area - at_d, "ha", None)
    assets_after = [a["name"] for a in run.assets if td is not None
                    and not any(arr[r * 64 + c] <= td for r, c in a["cells"])
                    and any(arr[r * 64 + c] < end for r, c in a["cells"])]
    m["assets_reached_after_disruption"] = (None if td is None else float(len(assets_after)), "count",
                                            {"names": assets_after} if td is not None else None)
    m["units_failed"] = (float(sum(1 for u in run.units if u["failed"])), "count",
                         {"ids": [u["id"] for u in run.units if u["failed"]]})
    m["replans"] = (float(run.replan_count), "count", None)
    m["units_reassigned"] = (float(run.units_reassigned), "count", None)
    m["replan_evaluations"] = (float(run.evaluations), "count", None)
    usable = [u for u in run.units if not u["failed"] and u["status"] in ("available", "cooldown")]
    if td is not None and usable and end > td:
        busy = sum(u.get("active_after_min", 0.0) for u in usable)
        m["unit_busy_after_disruption_pct"] = (round(100 * busy / (len(usable) * (end - td)), 1), "%",
                                               {"units": [u["id"] for u in usable]})
    else:
        m["unit_busy_after_disruption_pct"] = (None, "%", None)
    m["fronts_planned_max"] = (float(max((len(r["fronts"]) for r in run.replans), default=0)), "count", None)
    return {k: {"value": v, "unit": u, "detail": d} for k, (v, u, d) in m.items()}
