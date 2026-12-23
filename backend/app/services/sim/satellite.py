"""S.7 — illustrative MODIS overpasses (nominal times, not orbital predictions)."""
from __future__ import annotations

from datetime import date, datetime, time, timedelta, timezone

import numpy as np

from ..common import clamp
from .rng import rng

EPOCH = date(2021, 1, 1)


def passes_in(t0: datetime, t1: datetime, params: dict) -> list[tuple[datetime, str, int]]:
    """Overpasses with t0 <= time < t1: [(time, satellite, pass_index)] in time order."""
    out = []
    slots = [(sat, hhmm) for sat in ("Terra", "Aqua") for hhmm in params["satellite"]["times"][sat]]
    day = t0.date()
    while day <= t1.date():
        for s, (sat, hhmm) in enumerate(slots):
            when = datetime.combine(day, time(int(hhmm[:2]), int(hhmm[3:])), tzinfo=timezone.utc)
            if t0 <= when < t1:
                out.append((when, sat, (day - EPOCH).days * len(slots) + s))
        day += timedelta(days=1)
    return sorted(out)


def overpass(run, tick: int, when: datetime, satellite: str, pass_index: int, arrival: np.ndarray) -> list[dict]:
    sp = run.params["satellite"]
    T = (when - run.start).total_seconds() / 60
    burning = (arrival <= T) & (T < arrival + run.fire.burn)
    cloudy = bool(rng(run.seed, "satellite", pass_index).random() < sp["cloud"])
    run.emit("satellite_pass", "satellite", satellite, None, None,
             {"satellite": satellite, "time_utc": when.strftime("%Y-%m-%dT%H:%M:%SZ"), "cloudy": cloudy})
    if cloudy:
        return []
    size = sp["block"]
    dets = []
    grid = burning.reshape(64, 64)
    bi = 0
    for r0 in range(0, 64, size):
        for c0 in range(0, 64, size):
            bi += 1
            h, w = min(size, 64 - r0), min(size, 64 - c0)
            B = int(grid[r0:r0 + h, c0:c0 + w].sum())
            if B < sp["min_burning"]:
                continue
            g = rng(run.seed, "satellite", pass_index, bi)
            u, fmul = g.random(), g.uniform(.8, 1.2)
            if u >= min(.95, .3 + .05 * B):
                continue
            det = {"id": run.next_id("SAT"), "tick": tick, "time": when, "satellite": satellite,
                   "row": r0 + h // 2, "col": c0 + w // 2,
                   "footprint": [[r, c] for r in range(r0, r0 + h) for c in range(c0, c0 + w)],
                   "confidence_pct": float(clamp(30 + 4 * B, 30, 95)), "frp_mw": round(.8 * B * fmul, 3)}
            run.sat_detections.append(det)
            run.emit("satellite_detection", "satellite", det["id"], det["row"], det["col"],
                     {"satellite": satellite, "confidence_pct": det["confidence_pct"], "frp_mw": det["frp_mw"],
                      "burning_in_pixel": B})
            dets.append(det)
    return dets
