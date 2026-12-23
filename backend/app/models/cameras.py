"""Simulated camera network: inventory, heartbeats, requests, captures, detections."""
from __future__ import annotations

from datetime import datetime

from sqlalchemy import CheckConstraint, Float, ForeignKey, Index, Integer, SmallInteger, Text
from sqlalchemy.orm import Mapped, mapped_column

from ..db import BigIntPK, Base, JSONType, UTCDateTime, check_in, provenance_check, utcnow

CAMERA_STATUS = ("online", "idle", "no_response", "offline")


class Camera(Base):
    __tablename__ = "cameras"
    __table_args__ = (
        check_in("kind", "kind", ("camera_trap", "thermal_camera")),
        check_in("status", "status", CAMERA_STATUS),
        check_in("sampling", "sampling", ("normal", "requested", "elevated")),
        provenance_check(),
    )
    id: Mapped[str] = mapped_column(Text, primary_key=True)
    scenario_id: Mapped[str] = mapped_column(ForeignKey("scenarios.scenario_id", ondelete="CASCADE"), index=True)
    ordinal: Mapped[int] = mapped_column(SmallInteger, default=0)
    kind: Mapped[str] = mapped_column(Text)
    row: Mapped[int] = mapped_column(SmallInteger)
    col: Mapped[int] = mapped_column(SmallInteger)
    view_heading_deg: Mapped[float | None] = mapped_column(Float)
    view_range_m: Mapped[float] = mapped_column(Float)
    status: Mapped[str] = mapped_column(Text)
    battery_pct: Mapped[float | None] = mapped_column(Float)
    last_packet_utc: Mapped[datetime] = mapped_column(UTCDateTime)
    sampling: Mapped[str] = mapped_column(Text, default="normal")
    provenance: Mapped[str] = mapped_column(Text, default="simulated")


class CameraHeartbeat(Base):
    __tablename__ = "camera_heartbeats"
    __table_args__ = (
        check_in("status", "status", CAMERA_STATUS),
        provenance_check(),
        Index("ix_heartbeat_cam_time", "camera_id", "at_utc"),
    )
    id: Mapped[int] = mapped_column(BigIntPK, primary_key=True, autoincrement=True)
    camera_id: Mapped[str] = mapped_column(ForeignKey("cameras.id", ondelete="CASCADE"))
    at_utc: Mapped[datetime] = mapped_column(UTCDateTime)
    status: Mapped[str] = mapped_column(Text)
    battery_pct: Mapped[float | None] = mapped_column(Float)
    provenance: Mapped[str] = mapped_column(Text)


class MonitoringRequest(Base):
    __tablename__ = "monitoring_requests"
    __table_args__ = (
        check_in("mode", "mode", ("burst", "thermal_scan", "short_interval")),
        check_in("status", "status", ("pending", "acknowledged", "unreachable", "timed_out", "completed")),
        provenance_check(),
        Index("ix_monreq_run_tick", "run_id", "tick"),
    )
    id: Mapped[str] = mapped_column(Text, primary_key=True)
    run_id: Mapped[str | None] = mapped_column(ForeignKey("sim_runs.id", ondelete="CASCADE"))
    tick: Mapped[int | None] = mapped_column(Integer)
    anomaly_id: Mapped[str] = mapped_column(ForeignKey("wildlife_anomalies.id", ondelete="CASCADE"), index=True)
    camera_id: Mapped[str] = mapped_column(ForeignKey("cameras.id"), index=True)
    mode: Mapped[str] = mapped_column(Text)
    requested_at_utc: Mapped[datetime] = mapped_column(UTCDateTime)
    requested_by: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(Text)
    responded_at_utc: Mapped[datetime | None] = mapped_column(UTCDateTime)
    note: Mapped[str | None] = mapped_column(Text)
    provenance: Mapped[str] = mapped_column(Text, default="simulated")


class CameraCapture(Base):
    __tablename__ = "camera_captures"
    __table_args__ = (
        check_in("media_kind", "media_kind", ("synthetic", "image", "ir_image", "thermal_frame", "burst")),
        provenance_check(),
        Index("ix_capture_cam_time", "camera_id", "captured_at_utc"),
        Index("ix_capture_run_tick", "run_id", "tick"),
    )
    id: Mapped[str] = mapped_column(Text, primary_key=True)
    run_id: Mapped[str | None] = mapped_column(ForeignKey("sim_runs.id", ondelete="CASCADE"))
    tick: Mapped[int | None] = mapped_column(Integer)
    camera_id: Mapped[str] = mapped_column(ForeignKey("cameras.id"))
    request_id: Mapped[str | None] = mapped_column(ForeignKey("monitoring_requests.id"), index=True)
    captured_at_utc: Mapped[datetime] = mapped_column(UTCDateTime)
    media_kind: Mapped[str] = mapped_column(Text)
    media_path: Mapped[str | None] = mapped_column(Text)
    media_sha256: Mapped[str | None] = mapped_column(Text)
    max_temp_c: Mapped[float | None] = mapped_column(Float)
    background_temp_c: Mapped[float | None] = mapped_column(Float)
    note: Mapped[str | None] = mapped_column(Text)
    provenance: Mapped[str] = mapped_column(Text, default="simulated")


class CaptureDetection(Base):
    __tablename__ = "capture_detections"
    __table_args__ = (
        check_in("label_kind", "label_kind", ("object", "species", "fire_sign", "hot_spot")),
        CheckConstraint("confidence BETWEEN 0 AND 1", name="confidence_range"),
        provenance_check(),
    )
    id: Mapped[str] = mapped_column(Text, primary_key=True)
    capture_id: Mapped[str] = mapped_column(ForeignKey("camera_captures.id", ondelete="CASCADE"), index=True)
    model_name: Mapped[str] = mapped_column(Text)
    model_version: Mapped[str] = mapped_column(Text)
    label: Mapped[str] = mapped_column(Text)
    label_kind: Mapped[str] = mapped_column(Text)
    confidence: Mapped[float] = mapped_column(Float)
    bbox: Mapped[dict | None] = mapped_column(JSONType)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    # Engine-made detections must pass 'simulated' explicitly (rule 1); real models use 'modelled'.
    provenance: Mapped[str] = mapped_column(Text, default="modelled")
