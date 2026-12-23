import json

import numpy as np
import pytest

from ai_engine.config import DEFAULT_MODEL_NAME, DEFAULT_MODEL_VERSION, FEATURES, SAVED_MODELS
from ai_engine.evaluation.inject import inject, label_windows
from ai_engine.feature_engineering.trajectory import build_windows
from ai_engine.inference.predict import score_table
from ai_engine.models.anomaly import (FORMAT, FORMAT_VERSION, fit_estimator, fit_reference, load_artifact,
                                      raw_scores, resolve_reference, save_artifact, scale)
from ai_engine.pipeline import prepare

from .conftest import synthetic_tracks

RELEASED = SAVED_MODELS / DEFAULT_MODEL_NAME / DEFAULT_MODEL_VERSION


def _fit(windows):
    ref = fit_reference(windows)
    used, _ = resolve_reference(windows, ref)
    return ref, fit_estimator(scale(windows, used), seed=0, n_estimators=100)


def test_injected_flights_rank_above_normal_windows():
    """Code-level sanity check on synthetic walks (not a performance claim)."""
    prep = prepare(synthetic_tracks(n_animals=6, days=12, seed=1), {"animal_id": "collar"})
    w = prep.windows[prep.windows.scorable]
    train = w[w.animal_id != "A5"]
    ref, est = _fit(train)
    inj, events = inject(prep.clean[prep.clean.animal_id == "A5"], seed=3)
    wi = build_windows(inj)
    wi = wi[wi.scorable].reset_index(drop=True)
    y, _ = label_windows(wi, events)
    used, _ = resolve_reference(wi, ref)
    s = raw_scores(est, scale(wi, used))
    assert (y == 1).sum() > 20
    assert np.nanmean(s[y == 1]) > np.nanmean(s[y == 0])


def test_save_load_roundtrip_and_tamper_refusal(tmp_path):
    prep = prepare(synthetic_tracks(), {"animal_id": "collar"})
    w = prep.windows[prep.windows.scorable]
    ref, est = _fit(w)
    art = {"format": FORMAT, "format_version": FORMAT_VERSION, "estimator": est, "reference": ref}
    d = save_artifact(art, {"model_name": "t", "model_version": "0"}, tmp_path / "m")
    art2, card = load_artifact(d)
    used, _ = resolve_reference(w, ref)
    Z = scale(w, used)
    assert np.allclose(raw_scores(art2["estimator"], Z), raw_scores(est, Z))
    with pytest.raises(FileExistsError):
        save_artifact(art, {}, d)                                          # versions are never overwritten
    p = d / "model.joblib"
    p.write_bytes(p.read_bytes() + b"x")
    with pytest.raises(ValueError, match="does not match"):
        load_artifact(d)


def test_released_model_card_and_artifact_agree():
    art, card = load_artifact(RELEASED)
    assert art["features"] == FEATURES == card["features"]
    assert art["thresholds"] == card["thresholds"] and card["thresholds"]["anomalous"] > card["thresholds"]["unusual"]
    assert card["split"]["strategy"] == "individual"
    assert not set(card["split"]["train_individuals"]) & set(card["split"]["test_individuals"])
    assert card["training_data"]["sha256"] and card["training_data"]["species"] == ["Loxodonta africana"]
    rep = json.loads((SAVED_MODELS.parent / "reports" / f"evaluation_{card['model_version']}.json").read_text())
    assert rep["model"].endswith(card["model_version"])


def test_released_model_scores_any_format_and_explains_every_row():
    raw = synthetic_tracks(n_animals=2, days=3)
    raw.loc[3, "lat"] = 200.0                                               # one invalid row
    res = score_table(raw)
    rows = res["results"]
    assert len(rows) == len(raw) and [r["source_row"] for r in rows] == list(range(len(raw)))
    assert rows[3]["data_quality"] == "invalid_coordinates" and rows[3]["classification"] == "not_scored"
    scored = [r for r in rows if r["anomaly_score"] is not None]
    assert scored and {r["classification"] for r in scored} <= {"normal", "unusual", "anomalous"}
    for r in scored:
        assert r["model_version"] == f"{DEFAULT_MODEL_NAME} {DEFAULT_MODEL_VERSION}"
        assert len(r["top_deviations"]) == 3 and r["features"]["window_end_utc"]
        assert r["species_reference"] in {"self", "global"}                   # Asian elephant is not in training
        assert r["pattern"] is None or "fire" not in r["pattern"]
    assert "never indicates a fire" in res["summary"]["interpretation"]
