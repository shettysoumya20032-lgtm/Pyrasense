"""Small shared helpers: time formatting, grid geometry, JS-compatible rounding, audit, API errors."""
from __future__ import annotations

import math
from datetime import datetime, timedelta, timezone
from functools import lru_cache

from sqlalchemy.orm import Session

from ..models import AuditLog

ROWS = COLS = 64
CELL_M = 100.0
WEST_M, NORTH_M = 656000.0, 1274900.0
UTM_CRS = "EPSG:32643"
WINDOW_START = datetime(2021, 3, 12, tzinfo=timezone.utc)


class APIError(Exception):
    """Raised by services; main.py turns it into {"error": {"code", "message"}}."""

    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status, self.code, self.message = status, code, message


def utc_now() -> datetime:
    """Wall-clock UTC, second precision (for API actions on the demo snapshot; never inside the engine)."""
    return datetime.now(timezone.utc).replace(microsecond=0)


def iso(value: datetime | None) -> str | None:
    if value is None:
        return None
    return value.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def parse_iso(text: str) -> datetime:
    d = datetime.fromisoformat(text.replace("Z", "+00:00"))
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)


def at_hour(h: int, minute: int = 0, start: datetime = WINDOW_START) -> datetime:
    """`isoAtHour(h, min)` from the frontend: window start + h hours + minute minutes."""
    return start + timedelta(hours=h, minutes=minute)


def js_round(x: float) -> int:
    """JavaScript Math.round: halves round towards +infinity (Python's round() goes to even)."""
    r = math.floor(x)
    return int(r + 1) if x - r >= 0.5 else int(r)


def clamp(v: float, lo: float, hi: float) -> float:
    return lo if v < lo else hi if v > hi else v


def cell_distance_m(r1: float, c1: float, r2: float, c2: float) -> float:
    return math.hypot(r1 - r2, c1 - c2) * CELL_M


@lru_cache(maxsize=1)
def _to_geo():
    from pyproj import Transformer
    return Transformer.from_crs(UTM_CRS, "EPSG:4326", always_xy=True)


def cell_center_latlon(row: int, col: int) -> tuple[float, float]:
    """Accurate cell-centre conversion (E.4, pyproj method) -> (lat, lon)."""
    x = WEST_M + (col + 0.5) * CELL_M
    y = NORTH_M - (row + 0.5) * CELL_M
    lon, lat = _to_geo().transform(x, y)
    return round(lat, 6), round(lon, 6)


def disc_cells(cr: float, cc: float, radius: float) -> list[list[int]]:
    return [[r, c] for r in range(ROWS) for c in range(COLS) if math.hypot(r - cr, c - cc) <= radius]


def rect_cells(r0: int, r1: int, c0: int, c1: int) -> list[list[int]]:
    return [[r, c] for r in range(r0, r1 + 1) for c in range(c0, c1 + 1)]


def audit(db: Session, *, actor: str, action: str, entity_type: str, entity_id: str,
          before: dict | None = None, after: dict | None = None, reason: str | None = None,
          run_id: str | None = None) -> None:
    db.add(AuditLog(actor=actor, action=action, entity_type=entity_type, entity_id=entity_id,
                    before=before, after=after, reason=reason, run_id=run_id))
