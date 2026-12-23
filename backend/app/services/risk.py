"""F.1 — rule-based fire risk index (uncalibrated demo model, not trained AI).

Pure functions work on plain dicts so the simulation engine and tests can reuse
them without a database. `risk_for_hour` adds DB caching in risk_runs/cell_risks.
"""
from __future__ import annotations

import math
import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import CellRisk, RiskRun, Scenario
from .common import APIError, at_hour, clamp

MODEL_NAME, MODEL_VERSION = "rule_based_index", "1.0"

FUEL = {"grass": .92, "shrub": .78, "tree": .55, "cropland": .38, "bare": .08, "built": .12, "water": 0.0}
WEIGHTS = {"fuel": .36, "slope": .16, "moisture": .20, "weather": .28}
THRESHOLDS = {"critical": .76, "high": .64, "moderate": .46}
PARAMS = {"fuel": FUEL, "weights": WEIGHTS, "thresholds": THRESHOLDS, "slope_full_deg": 32,
          "moisture": {"dry_m3m3": .07, "span_m3m3": .26, "aspect_peak_deg": 225},
          "weather": {"t0_c": 14, "t_span_c": 22, "wind_full_m_s": 9, "w_temp": .35, "w_rh": .4, "w_wind": .25},
          "score_scale": {"base": .55, "per_fuel": .6},
          "confidence_purity": {"low_below": .45, "medium_below": .6}}
RISK_ORDER = ("low", "moderate", "high", "critical")


def classify(s: float) -> str:
    if s >= .76:
        return "critical"
    if s >= .64:
        return "high"
    if s >= .46:
        return "moderate"
    return "low"


def weather_dryness(w: dict) -> float:
    return (.35 * clamp((w["temperature_c"] - 14) / 22, 0, 1)
            + .4 * (1 - w["relative_humidity_pct"] / 100)
            + .25 * min(1, w["wind_speed_m_s"] / 9))


def confidence_for(c: dict) -> str:
    purity = max(c["tree_fraction"], c["shrub_fraction"], c["grass_fraction"])
    if purity < 0.45:
        return "low"
    if purity < 0.6:
        return "medium"
    return "high"


def compute_risk(terrain: list[dict], weather: dict, soil_moisture: float) -> list[dict]:
    """Row-major list of {row, col, risk, score, confidence, factors{fuel,slope,weather,moisture}}."""
    wx = weather_dryness(weather)
    out = []
    for c in terrain:
        fuel = FUEL[c["land_cover"]]
        slope = min(1, c["slope_deg"] / 32)
        aspect_dry = .5 + .5 * math.cos(math.radians(c["aspect_deg"] - 225))
        moisture = clamp(1 - (soil_moisture - .07) / .26, 0, 1) * (.75 + .25 * aspect_dry)
        parts = {"fuel": .36 * fuel, "slope": .16 * slope, "moisture": .20 * moisture, "weather": .28 * wx}
        total = parts["fuel"] + parts["slope"] + parts["moisture"] + parts["weather"]
        raw = 0.0 if fuel == 0 else total
        score = min(1, raw * (.55 + .6 * fuel))
        denom = total or 1
        out.append({"row": c["row"], "col": c["col"], "risk": classify(score), "score": score,
                    "confidence": confidence_for(c),
                    "factors": {k: parts[k] / denom for k in ("fuel", "slope", "weather", "moisture")}})
    return out


def summarize(cells: list[dict]) -> dict:
    n = len(cells) or 1
    n_crit = sum(1 for c in cells if c["risk"] == "critical")
    n_high = sum(1 for c in cells if c["risk"] == "high")
    crit, hi = n_crit / n, (n_high + n_crit) / n
    overall = "critical" if crit > .08 else "high" if hi > .2 else "moderate" if hi > .06 else "low"
    return {"overall": overall, "critical_share": crit, "high_or_critical_share": hi}


def peak_class(classes) -> str:
    return max(classes, key=RISK_ORDER.index, default="low")


# ------------------------------------------------------------------ DB-backed
def risk_for_hour(db: Session, scenario: Scenario, hour: int, terrain: list[dict] | None = None,
                  weather_rows: list[dict] | None = None, store: bool = True) -> list[dict]:
    """Risk at window hour `hour` (0..window_hours-1), cached in risk_runs."""
    from .bootstrap import load_terrain, load_window_weather  # local import avoids a cycle

    if not 0 <= hour < scenario.window_hours:
        raise APIError(400, "BAD_INPUT", f"hour must be 0..{scenario.window_hours - 1}")
    ts = at_hour(hour, start=scenario.window_start_utc)
    run = db.scalar(select(RiskRun).where(RiskRun.scenario_id == scenario.scenario_id,
                                          RiskRun.weather_timestamp_utc == ts,
                                          RiskRun.model_name == MODEL_NAME, RiskRun.model_version == MODEL_VERSION))
    if run is not None:
        rows = db.scalars(select(CellRisk).where(CellRisk.run_id == run.id)
                          .order_by(CellRisk.row, CellRisk.col)).all()
        if len(rows) == 4096:
            return [{"row": r.row, "col": r.col, "risk": r.risk, "score": r.score, "confidence": r.confidence,
                     "factors": {"fuel": r.f_fuel, "slope": r.f_slope, "weather": r.f_weather,
                                 "moisture": r.f_moisture}} for r in rows]
    terrain = terrain or load_terrain(db, scenario)
    weather_rows = weather_rows or load_window_weather(db, scenario)
    w = weather_rows[hour]
    cells = compute_risk(terrain, w, w["soil_moisture_0_7cm_m3_m3"])
    if store and run is None:
        run = RiskRun(id=str(uuid.uuid4()), scenario_id=scenario.scenario_id, weather_timestamp_utc=ts,
                      model_name=MODEL_NAME, model_version=MODEL_VERSION, params=PARAMS)
        db.add(run)
        db.flush()
        db.add_all([CellRisk(run_id=run.id, row=c["row"], col=c["col"], score=c["score"], risk=c["risk"],
                             confidence=c["confidence"], f_fuel=c["factors"]["fuel"], f_slope=c["factors"]["slope"],
                             f_weather=c["factors"]["weather"], f_moisture=c["factors"]["moisture"]) for c in cells])
        db.commit()
    return cells


def risk_run_id_for_hour(db: Session, scenario: Scenario, hour: int) -> str:
    risk_for_hour(db, scenario, hour)
    ts = at_hour(hour, start=scenario.window_start_utc)
    return db.scalar(select(RiskRun.id).where(RiskRun.scenario_id == scenario.scenario_id,
                                              RiskRun.weather_timestamp_utc == ts,
                                              RiskRun.model_name == MODEL_NAME))
