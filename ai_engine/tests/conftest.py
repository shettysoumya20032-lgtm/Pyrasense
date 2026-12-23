"""Test helpers. Synthetic tracks here exercise the CODE only; they are never evidence of model performance."""
from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))


def synthetic_tracks(n_animals=3, days=4, step_min=30, seed=0, lat0=11.5, lon0=76.45, species="Asian elephant",
                     start="2021-03-01"):
    """Correlated random walks with a day/night activity cycle (generic column names)."""
    rng = np.random.default_rng(seed)
    n = int(days * 24 * 60 / step_min)
    t0 = pd.Timestamp(start, tz="UTC")
    rows = []
    for a in range(n_animals):
        t = t0 + pd.to_timedelta(np.arange(n) * step_min, unit="min")
        hours = (np.arange(n) * step_min / 60 + lon0 / 15) % 24
        active = (hours > 6) & (hours < 18)
        speed = rng.gamma(2.0, np.where(active, 0.15, 0.04))
        heading = rng.uniform(0, 2 * np.pi) + np.cumsum(rng.normal(0, 0.6, n))
        x = np.cumsum(speed * step_min * 60 * np.cos(heading))
        y = np.cumsum(speed * step_min * 60 * np.sin(heading))
        lat = lat0 + a * 0.05 + y / 111_320
        lon = lon0 + x / (111_320 * np.cos(np.radians(lat0)))
        rows.append(pd.DataFrame({"collar": f"A{a}", "species": species, "time": t.strftime("%Y-%m-%dT%H:%M:%SZ"),
                                  "lat": lat, "lng": lon}))
    return pd.concat(rows, ignore_index=True)


@pytest.fixture()
def tracks():
    return synthetic_tracks()
