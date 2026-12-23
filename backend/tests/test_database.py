"""Part H — database and loader checks."""
from __future__ import annotations

from sqlalchemy import func, inspect, select

from app import db as dbmod
from app.config import get_settings
from app.models import (Asset, Camera, EvidenceItem, FireObservation, InvestigationStep, SimConfig, SpeciesBaseline,
                        TerrainCell, Unit, WeatherHour, WildlifeAnomaly, WildlifeHerd, Zone)
from app.services import loader, seed

from .conftest import SID


def count(s, model, *where):
    return s.scalar(select(func.count()).select_from(model).where(*where))


def snapshot_counts(s) -> dict:
    return {
        "terrain": count(s, TerrainCell, TerrainCell.scenario_id == SID),
        "weather": count(s, WeatherHour, WeatherHour.scenario_id == SID),
        "fire_hist": count(s, FireObservation, FireObservation.provenance == "historical"),
        "fire_sim": count(s, FireObservation, FireObservation.provenance == "simulated"),
        "cameras": count(s, Camera), "units": count(s, Unit), "zones": count(s, Zone), "assets": count(s, Asset),
        "herds": count(s, WildlifeHerd), "configs": count(s, SimConfig, SimConfig.id.not_like("TEST-%")),
        "anomalies": count(s, WildlifeAnomaly, WildlifeAnomaly.run_id.is_(None)),
        "steps": count(s, InvestigationStep, InvestigationStep.anomaly_id.in_(
            select(WildlifeAnomaly.id).where(WildlifeAnomaly.run_id.is_(None)))),
    }


# configs: the spec's CFG-DEMO-NE plus CFG-WIND-SHIFT (12th-hour mission; documented deviation).
EXPECTED = {"terrain": 4096, "weather": 1416, "fire_hist": 1, "fire_sim": 3, "cameras": 13, "units": 7, "zones": 4,
            "assets": 3, "herds": 5, "configs": 2, "anomalies": 4, "steps": 28}


def test_migration_created_every_table(db_url):
    names = set(inspect(dbmod.engine).get_table_names())
    assert len(names - {"alembic_version"}) == 40


def test_counts_after_load(session, reset_snapshot):
    assert snapshot_counts(session) == EXPECTED


def test_warmup_baselines(session):
    rows = session.scalars(select(SpeciesBaseline).where(SpeciesBaseline.method == "simulated_warmup")).all()
    assert sorted(b.species for b in rows) == ["Asian elephant", "Chital (spotted deer)", "Gaur (Indian bison)",
                                               "Wild boar"]
    assert all(b.baseline_detections_per_day > 0 and b.usual_range for b in rows)


def test_each_anomaly_has_exactly_seven_steps(session, reset_snapshot):
    for a in session.scalars(select(WildlifeAnomaly)):
        assert count(session, InvestigationStep, InvestigationStep.anomaly_id == a.id) == 7


def test_loader_and_seed_are_idempotent(session, reset_snapshot):
    for _ in range(2):
        with dbmod.SessionLocal() as s, s.begin():
            loader.load(s, get_settings().data_path, SID)
        with dbmod.SessionLocal() as s, s.begin():
            seed.seed(s, SID)
    with dbmod.SessionLocal() as s:
        assert snapshot_counts(s) == EXPECTED


def test_provenance_everywhere(session, reset_snapshot):
    for table in dbmod.Base.metadata.sorted_tables:
        if "provenance" not in table.c:
            continue
        nulls = session.scalar(select(func.count()).select_from(table).where(table.c.provenance.is_(None)))
        assert nulls == 0, table.name
    for model in (Camera, Unit, Zone, Asset, WildlifeHerd, WildlifeAnomaly, EvidenceItem, SimConfig):
        bad = session.scalar(select(func.count()).select_from(model).where(model.provenance != "simulated"))
        assert bad == 0, model.__tablename__
    assert count(session, TerrainCell, TerrainCell.provenance != "observed") == 0
    assert count(session, WeatherHour, WeatherHour.provenance != "modelled") == 0


def test_cameras_only(session, reset_snapshot):
    kinds = set(session.scalars(select(Camera.kind)))
    assert kinds <= {"camera_trap", "thermal_camera"}
    ev_kinds = set(session.scalars(select(EvidenceItem.kind)))
    assert not ev_kinds & {"smoke", "temperature"}
    statuses = [c.status for c in session.scalars(select(Camera))]
    assert (statuses.count("online"), statuses.count("idle"), statuses.count("no_response"),
            statuses.count("offline")) == (8, 2, 2, 1)


def test_terrain_is_row_major_and_real(session):
    cells = session.scalars(select(TerrainCell).order_by(TerrainCell.row, TerrainCell.col)).all()
    assert all(c.row * 64 + c.col == i for i, c in enumerate(cells))
    assert all(0 <= c.hillshade <= 1 and 0 <= c.aspect_deg < 360 for c in cells)
    for c in cells:
        total = sum(getattr(c, k) for k in loader.FRACTIONS)
        assert abs(total - 1) < 1e-3
