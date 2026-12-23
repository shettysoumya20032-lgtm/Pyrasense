"""Synthetic anomaly injection into REAL held-out tracks (clearly synthetic: a sensitivity test, not real-world
performance).

Each injected event modifies the raw fixes of one animal; features are then recomputed by the normal pipeline, so
the model sees injected behaviour exactly as it would see real data. Magnitudes are relative to the animal's own
95th-percentile 30-min step speed (v95):

  flight_strong     2 h of straight movement at 3.0 x v95 on a random bearing
  flight_moderate   3 h of straight movement at 1.5 x v95
  erratic           2 h of fast movement (2.0 x v95) with a new random bearing every fix
  night_movement    2 h of straight movement at 1.5 x v95 starting 22:00 local solar time

After an event the rest of the track continues from the displaced position (no teleporting back).
Window labels: 1 if the 3 h window overlaps the event; ignored (-1) for the following 24 h, while the range
features still legitimately reflect the displacement; 0 otherwise.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from ..config import WINDOW_STEPS, GRID_MIN
from ..preprocessing.clean import EARTH_R, epoch_s

KINDS = {
    "flight_strong": {"k": 3.0, "hours": 2.0, "mode": "directed", "night": False},
    "flight_moderate": {"k": 1.5, "hours": 3.0, "mode": "directed", "night": False},
    "erratic": {"k": 2.0, "hours": 2.0, "mode": "erratic", "night": False},
    "night_movement": {"k": 1.5, "hours": 2.0, "mode": "directed", "night": True},
}
WINDOW_S = WINDOW_STEPS * GRID_MIN * 60


def v95(t: np.ndarray, x: np.ndarray, y: np.ndarray, adaptive: bool = False) -> float:
    """95th-percentile step speed. Default: 30-min steps only (v1 behaviour). adaptive=True uses steps close to
    the track's own median fix interval, so hourly or 10-min data gets a reference from its own steps."""
    dt = np.diff(t)
    if adaptive:
        pos = dt[dt > 0]
        med = float(np.median(pos)) if len(pos) else 1800.0
        ok = (dt >= 0.67 * med) & (dt <= 1.5 * med)
    else:
        ok = (dt > 20 * 60) & (dt < 40 * 60)
    v = np.hypot(np.diff(x), np.diff(y))[ok] / dt[ok]
    return float(np.percentile(v, 95)) if len(v) > 20 else 0.5


def inject_track(d: pd.DataFrame, rng: np.random.Generator, spacing_h: float = 72.0, history_h: float = 30.0,
                 min_fixes: int = 3, adaptive_speed: bool = False):
    """d: clean fixes of ONE animal (timestamp, lat, lon ...). Returns (modified copy, events list).

    min_fixes: fixes needed inside an event for it to be injected (3 = v1; 2 lets hourly data carry 2-h events)."""
    d = d.sort_values("timestamp").reset_index(drop=True).copy()
    t = epoch_s(d["timestamp"])
    lat0, lon0 = float(d["lat"].median()), float(d["lon"].median())
    kx = EARTH_R * np.cos(np.radians(lat0))
    x = kx * np.radians(d["lon"].to_numpy() - lon0)
    y = EARTH_R * np.radians(d["lat"].to_numpy() - lat0)
    v_ref = v95(t, x, y, adaptive_speed)
    ox, oy = np.zeros(len(d)), np.zeros(len(d))
    events, kinds = [], list(KINDS)
    t0, i = t[0] + history_h * 3600, 0
    while True:
        kind = kinds[i % len(kinds)]
        spec = KINDS[kind]
        if spec["night"]:                                   # next 22:00 local solar time
            solar = (t0 / 3600 + lon0 / 15) % 24
            t0 = t0 + ((22 - solar) % 24) * 3600
        t1 = t0 + spec["hours"] * 3600
        if t1 > t[-1] - 6 * 3600:
            break
        inside = (t >= t0) & (t <= t1)
        if inside.sum() >= min_fixes:
            v = spec["k"] * v_ref
            if spec["mode"] == "directed":
                b = rng.uniform(0, 2 * np.pi)
                el = np.clip(t - t0, 0, t1 - t0)
                dx, dy = v * el * np.cos(b), v * el * np.sin(b)
                dx[t < t0], dy[t < t0] = 0, 0
            else:
                idx = np.flatnonzero(inside)
                steps_t = np.diff(np.concatenate([[t0], t[idx]]))
                bs = rng.uniform(0, 2 * np.pi, len(idx))
                cx, cy = np.cumsum(v * steps_t * np.cos(bs)), np.cumsum(v * steps_t * np.sin(bs))
                dx, dy = np.zeros(len(t)), np.zeros(len(t))
                dx[idx], dy[idx] = cx, cy
                after = t > t1
                dx[after], dy[after] = cx[-1], cy[-1]
            ox, oy = ox + dx, oy + dy
            events.append({"kind": kind, "t0": float(t0), "t1": float(t1), "speed_m_s": round(v, 3)})
            i += 1
        t0 = t1 + spacing_h * 3600
    d["lon"] = lon0 + np.degrees((x + ox) / kx)
    d["lat"] = lat0 + np.degrees((y + oy) / EARTH_R)
    return d, events


def inject(clean_df: pd.DataFrame, seed: int, min_fixes: int = 3, adaptive_speed: bool = False) -> tuple[pd.DataFrame, dict]:
    rng = np.random.default_rng(seed)
    parts, events = [], {}
    for aid, d in clean_df.groupby("animal_id", sort=True):
        dd, ev = inject_track(d, rng, min_fixes=min_fixes, adaptive_speed=adaptive_speed)
        parts.append(dd)
        events[str(aid)] = ev
    return pd.concat(parts, ignore_index=True), events


def label_windows(windows: pd.DataFrame, events: dict) -> tuple[np.ndarray, np.ndarray]:
    """Returns (label 1/0/-1, kind per row or '' )."""
    lab = np.zeros(len(windows), int)
    kind = np.array([""] * len(windows), dtype=object)
    t = windows["t"].to_numpy()
    ids = windows["animal_id"].astype(str).to_numpy()
    for aid, evs in events.items():
        m = ids == aid
        for e in evs:
            pos = m & (t > e["t0"]) & (t <= e["t1"] + WINDOW_S)
            ign = m & (t > e["t1"] + WINDOW_S) & (t <= e["t1"] + 24 * 3600)
            lab[ign & (lab == 0)] = -1
            lab[pos] = 1
            kind[pos] = e["kind"]
    return lab, kind
