"""Herds, observations, baselines, anomalies, evidence, alerts and incidents."""
from __future__ import annotations

from datetime import datetime

from sqlalchemy import CheckConstraint, Float, ForeignKey, Index, Integer, SmallInteger, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base, JSONType, UTCDateTime, check_in, provenance_check

ANOMALY_STATES = ("detected", "investigating", "corroborated", "dismissed", "potential_fire", "verified_incident")
DISMISS_REASONS = ("Human activity", "Predator presence", "Weather event", "Normal seasonal movement",
                   "Camera or model error")
STEP_LABELS = ("Anomaly detected", "Nearby devices identified", "Monitoring requested", "Device response received",
               "Evidence analysed", "Event classified", "Operator notified")


class WildlifeHerd(Base):
    __tablename__ = "wildlife_herds"
    __table_args__ = (provenance_check(),)
    id: Mapped[str] = mapped_column(Text, primary_key=True)
    scenario_id: Mapped[str] = mapped_column(ForeignKey("scenarios.scenario_id", ondelete="CASCADE"), index=True)
    ordinal: Mapped[int] = mapped_column(SmallInteger, default=0)
    species: Mapped[str] = mapped_column(Text)
    group_size: Mapped[int] = mapped_column(SmallInteger)
    home_center_row: Mapped[float] = mapped_column(Float)
    home_center_col: Mapped[float] = mapped_column(Float)
    home_range: Mapped[list] = mapped_column(JSONType)
    start_row: Mapped[float] = mapped_column(Float)
    start_col: Mapped[float] = mapped_column(Float)
    provenance: Mapped[str] = mapped_column(Text, default="simulated")


class WildlifeObservation(Base):
    __tablename__ = "wildlife_observations"
    __table_args__ = (
        check_in("source", "source", ("camera_trap", "thermal_camera", "patrol")),
        provenance_check(),
        Index("ix_wobs_time", "run_id", "observed_at_utc"),
        Index("ix_wobs_run_tick", "run_id", "tick"),
    )
    id: Mapped[str] = mapped_column(Text, primary_key=True)
    run_id: Mapped[str | None] = mapped_column(ForeignKey("sim_runs.id", ondelete="CASCADE"))
    tick: Mapped[int | None] = mapped_column(Integer)
    scenario_id: Mapped[str] = mapped_column(ForeignKey("scenarios.scenario_id", ondelete="CASCADE"), index=True)
    source: Mapped[str] = mapped_column(Text)
    camera_id: Mapped[str | None] = mapped_column(ForeignKey("cameras.id"), index=True)
    capture_id: Mapped[str | None] = mapped_column(ForeignKey("camera_captures.id"), index=True)
    observed_at_utc: Mapped[datetime] = mapped_column(UTCDateTime)
    row: Mapped[int] = mapped_column(SmallInteger)
    col: Mapped[int] = mapped_column(SmallInteger)
    species: Mapped[str | None] = mapped_column(Text)
    species_confidence: Mapped[float | None] = mapped_column(Float)
    count: Mapped[int] = mapped_column(SmallInteger, default=1)
    heading_deg: Mapped[float | None] = mapped_column(Float)
    truth_herd_id: Mapped[str | None] = mapped_column(ForeignKey("wildlife_herds.id"), index=True)  # evaluation only
    provenance: Mapped[str] = mapped_column(Text, default="simulated")


class SpeciesBaseline(Base):
    __tablename__ = "species_baselines"
    __table_args__ = (
        check_in("method", "method", ("demo_seed", "simulated_warmup")),
        UniqueConstraint("scenario_id", "species", "method", name="uq_species_baselines_scenario_species_method"),
        provenance_check(),
    )
    id: Mapped[str] = mapped_column(Text, primary_key=True)
    scenario_id: Mapped[str] = mapped_column(ForeignKey("scenarios.scenario_id", ondelete="CASCADE"), index=True)
    species: Mapped[str] = mapped_column(Text)
    baseline_detections_per_day: Mapped[float] = mapped_column(Float)
    usual_range: Mapped[list] = mapped_column(JSONType)  # list of polygons
    period_start_utc: Mapped[datetime | None] = mapped_column(UTCDateTime)
    period_end_utc: Mapped[datetime | None] = mapped_column(UTCDateTime)
    method: Mapped[str] = mapped_column(Text)
    provenance: Mapped[str] = mapped_column(Text, default="simulated")


class WildlifeAnomaly(Base):
    __tablename__ = "wildlife_anomalies"
    __table_args__ = (
        check_in("state", "state", ANOMALY_STATES),
        check_in("pattern", "pattern", ("displacement", "aggregation", "direction_change", "activity_spike")),
        CheckConstraint("anomaly_score BETWEEN 0 AND 1", name="score_range"),
        provenance_check(),
    )
    id: Mapped[str] = mapped_column(Text, primary_key=True)
    run_id: Mapped[str | None] = mapped_column(ForeignKey("sim_runs.id", ondelete="CASCADE"), index=True)
    scenario_id: Mapped[str] = mapped_column(ForeignKey("scenarios.scenario_id", ondelete="CASCADE"), index=True)
    title: Mapped[str] = mapped_column(Text)
    state: Mapped[str] = mapped_column(Text)
    species: Mapped[str | None] = mapped_column(Text)
    species_confidence: Mapped[float | None] = mapped_column(Float)
    detections: Mapped[int] = mapped_column(Integer)
    baseline_detections_per_day: Mapped[float] = mapped_column(Float)
    heading_deg: Mapped[float | None] = mapped_column(Float)
    speed_m_s: Mapped[float | None] = mapped_column(Float)
    anomaly_score: Mapped[float] = mapped_column(Float)
    pattern: Mapped[str] = mapped_column(Text)
    row: Mapped[int] = mapped_column(SmallInteger)
    col: Mapped[int] = mapped_column(SmallInteger)
    track: Mapped[list] = mapped_column(JSONType)
    baseline_range: Mapped[list] = mapped_column(JSONType)
    first_seen_utc: Mapped[datetime] = mapped_column(UTCDateTime)
    last_seen_utc: Mapped[datetime] = mapped_column(UTCDateTime)
    first_seen_tick: Mapped[int | None] = mapped_column(Integer)
    dismiss_reason: Mapped[str | None] = mapped_column(Text)
    model_name: Mapped[str | None] = mapped_column(Text)
    model_version: Mapped[str | None] = mapped_column(Text)
    provenance: Mapped[str] = mapped_column(Text)


class AnomalyCamera(Base):
    __tablename__ = "anomaly_cameras"
    anomaly_id: Mapped[str] = mapped_column(ForeignKey("wildlife_anomalies.id", ondelete="CASCADE"), primary_key=True)
    camera_id: Mapped[str] = mapped_column(ForeignKey("cameras.id"), primary_key=True)
    distance_m: Mapped[float] = mapped_column(Float)
    ordinal: Mapped[int] = mapped_column(SmallInteger)


class EvidenceItem(Base):
    __tablename__ = "evidence_items"
    __table_args__ = (
        check_in("kind", "kind", ("movement", "camera", "thermal", "satellite")),
        check_in("stance", "stance", ("supports", "contradicts", "neutral")),
        CheckConstraint("confidence BETWEEN 0 AND 1", name="confidence_range"),
        provenance_check(),
    )
    anomaly_id: Mapped[str] = mapped_column(ForeignKey("wildlife_anomalies.id", ondelete="CASCADE"), primary_key=True)
    id: Mapped[str] = mapped_column(Text, primary_key=True)
    seq: Mapped[int] = mapped_column(SmallInteger, default=0)  # numeric order of E1, E2, ... E10
    source: Mapped[str] = mapped_column(Text)
    kind: Mapped[str] = mapped_column(Text)
    capture_id: Mapped[str | None] = mapped_column(ForeignKey("camera_captures.id"), index=True)
    fire_observation_id: Mapped[str | None] = mapped_column(ForeignKey("fire_observations.id"), index=True)
    sim_satellite_detection_id: Mapped[str | None] = mapped_column(ForeignKey("sim_satellite_detections.id"), index=True)
    timestamp_utc: Mapped[datetime] = mapped_column(UTCDateTime)
    confidence: Mapped[float] = mapped_column(Float)
    stance: Mapped[str] = mapped_column(Text)
    summary: Mapped[str] = mapped_column(Text)
    provenance: Mapped[str] = mapped_column(Text)


class InvestigationStep(Base):
    __tablename__ = "investigation_steps"
    __table_args__ = (
        CheckConstraint("step BETWEEN 1 AND 7", name="step_range"),
        check_in("status", "status", ("done", "active", "pending", "skipped")),
        CheckConstraint("actor IS NULL OR actor IN ('system','operator','operator_policy')", name="actor"),
    )
    anomaly_id: Mapped[str] = mapped_column(ForeignKey("wildlife_anomalies.id", ondelete="CASCADE"), primary_key=True)
    step: Mapped[int] = mapped_column(SmallInteger, primary_key=True)
    label: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(Text)
    at_utc: Mapped[datetime | None] = mapped_column(UTCDateTime)
    actor: Mapped[str | None] = mapped_column(Text)
    note: Mapped[str | None] = mapped_column(Text)


class FireAlert(Base):
    __tablename__ = "fire_alerts"
    __table_args__ = (
        check_in("source_kind", "source_kind", ("wildlife_anomaly", "camera", "thermal", "satellite")),
        check_in("state", "state", ("potential_fire", "verified_incident", "dismissed")),
        provenance_check(),
    )
    id: Mapped[str] = mapped_column(Text, primary_key=True)
    run_id: Mapped[str | None] = mapped_column(ForeignKey("sim_runs.id", ondelete="CASCADE"), index=True)
    source_kind: Mapped[str] = mapped_column(Text)
    anomaly_id: Mapped[str | None] = mapped_column(ForeignKey("wildlife_anomalies.id"), index=True)
    capture_id: Mapped[str | None] = mapped_column(ForeignKey("camera_captures.id"), index=True)
    sim_satellite_detection_id: Mapped[str | None] = mapped_column(ForeignKey("sim_satellite_detections.id"), index=True)
    row: Mapped[int] = mapped_column(SmallInteger)
    col: Mapped[int] = mapped_column(SmallInteger)
    raised_tick: Mapped[int | None] = mapped_column(Integer)
    raised_at_utc: Mapped[datetime] = mapped_column(UTCDateTime)
    state: Mapped[str] = mapped_column(Text)
    resolved_tick: Mapped[int | None] = mapped_column(Integer)
    resolved_by: Mapped[str | None] = mapped_column(Text)
    dismiss_reason: Mapped[str | None] = mapped_column(Text)
    provenance: Mapped[str] = mapped_column(Text, default="simulated")


class Incident(Base):
    __tablename__ = "incidents"
    __table_args__ = (check_in("status", "status", ("active", "contained", "closed")), provenance_check())
    id: Mapped[str] = mapped_column(Text, primary_key=True)
    run_id: Mapped[str | None] = mapped_column(ForeignKey("sim_runs.id", ondelete="CASCADE"), index=True)
    alert_id: Mapped[str] = mapped_column(ForeignKey("fire_alerts.id"), unique=True)
    anomaly_id: Mapped[str | None] = mapped_column(ForeignKey("wildlife_anomalies.id"), index=True)
    verified_tick: Mapped[int | None] = mapped_column(Integer)
    verified_at_utc: Mapped[datetime] = mapped_column(UTCDateTime)
    verified_by: Mapped[str] = mapped_column(Text)
    row: Mapped[int] = mapped_column(SmallInteger)
    col: Mapped[int] = mapped_column(SmallInteger)
    status: Mapped[str] = mapped_column(Text, default="active")
    note: Mapped[str | None] = mapped_column(Text)
    provenance: Mapped[str] = mapped_column(Text, default="simulated")
