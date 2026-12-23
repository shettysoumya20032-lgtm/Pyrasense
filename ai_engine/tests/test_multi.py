"""Multi-dataset (format 2) models: normalisation, reference policies, artefact round trip, dataset registry.

Synthetic tracks exercise the CODE only; they are never evidence of model performance."""
import re

import numpy as np
import pandas as pd
import pytest

from ai_engine.config import MIN_SELF_REFERENCE_WINDOWS
from ai_engine.inference.predict import score_table
from ai_engine.models.anomaly import (_stats, fit_estimator, load_artifact, merge_forests, quantile_normal,
                                      raw_scores, resolve_reference, save_artifact, score_windows)
from ai_engine.pipeline import median_fix_interval_min, prepare
from ai_engine.training.multi import Population
from ai_engine.training.train_multi import artifact_core, fit_bundle

from .conftest import synthetic_tracks


def _windows(species, n_animals=3, days=4, seed=0, step_min=30, speed=1.0):
    raw = synthetic_tracks(n_animals=n_animals, days=days, seed=seed, species=species, step_min=step_min)
    if speed != 1.0:                       # a faster population: same shape, stretched around the first fix
        for col in ("lat", "lng"):
            first = raw.groupby("collar")[col].transform("first")
            raw[col] = first + (raw[col] - first) * speed
    prep = prepare(raw, {"animal_id": "collar"})
    return prep, prep.windows[prep.windows["scorable"]].reset_index(drop=True)


def _population(key, species, seed, speed=1.0):
    prep, w = _windows(species, n_animals=4, days=5, seed=seed, speed=speed)
    w = w.assign(animal_id=key + ":" + w["animal_id"].astype(str))
    ids = sorted(w["animal_id"].unique())
    return Population(key=key, source=key, file=f"{key}.csv", species=species, windows=w, clean=prep.clean,
                      meta={"group": None}, train_ids=ids[1:], test_ids=ids[:1], strategy="individual")


def _pops():
    return [_population("elephants", "Asian elephant", 1), _population("boar", "Wild boar", 2, speed=3.0),
            _population("sambar", "Sambar", 3, speed=0.5)]


@pytest.fixture(scope="module")
def bundle():                      # default recipe: robust features, one forest per population, reference calibration
    return fit_bundle(_pops(), seed=0, cap=3000, n_estimators=40, max_samples=128, verbose=False)


@pytest.fixture(scope="module")
def bundle_2_0():                  # the 2.0.0 recipe
    return fit_bundle(_pops(), seed=0, cap=3000, n_estimators=60, max_samples=128, verbose=False,
                      recipe="quantile_pooled")


def _artifact(b):
    return {**artifact_core(b), "model_name": "test", "model_version": "0.0.1",
            "populations": ["elephants", "boar", "sambar"]}


def _card(b):
    return {"model_name": "test", "model_version": "0.0.1", "feature_window": {"max_gap_minutes": 120},
            "training_data": {"species": ["Elephas maximus", "Rusa unicolor", "Sus scrofa"]},
            "thresholds": b["thresholds"]}


def test_quantile_normal_ranks_and_keeps_growing_beyond_the_reference():
    _, w = _windows("Asian elephant")
    st = _stats(w, 101)
    X = w[["log_speed_now"]].to_numpy(float)
    one = {"quantiles": st["quantiles"][:, :1], "iqr": st["iqr"][:1]}
    z = quantile_normal(X, one)[:, 0]
    assert abs(np.median(z)) < 0.1                                       # the median maps to about 0
    order = np.argsort(X[:, 0])
    assert np.all(np.diff(z[order]) >= -1e-9)                            # monotonic
    top = X[:, 0].max()
    far = quantile_normal(np.array([[top + 1.0], [top + 5.0], [np.nan]]), one)[:, 0]
    assert far[1] > far[0] > z.max() and np.isnan(far[2])                # not capped at the training maximum


def test_bundle_scales_each_population_on_itself(bundle, bundle_2_0):
    assert 0 < bundle["thresholds"]["unusual"] < bundle["thresholds"]["anomalous"]
    assert bundle["recipe"] == "robust_ensemble" and bundle["calibration"] == "reference"
    assert len(bundle["estimator"].estimators_) == 3 * 40                 # one forest of 40 trees per population
    ref = bundle["reference"]
    assert {"Elephas maximus", "Sus scrofa", "Rusa unicolor", "group:Cervidae", "__global__"} <= set(ref)
    assert set(bundle["reference_scores"]) == set(ref)                     # every reference entry is calibrated
    assert all(np.all(np.diff(q) >= 0) and len(q) == 1001 for q in bundle["reference_scores"].values())
    assert bundle_2_0["normalisation"] == "quantile" and "quantiles" in bundle_2_0["reference"]["__global__"]
    assert bundle_2_0["calibration"] == "global" and bundle_2_0["reference_scores"] is None


def test_merged_forest_scores_are_the_geometric_mean_of_its_members():
    rng = np.random.default_rng(0)
    members = [fit_estimator(rng.normal(size=(400, 4)) * (k + 1), seed=k, n_estimators=25, max_samples=64)
               for k in range(3)]
    X = rng.normal(size=(200, 4)) * 2
    merged = merge_forests(members)
    expected = np.exp(np.mean([np.log(raw_scores(m, X)) for m in members], axis=0))
    assert len(merged.estimators_) == 75 and np.allclose(raw_scores(merged, X), expected, rtol=1e-10)
    assert all(len(m.estimators_) == 25 for m in members)                 # members are left unchanged
    with pytest.raises(ValueError):
        merge_forests([members[0], fit_estimator(rng.normal(size=(400, 4)), seed=9, n_estimators=10, max_samples=64)])


def test_reference_policies_and_fallbacks(bundle):
    ref = bundle["reference"]
    _, big = _windows("Asian elephant", n_animals=3, days=5, seed=9)
    assert len(big) >= MIN_SELF_REFERENCE_WINDOWS
    small = pd.concat([_windows(sp, n_animals=1, days=2, seed=4)[1] for sp in ("wild boar", "Chital", "Some new beetle")],
                      ignore_index=True)
    both = pd.concat([big, small], ignore_index=True)
    _, kind = resolve_reference(both, ref, "self_first")
    assert kind == {"Asian elephant": "self", "wild boar": "trained", "Chital": "group", "Some new beetle": "global"}
    _, kind_t = resolve_reference(both, ref, "trained_first")
    assert kind_t["Asian elephant"] == "trained" and kind_t["Chital"] == "group"


def test_v2_artifact_round_trip_and_scoring(bundle, bundle_2_0, tmp_path):
    out = save_artifact(_artifact(bundle), _card(bundle), tmp_path / "m")
    art, card = load_artifact(out)
    _, w = _windows("Gaur", n_animals=3, days=5, seed=12)
    sc = score_windows(art, w, explain=True)
    assert set(sc["classification"]) <= {"normal", "unusual", "anomalous"}
    assert set(sc["reference"]) == {"self"}
    flagged_share = (sc["classification"] != "normal").mean()
    assert 0.03 <= flagged_share <= 0.08                                  # self-calibrated: about 5% by design
    assert sc["score_percentile"].between(0, 100).all()
    flagged = sc[sc["classification"] != "normal"]
    assert {"feature", "robust_z", "typical"} <= set(flagged["top_deviations"].iloc[0][0])
    old = score_windows(_artifact(bundle_2_0), w, explain=False)          # 2.0.0 artefacts keep fixed thresholds
    assert set(old["classification"]) <= {"normal", "unusual", "anomalous"}


def test_small_inputs_are_classified_against_the_stored_reference_scores(bundle):
    art = _artifact(bundle)
    _, w = _windows("wild boar", n_animals=1, days=2, seed=4)
    assert len(w) < MIN_SELF_REFERENCE_WINDOWS
    sc = score_windows(art, w, explain=False)
    assert set(sc["reference"]) == {"trained"}
    q = np.asarray(bundle["reference_scores"]["Sus scrofa"], float)
    expected = np.searchsorted(q, sc["anomaly_score"].to_numpy(), side="right") / len(q) * 100
    assert np.allclose(sc["score_percentile"].to_numpy(), expected)
    cls = np.where(expected >= 99, "anomalous", np.where(expected >= 95, "unusual", "normal"))
    assert (sc["classification"].to_numpy() == cls).all()


def test_recommendations_warn_about_coarse_fixes_and_family_fallback(bundle):
    raw = synthetic_tracks(n_animals=1, days=4, seed=5, species="Chital", step_min=90)
    res = score_table(raw, model=(_artifact(bundle), _card(bundle)), mapping={"animal_id": "collar"})
    recs = " ".join(res["summary"]["recommendations"])
    assert "90 min apart" in recs and "low trust" in recs
    assert "same family (Cervidae)" in recs
    assert res["summary"]["species_reference"] == {"Chital": "group"}


def test_median_fix_interval():
    prep, _ = _windows("Asian elephant", n_animals=2, days=2, step_min=30)
    assert median_fix_interval_min(prep.clean) == 30.0


def test_dataset_registry_is_consistent():
    from ai_engine.datasets.sources import SOURCES, STRESS_POPULATIONS, TRAINING_POPULATIONS
    keys = [p["key"] for p in TRAINING_POPULATIONS]
    assert len(keys) == len(set(keys)) and not set(keys) & {p["key"] for p in STRESS_POPULATIONS}
    for spec in TRAINING_POPULATIONS + STRESS_POPULATIONS:
        src = SOURCES[spec["source"]]
        files = {f["name"]: f for f in src["files"]}
        assert spec["file"] in files, spec
        f = files[spec["file"]]
        assert re.fullmatch(r"[0-9a-f]{64}", f["sha256"]) and f["bytes"] > 0
        assert not re.search(r"\bNC\b|non-?commercial", src["licence"], re.I), src["licence"]
        assert src.get("doi") and src.get("citation")
