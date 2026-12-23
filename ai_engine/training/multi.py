"""Multi-dataset data handling: load every registered population once, cache its windows, split it, balance it.

A *population* is one species in one dataset (e.g. wild pigs in southern Florida). Each is prepared with the same
pipeline as any user file (pipeline.prepare: schema detection, cleaning, 30-min features), so training and
inference share one code path. Windows and clean fixes are cached under data/cache/ keyed by the file's SHA-256
and the pipeline version, so re-runs skip the slow parsing.
"""
from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
import pandas as pd

from .. import PIPELINE_VERSION
from ..config import FEATURES, ROOT
from ..datasets.sources import SOURCES, TRAINING_POPULATIONS
from ..models.anomaly import sha256_file
from ..pipeline import chronological_mask, median_fix_interval_min, prepare, read_delimited, split_individuals
from ..preprocessing.taxonomy import canonical, group

CACHE = ROOT / "data" / "cache" / "populations"
# Rows that are not animals: some studies upload stationary calibration / test collars under a pseudo-species.
NON_ANIMAL = re.compile(r"calibrat|\btest\b|dummy|unknown|homo sapiens|\bhuman\b|vehicle", re.I)


def is_animal(species: str) -> bool:
    return not NON_ANIMAL.search(str(species))
KEEP_WINDOW_COLS = (["animal_id", "species", "t", "lat", "lon", "speed_now", "speed_mean_3h", "speed_max_3h",
                     "straightness_3h", "net_disp_3h", "dist_centroid_24h", "range_ratio_24h", "speed_ratio_24h",
                     "solar_hour"] + [f for f in FEATURES if f != "straightness_3h"])
KEEP_CLEAN_COLS = ["animal_id", "species", "timestamp", "lat", "lon"]


@dataclass
class Population:
    key: str
    source: str
    file: str
    species: str
    windows: pd.DataFrame
    clean: pd.DataFrame
    meta: dict = field(default_factory=dict)
    train_ids: list[str] = field(default_factory=list)
    test_ids: list[str] = field(default_factory=list)
    strategy: str = ""

    def split_masks(self) -> tuple[np.ndarray, np.ndarray]:
        ids = self.windows["animal_id"].astype(str)
        if self.strategy == "individual":
            test = ids.isin(self.test_ids).to_numpy()
        else:
            test = chronological_mask(self.windows)
        return ~test, test

    def train_windows(self) -> pd.DataFrame:
        tr, _ = self.split_masks()
        return self.windows[tr].reset_index(drop=True)

    def test_windows(self) -> pd.DataFrame:
        _, te = self.split_masks()
        return self.windows[te].reset_index(drop=True)

    def test_clean(self) -> pd.DataFrame:
        if self.strategy == "individual":
            return self.clean[self.clean["animal_id"].astype(str).isin(self.test_ids)]
        return self.clean


_median_interval_min = median_fix_interval_min


def _source_path(source: str, file: str) -> Path:
    return SOURCES[source]["dir"] / file


def load_population_frames(source: str, file: str, rebuild: bool = False) -> dict[str, tuple[pd.DataFrame, pd.DataFrame, dict]]:
    """{canonical species: (scorable windows, clean fixes, meta)} for one dataset file (cached)."""
    path = _source_path(source, file)
    if not path.exists():
        raise FileNotFoundError(f"{path} missing: run  .venv\\Scripts\\python.exe -m ai_engine.datasets.fetch {source}")
    digest = sha256_file(path)
    tag = hashlib.sha256(f"{digest}|{PIPELINE_VERSION}".encode()).hexdigest()[:16]
    cdir = CACHE / f"{source}-{tag}"
    index = cdir / "index.json"
    if index.exists() and not rebuild:
        idx = json.loads(index.read_text(encoding="utf-8"))
        return {sp: (pd.read_pickle(cdir / v["windows"]), pd.read_pickle(cdir / v["clean"]), v["meta"])
                for sp, v in idx.items()}
    raw = read_delimited(path, ",")
    prep = prepare(raw)                                  # same automatic schema detection a user file gets
    clean = prep.clean.copy()
    clean["animal_id"] = source + ":" + clean["animal_id"].astype(str)
    clean["species_key"] = clean["species"].astype(str).map(canonical)
    w = prep.windows
    w = w[w["scorable"]].copy()
    w["animal_id"] = source + ":" + w["animal_id"].astype(str)
    w["species_key"] = w["species"].astype(str).map(canonical)
    out, idx = {}, {}
    cdir.mkdir(parents=True, exist_ok=True)
    for sp, ws in w.groupby("species_key"):
        cs = clean[clean["species_key"] == sp]
        ws = ws[KEEP_WINDOW_COLS].reset_index(drop=True)
        cs = cs[KEEP_CLEAN_COLS].reset_index(drop=True)
        f32 = [c for c in ws.columns if ws[c].dtype == np.float64 and c not in ("t", "lat", "lon")]
        ws[f32] = ws[f32].astype(np.float32)
        meta = {"file": file, "sha256": digest, "species": sp, "group": group(sp),
                "animals": int(cs["animal_id"].nunique()), "clean_fixes": int(len(cs)), "windows": int(len(ws)),
                "median_fix_interval_min": _median_interval_min(cs),
                "start_utc": str(cs["timestamp"].min())[:19], "end_utc": str(cs["timestamp"].max())[:19],
                "lat_range": [round(float(cs["lat"].min()), 3), round(float(cs["lat"].max()), 3)],
                "lon_range": [round(float(cs["lon"].min()), 3), round(float(cs["lon"].max()), 3)],
                "cleaning": prep.summary["status_counts"], "column_mapping": prep.schema.mapping}
        safe = hashlib.sha256(sp.encode()).hexdigest()[:8]
        ws.to_pickle(cdir / f"w_{safe}.pkl")
        cs.to_pickle(cdir / f"c_{safe}.pkl")
        idx[sp] = {"windows": f"w_{safe}.pkl", "clean": f"c_{safe}.pkl", "meta": meta}
        out[sp] = (ws, cs, meta)
    index.write_text(json.dumps(idx, indent=1), encoding="utf-8")
    return out


def load_populations(keys: list[str] | None = None, seed: int = 42, min_animals: int = 2,
                     min_windows: int = 2000, verbose: bool = True) -> list[Population]:
    """Every registered training population (or `keys`), split into train/test animals."""
    pops = []
    for spec in TRAINING_POPULATIONS:
        frames = {sp: v for sp, v in load_population_frames(spec["source"], spec["file"]).items() if is_animal(sp)}
        if spec.get("species"):
            frames = {sp: v for sp, v in frames.items() if sp in spec["species"]}
        for sp, (ws, cs, meta) in sorted(frames.items()):
            key = spec["key"] if len(frames) == 1 else f"{spec['key']}:{sp.replace(' ', '_').lower()}"
            if keys and key not in keys:
                continue
            if meta["animals"] < min_animals or len(ws) < min_windows:
                if verbose:
                    print(f"  skip {key}: {meta['animals']} animals, {len(ws)} windows (too little to split)")
                continue
            src = SOURCES[spec["source"]]
            p = Population(key=key, source=spec["source"], file=spec["file"], species=sp, windows=ws, clean=cs,
                           meta={**meta, "title": src["title"], "licence": src["licence"],
                                 "citation": src.get("citation"), "doi": src.get("doi")})
            p.train_ids, p.test_ids, p.strategy = split_individuals(ws["animal_id"].unique(), seed)
            if verbose:
                print(f"  {key:44s} {sp:26s} {meta['animals']:>4} animals {len(ws):>9,} windows "
                      f"fix {meta['median_fix_interval_min']:>5} min  split={p.strategy}")
            pops.append(p)
    return pops


def balanced_sample(w: pd.DataFrame, cap: int, seed: int) -> pd.DataFrame:
    """At most `cap` windows, drawn evenly over animals so one long-tracked animal can't dominate."""
    if len(w) <= cap:
        return w
    rng = np.random.default_rng(seed)
    ids = w["animal_id"].astype(str).to_numpy()
    uniq, inv, counts = np.unique(ids, return_inverse=True, return_counts=True)
    weight = 1.0 / counts[inv]
    idx = rng.choice(len(w), size=cap, replace=False, p=weight / weight.sum())
    return w.iloc[np.sort(idx)].reset_index(drop=True)
