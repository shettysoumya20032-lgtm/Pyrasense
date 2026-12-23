"""Request bodies for the simulation endpoints (D.6, S.8.1). Unknown fields are rejected."""
from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from .requests import DismissReason

Signal = Literal["satellite", "camera", "wildlife"]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class OperatorPolicy(Strict):
    auto: bool | None = None          # None → true for batch, false for interactive (S.8.1)
    verify_delay_min: int = Field(10, ge=0, le=1440)
    dismiss_contradicted: bool = True


class Policy(Strict):
    signals: list[Signal] = Field(min_length=1)
    auto_request_monitoring: bool = True
    operator: OperatorPolicy = Field(default_factory=OperatorPolicy)
    dispatch_on: Literal["verified_incident", "potential_fire"] = "verified_incident"
    strategy: Literal["baseline", "optimised", "none"] = "optimised"
    # "none": the original strategy (dispatch once per alert, never revise).
    # "adaptive": replan automatically on disruptions, new fronts and wind changes (sim/replan.py).
    replan: Literal["none", "adaptive"] = "none"

    @field_validator("signals")
    @classmethod
    def unique(cls, v):
        if len(set(v)) != len(v):
            raise ValueError("signals must not repeat")
        return sorted(v, key=("satellite", "camera", "wildlife").index)


class Ignition(Strict):
    row: int = Field(ge=0, le=63)
    col: int = Field(ge=0, le=63)
    at_min: int = Field(ge=0)


class Disturbance(Strict):
    kind: Literal["human", "predator", "weather"]
    row: int = Field(ge=0, le=63)
    col: int = Field(ge=0, le=63)
    radius_m: float = Field(gt=0, le=5000)
    at_min: int = Field(ge=0)
    duration_min: int = Field(gt=0)


class WeatherMode(Strict):
    mode: Literal["era5", "override"] = "era5"
    temperature_c: float | None = Field(None, ge=-20, le=55)
    relative_humidity_pct: float | None = Field(None, ge=5, le=100)
    wind_speed_m_s: float | None = Field(None, ge=0, le=25)
    wind_from_deg: float | None = Field(None, ge=0, lt=360)
    soil_moisture_0_7cm_m3_m3: float | None = Field(None, ge=0, le=1)

    def as_json(self) -> dict:
        return self.model_dump(exclude_none=True)


class WindShift(Strict):
    """Direction: set it (wind_from_deg) or rotate it (shift_deg; 180 = reversal). Speed: set or scale."""
    wind_from_deg: float | None = Field(None, ge=0, lt=360)
    shift_deg: float | None = Field(None, gt=-360, lt=360)
    wind_speed_m_s: float | None = Field(None, ge=0, le=25)
    speed_factor: float | None = Field(None, gt=0, le=5)
    relative_humidity_pct: float | None = Field(None, ge=5, le=100)

    @model_validator(mode="after")
    def one_of_each(self):
        if self.wind_from_deg is not None and self.shift_deg is not None:
            raise ValueError("give wind_from_deg or shift_deg, not both")
        if self.wind_speed_m_s is not None and self.speed_factor is not None:
            raise ValueError("give wind_speed_m_s or speed_factor, not both")
        if all(v is None for v in self.model_dump().values()):
            raise ValueError("a wind shift needs at least one field")
        return self


class Cell(Strict):
    row: int = Field(ge=0, le=63)
    col: int = Field(ge=0, le=63)


class DisruptionSpec(Strict):
    wind: WindShift | None = None
    unit_failures: list[str] = Field(default_factory=list, max_length=7)
    ignitions: list[Cell] = Field(default_factory=list, max_length=5)
    note: str | None = Field(None, max_length=500)

    @model_validator(mode="after")
    def not_empty(self):
        if self.wind is None and not self.unit_failures and not self.ignitions:
            raise ValueError("a disruption needs a wind shift, a unit failure or an ignition")
        if len(set(self.unit_failures)) != len(self.unit_failures):
            raise ValueError("unit_failures must not repeat")
        return self

    def as_json(self) -> dict:
        return {"wind": self.wind.model_dump(exclude_none=True) if self.wind else None,
                "unit_failures": list(self.unit_failures),
                "ignitions": [c.model_dump() for c in self.ignitions], "note": self.note}


class ScheduledDisruption(DisruptionSpec):
    at_min: int = Field(ge=10, multiple_of=10)   # applied at the start of the 10-minute tick beginning here

    def as_json(self) -> dict:
        return {"at_min": self.at_min, **super().as_json()}


class DisruptionBody(DisruptionSpec):
    """POST /sim-runs/{id}/disruptions: applied now, at the start of the next tick, without a restart."""
    actor: str = Field("duty_operator", min_length=1, max_length=80)


class StrategyCompareBody(Strict):
    """POST /sim-runs/{id}/compare-strategies. Without `disruption`, the branches inherit the run's own
    recorded disruptions; with it, the same what-if disruption is added to both at `at_tick`."""
    disruption: DisruptionSpec | None = None
    at_tick: int | None = Field(None, ge=1, le=144)


class UnitOverride(Strict):
    status: Literal["available", "assigned", "en_route", "unavailable", "cooldown"] | None = None
    cooldown_min: int | None = Field(None, ge=0, le=1440)


class CameraOverride(Strict):
    status: Literal["online", "idle", "no_response", "offline"]


class SimConfigCreate(Strict):
    id: str | None = Field(None, pattern=r"^[A-Za-z0-9_-]{3,40}$")
    name: str = Field(min_length=1, max_length=120)
    description: str = ""
    start_utc: datetime
    duration_min: int = Field(ge=60, le=1440, multiple_of=10)
    ignitions: list[Ignition] = Field(default_factory=list)
    disturbances: list[Disturbance] = Field(default_factory=list)
    disruptions: list[ScheduledDisruption] = Field(default_factory=list, max_length=10)
    weather: WeatherMode = Field(default_factory=WeatherMode)
    unit_overrides: dict[str, UnitOverride] = Field(default_factory=dict)
    camera_overrides: dict[str, CameraOverride] = Field(default_factory=dict)
    params: dict = Field(default_factory=dict)
    policy: Policy
    seed: int = Field(42, ge=0, le=2**53)

    @field_validator("start_utc")
    @classmethod
    def aware(cls, v: datetime):
        if v.tzinfo is None:
            raise ValueError("start_utc needs a timezone (use Z)")
        return v


class RunCreate(Strict):
    mode: Literal["batch", "interactive"] = "batch"
    seed: int | None = Field(None, ge=0, le=2**53)
    policy: dict = Field(default_factory=dict)


class AdvanceBody(Strict):
    ticks: int = Field(1, ge=1, le=36)


class Variant(Strict):
    name: str = Field(min_length=1, max_length=120)
    policy: dict = Field(default_factory=dict)


class ComparisonCreate(Strict):
    name: str = Field(min_length=1, max_length=200)
    seeds: list[int] = Field(min_length=1, max_length=50)
    variants: list[Variant] = Field(min_length=1, max_length=8)

    @model_validator(mode="after")
    def unique_names(self):
        names = [v.name for v in self.variants]
        if len(set(names)) != len(names):
            raise ValueError("variant names must be unique")
        if len(self.seeds) * len(self.variants) > 80:
            raise ValueError("at most 80 runs per comparison")
        return self


class AlertVerifyBody(Strict):
    operator: str = Field("duty_operator", min_length=1, max_length=80)
    note: str | None = Field(None, max_length=500)


class AlertDismissBody(Strict):
    operator: str = Field("duty_operator", min_length=1, max_length=80)
    reason: DismissReason
