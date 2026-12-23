"""Risk runs, allocation plans, Scenario Lab quick spread, and the audit log."""
from __future__ import annotations

from datetime import datetime

from sqlalchemy import CheckConstraint, Float, ForeignKey, Index, Integer, SmallInteger, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from ..db import BigIntPK, Base, JSONType, UTCDateTime, check_in, provenance_check, utcnow


class RiskRun(Base):
    __tablename__ = "risk_runs"
    __table_args__ = (
        UniqueConstraint("scenario_id", "weather_timestamp_utc", "model_name", "model_version",
                         name="uq_risk_runs_scenario_hour_model"),
        provenance_check(),
    )
    id: Mapped[str] = mapped_column(Text, primary_key=True)
    scenario_id: Mapped[str] = mapped_column(ForeignKey("scenarios.scenario_id", ondelete="CASCADE"), index=True)
    weather_timestamp_utc: Mapped[datetime] = mapped_column(UTCDateTime)
    model_name: Mapped[str] = mapped_column(Text)
    model_version: Mapped[str] = mapped_column(Text)
    params: Mapped[dict] = mapped_column(JSONType)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    provenance: Mapped[str] = mapped_column(Text, default="modelled")


class CellRisk(Base):
    __tablename__ = "cell_risks"
    __table_args__ = (
        CheckConstraint("score BETWEEN 0 AND 1", name="score_range"),
        check_in("risk", "risk", ("low", "moderate", "high", "critical")),
        check_in("confidence", "confidence", ("low", "medium", "high")),
    )
    run_id: Mapped[str] = mapped_column(ForeignKey("risk_runs.id", ondelete="CASCADE"), primary_key=True)
    row: Mapped[int] = mapped_column(SmallInteger, primary_key=True)
    col: Mapped[int] = mapped_column(SmallInteger, primary_key=True)
    score: Mapped[float] = mapped_column(Float)
    risk: Mapped[str] = mapped_column(Text)
    confidence: Mapped[str] = mapped_column(Text)
    f_fuel: Mapped[float] = mapped_column(Float)
    f_slope: Mapped[float] = mapped_column(Float)
    f_weather: Mapped[float] = mapped_column(Float)
    f_moisture: Mapped[float] = mapped_column(Float)


class AllocationPlan(Base):
    __tablename__ = "allocation_plans"
    __table_args__ = (check_in("code", "code", ("A", "B")), provenance_check())
    id: Mapped[str] = mapped_column(Text, primary_key=True)
    scenario_id: Mapped[str] = mapped_column(ForeignKey("scenarios.scenario_id", ondelete="CASCADE"), index=True)
    risk_run_id: Mapped[str] = mapped_column(ForeignKey("risk_runs.id", ondelete="CASCADE"), index=True)
    code: Mapped[str] = mapped_column(Text)
    name: Mapped[str] = mapped_column(Text)
    description: Mapped[str] = mapped_column(Text)
    coverage_30min_pct: Mapped[float] = mapped_column(Float)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    provenance: Mapped[str] = mapped_column(Text, default="modelled")


class PlanAssignment(Base):
    __tablename__ = "plan_assignments"
    plan_id: Mapped[str] = mapped_column(ForeignKey("allocation_plans.id", ondelete="CASCADE"), primary_key=True)
    unit_id: Mapped[str] = mapped_column(ForeignKey("units.id"), primary_key=True)
    ordinal: Mapped[int] = mapped_column(SmallInteger)
    zone_id: Mapped[str] = mapped_column(ForeignKey("zones.id"), index=True)
    eta_min: Mapped[float] = mapped_column(Float)
    rationale: Mapped[str] = mapped_column(Text)
    next_best_unit_id: Mapped[str | None] = mapped_column(ForeignKey("units.id"))
    next_best_eta_min: Mapped[float | None] = mapped_column(Float)


class PlanUncoveredZone(Base):
    __tablename__ = "plan_uncovered_zones"
    plan_id: Mapped[str] = mapped_column(ForeignKey("allocation_plans.id", ondelete="CASCADE"), primary_key=True)
    zone_id: Mapped[str] = mapped_column(ForeignKey("zones.id"), primary_key=True)
    ordinal: Mapped[int] = mapped_column(SmallInteger, default=0)
    reason: Mapped[str] = mapped_column(Text)


class SpreadRun(Base):
    __tablename__ = "spread_runs"
    __table_args__ = (
        CheckConstraint("horizon_min BETWEEN 60 AND 720", name="horizon_range"),
        check_in("status", "status", ("running", "done", "failed")),
        provenance_check(),
    )
    id: Mapped[str] = mapped_column(Text, primary_key=True)
    scenario_id: Mapped[str] = mapped_column(ForeignKey("scenarios.scenario_id", ondelete="CASCADE"), index=True)
    ignition_row: Mapped[int] = mapped_column(SmallInteger)
    ignition_col: Mapped[int] = mapped_column(SmallInteger)
    wind_speed_m_s: Mapped[float] = mapped_column(Float)
    wind_from_deg: Mapped[float] = mapped_column(Float)
    rh_pct: Mapped[float] = mapped_column(Float)
    horizon_min: Mapped[int] = mapped_column(Integer)
    weather_timestamp_utc: Mapped[datetime] = mapped_column(UTCDateTime)
    budget_unit_ids: Mapped[list] = mapped_column(JSONType)
    model_name: Mapped[str] = mapped_column(Text, default="grid_arrival_time")
    model_version: Mapped[str] = mapped_column(Text, default="1.0")
    status: Mapped[str] = mapped_column(Text)
    error: Mapped[str | None] = mapped_column(Text)
    free_burn_ha: Mapped[float | None] = mapped_column(Float)
    output: Mapped[dict | None] = mapped_column(JSONType)  # full ScenarioOutput, served by GET /spread-runs/{id}
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    provenance: Mapped[str] = mapped_column(Text, default="simulated")


class SpreadResult(Base):
    __tablename__ = "spread_results"
    __table_args__ = (check_in("strategy", "strategy", ("free_burn", "baseline", "optimised")),)
    run_id: Mapped[str] = mapped_column(ForeignKey("spread_runs.id", ondelete="CASCADE"), primary_key=True)
    strategy: Mapped[str] = mapped_column(Text, primary_key=True)
    label: Mapped[str] = mapped_column(Text)
    final_area_ha: Mapped[float] = mapped_column(Float)
    contained_min: Mapped[float | None] = mapped_column(Float)
    area_by_hour: Mapped[list] = mapped_column(JSONType)
    arrival_min: Mapped[list] = mapped_column(JSONType)
    dispatch: Mapped[list] = mapped_column(JSONType)
    assets_lost: Mapped[list] = mapped_column(JSONType)
    assets_protected: Mapped[list] = mapped_column(JSONType)
    high_risk_burned: Mapped[int] = mapped_column(Integer)
    uncovered_high_risk: Mapped[int] = mapped_column(Integer)


class AuditLog(Base):
    __tablename__ = "audit_log"
    __table_args__ = (Index("ix_audit_entity", "entity_type", "entity_id", "at_utc"),)
    id: Mapped[int] = mapped_column(BigIntPK, primary_key=True, autoincrement=True)
    at_utc: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    actor: Mapped[str] = mapped_column(Text)
    run_id: Mapped[str | None] = mapped_column(Text)
    action: Mapped[str] = mapped_column(Text)
    entity_type: Mapped[str] = mapped_column(Text)
    entity_id: Mapped[str] = mapped_column(Text)
    before: Mapped[dict | None] = mapped_column(JSONType)
    after: Mapped[dict | None] = mapped_column(JSONType)
    reason: Mapped[str | None] = mapped_column(Text)
