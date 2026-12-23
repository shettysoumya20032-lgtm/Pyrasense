"""Shared data preparation used by training, evaluation and inference (one code path = no train/serve skew)."""
from __future__ import annotations

import io
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import pandas as pd

from .config import MAX_GAP_MIN
from .feature_engineering.trajectory import build_windows
from .preprocessing.clean import clean, epoch_s
from .preprocessing.schema import SchemaResult, to_canonical


@dataclass
class Prepared:
    schema: SchemaResult
    clean: pd.DataFrame
    status: pd.Series          # data-quality status per input row (indexed by source_row)
    summary: dict
    windows: pd.DataFrame


def read_delimited(p: Path | str | bytes, sep: str | None = ",") -> pd.DataFrame:
    """CSV/TSV reader that survives the usual export quirks: a BOM, Windows-1252 text (degree signs from Excel),
    and ';' or '|' separators in a file called .csv (sniffed when the first read gives a single column).
    `p` is a path, or the file's bytes (an upload)."""
    def src():
        return io.BytesIO(p) if isinstance(p, bytes) else p

    last: Exception | None = None
    for enc in ("utf-8-sig", "cp1252", "latin-1"):
        try:
            df = (pd.read_csv(src(), sep=sep, low_memory=False, encoding=enc) if sep else
                  pd.read_csv(src(), sep=None, engine="python", encoding=enc))
            if sep and df.shape[1] == 1 and any(c in str(df.columns[0]) for c in ";|\t"):
                df = pd.read_csv(src(), sep=None, engine="python", encoding=enc)
            return df
        except UnicodeDecodeError as exc:
            last = exc
    raise last  # type: ignore[misc]


def load_table(data: str) -> tuple[pd.DataFrame, Path | None]:
    """'kruger' -> the registered Kruger elephant CSV; otherwise a CSV/TSV/TXT/Parquet/JSON path."""
    if data == "kruger":
        from .datasets.loaders import kruger_path, load_kruger
        return load_kruger(), kruger_path()
    p = Path(data)
    if not p.exists():
        raise SystemExit(f"{p}: no such file")
    suf = p.suffix.lower()
    if suf == ".parquet":
        return pd.read_parquet(p), p
    if suf in {".json", ".jsonl", ".ndjson"}:
        return pd.read_json(p, lines=suf != ".json"), p
    if suf in {".xlsx", ".xls", ".xlsm", ".ods"}:
        raise SystemExit(f"{p.name}: spreadsheet files aren't read directly. Save the sheet as CSV (File > Save As > "
                         "CSV UTF-8) and pass that file.")
    if suf == ".csv":
        return read_delimited(p, ","), p
    if suf in {".tsv", ".tab"}:
        return read_delimited(p, "\t"), p
    return read_delimited(p, None), p          # .txt and anything else: sniff ; | , tab


def prepare(raw: pd.DataFrame, mapping: dict | None = None, *, default_species: str | None = None,
            crs: str | None = None, assume_tz: str = "UTC", dayfirst: bool | None = None, single_track: bool = False,
            max_gap_min: float = MAX_GAP_MIN) -> Prepared:
    sr = to_canonical(raw, mapping, default_species=default_species, crs=crs, assume_tz=assume_tz,
                      dayfirst=dayfirst, single_track=single_track)
    cdf, status, summary = clean(sr.frame)
    windows = build_windows(cdf, max_gap_min=max_gap_min)
    summary["scorable_windows"] = int(windows["scorable"].sum()) if len(windows) else 0
    summary["grid_windows"] = int(len(windows))
    return Prepared(sr, cdf, status, summary, windows)


def median_fix_interval_min(clean_df: pd.DataFrame) -> float:
    """Median time between consecutive fixes of the same animal (minutes) in cleaned data (sorted by animal, time)."""
    if len(clean_df) < 2:
        return float("nan")
    t = epoch_s(clean_df["timestamp"])
    ids = clean_df["animal_id"].astype(str).to_numpy()
    dt = np.diff(t)[ids[1:] == ids[:-1]]
    dt = dt[dt > 0]
    return round(float(np.median(dt)) / 60, 1) if len(dt) else float("nan")


def split_individuals(ids, seed: int, n_test: int | None = None) -> tuple[list[str], list[str], str]:
    """Hold out whole individuals (no trajectory appears in both train and test)."""
    ids = sorted(map(str, ids))
    if len(ids) < 5:
        return ids, ids, "chronological"          # caller splits each track in time instead
    n_test = n_test or max(1, round(0.25 * len(ids)))
    perm = [str(x) for x in np.random.default_rng(seed).permutation(ids)]
    return sorted(perm[n_test:]), sorted(perm[:n_test]), "individual"


def chronological_mask(windows: pd.DataFrame, test_frac: float = 0.3) -> np.ndarray:
    """True for the last test_frac of each animal's time span (fallback when there are < 5 individuals)."""
    t = windows["t"].to_numpy()
    out = np.zeros(len(windows), bool)
    for aid, idx in windows.groupby("animal_id").indices.items():
        lo, hi = t[idx].min(), t[idx].max()
        out[idx] = t[idx] >= lo + (1 - test_frac) * (hi - lo)
    return out


def parse_mapping(items: list[str] | None) -> dict[str, str]:
    out = {}
    for it in items or []:
        k, _, v = it.partition("=")
        if not v:
            raise SystemExit(f"--map expects field=column, got {it!r}")
        out[k.strip()] = v.strip()
    return out
