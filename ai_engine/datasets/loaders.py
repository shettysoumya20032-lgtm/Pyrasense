"""Load registered datasets as DataFrames (raw columns; schema mapping happens in preprocessing)."""
from __future__ import annotations

import pandas as pd

from ..preprocessing.clean import epoch_s
from .sources import SOURCES


def kruger_path():
    return SOURCES["kruger_elephants"]["dir"] / SOURCES["kruger_elephants"]["files"][0]["name"]


def load_kruger() -> pd.DataFrame:
    p = kruger_path()
    if not p.exists():
        raise FileNotFoundError(f"{p} missing: run  .venv\\Scripts\\python.exe -m ai_engine.datasets.fetch kruger_elephants")
    return pd.read_csv(p, low_memory=False)


def load_firms(bbox: tuple[float, float, float, float], min_confidence: int = 30) -> pd.DataFrame:
    """MODIS detections inside bbox=(lat_min, lat_max, lon_min, lon_max) with confidence >= min_confidence.
    Returns columns t (epoch s, UTC), lat, lon, confidence, frp, type."""
    parts = []
    src = SOURCES["firms_south_africa"]
    for f in src["files"]:
        p = src["dir"] / f["name"]
        if not p.exists():
            raise FileNotFoundError(f"{p} missing: run  .venv\\Scripts\\python.exe -m ai_engine.datasets.fetch firms_south_africa")
        d = pd.read_csv(p)
        d = d[(d.latitude.between(bbox[0], bbox[1])) & (d.longitude.between(bbox[2], bbox[3]))
              & (d.confidence >= min_confidence)]
        parts.append(d)
    d = pd.concat(parts, ignore_index=True)
    hhmm = d["acq_time"].astype(int).astype(str).str.zfill(4)
    ts = pd.to_datetime(d["acq_date"] + " " + hhmm.str[:2] + ":" + hhmm.str[2:], utc=True)
    return pd.DataFrame({"t": epoch_s(ts), "lat": d["latitude"].to_numpy(), "lon": d["longitude"].to_numpy(),
                         "confidence": d["confidence"].to_numpy(), "frp": d["frp"].to_numpy(),
                         "type": d["type"].to_numpy()})
