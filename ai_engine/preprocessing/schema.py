"""Map an arbitrary wildlife-tracking table onto the canonical schema.

Canonical columns (only the first four are required):
    animal_id, timestamp (UTC), lat, lon (WGS84 decimal degrees)
    species, observation_id, visible, outlier, temperature        (optional)

Column names are matched case-, space-, dash- and underscore-insensitively against the synonym lists below,
so Movebank exports ("location-lat", "individual-local-identifier"), GBIF-style ("decimalLatitude") and plain
CSVs ("lat", "animal_id", "datetime") all work. Anything else can be mapped explicitly, e.g.
``mapping={"animal_id": "Collar No", "lat": "Y"}``. Projected coordinates need ``crs="EPSG:32643"``.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field

import numpy as np
import pandas as pd

REQUIRED = ("animal_id", "timestamp", "lat", "lon")
SYNONYMS: dict[str, list[str]] = {
    "animal_id": ["individual-local-identifier", "animal id", "animal_id", "individual_id", "individual", "ind_id",
                  "tag-local-identifier", "tag_id", "tag", "collar_id", "collar", "collar_no", "collar_number",
                  "device_id", "device", "unit_id", "serial_no", "serial_number", "track_id", "animal_name",
                  "animal", "name", "id"],
    "timestamp": ["timestamp", "timestamp_utc", "utc_timestamp", "datetime", "date_time", "datetime_utc",
                  "utc_datetime", "date_time_utc", "datetime_gmt", "date_time_gmt", "date & time [gmt]",
                  "gmt_datetime", "event_time", "eventdate", "fix_time", "fix_datetime", "time_utc", "utc",
                  "acquisition_time", "gps_datetime", "gps_fix_time", "recorded_at", "observed_at"],
    "lat": ["location-lat", "latitude", "lat", "decimallatitude", "gps_latitude", "lat_dd", "lat_deg",
            "latitude_deg", "latitude_decimal", "gps_lat", "lat_wgs84", "latitude_wgs84", "y"],
    "lon": ["location-long", "longitude", "long", "lon", "lng", "decimallongitude", "gps_longitude", "lon_dd",
            "lon_deg", "longitude_deg", "longitude_decimal", "gps_lon", "gps_long", "lon_wgs84", "longitude_wgs84",
            "x"],
    "species": ["individual-taxon-canonical-name", "animal taxon", "species", "species_name", "taxon",
                "scientificname", "scientific_name", "common_name", "animal_type", "animal_species", "taxon_name"],
    "observation_id": ["event-id", "observation_id", "obs_id", "record_id", "occurrenceid", "fix_id", "row_id",
                       "fix_no", "fix_number"],
    "visible": ["visible"],
    "outlier": ["manually-marked-outlier", "algorithm-marked-outlier", "import-marked-outlier", "outlier",
                "is_outlier"],
    "temperature": ["external-temperature", "temperature external", "temperature", "temp", "temp_c",
                    "ambient_temperature"],
}
# Separate date + time columns, most trustworthy first. Collar exports often carry both UTC/GMT and local
# (LMT) pairs: UTC wins; an LMT pair is used only when nothing else exists, with a warning about the time zone.
DATE_TIME_PAIRS = [("utc_date", "utc_time"), ("gmt_date", "gmt_time"), ("date_utc", "time_utc"),
                   ("date_gmt", "time_gmt"), ("date", "time"), ("acq_date", "acq_time"), ("obs_date", "obs_time"),
                   ("gps_date", "gps_time"), ("fix_date", "fix_time"), ("lmt_date", "lmt_time"),
                   ("local_date", "local_time")]
DATE_ONLY = [d for d, _ in DATE_TIME_PAIRS]
TIME_ONLY = [t for _, t in DATE_TIME_PAIRS]
_DMY = re.compile(r"^\s*(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2,4})")
_COORD = re.compile(r"^\s*([+-]?\d+(?:[.,]\d+)?)\s*°?\s*([NSEWnsew])?\s*$")
_ISO_MINUTE = re.compile(r"^\s*(\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2})")
_DMY_FULL = re.compile(r"^\s*(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4}|\d{2})(?!\d)(.*)$")


def norm(name: str) -> str:
    return re.sub(r"[^a-z0-9]", "", str(name).lower())


class SchemaError(ValueError):
    """The table cannot be mapped onto the canonical schema. The message says what to pass."""


@dataclass
class SchemaResult:
    frame: pd.DataFrame                       # canonical columns + "source_row" (0-based row in the input)
    mapping: dict[str, str]                   # canonical -> source column ("<derived>" when built)
    warnings: list[str] = field(default_factory=list)
    unparseable_timestamps: int = 0


def detect_mapping(columns, mapping: dict[str, str] | None = None) -> tuple[dict[str, str], list[str]]:
    mapping = dict(mapping or {})
    by_norm: dict[str, str] = {}
    for c in columns:
        by_norm.setdefault(norm(c), c)
    for canon, src in list(mapping.items()):
        if src not in columns:
            raise SchemaError(f"mapping {canon}={src!r}: no such column. Columns are: {list(columns)}")
    warnings = []
    used = set(mapping.values())
    for canon, syns in SYNONYMS.items():
        if canon in mapping:
            continue
        for s in syns:
            c = by_norm.get(norm(s))
            if c is not None and c not in used:
                mapping[canon] = c
                used.add(c)
                break
    if "animal_id" in mapping and norm(mapping["animal_id"]) in {"id", "name"}:
        warnings.append(f"animal_id guessed from generic column {mapping['animal_id']!r}; "
                        "check it identifies individuals, not rows")
    return mapping, warnings


def detect_dayfirst(s: pd.Series) -> tuple[bool | None, bool]:
    """(dayfirst, looks_like_dd_mm) for a timestamp column.

    dayfirst is True for dd/mm/yyyy, False for mm/dd/yyyy and None when the strings don't start like that or the
    order is ambiguous. Decided from the data: a first field above 12 means day-first, a second above 12 month-first."""
    if pd.api.types.is_numeric_dtype(s):
        return None, False
    st = s.dropna().astype("string")
    if not st.head(2000).str.match(_DMY).any():
        return None, False
    m = st.str.extract(_DMY).dropna()
    a, b = m[0].astype(int), m[1].astype(int)
    day_first, month_first = bool((a > 12).any()), bool((b > 12).any())
    return (day_first if day_first != month_first else None), True


def _parse_time(s: pd.Series, assume_tz: str, dayfirst: bool) -> pd.Series:
    if pd.api.types.is_numeric_dtype(s):
        v = pd.to_numeric(s, errors="coerce")
        unit = "ms" if v.dropna().abs().median() > 1e11 else "s"
        return pd.to_datetime(v, unit=unit, utc=True, errors="coerce")
    st = s.astype("string").str.strip()
    dmy = st.str.extract(_DMY_FULL)
    if dmy[0].notna().any():                           # dd/mm/yyyy or mm/dd/yyyy: rewrite as ISO, explicitly
        day, month = (dmy[0], dmy[1]) if dayfirst else (dmy[1], dmy[0])
        year = dmy[2].where(dmy[2].str.len() == 4, "20" + dmy[2])
        iso = year + "-" + month.str.zfill(2) + "-" + day.str.zfill(2) + dmy[3].fillna("")
        st = iso.where(dmy[0].notna(), st)
    try:                                               # fast path: ISO 8601 (Movebank, most loggers)
        t = pd.to_datetime(st, errors="coerce", format="ISO8601")
    except (ValueError, TypeError):
        t = None
    if t is not None and t.isna().sum() > s.isna().sum():
        t = None
    if t is None:
        t = pd.to_datetime(st, errors="coerce", dayfirst=dayfirst, format="mixed")
    bad = t.isna() & st.notna()
    if bad.any():                                      # damaged seconds/suffix, e.g. "2019-01-01 10:01:0S"
        prefix = st[bad].str.extract(_ISO_MINUTE)[0]
        if prefix.notna().any():
            fixed = pd.to_datetime(prefix.str.replace("T", " ", regex=False), errors="coerce", format="%Y-%m-%d %H:%M")
            if t.dt.tz is not None:
                fixed = fixed.dt.tz_localize("UTC")
            t = t.copy()
            t[bad] = fixed
    if t.dt.tz is None:
        t = t.dt.tz_localize(assume_tz, ambiguous="NaT", nonexistent="NaT")
    return t.dt.tz_convert("UTC")


def _time_variation(ts: pd.Series, ids: pd.Series) -> float:
    """Total absolute time between consecutive rows of the same animal, in file order (seconds). The wrong
    day/month reading jumps a month at every day boundary, so it adds up to far more; unparseable rows count
    as a year each, so a reading that fails (e.g. month 13) loses."""
    t = (ts - pd.Timestamp("1970-01-01", tz="UTC")) / pd.Timedelta(seconds=1)
    d = pd.DataFrame({"id": ids.to_numpy(), "t": t.to_numpy(float)})
    step = d.groupby("id")["t"].diff().abs().dropna()
    return float(step.sum()) + float(ts.isna().sum()) * 365 * 86400


def parse_coordinate(s: pd.Series) -> np.ndarray:
    """Decimal degrees from numbers or strings such as '11.5', '11,5', '11.5 N', '76.45°E', '-0.5'."""
    if pd.api.types.is_numeric_dtype(s):
        return pd.to_numeric(s, errors="coerce").to_numpy(float)
    st = s.astype("string")
    plain = pd.to_numeric(st, errors="coerce")
    if plain.notna().sum() >= st.notna().sum():
        return plain.to_numpy(float)
    m = st.str.extract(_COORD)
    val = pd.to_numeric(m[0].str.replace(",", ".", regex=False), errors="coerce")
    neg = m[1].str.upper().isin(["S", "W"]).fillna(False).to_numpy(bool)
    v = val.to_numpy(float)
    v[neg] = -np.abs(v[neg])
    return np.where(np.isfinite(plain.to_numpy(float)), plain.to_numpy(float), v)


def to_canonical(df: pd.DataFrame, mapping: dict[str, str] | None = None, *, default_species: str | None = None,
                 crs: str | None = None, assume_tz: str = "UTC", dayfirst: bool | None = None,
                 single_track: bool = False) -> SchemaResult:
    """Return the canonical frame. Raises SchemaError with an actionable message when a field is missing.

    dayfirst=None (default) detects dd/mm vs mm/dd from the data; pass True/False to force it."""
    user_set_time = "timestamp" in (mapping or {})
    mapping, warnings = detect_mapping(list(df.columns), mapping)
    out = pd.DataFrame({"source_row": np.arange(len(df))})
    if not user_set_time and norm(mapping.get("timestamp", "")) in {norm(x) for x in TIME_ONLY}:
        del mapping["timestamp"]           # e.g. Fix_Time next to Fix_Date: build the timestamp from the pair below

    if "timestamp" not in mapping:
        by_norm = {norm(c): c for c in df.columns}
        pair = next(((by_norm[norm(a)], by_norm[norm(b)]) for a, b in DATE_TIME_PAIRS
                     if norm(a) in by_norm and norm(b) in by_norm), None)
        d = next((by_norm[norm(x)] for x in DATE_ONLY if norm(x) in by_norm), None)
        t = next((by_norm[norm(x)] for x in TIME_ONLY if norm(x) in by_norm), None)
        if pair is not None and df[pair[1]].astype("string").str.contains(
                r"\d{4}-\d{2}-\d{2}|\d{1,2}[/.]\d{1,2}[/.]\d{2,4}", regex=True).fillna(False).mean() > 0.9:
            mapping["timestamp"] = pair[1]                                  # the "time" column holds full datetimes
            warnings.append(f"timestamp taken from column {pair[1]!r} (it holds date and time)")
        elif pair is not None:
            d, t = pair
            tt = df[t].astype("string").str.strip()
            if tt.str.fullmatch(r"\d{3,4}").fillna(False).all():          # FIRMS-style HHMM
                tt = tt.str.zfill(4).str[:2] + ":" + tt.str.zfill(4).str[2:]
            df = df.assign(__ts=df[d].astype("string").str.strip() + " " + tt)
            mapping["timestamp"] = "__ts"
            warnings.append(f"timestamp built from date column {d!r} + time column {t!r}")
            if norm(d).startswith(("lmt", "local")) and assume_tz == "UTC":
                warnings.append(f"{d!r}/{t!r} look like LOCAL time; pass the time zone (assume_tz / --tz), "
                                "otherwise they are read as UTC")
        elif d is not None or t is not None:                                 # one column holding full datetimes
            mapping["timestamp"] = d if d is not None else t
            warnings.append(f"timestamp taken from column {mapping['timestamp']!r}; check it holds date AND time")
    if "animal_id" not in mapping and single_track:
        df = df.assign(__id="track-1")
        mapping["animal_id"] = "__id"
        warnings.append("no individual column: treating all rows as one track (single_track=True)")

    missing = [c for c in REQUIRED if c not in mapping]
    if missing:
        hint = {"animal_id": "an individual/collar/tag identifier (or single_track=True if the file is one animal)",
                "timestamp": "a timestamp (or separate date + time columns)",
                "lat": "latitude", "lon": "longitude"}
        raise SchemaError("cannot compute movement features without " +
                          "; ".join(hint[m] for m in missing) +
                          f". Pass mapping={{'<field>': '<column>'}}. Columns found: {list(df.columns)}")

    df = df.reset_index(drop=True)
    out["animal_id"] = df[mapping["animal_id"]].astype("string").str.strip()
    ts = None
    if dayfirst is None:
        col = df[mapping["timestamp"]]
        detected, dd_mm = detect_dayfirst(col)
        dayfirst = bool(detected)
        if detected is True:
            warnings.append("dates read as day/month/year (a first field above 12 was found)")
        elif detected is None and dd_mm:
            # Ambiguous (every field <= 12): keep the reading that gives continuous tracks.
            t_d, t_m = _parse_time(col, assume_tz, True), _parse_time(col, assume_tz, False)
            step_d, step_m = _time_variation(t_d, out["animal_id"]), _time_variation(t_m, out["animal_id"])
            if step_d < step_m or (step_d == step_m and col.dropna().astype("string").str.match(r"^\s*\d{1,2}\.").all()):
                dayfirst, ts = True, t_d
                warnings.append("dates read as day/month/year: that order gives continuous tracks "
                                "(pass dayfirst=False to override)")
            elif step_m < step_d:
                ts = t_m
                warnings.append("dates read as month/day/year: that order gives continuous tracks "
                                "(pass dayfirst=True to override)")
            else:
                ts = t_m
                warnings.append("dates like 03/04/2021 are ambiguous; read as month/day/year. Pass dayfirst=True "
                                "(--dayfirst) if they are day/month/year")
    if ts is None:
        ts = _parse_time(df[mapping["timestamp"]], assume_tz, dayfirst)
    out["timestamp"] = ts
    bad_ts = int(ts.isna().sum() - df[mapping["timestamp"]].isna().sum())

    lat = parse_coordinate(df[mapping["lat"]])
    lon = parse_coordinate(df[mapping["lon"]])
    finite = np.isfinite(lat) & np.isfinite(lon)
    looks_projected = finite.any() and (np.nanmedian(np.abs(lat[finite])) > 90 or np.nanmedian(np.abs(lon[finite])) > 180)
    if crs:
        from pyproj import Transformer
        tr = Transformer.from_crs(crs, "EPSG:4326", always_xy=True)
        lon, lat = tr.transform(lon, lat)                      # mapping "lon" = easting/x, "lat" = northing/y
        warnings.append(f"coordinates transformed from {crs} to WGS84")
    elif looks_projected:
        raise SchemaError("coordinates look projected (values beyond +-90/180). Pass crs='EPSG:<code>' "
                          "with lon=<easting column> and lat=<northing column>")
    out["lat"], out["lon"] = lat, lon

    if "species" in mapping:
        sp = df[mapping["species"]].astype("string").str.strip()
        out["species"] = sp.fillna(default_species or "unknown").to_numpy()
    else:
        out["species"] = default_species or "unknown"
        warnings.append(f"no species column: using {out['species'].iloc[0]!r}" if len(out) else "no species column")
    if "observation_id" in mapping:
        out["observation_id"] = df[mapping["observation_id"]].astype("string").to_numpy()
    else:
        out["observation_id"] = pd.array([f"row-{i}" for i in range(len(df))], dtype="string")
    if "visible" in mapping:
        v = df[mapping["visible"]].astype("string").str.lower().map({"true": True, "false": False, "1": True, "0": False})
        out["visible"] = v.fillna(True).astype(bool).to_numpy()
    if "outlier" in mapping:
        o = df[mapping["outlier"]].astype("string").str.lower().map({"true": True, "false": False, "1": True, "0": False})
        out["outlier"] = o.fillna(False).astype(bool).to_numpy()
    if "temperature" in mapping:
        out["temperature"] = pd.to_numeric(df[mapping["temperature"]], errors="coerce").to_numpy()
    return SchemaResult(out, {k: ("<derived>" if v.startswith("__") else v) for k, v in mapping.items()},
                        warnings, bad_ts)
