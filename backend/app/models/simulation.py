"""Simulation engine tables: configs, runs, frames, events, metrics, comparisons."""
from __future__ import annotations

from datetime import datetime

from sqlalchemy import BigInteger, CheckConstraint, Float, ForeignKey, Index, Integer, SmallInteger, Text
from sqlalchemy.orm import Mapped, mapped_column

from ..db import BigIntPK, Base, JSONType, UTCDateTime, check_in, provenance_check, utcnow

ACTIONS = ("request_monitoring", "verify", "dismiss", "dispatch", "set_strategy", "disrupt")


class SimConfig(Base):
    __tablename__ = "sim_configs"
    __table_args__ = (
        CheckConstraint("duration_min BETWEEN 60 AND 1440", name="duration_range"),
        CheckConstraint("step_seconds = 600", name="step_600"),
        provenance_check(),
    )
    id: Mapped[str] = mapped_column(Text, primary_key=True)
    scenario_id: Mapped[str] = mapped_column(ForeignKey("scenarios.scenario_id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(Text)
    description: Mapped[str] = mapped_column(Text, default="")
    start_utc: Mapped[datetime] = mapped_column(UTCDateTime)
    duration_min: Mapped[int] = mapped_column(Integer)
    step_seconds: Mapped[int] = mapped_column(Integer, default=600)
    ignitions: Mapped[list] = mapped_column(JSONType)
    disturbances: Mapped[list] = mapped_column(JSONType, default=list)
    disruptions: Mapped[list] = mapped_column(JSONType, default=list)   # Wind Shift: scheduled disruptions
    weather: Mapped[dict] = mapped_column(JSONType, default=lambda: {"mode": "era5"})
    unit_overrides: Mapped[dict] = mapped_column(JSONType, default=dict)
    camera_overrides: Mapped[dict] = mapped_column(JSONType, default=dict)
    params: Mapped[dict] = mapped_column(JSONType, default=dict)
    policy: Mapped[dict] = mapped_column(JSONType)
    seed: Mapped[int] = mapped_column(BigInteger)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    provenance: Mapped[str] = mapped_column(Text, default="simulated")


class SimRun(Base):
    __tablename__ = "sim_runs"
    __table_args__ = (
        check_in("mode", "mode", ("batch", "interactive")),
        check_in("status", "status", ("running", "paused", "done", "failed")),
        provenance_check(),
    )
    id: Mapped[str] = mapped_column(Text, primary_key=True)
    config_id: Mapped[str] = mapped_column(ForeignKey("sim_configs.id", ondelete="CASCADE"), index=True)
    mode: Mapped[str] = mapped_column(Text)
    policy: Mapped[dict] = mapped_column(JSONType)
    params: Mapped[dict] = mapped_column(JSONType)
    seed: Mapped[int] = mapped_column(BigInteger)
    engine_version: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(Text)
    current_tick: Mapped[int] = mapped_column(Integer, default=0)
    total_ticks: Mapped[int] = mapped_column(Integer)
    fire_arrival_min: Mapped[list | None] = mapped_column(JSONType)
    error: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    finished_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    provenance: Mapped[str] = mapped_column(Text, default="simulated")


class SimSatelliteDetection(Base):
    __tablename__ = "sim_satellite_detections"
    __table_args__ = (
        check_in("satellite", "satellite", ("Terra", "Aqua")),
        provenance_check(),
        Index("ix_sim_sat_run_tick", "run_id", "tick"),
    )
    id: Mapped[str] = mapped_column(Text, primary_key=True)
    run_id: Mapped[str] = mapped_column(ForeignKey("sim_runs.id", ondelete="CASCADE"))
    tick: Mapped[int] = mapped_column(Integer)
    timestamp_utc: Mapped[datetime] = mapped_column(UTCDateTime)
    satellite: Mapped[str] = mapped_column(Text)
    row: Mapped[int] = mapped_column(SmallInteger)
    col: Mapped[int] = mapped_column(SmallInteger)
    footprint: Mapped[list] = mapped_column(JSONType)
    confidence_pct: Mapped[float] = mapped_column(Float)
    frp_mw: Mapped[float] = mapped_column(Float)
    provenance: Mapped[str] = mapped_column(Text, default="simulated")


class SimFrame(Base):
    __tablename__ = "sim_frames"
    run_id: Mapped[str] = mapped_column(ForeignKey("sim_runs.id", ondelete="CASCADE"), primary_key=True)
    tick: Mapped[int] = mapped_column(Integer, primary_key=True)
    t_min: Mapped[int] = mapped_column(Integer)
    timestamp_utc: Mapped[datetime] = mapped_column(UTCDateTime)
    weather: Mapped[dict] = mapped_column(JSONType)
    burning_cells: Mapped[int] = mapped_column(Integer)
    burned_cells: Mapped[int] = mapped_column(Integer)
    line_cells: Mapped[int] = mapped_column(Integer)
    herds: Mapped[list] = mapped_column(JSONType)
    units: Mapped[list] = mapped_column(JSONType)
    cameras: Mapped[list] = mapped_column(JSONType)


class SimEvent(Base):
    __tablename__ = "sim_events"
    __table_args__ = (Index("ix_sim_events", "run_id", "tick"),)
    id: Mapped[int] = mapped_column(BigIntPK, primary_key=True, autoincrement=True)
    run_id: Mapped[str] = mapped_column(ForeignKey("sim_runs.id", ondelete="CASCADE"))
    tick: Mapped[int] = mapped_column(Integer)
    t_min: Mapped[int] = mapped_column(Integer)
    kind: Mapped[str] = mapped_column(Text)
    entity_type: Mapped[str | None] = mapped_column(Text)
    entity_id: Mapped[str | None] = mapped_column(Text)
    row: Mapped[int | None] = mapped_column(SmallInteger)
    col: Mapped[int | None] = mapped_column(SmallInteger)
    payload: Mapped[dict] = mapped_column(JSONType, default=dict)


class SimOperatorAction(Base):
    __tablename__ = "sim_operator_actions"
    __table_args__ = (
        check_in("action", "action", ACTIONS),
        Index("ix_sim_actions_run_tick", "run_id", "tick"),
    )
    id: Mapped[int] = mapped_column(BigIntPK, primary_key=True, autoincrement=True)
    run_id: Mapped[str] = mapped_column(ForeignKey("sim_runs.id", ondelete="CASCADE"))
    tick: Mapped[int] = mapped_column(Integer)
    action: Mapped[str] = mapped_column(Text)
    target_id: Mapped[str] = mapped_column(Text)
    payload: Mapped[dict] = mapped_column(JSONType, default=dict)
    actor: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


class SimMetric(Base):
    __tablename__ = "sim_metrics"
    run_id: Mapped[str] = mapped_column(ForeignKey("sim_runs.id", ondelete="CASCADE"), primary_key=True)
    metric: Mapped[str] = mapped_column(Text, primary_key=True)
    value: Mapped[float | None] = mapped_column(Float)
    unit: Mapped[str] = mapped_column(Text)
    detail: Mapped[dict | None] = mapped_column(JSONType)


class SimComparison(Base):
    __tablename__ = "sim_comparisons"
    __table_args__ = (check_in("status", "status", ("running", "done", "failed")),)
    id: Mapped[str] = mapped_column(Text, primary_key=True)
    config_id: Mapped[str] = mapped_column(ForeignKey("sim_configs.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(Text)
    seeds: Mapped[list] = mapped_column(JSONType)
    variants: Mapped[list] = mapped_column(JSONType)
    status: Mapped[str] = mapped_column(Text)
    summary: Mapped[dict | None] = mapped_column(JSONType)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


class SimComparisonRun(Base):
    __tablename__ = "sim_comparison_runs"
    comparison_id: Mapped[str] = mapped_column(ForeignKey("sim_comparisons.id", ondelete="CASCADE"), primary_key=True)
    run_id: Mapped[str] = mapped_column(ForeignKey("sim_runs.id", ondelete="CASCADE"), primary_key=True)
    variant_name: Mapped[str] = mapped_column(Text)
    seed: Mapped[int] = mapped_column(BigInteger)
