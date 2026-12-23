"""Unit tests for the ported models and the state machine."""
from __future__ import annotations

from app.services.allocation import build_plans, eta_minutes
from app.services.common import js_round
from app.services.risk import classify, compute_risk
from app.services.state_machine import next_state


def test_js_round_matches_javascript():
    # JS Math.round rounds halves towards +infinity; Python's round() would give 46, 2 and -2 here.
    assert [js_round(x) for x in (46.5, 2.5, 0.49999999999999994, -2.5, -2.6, 3.4999)] == [47, 3, 0, -2, -3, 3]


def test_classify_thresholds():
    assert [classify(s) for s in (.76, .7599, .64, .46, .45)] == ["critical", "high", "high", "moderate", "low"]


def _cell(lc, slope=10.0, aspect=225.0, purity=0.9):
    return {"row": 0, "col": 0, "land_cover": lc, "slope_deg": slope, "aspect_deg": aspect,
            "tree_fraction": purity, "shrub_fraction": 0.0, "grass_fraction": 0.0}


WX = {"temperature_c": 30, "relative_humidity_pct": 35, "wind_speed_m_s": 4}


def test_risk_factors_sum_to_one_and_water_is_zero():
    cells = compute_risk([_cell("grass"), _cell("tree"), _cell("water")], WX, 0.2)
    for c in cells[:2]:
        assert abs(sum(c["factors"].values()) - 1) < 1e-6
    assert cells[2]["score"] == 0 and cells[2]["risk"] == "low"
    assert cells[0]["score"] > cells[1]["score"]


def test_eta_formula_and_slope_term():
    unit = {"row": 0, "col": 0, "kind": "engine", "speed_kmh": 28, "cooldown_min": 0}
    slope = [0.0] * 4096
    assert eta_minutes(unit, (0, 10), slope) == js_round(6 + (1.0 * 1.35 / 28) * 60)
    slope[10] = 25
    assert eta_minutes(unit, (0, 10), slope) == js_round(6 + (1.0 * 1.35 / 28) * 60 + 12)
    assert eta_minutes({**unit, "kind": "dozer"}, (0, 10), slope) == js_round(6 + (1.0 * 1.35 / 28) * 60)


def test_plans_respect_order_and_shortages():
    units = [{"id": "U1", "name": "Unit 1", "kind": "engine", "row": 0, "col": 0, "status": "available",
              "speed_kmh": 28, "cooldown_min": 0}]
    zones = [{"id": "Z1", "name": "a", "cells": [[0, 1]], "center": [0, 1], "asset": None},
             {"id": "Z2", "name": "b", "cells": [[63, 63]], "center": [63, 63], "asset": None}]
    risk = [{"row": i // 64, "col": i % 64, "score": 0.9, "risk": "critical"} for i in range(4096)]
    a, b = build_plans(units, zones, risk, [0.0] * 4096)
    assert [x["zone_id"] for x in a["assignments"]] == ["Z1"]
    assert {"zone_id": "Z2", "reason": "no unit left"} in a["uncovered"]


def test_state_machine():
    mv = {"kind": "movement", "stance": "supports"}
    cam = {"kind": "camera", "stance": "supports"}
    th = {"kind": "thermal", "stance": "supports"}
    assert next_state("detected", [mv]) == "detected"
    assert next_state("detected", [mv], has_requests=True) == "investigating"
    assert next_state("investigating", [mv, cam]) == "corroborated"
    assert next_state("investigating", [mv, cam, th]) == "potential_fire"
    assert next_state("corroborated", [mv, cam], [{"label_kind": "fire_sign", "confidence": 0.6}]) == "potential_fire"
    assert next_state("potential_fire", [mv]) == "potential_fire"              # never moves backwards
    assert next_state("dismissed", [mv, cam, th]) == "dismissed"               # final
    assert next_state("investigating", [mv, {"kind": "camera", "stance": "contradicts"}]) == "investigating"
