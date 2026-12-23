"""S.2 — counter-based random streams.

Draws are keyed by (entity, tick, purpose), never by how many numbers were drawn
before, so two variants of a comparison see the same random number for the same
event and stay identical until a policy decision changes something.
"""
from __future__ import annotations

import numpy as np

STREAM = {"weather": 1, "herd": 2, "camera": 3, "satellite": 4, "disturbance": 5, "misc": 9}

# Purpose keys used with the "camera" stream (the herd index is the purpose for animal detections).
SMOKE, FOG, PERSON, THERMAL, THERMAL_FALSE = 1000, 1001, 1002, 2000, 2001


def rng(seed: int, stream: str, *keys: int) -> np.random.Generator:
    return np.random.default_rng([int(seed), STREAM[stream], *(int(k) for k in keys)])
