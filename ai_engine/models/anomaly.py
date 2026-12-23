"""Wildlife movement anomaly model.

Pipeline inside the artefact:
  1. Species-relative scaling against a reference population: statistics learned from the training data, or, for
     a species the model never saw, from the data being scored when there is enough of it ("self reference");
     otherwise a trained species of the same family ("group") or the pooled training data ("global", low trust).
     Robust z = (feature - median) / IQR (v1 models and 2.1.0+). Model 2.0.0 (normalisation "quantile"): each
     feature becomes its percentile in the reference, as a standard normal score (quantile_normal).
     Explanations always report robust z, which is easier to read.
  2. Isolation Forest (scikit-learn) on the scaled features + solar-hour sin/cos. Multi-dataset models from 2.1.0
     grow one forest per training population and merge them into one (merge_forests).
  3. anomaly_score = -score_samples() (higher = more isolated). It is NOT a probability. Its percentile is taken
     among out-of-fold training scores (calibration "global": v1, 2.0.0) or among the scores of the reference
     population itself (calibration "reference": 2.1.0+); classes are percentile cut-offs (95th / 99th).

The artefact is a plain dict (scikit-learn estimator + numpy arrays + lists), saved with joblib next to a JSON
model card that records its SHA-256. load_artifact() refuses a file whose hash does not match the card.
Only load artefacts produced by this repository: joblib files are pickles and can execute code.
"""
from __future__ import annotations

import copy
import hashlib
import json
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from scipy.special import ndtri
from sklearn.ensemble import IsolationForest

from ..config import MIN_SELF_REFERENCE_WINDOWS, SCALED_FEATURES
from ..preprocessing.taxonomy import canonical, group

FORMAT = "pyrasense-wildlife-anomaly"
FORMAT_VERSION = 1                 # single-dataset models (train.py, adapt.py)
FORMAT_VERSION_MULTI = 2           # multi-dataset models (train_multi.py): adds group references + reference_policy
SUPPORTED_FORMAT_VERSIONS = (1, 2)
GLOBAL = "__global__"
GROUP_PREFIX = "group:"
POLICIES = ("trained_first", "self_first")
RAW_FOR = {"log_speed_now": ("speed_now", "m/s", "speed over the last 30 min"),
           "log_speed_mean_3h": ("speed_mean_3h", "m/s", "mean speed over 3 h"),
           "log_speed_max_3h": ("speed_max_3h", "m/s", "fastest 30-min step in 3 h"),
           "straightness_3h": ("straightness_3h", "0-1", "straightness of the 3 h path"),
           "log_net_disp_3h": ("net_disp_3h", "m", "net displacement over 3 h"),
           "log_dist_centroid_24h": ("dist_centroid_24h", "m", "distance from where it spent the previous day"),
           "log_range_ratio_24h": ("range_ratio_24h", "ratio", "distance from previous day's area / its spread"),
           "log_speed_ratio_24h": ("speed_ratio_24h", "ratio", "3 h speed relative to its previous day")}
CLASSES = ("normal", "unusual", "anomalous")


def _stats(w: pd.DataFrame, quantile_points: int = 0) -> dict:
    """Robust statistics of one reference population. quantile_points > 0 also stores that many quantiles per
    feature for the rank (quantile) normalisation of multi-dataset models."""
    X = w[SCALED_FEATURES].to_numpy(float)
    med = np.median(X, axis=0)
    iqr = np.subtract(*np.percentile(X, [75, 25], axis=0))
    iqr = np.maximum(iqr, 0.05)                          # guards near-constant features
    hours = np.floor(w["solar_hour"].to_numpy()).astype(int) % 24
    sp = w["log_speed_mean_3h"].to_numpy()
    hour_med = [float(np.median(sp[hours == h])) if (hours == h).sum() >= 20 else None for h in range(24)]
    raw_med = {RAW_FOR[f][0]: float(np.median(w[RAW_FOR[f][0]])) for f in SCALED_FEATURES}
    out = {"median": med.tolist(), "iqr": iqr.tolist(), "hour_median_log_speed": hour_med,
           "raw_median": raw_med, "n_windows": int(len(w))}
    if quantile_points:
        out["quantiles"] = np.quantile(X, np.linspace(0, 1, quantile_points), axis=0).astype(np.float32)
    return out


def quantile_normal(X: np.ndarray, st: dict) -> np.ndarray:
    """Rank normalisation (model 2.0.0): each feature -> its percentile in the reference population -> standard
    normal score.

    Ties take the mid-rank (many stationary windows share one value). Beyond the reference's observed range the
    score keeps growing linearly in IQR units, so an extreme value is never capped at the largest training value."""
    q = np.asarray(st["quantiles"], dtype=float)
    nq = len(q)
    iqr = np.asarray(st["iqr"], dtype=float)
    zmax, zmin = ndtri(1 - 0.5 / nq), ndtri(0.5 / nq)
    Z = np.full(X.shape, np.nan)
    for j in range(X.shape[1]):
        x, qj = X[:, j], q[:, j]
        lo, hi = np.searchsorted(qj, x, "left"), np.searchsorted(qj, x, "right")
        z = ndtri(np.clip((lo + hi) / 2 / nq, 0.5 / nq, 1 - 0.5 / nq))
        above, below = x > qj[-1], x < qj[0]
        z[above] = zmax + (x[above] - qj[-1]) / iqr[j]
        z[below] = zmin - (qj[0] - x[below]) / iqr[j]
        z[~np.isfinite(x)] = np.nan
        Z[:, j] = z
    return Z


def fit_reference(windows: pd.DataFrame, *, canonical_keys: bool = False, groups: bool = False,
                  quantile_points: int = 0) -> dict:
    """Robust statistics per species (+ pooled __global__). canonical_keys pools synonyms under the scientific name
    ("wild boar" -> "Sus scrofa"); groups adds one entry per taxonomic family ("group:Cervidae")."""
    w = windows[windows["scorable"]]
    keys = w["species"].astype(str)
    if canonical_keys:
        keys = keys.map(canonical)
    ref = {str(sp): _stats(g, quantile_points) for sp, g in w.groupby(keys)}
    if groups:
        fam = w["species"].astype(str).map(group)
        for g_name, g in w.groupby(fam.fillna("")):
            if g_name:
                ref[GROUP_PREFIX + g_name] = _stats(g, quantile_points)
    ref[GLOBAL] = _stats(w, quantile_points)
    return ref


def _trained_key(sp: str, reference: dict) -> str | None:
    if sp in reference:
        return sp
    c = canonical(sp)
    return c if c in reference else None


def resolve_reference(windows: pd.DataFrame, reference: dict, policy: str = "trained_first",
                      quantile_points: int = 0) -> tuple[dict, dict]:
    """Per species in `windows`: which statistics to use. Returns ({species: stats}, {species: kind}).

    Kinds: trained (species seen in training, synonyms included), self (the species' own data in `windows`, needs
    MIN_SELF_REFERENCE_WINDOWS scorable windows), group (a trained species of the same family), global (all
    training data; low trust).
      trained_first (v1 models): trained -> self -> group -> global
      self_first (multi-dataset models): self -> trained -> group -> global. Each population is compared with its
        own normal, which is how those models are trained, so a new collar schedule or region doesn't shift scores.
    """
    if policy not in POLICIES:
        raise ValueError(f"unknown reference policy {policy!r}")
    used, kind = {}, {}
    w = windows[windows["scorable"]]
    wsp = w["species"].astype(str)
    for sp in windows["species"].astype(str).unique():
        key = _trained_key(sp, reference)
        n_self = int((wsp == sp).sum())
        fam = group(sp)
        gkey = GROUP_PREFIX + fam if fam and GROUP_PREFIX + fam in reference else None
        order = ("self", "trained") if policy == "self_first" else ("trained", "self")
        for k in order + ("group", "global"):
            if k == "trained" and key is not None:
                used[sp], kind[sp] = reference[key], "trained"
            elif k == "self" and n_self >= MIN_SELF_REFERENCE_WINDOWS:
                used[sp], kind[sp] = _stats(w[wsp == sp], quantile_points), "self"
            elif k == "group" and gkey is not None:
                used[sp], kind[sp] = reference[gkey], "group"
            elif k == "global":
                used[sp], kind[sp] = reference[GLOBAL], "global"
            else:
                continue
            break
    return used, kind


def scale(windows: pd.DataFrame, used: dict, method: str = "robust") -> np.ndarray:
    """Model matrix: species-scaled SCALED_FEATURES + hour_sin/hour_cos (NaN rows stay NaN).

    method "robust": (x - median) / IQR (v1 models and explanations); "quantile": rank normalisation
    (quantile_normal), used by multi-dataset models because it makes populations with differently shaped
    distributions comparable."""
    nf = len(SCALED_FEATURES)
    Z = np.full((len(windows), nf + 2), np.nan)
    sp = windows["species"].astype(str).to_numpy()
    X = windows[SCALED_FEATURES].to_numpy(float)
    for s, st in used.items():
        m = sp == s
        if not m.any():
            continue
        if method == "quantile":
            Z[m, :nf] = quantile_normal(X[m], st)
        else:
            Z[m, :nf] = (X[m] - np.array(st["median"])) / np.array(st["iqr"])
    Z[:, nf:] = windows[["hour_sin", "hour_cos"]].to_numpy(float)
    return Z


def fit_estimator(Z: np.ndarray, seed: int, n_estimators: int = 300, max_samples: int | str = 256) -> IsolationForest:
    est = IsolationForest(n_estimators=n_estimators, max_samples=max_samples, contamination="auto",
                          random_state=seed, n_jobs=1)
    return est.fit(Z)


def merge_forests(forests: list[IsolationForest]) -> IsolationForest:
    """One IsolationForest holding the trees of every member forest (multi-dataset models: one member per
    training population).

    Its score is 2^(-mean depth over all trees / c(max_samples)). With members of equal size that is the geometric
    mean of the members' scores, so every population counts equally. Members must share max_samples and the
    number of trees. Uses scikit-learn's fitted attributes (version pinned; a test checks the identity)."""
    if not forests:
        raise ValueError("no forests to merge")
    if len({f.max_samples_ for f in forests}) != 1 or len({len(f.estimators_) for f in forests}) != 1:
        raise ValueError("member forests must have the same max_samples and number of trees")
    merged = copy.copy(forests[0])
    merged.estimators_ = [t for f in forests for t in f.estimators_]
    merged.estimators_features_ = [x for f in forests for x in f.estimators_features_]
    merged._decision_path_lengths = tuple(x for f in forests for x in f._decision_path_lengths)
    merged._average_path_length_per_tree = tuple(x for f in forests for x in f._average_path_length_per_tree)
    if hasattr(forests[0], "_seeds"):
        merged._seeds = np.concatenate([f._seeds for f in forests])
    merged.n_estimators = len(merged.estimators_)
    return merged


def raw_scores(est: IsolationForest, Z: np.ndarray) -> np.ndarray:
    out = np.full(len(Z), np.nan)
    ok = np.isfinite(Z).all(axis=1)
    if ok.any():
        out[ok] = -est.score_samples(Z[ok])
    return out


I_SPEED = SCALED_FEATURES.index("log_speed_mean_3h")
I_RANGE = SCALED_FEATURES.index("log_range_ratio_24h")
I_DIST = SCALED_FEATURES.index("log_dist_centroid_24h")


def _pattern(z: np.ndarray, straight: float, log_speed: float, hour: float, stats: dict) -> str:
    """Descriptive label of what is unusual. It never says why (fire, predator, people, weather ...)."""
    zs = z[I_SPEED]
    if zs >= 2 and straight >= 0.7:
        return "rapid_directed_movement"
    if z[I_RANGE] >= 2 or z[I_DIST] >= 2:
        return "range_departure"
    if zs >= 2 and straight < 0.4:
        return "erratic_fast_movement"
    hm = stats["hour_median_log_speed"][int(hour) % 24]
    if hm is not None and (log_speed - hm) / stats["iqr"][I_SPEED] >= 2:
        return "unusual_activity_for_time_of_day"
    if zs <= -2:
        return "unusual_inactivity"
    return "unusual_feature_combination"


def reference_key(sp: str, kind: str, reference: dict) -> str | None:
    """The stored reference entry used for species sp (None for a self reference)."""
    if kind == "trained":
        return _trained_key(sp, reference)
    if kind == "group":
        return GROUP_PREFIX + str(group(sp))
    return GLOBAL if kind == "global" else None


def calibrated_percentiles(art: dict, s: np.ndarray, species: np.ndarray, kind: dict) -> np.ndarray:
    """score_percentile of artefacts with calibration "reference": the rank of each score among the scores of the
    population its features were scaled with. Self reference: the species' own windows in this input. Otherwise:
    the training windows of that trained species, family or all training data (stored score quantiles)."""
    pct = np.full(len(s), np.nan)
    ok = np.isfinite(s)
    for sp, k in kind.items():
        m = ok & (species == sp)
        if not m.any():
            continue
        if k == "self":
            q = np.sort(s[m])
        else:
            key = reference_key(sp, k, art["reference"])
            q = np.asarray(art.get("reference_scores", {}).get(key, art["score_quantiles"]), dtype=float)
        pct[m] = np.searchsorted(q, s[m], side="right") / len(q) * 100.0
    return pct


def score_windows(art: dict, windows: pd.DataFrame, explain: bool = True) -> pd.DataFrame:
    """Score grid windows. Adds anomaly_score, score_percentile, classification, reference and, with
    explain=True, pattern (non-normal rows) and top_deviations (three largest robust z-scores).

    Classes: calibration "global" (v1 and 2.0.0): fixed score thresholds from out-of-fold training scores.
    Calibration "reference" (2.1.0 and later): score percentile within the reference population, so a population
    compared with itself has about 5% unusual and 1% anomalous windows by design."""
    method = art.get("normalisation", "robust")
    used, kind = resolve_reference(windows, art["reference"], art.get("reference_policy", "trained_first"),
                                   art.get("quantile_points", 0) if method == "quantile" else 0)
    Z = scale(windows, used, method)
    s = raw_scores(art["estimator"], Z)
    if art.get("calibration") == "reference":
        pct = calibrated_percentiles(art, s, windows["species"].astype(str).to_numpy(), kind)
        tp = art["threshold_percentiles"]
        cls = np.where(~np.isfinite(s), "not_scored", np.where(pct >= tp["anomalous"], "anomalous",
                                                               np.where(pct >= tp["unusual"], "unusual", "normal")))
    else:
        q = np.asarray(art["score_quantiles"])
        pct = np.where(np.isfinite(s), np.searchsorted(q, s, side="right") / len(q) * 100.0, np.nan)
        th = art["thresholds"]
        cls = np.where(~np.isfinite(s), "not_scored",
                       np.where(s >= th["anomalous"], "anomalous", np.where(s >= th["unusual"], "unusual", "normal")))
    out = windows.copy()
    out["anomaly_score"], out["score_percentile"], out["classification"] = s, pct, cls
    out["reference"] = out["species"].astype(str).map(kind)
    if not explain:
        return out
    if method != "robust":                             # explanations always use robust z (median / IQR units)
        Z = scale(windows, used, "robust")
    nf = len(SCALED_FEATURES)
    raw = {f: out[RAW_FOR[f][0]].to_numpy(float) for f in SCALED_FEATURES}
    straight, lsm = out["straightness_3h"].to_numpy(float), out["log_speed_mean_3h"].to_numpy(float)
    hours, species = out["solar_hour"].to_numpy(float), out["species"].astype(str).to_numpy()
    order = np.argsort(-np.abs(np.nan_to_num(Z[:, :nf])), axis=1)[:, :3]
    patterns, tops = [None] * len(out), [[] for _ in range(len(out))]
    for i in np.flatnonzero(cls != "not_scored"):
        st = used[species[i]]
        items = []
        for k in order[i]:
            f = SCALED_FEATURES[k]
            col, unit, desc = RAW_FOR[f]
            items.append({"feature": col, "description": desc, "value": round(float(raw[f][i]), 4),
                          "typical": round(st["raw_median"][col], 4), "unit": unit, "robust_z": round(float(Z[i, k]), 2)})
        tops[i] = items
        if cls[i] != "normal":
            patterns[i] = _pattern(Z[i, :nf], straight[i], lsm[i], hours[i], st)
    out["pattern"], out["top_deviations"] = patterns, tops
    return out


def sha256_file(p: Path) -> str:
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def save_artifact(art: dict, card: dict, out_dir: Path, overwrite: bool = False) -> Path:
    out_dir = Path(out_dir)
    if out_dir.exists() and any(out_dir.iterdir()) and not overwrite:
        raise FileExistsError(f"{out_dir} already exists; choose a new --version (models are never overwritten)")
    out_dir.mkdir(parents=True, exist_ok=True)
    p = out_dir / "model.joblib"
    joblib.dump(art, p, compress=3)
    card = {**card, "artifact_file": p.name, "artifact_sha256": sha256_file(p), "artifact_bytes": p.stat().st_size}
    (out_dir / "model_card.json").write_text(json.dumps(card, indent=2), encoding="utf-8")
    return out_dir


def load_artifact(model_dir: Path) -> tuple[dict, dict]:
    model_dir = Path(model_dir)
    card = json.loads((model_dir / "model_card.json").read_text(encoding="utf-8"))
    p = model_dir / card["artifact_file"]
    digest = sha256_file(p)
    if digest != card["artifact_sha256"]:
        raise ValueError(f"{p} SHA-256 {digest[:12]}... does not match its model card; refusing to load")
    art = joblib.load(p)
    if art.get("format") != FORMAT or art.get("format_version") not in SUPPORTED_FORMAT_VERSIONS:
        raise ValueError(f"{p} is not a {FORMAT} artefact of a supported version {SUPPORTED_FORMAT_VERSIONS}")
    return art, card
