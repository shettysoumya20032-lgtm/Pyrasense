"""C.5 — anomaly state machine. The ONE place that decides system transitions.

System transitions only move forward:
    detected -> investigating -> corroborated -> potential_fire
`verified_incident` and `dismissed` are set only by operator actions (a person or
'operator_policy') and are final. An animal anomaly is never a fire on its own.
"""
from __future__ import annotations

from collections.abc import Iterable

FINAL = ("verified_incident", "dismissed")
LEVEL = {"detected": 0, "investigating": 1, "corroborated": 2, "potential_fire": 3}
FIRE_SIGN_MIN_CONF = 0.5


def _get(x, key):
    return x[key] if isinstance(x, dict) else getattr(x, key)


def next_state(state: str, evidence: Iterable, detections: Iterable = (), has_requests: bool = False) -> str:
    """Return the state the anomaly should be in after an evidence/request change.

    evidence: items with kind, stance; detections: capture detections (label_kind, confidence)
    from captures linked to the anomaly.
    """
    if state in FINAL:
        return state
    evidence = list(evidence)
    derived = "detected"
    if has_requests:
        derived = "investigating"
    corroborated = any(_get(e, "kind") != "movement" and _get(e, "stance") == "supports" for e in evidence)
    if corroborated:
        derived = "corroborated"
        fire_sign = (
            any(_get(e, "kind") in ("thermal", "satellite") and _get(e, "stance") == "supports" for e in evidence)
            or any(_get(d, "label_kind") == "fire_sign" and _get(d, "confidence") >= FIRE_SIGN_MIN_CONF
                   for d in detections)
        )
        if fire_sign:
            derived = "potential_fire"
    return derived if LEVEL[derived] > LEVEL[state] else state


def can_verify(state: str) -> bool:
    return state in ("potential_fire", "corroborated")


def can_dismiss(state: str) -> bool:
    return state not in FINAL
