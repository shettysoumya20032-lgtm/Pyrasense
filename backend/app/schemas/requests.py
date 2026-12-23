"""Request bodies (Pydantic 2). Response bodies are built as plain dicts whose keys
match frontend/src/types/index.ts exactly (see services/*: serialize, *_json)."""
from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

DismissReason = Literal["Human activity", "Predator presence", "Weather event", "Normal seasonal movement",
                        "Camera or model error"]


class _Body(BaseModel):
    model_config = ConfigDict(extra="forbid")


class MonitoringRequestBody(_Body):
    camera_ids: list[str] | None = Field(default=None, min_length=1)
    mode: Literal["burst", "thermal_scan", "short_interval"] | None = None
    requested_by: str = "duty_operator"


class VerifyBody(_Body):
    operator: str = "duty_operator"
    note: str | None = None


class DismissBody(_Body):
    operator: str = "duty_operator"
    reason: DismissReason
