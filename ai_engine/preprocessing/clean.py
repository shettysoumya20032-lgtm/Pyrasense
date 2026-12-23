"""Clean a canonical frame and keep a data-quality status for every input row.

Statuses (first failing rule wins): missing_required_field, unparseable_timestamp, invalid_coordinates,
flagged_outlier_by_source, duplicate, implausible_speed, ok.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from ..config import MAX_SPEED_M_S

EARTH_R = 6_371_000.0
EPOCH = pd.Timestamp("1970-01-01", tz="UTC")


def epoch_s(ts: pd.Series) -> np.ndarray:
    """UTC timestamps -> float seconds since 1970, independent of pandas' datetime resolution."""
    return ((ts - EPOCH) / pd.Timedelta(seconds=1)).to_numpy(dtype=float)


def haversine_m(lat1, lon1, lat2, lon2):
    p1, p2 = np.radians(lat1), np.radians(lat2)
    dphi, dl = p2 - p1, np.radians(np.asarray(lon2) - np.asarray(lon1))
    a = np.sin(dphi / 2) ** 2 + np.cos(p1) * np.cos(p2) * np.sin(dl / 2) ** 2
    return 2 * EARTH_R * np.arcsin(np.sqrt(np.clip(a, 0, 1)))


def clean(frame: pd.DataFrame, max_speed_m_s: float = MAX_SPEED_M_S) -> tuple[pd.DataFrame, pd.Series, dict]:
    """Returns (clean rows sorted by animal_id, timestamp; status indexed by source_row; summary counts)."""
    df = frame.reset_index(drop=True)
    status = np.array(["ok"] * len(df), dtype=object)

    def mark(mask, reason):
        mask = np.asarray(mask, dtype=bool)
        status[mask & (status == "ok")] = reason

    mark(df["animal_id"].fillna("").eq("").to_numpy(), "missing_required_field")
    mark(df["timestamp"].isna().to_numpy(), "unparseable_timestamp")
    lat, lon = df["lat"].to_numpy(float), df["lon"].to_numpy(float)
    with np.errstate(invalid="ignore"):
        mark(~np.isfinite(lat) | ~np.isfinite(lon) | (np.abs(lat) > 90) | (np.abs(lon) > 180) | ((lat == 0) & (lon == 0)),
             "invalid_coordinates")
    if "visible" in df:
        mark(~df["visible"].astype(bool).to_numpy(), "flagged_outlier_by_source")
    if "outlier" in df:
        mark(df["outlier"].astype(bool).to_numpy(), "flagged_outlier_by_source")
    ok = status == "ok"
    dup = np.zeros(len(df), bool)
    dup[np.flatnonzero(ok)] = df[ok].duplicated(["animal_id", "timestamp"], keep="first").to_numpy()
    mark(dup, "duplicate")

    # Spike filter: a fix that is reached AND left faster than max_speed is a GPS error (one pass).
    idx = np.flatnonzero(status == "ok")
    d = df.iloc[idx].assign(_i=idx).sort_values(["animal_id", "timestamp"])
    if len(d) > 2:
        t = epoch_s(d["timestamp"])
        ids = d["animal_id"].to_numpy()
        same = ids[1:] == ids[:-1]
        dist = haversine_m(d["lat"].to_numpy()[:-1], d["lon"].to_numpy()[:-1], d["lat"].to_numpy()[1:], d["lon"].to_numpy()[1:])
        v = np.where(same, dist / np.maximum(np.diff(t), 1.0), np.nan)
        v_in, v_out = np.concatenate([[np.nan], v]), np.concatenate([v, [np.nan]])
        with np.errstate(invalid="ignore"):
            spike = (v_in > max_speed_m_s) & (v_out > max_speed_m_s)
        sp = np.zeros(len(df), bool)
        sp[d["_i"].to_numpy()[spike]] = True
        mark(sp, "implausible_speed")

    clean_df = df[status == "ok"].sort_values(["animal_id", "timestamp"]).reset_index(drop=True)
    counts = pd.Series(status).value_counts().to_dict()
    summary = {"input_rows": int(len(df)), "clean_rows": int(len(clean_df)),
               "status_counts": {str(k): int(v) for k, v in counts.items()},
               "individuals": int(clean_df["animal_id"].nunique()),
               "species": sorted(map(str, clean_df["species"].unique())) if len(clean_df) else []}
    return clean_df, pd.Series(status, index=df["source_row"].to_numpy(), name="data_quality"), summary
