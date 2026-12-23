"""S.4.5 — species baselines from a 7-day (1,008-tick) no-fire run of the herd and camera-trap models.

    python -m app.services.sim.warmup
"""
from __future__ import annotations

import uuid

import numpy as np
from sqlalchemy import delete
from sqlalchemy.orm import Session

from ... import db as dbmod
from ...config import get_settings
from ...models import SpeciesBaseline
from ..common import audit
from . import cameras as cammod
from . import wildlife
from .params import effective_params
from .world import cameras_json, herds_json

TICKS = 1008
SEED = 0


class _WarmupRun:
    """Just enough of a Run for the herd and camera-trap models."""

    def __init__(self, herd_rows, cam_rows, params):
        self.seed, self.params, self.disturbances = SEED, params, []
        self.herds = wildlife.init_herds(SEED, herd_rows)
        self.species_list = sorted({h["species"] for h in self.herds})
        self.cameras = [c for c in cammod.init_cameras(cam_rows, {}) if c["kind"] == "camera_trap"]
        for c in self.cameras:
            c["status"], c["sampling"] = "online", "normal"
        self.requests, self.captures, self.observations = [], [], []
        self._n = 0

    def next_id(self, prefix):
        self._n += 1
        return f"{prefix}-warm-{self._n}"

    def emit(self, *a, **k):
        pass


def compute_baselines(herd_rows: list[dict], cam_rows: list[dict], params: dict | None = None) -> dict:
    params = params or effective_params({})
    run = _WarmupRun(herd_rows, cam_rows, params)
    no_fire = np.array([], dtype=int)
    counts = {s: 0 for s in run.species_list}
    for tick in range(1, TICKS + 1):
        wildlife.step_herds(run, tick, no_fire, 0.0, tick * 10 - 5)
        obs: list = []
        for cam in run.cameras:
            cammod.detect_animals(run, tick, cam, obs)
        for o in obs:
            # The baseline counts what the camera reports, mislabels included, like the detector sees it.
            counts[o["species"]] = counts.get(o["species"], 0) + o["count"]
        run.captures.clear()
        run.observations.clear()
    out = {}
    for species in run.species_list:
        out[species] = {"per_day": round(counts.get(species, 0) / 7, 3),
                        "ranges": [h["home_range"] for h in run.herds if h["species"] == species]}
    return out


def run_warmup(session: Session, sid: str) -> dict:
    result = compute_baselines(herds_json(session, sid), cameras_json(session, sid))
    session.execute(delete(SpeciesBaseline).where(SpeciesBaseline.scenario_id == sid,
                                                  SpeciesBaseline.method == "simulated_warmup"))
    for species, b in result.items():
        session.add(SpeciesBaseline(id=f"BL-warm-{uuid.uuid5(uuid.NAMESPACE_URL, sid + species).hex[:8]}",
                                    scenario_id=sid, species=species, baseline_detections_per_day=b["per_day"],
                                    usual_range=b["ranges"], period_start_utc=None, period_end_utc=None,
                                    method="simulated_warmup", provenance="simulated"))
    audit(session, actor="system", action="warmup", entity_type="scenario", entity_id=sid,
          after={s: b["per_day"] for s, b in result.items()})
    return result


def main() -> None:
    s = get_settings()
    with dbmod.SessionLocal() as session:
        with session.begin():
            result = run_warmup(session, s.scenario_id)
    for species, b in result.items():
        print(f"{species:24s} {b['per_day']:8.2f} detections/day  ({len(b['ranges'])} range polygon(s))")


if __name__ == "__main__":
    main()
