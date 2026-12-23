"""Trajectory features.

Each track (one animal) is projected to local metres, resampled to a GRID_MIN grid by linear interpolation
(never across gaps longer than MAX_GAP_MIN), and described at every grid point g by:

  speed_now          step speed g-1 -> g (m/s)
  speed_mean_3h      mean step speed over the 3 h ending at g
  speed_max_3h       fastest 30-min step in those 3 h
  straightness_3h    net displacement / path length over 3 h (0 if the path is under STATIONARY_PATH_M)
  net_disp_3h        straight-line displacement over 3 h (m)
  dist_centroid_24h  distance from the centroid of positions 24 h .. 3 h before g (range departure)
  range_ratio_24h    dist_centroid_24h / (radius of gyration of those positions + 50 m)
  speed_ratio_24h    speed_mean_3h relative to the median step speed 24 h .. 3 h before g
  solar_hour         local solar time from longitude (transfers across time zones), encoded as sin/cos

Model inputs are log-transformed versions (config.FEATURES). Only positions and times are used, so any
tracking file with an individual id, timestamp, latitude and longitude produces the same features.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from ..config import (CONTEXT_STEPS, GRID_MIN, MAX_GAP_MIN, MIN_CONTEXT_POINTS, STATIONARY_PATH_M,
                      WINDOW_STEPS)
from ..preprocessing.clean import EARTH_R, epoch_s

GRID_S = GRID_MIN * 60
RAW_COLUMNS = ["speed_now", "speed_mean_3h", "speed_max_3h", "straightness_3h", "net_disp_3h",
               "dist_centroid_24h", "range_ratio_24h", "speed_ratio_24h", "solar_hour"]


def _roll(a: np.ndarray, window: int, how: str, min_periods: int | None = None, shift: int = 0) -> np.ndarray:
    s = pd.Series(a)
    if shift:
        s = s.shift(shift)
    r = s.rolling(window, min_periods=min_periods or window)
    return getattr(r, how)().to_numpy()


def track_grid(t: np.ndarray, lat: np.ndarray, lon: np.ndarray, max_gap_min: float = MAX_GAP_MIN) -> pd.DataFrame:
    """One animal's fixes (sorted, seconds since epoch) -> regular grid with metric coordinates."""
    lat0, lon0 = float(np.median(lat)), float(np.median(lon))
    x = EARTH_R * np.cos(np.radians(lat0)) * np.radians(lon - lon0)
    y = EARTH_R * np.radians(lat - lat0)
    g = np.arange(np.ceil(t[0] / GRID_S) * GRID_S, t[-1] + 1e-6, GRID_S)
    if len(g) == 0:
        return pd.DataFrame(columns=["t", "x", "y", "lat", "lon", "valid"])
    j = np.searchsorted(t, g, side="right")              # t[j-1] <= g < t[j]
    prev_t = t[np.clip(j - 1, 0, len(t) - 1)]
    next_t = t[np.clip(j, 0, len(t) - 1)]
    exact = prev_t == g
    valid = exact | ((j < len(t)) & (next_t - prev_t <= max_gap_min * 60))
    return pd.DataFrame({"t": g, "x": np.interp(g, t, x), "y": np.interp(g, t, y),
                         "lat": np.interp(g, t, lat), "lon": np.interp(g, t, lon), "valid": valid})


def grid_features(grid: pd.DataFrame) -> pd.DataFrame:
    """Raw (untransformed) features for every grid point; NaN where history is too short or broken."""
    x = np.where(grid["valid"], grid["x"], np.nan)
    y = np.where(grid["valid"], grid["y"], np.nan)
    n = len(grid)
    step = np.full(n, np.nan)
    if n > 1:
        step[1:] = np.hypot(np.diff(x), np.diff(y))       # NaN if either end is invalid
    W, C = WINDOW_STEPS, CONTEXT_STEPS
    path = _roll(step, W, "sum")
    sp_mean = _roll(step, W, "mean") / GRID_S
    sp_max = _roll(step, W, "max") / GRID_S
    xs, ys = pd.Series(x).shift(W).to_numpy(), pd.Series(y).shift(W).to_numpy()
    net = np.hypot(x - xs, y - ys)
    net = np.where(np.isfinite(path), net, np.nan)
    straight = np.where(path >= STATIONARY_PATH_M, np.clip(net / np.maximum(path, 1e-9), 0, 1), 0.0)
    straight = np.where(np.isfinite(path), straight, np.nan)
    ctx = C - W + 1                                       # points g-C .. g-W
    cx = _roll(x, ctx, "mean", MIN_CONTEXT_POINTS, shift=W)
    cy = _roll(y, ctx, "mean", MIN_CONTEXT_POINTS, shift=W)
    m2 = _roll(x * x + y * y, ctx, "mean", MIN_CONTEXT_POINTS, shift=W)
    rog = np.sqrt(np.maximum(m2 - cx * cx - cy * cy, 0))
    dist_c = np.hypot(x - cx, y - cy)
    med_step = _roll(step, ctx, "median", MIN_CONTEXT_POINTS, shift=W) / GRID_S
    hours = (grid["t"].to_numpy() / 3600.0 + grid["lon"].to_numpy() / 15.0) % 24.0
    out = pd.DataFrame({
        "speed_now": step / GRID_S, "speed_mean_3h": sp_mean, "speed_max_3h": sp_max,
        "straightness_3h": straight, "net_disp_3h": net, "dist_centroid_24h": dist_c,
        "range_ratio_24h": dist_c / (rog + 50.0), "speed_ratio_24h": (sp_mean + 0.01) / (med_step + 0.01),
        "solar_hour": hours,
    })
    out.loc[~grid["valid"].to_numpy(), :] = np.nan
    out["solar_hour"] = hours
    return out


def transform(raw: pd.DataFrame) -> pd.DataFrame:
    """Raw features -> model inputs (config.FEATURES)."""
    h = 2 * np.pi * raw["solar_hour"] / 24.0
    return pd.DataFrame({
        "log_speed_now": np.log1p(60 * raw["speed_now"]),           # m/min
        "log_speed_mean_3h": np.log1p(60 * raw["speed_mean_3h"]),
        "log_speed_max_3h": np.log1p(60 * raw["speed_max_3h"]),
        "straightness_3h": raw["straightness_3h"],
        "log_net_disp_3h": np.log1p(raw["net_disp_3h"]),
        "log_dist_centroid_24h": np.log1p(raw["dist_centroid_24h"]),
        "log_range_ratio_24h": np.log1p(raw["range_ratio_24h"]),
        "log_speed_ratio_24h": np.log(raw["speed_ratio_24h"]),
        "hour_sin": np.sin(h), "hour_cos": np.cos(h),
    }, index=raw.index)


def build_windows(clean_df: pd.DataFrame, max_gap_min: float = MAX_GAP_MIN) -> pd.DataFrame:
    """Clean fixes (several animals) -> one row per grid point with raw + model features.

    Columns: animal_id, species, t (epoch s), lat, lon, RAW_COLUMNS..., FEATURES..., scorable (bool)."""
    parts = []
    for aid, d in clean_df.groupby("animal_id", sort=True):
        t = epoch_s(d["timestamp"])
        if len(t) < 2:
            continue
        grid = track_grid(t, d["lat"].to_numpy(float), d["lon"].to_numpy(float), max_gap_min)
        if grid.empty:
            continue
        raw = grid_features(grid)
        feats = transform(raw)
        feats = feats.drop(columns=[c for c in feats.columns if c in raw.columns])   # straightness_3h is both
        part = pd.concat([grid[["t", "lat", "lon"]], raw, feats], axis=1)
        part.insert(0, "species", d["species"].mode().iloc[0])
        part.insert(0, "animal_id", aid)
        parts.append(part)
    if not parts:
        return pd.DataFrame()
    w = pd.concat(parts, ignore_index=True)
    from ..config import FEATURES
    w["scorable"] = np.isfinite(w[FEATURES].to_numpy()).all(axis=1)
    return w


def attach_to_observations(clean_df: pd.DataFrame, windows: pd.DataFrame) -> pd.DataFrame:
    """For each clean fix, the grid window ending at or just before it (within one grid step)."""
    obs = clean_df.assign(t=epoch_s(clean_df["timestamp"]), _order=np.arange(len(clean_df)),
                          animal_id=clean_df["animal_id"].astype(str))
    obs = obs.sort_values("t")
    win = windows.drop(columns=["lat", "lon", "species"]).rename(columns={"t": "t_window"})
    win = win.assign(animal_id=win["animal_id"].astype(str)).sort_values("t_window")
    m = pd.merge_asof(obs, win, left_on="t", right_on="t_window", by="animal_id", direction="backward",
                      tolerance=float(GRID_S))
    return m.sort_values("_order").drop(columns="_order").reset_index(drop=True)
