"""Domain adaptation (training/adapt.py). Synthetic tracks exercise the CODE only, never model performance."""
from argparse import Namespace

import numpy as np
import pytest

from ai_engine.inference.predict import score_table
from ai_engine.models.anomaly import fit_estimator, fit_reference, load_artifact, resolve_reference, scale
from ai_engine.pipeline import prepare
from ai_engine.training.adapt import adapt, augment_forest, build_parser, target_reference
from ai_engine.training.train import train

from .conftest import synthetic_tracks


def _windows(**kw):
    prep = prepare(synthetic_tracks(**kw), {"animal_id": "collar"})
    return prep.windows[prep.windows.scorable].reset_index(drop=True)


def test_augment_keeps_base_trees_and_does_not_mutate_base():
    w = _windows(n_animals=4, days=6, seed=1)
    ref = fit_reference(w)
    used, _ = resolve_reference(w, ref)
    Z = scale(w, used)
    base = fit_estimator(Z, seed=0, n_estimators=40)
    before = base.score_samples(Z)
    est = augment_forest(base, Z, target_trees=25, seed=7)
    assert len(base.estimators_) == 40 and np.array_equal(base.score_samples(Z), before)
    assert len(est.estimators_) == 65 and est.max_samples_ == base.max_samples_
    for a, b in zip(base.estimators_, est.estimators_[:40]):
        assert np.array_equal(a.tree_.threshold, b.tree_.threshold)
    assert augment_forest(base, Z, 0, seed=7).estimators_ is not base.estimators_      # always a copy
    with pytest.raises(ValueError, match="too few"):
        augment_forest(base, Z[:100], target_trees=5, seed=7)


def test_target_reference_overrides_target_species_and_keeps_base_ones():
    base_ref = fit_reference(_windows(species="Loxodonta africana", seed=2))
    target = _windows(species="Gaur", seed=3)
    ref = target_reference(base_ref, target)
    assert ref["Loxodonta africana"] == base_ref["Loxodonta africana"]
    assert ref["Gaur"]["n_windows"] == len(target) and ref["__global__"]["n_windows"] == len(target)


@pytest.fixture()
def base_model(tmp_path):
    src = tmp_path / "base.csv"
    synthetic_tracks(n_animals=6, days=12, seed=1, species="Loxodonta africana").to_csv(src, index=False)
    args = Namespace(data=str(src), version="b", name="m", map=["animal_id=collar"], default_species=None, crs=None,
                     tz="UTC", single_track=False, max_gap_min=120, test_individuals=None, seed=42,
                     output_dir=tmp_path / "models")
    train(args)
    return tmp_path / "models" / "m" / "b"


def test_adapt_end_to_end(tmp_path, base_model):
    tgt = synthetic_tracks(n_animals=3, days=10, seed=5, species="Gaur", lat0=11.4)
    src = tmp_path / "target.csv"
    tgt.to_csv(src, index=False)
    args = build_parser().parse_args(["--data", str(src), "--version", "a", "--name", "m", "--base", str(base_model),
                                      "--map", "animal_id=collar", "--target-trees", "50",
                                      "--output-dir", str(tmp_path / "models")])
    card = adapt(args)
    art, card2 = load_artifact(tmp_path / "models" / "m" / "a")
    base_art, base_card = load_artifact(base_model)
    assert card2 == {**card, **{k: card2[k] for k in ("artifact_file", "artifact_sha256", "artifact_bytes")}}
    assert card["adapted_from"]["artifact_sha256"] == base_card["artifact_sha256"]
    assert card["split"]["strategy"] == "chronological" and card["adaptation"]["target_trees_used"] == 50
    assert len(art["estimator"].estimators_) == len(base_art["estimator"].estimators_) + 50
    assert {"Loxodonta africana", "Gaur", "__global__"} <= set(art["reference"])
    assert card["training_data"]["species"] == ["Gaur"]
    res = score_table(tgt, model=(art, card), mapping={"animal_id": "collar"})
    scored = [r for r in res["results"] if r["anomaly_score"] is not None]
    assert scored and {r["species_reference"] for r in scored} == {"trained"}    # Gaur is now a trained species
    with pytest.raises(FileExistsError):
        adapt(args)                                                               # never overwrites a version


def test_runner_decision_rule():
    from ai_engine.adapt_my_data import decide

    def r(rate, pr):
        return {"unusual_or_above_rate": rate, "synthetic_pr_auc": pr}

    def study(base, adapted, scratch, align=None):
        return {"budgets": [{"results": {"base": base, "align": align or adapted, "adapted": adapted,
                                         "scratch": scratch}}]}
    assert decide(study(r(.04, .30), r(.05, .40), r(.05, .41)))[0] is True
    assert decide(study(r(.04, .30), r(.01, .40), r(.05, .41)))[0] is False          # not calibrated
    assert decide(study(r(.04, .30), r(.05, .25), r(.05, .26)))[0] is False          # worse than base
    ok, why = decide(study(r(.04, .30), r(.05, .40), r(.05, .50)))
    assert ok and any("from-scratch" in w for w in why)


def test_adapt_falls_back_to_alignment_with_little_data(tmp_path, base_model):
    src = tmp_path / "small.csv"
    synthetic_tracks(n_animals=2, days=3, seed=6, species="Gaur").to_csv(src, index=False)
    args = build_parser().parse_args(["--data", str(src), "--version", "s", "--name", "m", "--base", str(base_model),
                                      "--map", "animal_id=collar", "--output-dir", str(tmp_path / "models")])
    card = adapt(args)
    assert card["adaptation"]["target_trees_used"] == 0 and "no new trees" in card["adaptation"]["note"]
    art, _ = load_artifact(tmp_path / "models" / "m" / "s")
    assert len(art["estimator"].estimators_) == card["algorithm"]["params"]["base_trees"]
    assert card["algorithm"]["params"]["n_estimators"] == card["algorithm"]["params"]["base_trees"]
