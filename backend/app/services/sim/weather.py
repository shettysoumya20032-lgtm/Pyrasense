"""S.3 — area-wide weather per tick, interpolated from hourly ERA5 at the interval midpoint.

Wind-shift disruptions add a *shift layer* on top: from a given tick on, the wind direction
is set or rotated, the speed set or scaled, and the humidity optionally set. Shifts are
cumulative and apply to every later tick; earlier ticks are never changed.
"""
from __future__ import annotations

import math
from datetime import datetime, timedelta

from ..common import clamp

KEYS = ("temperature_c", "relative_humidity_pct", "wind_speed_m_s", "soil_moisture_0_7cm_m3_m3")
OVERRIDABLE = KEYS + ("wind_from_deg",)
SHIFT_KEYS = ("wind_from_deg", "shift_deg", "wind_speed_m_s", "speed_factor", "relative_humidity_pct")


class WeatherSeries:
    def __init__(self, hourly: list[dict], start_utc: datetime, mode: dict):
        """hourly: [{"timestamp_utc": datetime, ...}] sorted, covering the run plus one hour."""
        self.start = start_utc
        self.rows = hourly
        self.t0 = hourly[0]["timestamp_utc"]
        self.override = {k: float(v) for k, v in (mode or {}).items() if k in OVERRIDABLE} \
            if (mode or {}).get("mode") == "override" else {}
        self.shifts: list[dict] = []        # [{"from_tick": k, <SHIFT_KEYS>...}] in the order applied
        self._cache: dict[int, dict] = {}

    def covers(self, duration_min: int) -> bool:
        end = self.start + timedelta(minutes=duration_min)
        return self.t0 <= self.start and self.rows[-1]["timestamp_utc"] >= end

    def at(self, when: datetime) -> dict:
        h = (when - self.t0).total_seconds() / 3600
        i = int(math.floor(h))
        i = max(0, min(i, len(self.rows) - 2))
        f = h - i
        a, b = self.rows[i], self.rows[i + 1]
        out = {k: a[k] + (b[k] - a[k]) * f for k in KEYS}
        ax, ay = math.sin(math.radians(a["wind_from_deg"])), math.cos(math.radians(a["wind_from_deg"]))
        bx, by = math.sin(math.radians(b["wind_from_deg"])), math.cos(math.radians(b["wind_from_deg"]))
        x, y = ax + (bx - ax) * f, ay + (by - ay) * f
        out["wind_from_deg"] = (math.degrees(math.atan2(x, y)) + 360) % 360 if (x or y) else a["wind_from_deg"]
        out.update(self.override)
        out["relative_humidity_pct"] = clamp(out["relative_humidity_pct"], 5, 100)
        out["wind_speed_m_s"] = clamp(out["wind_speed_m_s"], 0, 25)
        return out

    def add_shift(self, from_tick: int, spec: dict) -> None:
        """Apply `spec` to every tick >= from_tick. Cached later ticks are recomputed."""
        self.shifts.append({"from_tick": int(from_tick), **{k: float(spec[k]) for k in SHIFT_KEYS
                                                          if spec.get(k) is not None}})
        for k in [k for k in self._cache if k >= from_tick]:
            del self._cache[k]

    def _apply_shifts(self, w: dict, tick: int) -> dict:
        for s in self.shifts:
            if s["from_tick"] > tick:
                continue
            if "wind_from_deg" in s:
                w["wind_from_deg"] = s["wind_from_deg"] % 360
            if "shift_deg" in s:
                w["wind_from_deg"] = (w["wind_from_deg"] + s["shift_deg"]) % 360
            if "wind_speed_m_s" in s:
                w["wind_speed_m_s"] = s["wind_speed_m_s"]
            if "speed_factor" in s:
                w["wind_speed_m_s"] = w["wind_speed_m_s"] * s["speed_factor"]
            if "relative_humidity_pct" in s:
                w["relative_humidity_pct"] = s["relative_humidity_pct"]
        w["relative_humidity_pct"] = clamp(w["relative_humidity_pct"], 5, 100)
        w["wind_speed_m_s"] = clamp(w["wind_speed_m_s"], 0, 25)
        return w

    def for_tick(self, tick: int) -> dict:
        """Weather used for the interval [10(k-1), 10k): sampled at its midpoint 10k - 5 min."""
        if tick not in self._cache:
            mid = max(0, 10 * tick - 5)
            w = self._apply_shifts(self.at(self.start + timedelta(minutes=mid)), tick)
            self._cache[tick] = {k: round(v, 4) for k, v in w.items()}
        return self._cache[tick]
