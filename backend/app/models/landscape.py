"""Scenario metadata, real landscape inputs, places and units."""
from __future__ import annotations

from datetime import datetime

from sqlalchemy import Float, ForeignKey, Index, Integer, SmallInteger, String, Text, CheckConstraint
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base, JSONType, UTCDateTime, check_in, provenance_check, utcnow

SCEN_FK = "scenarios.scenario_id"


class Scenario(Base):
    __tablename__ = "scenarios"
    __table_args__ = (check_in("source_kind", "source_kind", ("public_sample", "organizer", "synthetic")),)
    scenario_id: Mapped[str] = mapped_column(Text, primary_key=True)
    name: Mapped[str] = mapped_column(Text)
    source_kind: Mapped[str] = mapped_column(Text)
    crs: Mapped[str] = mapped_column(Text)
    grid_rows: Mapped[int] = mapped_column(SmallInteger)
    grid_cols: Mapped[int] = mapped_column(SmallInteger)
    cell_size_m: Mapped[float] = mapped_column(Float)
    west_m: Mapped[float] = mapped_column(Float)
    north_m: Mapped[float] = mapped_column(Float)
    center_lon: Mapped[float] = mapped_column(Float)
    center_lat: Mapped[float] = mapped_column(Float)
    data_start_utc: Mapped[datetime] = mapped_column(UTCDateTime)
    data_end_utc: Mapped[datetime] = mapped_column(UTCDateTime)
    window_start_utc: Mapped[datetime] = mapped_column(UTCDateTime)
    window_hours: Mapped[int] = mapped_column(SmallInteger, default=72)
    now_index: Mapped[int] = mapped_column(SmallInteger, default=62)
    data_dir: Mapped[str] = mapped_column(Text)
    manifest: Mapped[dict] = mapped_column(JSONType)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


class Dataset(Base):
    __tablename__ = "datasets"
    __table_args__ = (
        provenance_check(),
        check_in("validation", "validation", ("valid", "warnings", "invalid", "not_loaded")),
    )
    scenario_id: Mapped[str] = mapped_column(ForeignKey(SCEN_FK, ondelete="CASCADE"), primary_key=True)
    id: Mapped[str] = mapped_column(Text, primary_key=True)
    ordinal: Mapped[int] = mapped_column(SmallInteger, default=0)
    name: Mapped[str] = mapped_column(Text)
    source: Mapped[str] = mapped_column(Text)
    provenance: Mapped[str] = mapped_column(Text)
    timestamp: Mapped[str] = mapped_column(Text)
    crs: Mapped[str] = mapped_column(Text)
    units: Mapped[str] = mapped_column(Text)
    validation: Mapped[str] = mapped_column(Text)
    missing: Mapped[str] = mapped_column(Text, default="None")
    note: Mapped[str] = mapped_column(Text, default="")
    file_path: Mapped[str | None] = mapped_column(Text)
    file_sha256: Mapped[str | None] = mapped_column(Text)


class ServiceStatus(Base):
    __tablename__ = "service_status"
    __table_args__ = (
        check_in("kind", "kind", ("api", "model", "feed")),
        check_in("status", "status", ("connected", "mock", "not_connected", "degraded")),
    )
    name: Mapped[str] = mapped_column(Text, primary_key=True)
    ordinal: Mapped[int] = mapped_column(SmallInteger, default=0)
    kind: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(Text)
    detail: Mapped[str] = mapped_column(Text, default="")
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


LAND_COVER = ("tree", "shrub", "grass", "cropland", "built", "bare", "water")


class TerrainCell(Base):
    __tablename__ = "terrain_cells"
    __table_args__ = (
        CheckConstraint("row >= 0", name="row_nonneg"),
        CheckConstraint("col >= 0", name="col_nonneg"),
        check_in("land_cover", "land_cover", LAND_COVER),
        provenance_check(),
    )
    scenario_id: Mapped[str] = mapped_column(ForeignKey(SCEN_FK, ondelete="CASCADE"), primary_key=True)
    row: Mapped[int] = mapped_column(SmallInteger, primary_key=True)
    col: Mapped[int] = mapped_column(SmallInteger, primary_key=True)
    elevation_m: Mapped[float] = mapped_column(Float)
    slope_deg: Mapped[float] = mapped_column(Float)
    aspect_deg: Mapped[float] = mapped_column(Float)
    hillshade: Mapped[float] = mapped_column(Float)
    land_cover_code: Mapped[int] = mapped_column(SmallInteger)
    land_cover: Mapped[str] = mapped_column(Text)
    tree_fraction: Mapped[float] = mapped_column(Float)
    shrub_fraction: Mapped[float] = mapped_column(Float)
    grass_fraction: Mapped[float] = mapped_column(Float)
    cropland_fraction: Mapped[float] = mapped_column(Float)
    built_fraction: Mapped[float] = mapped_column(Float)
    bare_fraction: Mapped[float] = mapped_column(Float)
    snow_fraction: Mapped[float] = mapped_column(Float)
    water_fraction: Mapped[float] = mapped_column(Float)
    wetland_fraction: Mapped[float] = mapped_column(Float)
    mangrove_fraction: Mapped[float] = mapped_column(Float)
    moss_lichen_fraction: Mapped[float] = mapped_column(Float)
    provenance: Mapped[str] = mapped_column(Text, default="observed")


class WeatherHour(Base):
    __tablename__ = "weather_hours"
    __table_args__ = (provenance_check(),)
    scenario_id: Mapped[str] = mapped_column(ForeignKey(SCEN_FK, ondelete="CASCADE"), primary_key=True)
    timestamp_utc: Mapped[datetime] = mapped_column(UTCDateTime, primary_key=True)
    scope: Mapped[str] = mapped_column(Text, primary_key=True, default="scenario")
    temperature_c: Mapped[float] = mapped_column(Float)
    relative_humidity_pct: Mapped[float] = mapped_column(Float)
    precipitation_previous_hour_mm: Mapped[float] = mapped_column(Float)
    wind_speed_m_s: Mapped[float] = mapped_column(Float)
    wind_from_deg: Mapped[float] = mapped_column(Float)
    soil_moisture_0_7cm_m3_m3: Mapped[float] = mapped_column(Float)
    provenance: Mapped[str] = mapped_column(Text, default="modelled")


class FireObservation(Base):
    """Recorded FIRMS detections (historical) and the seeded demo detections (simulated)."""

    __tablename__ = "fire_observations"
    __table_args__ = (
        provenance_check("historical", "simulated"),
        Index("ix_fire_obs_time", "scenario_id", "timestamp_utc"),
    )
    id: Mapped[str] = mapped_column(Text, primary_key=True)
    scenario_id: Mapped[str] = mapped_column(ForeignKey(SCEN_FK, ondelete="CASCADE"), index=True)
    timestamp_utc: Mapped[datetime] = mapped_column(UTCDateTime)
    latitude: Mapped[float] = mapped_column(Float)
    longitude: Mapped[float] = mapped_column(Float)
    row: Mapped[int | None] = mapped_column(SmallInteger)
    col: Mapped[int | None] = mapped_column(SmallInteger)
    sensor: Mapped[str] = mapped_column(Text)
    satellite: Mapped[str] = mapped_column(Text)
    confidence_pct: Mapped[float | None] = mapped_column(Float)
    frp_mw: Mapped[float | None] = mapped_column(Float)
    scan_km: Mapped[float | None] = mapped_column(Float)
    track_km: Mapped[float | None] = mapped_column(Float)
    type_code: Mapped[int | None] = mapped_column(SmallInteger)
    source_version: Mapped[str | None] = mapped_column(Text)
    provenance: Mapped[str] = mapped_column(Text)


class Asset(Base):
    __tablename__ = "assets"
    __table_args__ = (check_in("kind", "kind", ("settlement", "habitat", "infrastructure")), provenance_check())
    id: Mapped[str] = mapped_column(Text, primary_key=True)
    scenario_id: Mapped[str] = mapped_column(ForeignKey(SCEN_FK, ondelete="CASCADE"), index=True)
    ordinal: Mapped[int] = mapped_column(SmallInteger, default=0)
    name: Mapped[str] = mapped_column(Text)
    kind: Mapped[str] = mapped_column(Text)
    cells: Mapped[list] = mapped_column(JSONType)
    provenance: Mapped[str] = mapped_column(Text)


class Zone(Base):
    __tablename__ = "zones"
    __table_args__ = (provenance_check(),)
    id: Mapped[str] = mapped_column(Text, primary_key=True)
    scenario_id: Mapped[str] = mapped_column(ForeignKey(SCEN_FK, ondelete="CASCADE"), index=True)
    ordinal: Mapped[int] = mapped_column(SmallInteger, default=0)  # Plan A walks zones in this order
    name: Mapped[str] = mapped_column(Text)
    cells: Mapped[list] = mapped_column(JSONType)
    center_row: Mapped[int] = mapped_column(SmallInteger)
    center_col: Mapped[int] = mapped_column(SmallInteger)
    asset_id: Mapped[str | None] = mapped_column(ForeignKey("assets.id"), index=True)
    provenance: Mapped[str] = mapped_column(Text)


class Unit(Base):
    __tablename__ = "units"
    __table_args__ = (
        check_in("kind", "kind", ("engine", "water_tender", "hand_crew", "dozer")),
        check_in("status", "status", ("available", "assigned", "en_route", "cooldown", "unavailable")),
        CheckConstraint("speed_kmh > 0", name="speed_positive"),
        provenance_check(),
    )
    id: Mapped[str] = mapped_column(Text, primary_key=True)
    scenario_id: Mapped[str] = mapped_column(ForeignKey(SCEN_FK, ondelete="CASCADE"), index=True)
    ordinal: Mapped[int] = mapped_column(SmallInteger, default=0)  # ETA ties fall back to this order
    name: Mapped[str] = mapped_column(Text)
    kind: Mapped[str] = mapped_column(Text)
    row: Mapped[int] = mapped_column(SmallInteger)
    col: Mapped[int] = mapped_column(SmallInteger)
    status: Mapped[str] = mapped_column(Text)
    capacity: Mapped[str] = mapped_column(Text)
    speed_kmh: Mapped[float] = mapped_column(Float)
    cooldown_min: Mapped[float] = mapped_column(Float, default=0)
    limitation: Mapped[str] = mapped_column(Text)
    provenance: Mapped[str] = mapped_column(Text)
