"""Bridge to the trained wildlife-movement anomaly model in ai_engine/ (repository root).

The ML code lives outside backend/ so training stays separate from serving; this module only loads the
verified artefact (SHA-256 checked against its model card) and calls ai_engine.inference. Imports are lazy, so the
API still starts, and /health reports the model as not connected, if pandas/scikit-learn or the artefact are missing.
"""
from __future__ import annotations

import sys
from functools import lru_cache
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[3]        # backend/app/services/wildlife_ml.py -> repository root


def _ensure_path() -> None:
    if str(REPO_ROOT) not in sys.path:
        sys.path.insert(0, str(REPO_ROOT))


@lru_cache(maxsize=1)
def model():
    """(artefact, model card) of the configured model version. Raises if it cannot be loaded or verified."""
    _ensure_path()
    from ai_engine.inference.predict import load_model
    return load_model()


def status() -> tuple[bool, str]:
    try:
        _, card = model()
    except Exception as exc:  # noqa: BLE001 - any failure means "not connected", with the reason
        return False, f"ML model not loaded ({type(exc).__name__}: {str(exc)[:120]})"
    sp = card["training_data"]["species"]
    n_sets = len(card["training_data"].get("datasets", [])) or 1
    species = ", ".join(sp) if len(sp) <= 3 else f"{len(sp)} species from {n_sets} public datasets"
    return True, (f"{card['model_name']} {card['model_version']} (Isolation Forest trained on real GPS telemetry of "
                  f"{species}) serves /ml/wildlife/score. Demo-snapshot scores are seeded; simulation runs use the "
                  "rule-based detector.")


def score(raw, **options) -> dict:
    _ensure_path()
    from ai_engine.inference.predict import score_table
    return score_table(raw, model=model(), **options)


def read_upload(data: bytes, sep: str | None):
    """An uploaded CSV/TSV as a DataFrame: tolerates a BOM, Windows-1252 text and ; | tab separators."""
    _ensure_path()
    from ai_engine.pipeline import read_delimited
    return read_delimited(data, sep)


def schema_error_type():
    _ensure_path()
    from ai_engine.preprocessing.schema import SchemaError
    return SchemaError


def evaluation_summary(version: str) -> dict | None:
    import json
    p = REPO_ROOT / "ai_engine" / "reports" / f"evaluation_{version}.json"
    if not p.exists():
        return None
    r = json.loads(p.read_text(encoding="utf-8"))
    a, b = r.get("A_heldout_real", {}), r.get("B_synthetic_injection", {})
    out = {"heldout_real": {k: a.get(k) for k in ("what", "test_individuals", "windows", "unusual_or_above_rate",
                                                  "anomalous_rate", "expected_if_no_shift")},
           "synthetic_injection": {"what": b.get("what"), "overall": b.get("overall"),
                                   "per_kind_roc_auc": {k: v.get("roc_auc") for k, v in b.get("per_kind", {}).items()}}}
    c = r.get("C_firms_weak_validation")
    if c:
        mw = c["out_of_fold_all_animals"]["lookback_24h"].get("mann_whitney_near_gt_far", {})
        out["firms_weak_validation"] = {"what": c["what"], "out_of_fold_mann_whitney_p": mw.get("p_value"),
                                        "conclusion": "no reliable association between anomaly scores and nearby "
                                                      "satellite fire detections in this data"
                                        if mw.get("p_value", 1) > 0.05 else "scores higher near fire detections"}
    return out
