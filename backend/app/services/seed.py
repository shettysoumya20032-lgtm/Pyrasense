"""E.3 — demo entities (all provenance 'simulated').

Inventory (cameras, units, assets, zones, herds, the default sim config) is
upserted, so existing simulation runs keep their foreign keys. The demo snapshot
(run_id IS NULL: anomalies, evidence, requests, alerts, incidents, the seeded
satellite detections) is deleted and re-created, so running this again also
resets the demo after people have clicked verify/dismiss.

    python -m app.services.seed

Values come from the handoff (Parts A.2, A.3, E.3). Where the handoff says
"copy from mock.ts" and mock.ts was not available, the text is authored here to
match the handoff's fixed values; those spots are marked AUTHORED.
"""
from __future__ import annotations

import math

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from .. import db as dbmod
from ..config import get_settings
from ..models import (AnomalyCamera, Asset, Camera, CameraCapture, CameraHeartbeat, Dataset, EvidenceItem, FireAlert,
                      FireObservation, Incident, InvestigationStep, MonitoringRequest, Scenario, ServiceStatus,
                      SimConfig, SpeciesBaseline, TerrainCell, Unit, WildlifeAnomaly, WildlifeHerd,
                      WildlifeObservation, Zone)
from ..models.wildlife import STEP_LABELS
from .common import at_hour, audit, cell_center_latlon, disc_cells, parse_iso, rect_cells

SIM = "simulated"

# ------------------------------------------------------------------ A.2 cameras
CAMERAS = [  # id, kind, row, col, status, battery, (hour, min), sampling
    ("CT-02", "camera_trap", 22, 40, "online", 71, (62, 10), "normal"),
    ("CT-04", "camera_trap", 17, 38, "online", 64, (62, 10), "elevated"),
    ("CT-07", "camera_trap", 33, 22, "online", 82, (61, 10), "requested"),
    ("CT-09", "camera_trap", 40, 13, "idle", 55, (58, 10), "normal"),
    ("CT-11", "camera_trap", 50, 41, "online", 90, (62, 10), "normal"),
    ("CT-13", "camera_trap", 8, 26, "offline", 0, (31, 10), "normal"),
    ("CT-15", "camera_trap", 36, 18, "no_response", 12, (55, 10), "requested"),
    ("CT-16", "camera_trap", 54, 45, "online", 77, (62, 10), "normal"),
    ("CT-17", "camera_trap", 26, 52, "no_response", 9, (59, 10), "normal"),
    ("TH-01", "thermal_camera", 13, 48, "online", None, (62, 10), "elevated"),
    ("TH-02", "thermal_camera", 30, 30, "idle", None, (60, 10), "normal"),
    ("TH-03", "thermal_camera", 47, 56, "online", None, (62, 10), "normal"),
    ("TH-04", "thermal_camera", 14, 51, "online", None, (62, 10), "elevated"),
]
VIEW_RANGE = {"camera_trap": 250.0, "thermal_camera": 2000.0}

UNITS = [  # id, name, kind, row, col, status, capacity, speed, cooldown, limitation
    ("E-1", "Engine 1", "engine", 60, 30, "available", "3,000 L water · 4 crew", 28, 0,
     "Road access only; cannot climb slopes above 20°"),
    ("E-2", "Engine 2", "engine", 6, 4, "available", "3,000 L water · 4 crew", 28, 0, "Road access only"),
    ("WT-1", "Water tender 1", "water_tender", 58, 58, "available", "9,000 L water", 22, 0, "Heavy; main roads only"),
    ("HC-A", "Hand crew A", "hand_crew", 30, 32, "assigned", "10 crew · hand tools", 4, 0, "On foot; reaches any terrain"),
    ("HC-B", "Hand crew B", "hand_crew", 32, 3, "unavailable", "8 crew · hand tools", 4, 0,
     "Mandatory crew rest until 18:00 UTC"),
    ("DZ-1", "Dozer 1", "dozer", 61, 12, "cooldown", "Firebreak 200 m/h", 8, 40, "Refuelling; available in 40 min"),
    ("E-3", "Engine 3", "engine", 46, 60, "en_route", "3,000 L water · 4 crew", 28, 0,
     "Returning from a call; 25 min to station"),
]

ASSETS = [("A-1", "Settlement", "settlement", 52, 49, 4), ("A-2", "Shola forest patch", "habitat", 8, 50, 4),
          ("A-3", "Forest rest house", "infrastructure", 26, 12, 1.5)]

ZONES = [  # id, name, r0, r1, c0, c1, centre, asset
    ("Z-NE", "NE ridge grassland", 9, 20, 40, 53, (15, 46), "A-2"),
    ("Z-C", "Central grass slope", 23, 31, 26, 36, (27, 31), None),
    ("Z-SE", "Settlement edge", 44, 51, 38, 47, (47, 43), "A-1"),
    ("Z-W", "West valley scrub", 34, 43, 4, 12, (38, 8), None),
]

SIM_DETECTIONS = [  # id, row, col, (h, m), conf, frp, satellite
    ("DET-0314-A", 15, 45, (56, 25), 62, 18.4, "Aqua"),
    ("DET-0314-B", 19, 50, (62, 5), 48, 9.7, "Terra"),
    ("DET-0313-C", 44, 54, (33, 40), 31, 4.1, "Terra"),
]

HERDS = [
    ("H-1", "Chital (spotted deer)", 24, 12.5, 48.5, [[9, 44], [9, 52], [16, 54], [19, 49], [15, 43]]),
    ("H-2", "Gaur (Indian bison)", 9, 34.5, 18.5, [[30, 14], [29, 22], [36, 25], [40, 18], [37, 12]]),
    ("H-3", "Asian elephant", 7, 45.0, 39.0, [[40, 32], [41, 42], [48, 44], [50, 36]]),
    ("H-4", "Wild boar", 12, 40.0, 9.5, [[36, 5], [36, 14], [44, 14], [44, 5]]),
    ("H-5", "Chital (spotted deer)", 18, 26.0, 30.5, [[22, 26], [22, 35], [30, 35], [30, 26]]),
]

DEFAULT_POLICY = {"signals": ["satellite", "camera", "wildlife"], "auto_request_monitoring": True,
                  "operator": {"verify_delay_min": 10, "dismiss_contradicted": True},
                  "dispatch_on": "verified_incident", "strategy": "optimised"}


def ev(eid, source, kind, h, m, conf, stance, summary, **links):
    return dict(id=eid, source=source, kind=kind, at=(h, m), confidence=conf, stance=stance, summary=summary, **links)


# ------------------------------------------------------------------ anomalies (A.3 + E.3)
ANOMALIES = [
    dict(id="W-01", title="Spotted deer moving away from the NE ridge", state="potential_fire",
         species="Chital (spotted deer)", species_confidence=0.88, detections=23, baseline=6,
         heading=228, speed=1.9, score=0.86, pattern="displacement", loc=(22, 38), last=(62, 4),
         track=[[13, 47], [15, 45], [16, 43], [18, 42], [19, 40], [21, 39], [22, 38]],
         baseline_range=[[9, 44], [9, 52], [16, 54], [19, 49], [15, 43]],
         cameras=["TH-01", "CT-04", "TH-04", "CT-02"],
         evidence=[
             ev("E1", "Movement model", "movement", 61, 38, 0.86, "supports",
                "23 detections in 3 h against a baseline of about 6 per day. Herd left its usual range heading SW."),
             # AUTHORED (mock.ts "unchanged" text not available): thermal confidence = delta/50 (F.4 rule).
             ev("E2", "TH-01 thermal camera", "thermal", 61, 52, 0.71, "supports",
                "Hot spot about 35 °C above background on the NE ridge slope."),
             ev("E3", "CT-04 camera trap", "camera", 62, 2, 0.55, "supports",
                "Smoke/flame detector flags a faint plume above the ridge in 2 of 6 frames."),
             ev("E4", "CT-02 camera trap", "camera", 62, 0, 0.4, "neutral",
                "Deer crossing the frame; no smoke or flame visible."),
             # AUTHORED: links the seeded simulated satellite detection DET-0314-B.
             ev("E5", "MODIS Terra pass", "satellite", 62, 5, 0.48, "supports",
                "Low-confidence hot pixel (48%) over the NE ridge, inside the herd's usual range.",
                fire_observation_id="DET-0314-B"),
         ],
         log=dict(done=6, start=61, active=True, notes={6: "Classified as potential fire: 4 of 5 sources support."})),
    dict(id="W-03", title="Gaur gathering near the west valley", state="investigating",  # title AUTHORED
         species="Gaur (Indian bison)", species_confidence=0.74, detections=11, baseline=3,
         heading=160, speed=0.6, score=0.64, pattern="aggregation", loc=(34, 20), last=(61, 48),
         track=[[31, 17], [32, 18], [33, 19], [34, 20]],  # AUTHORED
         baseline_range=[[30, 14], [29, 22], [36, 25], [40, 18], [37, 12]],
         cameras=["CT-07", "CT-15", "TH-02"],
         evidence=[ev("E1", "Movement model", "movement", 61, 30, 0.64, "supports",  # AUTHORED
                      "11 detections in 3 h against a baseline of about 3 per day. Group holding near one camera.")],
         log=dict(done=3, start=61, active=True,
                  notes={3: "Requested CT-07 burst mode and CT-15 short-interval capture.",
                         4: "CT-15 has not responded (battery 12%)."}),
         requests=[("CT-07", "burst", (61, 8)), ("CT-15", "short_interval", (61, 8))]),
    dict(id="W-05", title="Elephants changing direction near the settlement", state="dismissed",  # title AUTHORED
         species="Asian elephant", species_confidence=0.93, detections=7, baseline=4,
         heading=75, speed=0.9, score=0.57, pattern="direction_change", loc=(47, 45), last=(58, 20),
         track=[[49, 40], [48, 42], [47, 44], [47, 45]],  # AUTHORED
         baseline_range=[[40, 32], [41, 42], [48, 44], [50, 36]],
         cameras=["CT-11", "CT-16", "TH-03"],
         evidence=[
             ev("E1", "Movement model", "movement", 57, 50, 0.57, "supports",  # AUTHORED
                "7 detections in 3 h against a baseline of about 4 per day; heading turned sharply east."),
             ev("E2", "CT-16 camera trap", "camera", 58, 5, 0.82, "contradicts",  # AUTHORED
                "Human activity in frame: two people and a vehicle on the track."),
             ev("E3", "TH-03 thermal camera", "thermal", 58, 10, 0.77, "contradicts", "No hot spot in view."),
         ],
         log=dict(done=6, start=57, active=False,
                  notes={6: "Classified as not a fire: 2 of 3 sources contradict."}),  # AUTHORED
         dismiss=dict(at=(58, 30), reason="Human activity", note="Dismissed: human activity")),
    dict(id="W-07", title="Activity spike near the west valley scrub", state="detected",  # title AUTHORED
         species=None, species_confidence=None, detections=9, baseline=5,
         heading=None, speed=None, score=0.51, pattern="activity_spike", loc=(40, 10), last=(62, 1),
         track=[[39, 9], [40, 10]],  # AUTHORED
         baseline_range=[[36, 5], [36, 14], [44, 14], [44, 5]],  # AUTHORED (west valley)
         cameras=["CT-09", "CT-15"],
         evidence=[ev("E1", "Movement model", "movement", 61, 55, 0.51, "supports",  # AUTHORED
                      "9 detections in 3 h against a baseline of about 5 per day; species not classified.")],
         log=dict(done=1, start=62, active=True, notes={})),
]


def build_steps(anomaly_id: str, done: int, start: int, active: bool, notes: dict) -> list[InvestigationStep]:
    steps = []
    for i, label in enumerate(STEP_LABELS, start=1):
        if i <= done:
            st, at, actor = "done", at_hour(start, (i - 1) * 4), "system"
        elif i == done + 1 and active:
            st, at, actor = "active", None, None
        else:
            st, at, actor = "pending", None, None
        steps.append(InvestigationStep(anomaly_id=anomaly_id, step=i, label=label, status=st, at_utc=at,
                                       actor=actor, note=notes.get(i)))
    return steps


def nearest_burnable(cells: dict, r: int, c: int) -> tuple[int, int]:
    """Nearest cell whose land cover isn't water (grid distance, ties: lower row, then lower col)."""
    if cells.get((r, c)) not in (None, "water"):
        return r, c
    best = min(((math.hypot(rr - r, cc - c), rr, cc) for (rr, cc), lc in cells.items() if lc != "water"))
    return best[1], best[2]


def clear_snapshot(session: Session, scenario_id: str) -> None:
    snap_anoms = select(WildlifeAnomaly.id).where(WildlifeAnomaly.run_id.is_(None),
                                                  WildlifeAnomaly.scenario_id == scenario_id)
    session.execute(delete(Incident).where(Incident.run_id.is_(None)))
    session.execute(delete(FireAlert).where(FireAlert.run_id.is_(None)))
    session.execute(delete(WildlifeObservation).where(WildlifeObservation.run_id.is_(None),
                                                      WildlifeObservation.scenario_id == scenario_id))
    session.execute(delete(CameraCapture).where(CameraCapture.run_id.is_(None)))
    session.execute(delete(MonitoringRequest).where(MonitoringRequest.run_id.is_(None)))
    session.execute(delete(EvidenceItem).where(EvidenceItem.anomaly_id.in_(snap_anoms)))
    session.execute(delete(InvestigationStep).where(InvestigationStep.anomaly_id.in_(snap_anoms)))
    session.execute(delete(AnomalyCamera).where(AnomalyCamera.anomaly_id.in_(snap_anoms)))
    session.execute(delete(WildlifeAnomaly).where(WildlifeAnomaly.run_id.is_(None),
                                                  WildlifeAnomaly.scenario_id == scenario_id))
    session.execute(delete(FireObservation).where(FireObservation.scenario_id == scenario_id,
                                                  FireObservation.provenance == SIM))
    session.execute(delete(SpeciesBaseline).where(SpeciesBaseline.scenario_id == scenario_id,
                                                  SpeciesBaseline.method == "demo_seed"))


def upsert_wind_shift_config(session: Session, scenario_id: str, terrain: dict | None = None,
                             first_ignition: tuple[int, int] | None = None) -> None:
    """The 12th-hour "Wind Shift" mission as a config: the CFG-DEMO-NE fire, then 3 h later the wind
    reverses and rises to 8 m/s, Engine 1 fails and a second fire starts south-west of the settlement.
    Safe to run on its own (upsert only; it changes nothing else)."""
    if terrain is None:
        terrain = {(t.row, t.col): t.land_cover for t in session.scalars(
            select(TerrainCell).where(TerrainCell.scenario_id == scenario_id))}
    ir, ic = first_ignition or nearest_burnable(terrain, 16, 47)
    sr, sc = nearest_burnable(terrain, 57, 43)
    policy = {**DEFAULT_POLICY, "operator": {**DEFAULT_POLICY["operator"], "auto": True}, "replan": "adaptive"}
    session.merge(SimConfig(
        id="CFG-WIND-SHIFT", scenario_id=scenario_id, name="Wind Shift: reversal, unit failure, second fire",
        description="The NE ridge fire of CFG-DEMO-NE. At 14:00 IST (3 h after ignition) the wind reverses and "
                    "rises to 8 m/s, Engine 1 fails and a second fire starts south-west of the settlement. "
                    "Adaptive replanning is on; compare with policy.replan = 'none' for the original strategy.",
        start_utc=parse_iso("2021-03-14T04:30:00Z"), duration_min=720, step_seconds=600,
        ignitions=[{"row": ir, "col": ic, "at_min": 60}], disturbances=[],
        disruptions=[{"at_min": 240, "wind": {"shift_deg": 180, "wind_speed_m_s": 8.0},
                      "unit_failures": ["E-1"], "ignitions": [{"row": sr, "col": sc}],
                      "note": "Atmospheric disturbance: wind reversal and gusts; Engine 1 pump failure; "
                              "new ignition near the settlement."}],
        weather={"mode": "era5"}, unit_overrides={}, camera_overrides={}, params={}, policy=policy,
        seed=42, provenance=SIM))


def seed(session: Session, scenario_id: str) -> dict:
    scen = session.get(Scenario, scenario_id)
    if scen is None:
        raise SystemExit(f"scenario {scenario_id} not loaded; run `python -m app.services.loader` first")
    start = scen.window_start_utc

    clear_snapshot(session, scenario_id)

    # ---------- inventory (upsert)
    cam_pos = {}
    for i, (cid, kind, r, c, status, batt, (h, m), sampling) in enumerate(CAMERAS):
        cam_pos[cid] = (r, c)
        session.merge(Camera(id=cid, scenario_id=scenario_id, ordinal=i, kind=kind, row=r, col=c,
                             view_heading_deg=None, view_range_m=VIEW_RANGE[kind], status=status,
                             battery_pct=batt, last_packet_utc=at_hour(h, m, start), sampling=sampling,
                             provenance=SIM))
    session.flush()
    session.execute(delete(CameraHeartbeat).where(CameraHeartbeat.camera_id.in_([c[0] for c in CAMERAS])))
    for cid, kind, r, c, status, batt, (h, m), _ in CAMERAS:
        session.add(CameraHeartbeat(camera_id=cid, at_utc=at_hour(h, m, start), status=status, battery_pct=batt,
                                    provenance=SIM))

    for i, (uid, name, kind, r, c, status, cap, speed, cool, lim) in enumerate(UNITS):
        session.merge(Unit(id=uid, scenario_id=scenario_id, ordinal=i, name=name, kind=kind, row=r, col=c,
                           status=status, capacity=cap, speed_kmh=speed, cooldown_min=cool, limitation=lim,
                           provenance=SIM))
    for i, (aid, name, kind, cr, cc, radius) in enumerate(ASSETS):
        session.merge(Asset(id=aid, scenario_id=scenario_id, ordinal=i, name=name, kind=kind,
                            cells=disc_cells(cr, cc, radius), provenance=SIM))
    session.flush()
    for i, (zid, name, r0, r1, c0, c1, (cr, cc), asset) in enumerate(ZONES):
        session.merge(Zone(id=zid, scenario_id=scenario_id, ordinal=i, name=name, cells=rect_cells(r0, r1, c0, c1),
                           center_row=cr, center_col=cc, asset_id=asset, provenance=SIM))
    for i, (hid, species, size, hr, hc, rng_poly) in enumerate(HERDS):
        session.merge(WildlifeHerd(id=hid, scenario_id=scenario_id, ordinal=i, species=species, group_size=size,
                                   home_center_row=hr, home_center_col=hc, home_range=rng_poly,
                                   start_row=hr, start_col=hc, provenance=SIM))

    # ---------- default simulation config
    terrain = {(t.row, t.col): t.land_cover for t in session.scalars(
        select(TerrainCell).where(TerrainCell.scenario_id == scenario_id))}
    ir, ic = nearest_burnable(terrain, 16, 47)
    if (ir, ic) != (16, 47):
        print(f"warning: ignition [16, 47] is not burnable; moved to [{ir}, {ic}]")
    session.merge(SimConfig(
        id="CFG-DEMO-NE", scenario_id=scenario_id, name="NE ridge afternoon ignition",
        description="Ignition on the NE ridge at 11:00 IST, a human disturbance near the settlement "
                    "(false-positive test) and a predator near the gaur herd.",
        start_utc=parse_iso("2021-03-14T04:30:00Z"), duration_min=720, step_seconds=600,
        ignitions=[{"row": ir, "col": ic, "at_min": 60}],
        disturbances=[{"kind": "human", "row": 47, "col": 44, "radius_m": 500, "at_min": 120, "duration_min": 90},
                      {"kind": "predator", "row": 34, "col": 20, "radius_m": 300, "at_min": 200, "duration_min": 60}],
        weather={"mode": "era5"}, unit_overrides={}, camera_overrides={}, params={}, policy=DEFAULT_POLICY,
        seed=42, provenance=SIM))
    upsert_wind_shift_config(session, scenario_id, terrain, (ir, ic))

    # ---------- seeded simulated satellite detections (fire_observations, provenance simulated)
    for did, r, c, (h, m), conf, frp, sat in SIM_DETECTIONS:
        lat, lon = cell_center_latlon(r, c)
        session.add(FireObservation(id=did, scenario_id=scenario_id, timestamp_utc=at_hour(h, m, start),
                                    latitude=lat, longitude=lon, row=r, col=c, sensor="MODIS", satellite=sat,
                                    confidence_pct=conf, frp_mw=frp, scan_km=1.1, track_km=1.0, type_code=0,
                                    source_version="demo", provenance=SIM))
    session.flush()

    # ---------- snapshot anomalies
    for a in ANOMALIES:
        first_seen = at_hour(a["log"]["start"], 0, start)
        session.add(WildlifeAnomaly(
            id=a["id"], run_id=None, scenario_id=scenario_id, title=a["title"], state=a["state"],
            species=a["species"], species_confidence=a["species_confidence"], detections=a["detections"],
            baseline_detections_per_day=a["baseline"], heading_deg=a["heading"], speed_m_s=a["speed"],
            anomaly_score=a["score"], pattern=a["pattern"], row=a["loc"][0], col=a["loc"][1], track=a["track"],
            baseline_range=a["baseline_range"], first_seen_utc=first_seen, last_seen_utc=at_hour(*a["last"], start),
            dismiss_reason=(a.get("dismiss") or {}).get("reason"), model_name="demo_seed", model_version="1.0",
            provenance=SIM))
        session.flush()
        for i, cid in enumerate(a["cameras"]):
            r, c = cam_pos[cid]
            session.add(AnomalyCamera(anomaly_id=a["id"], camera_id=cid, ordinal=i,
                                      distance_m=round(math.hypot(r - a["loc"][0], c - a["loc"][1]) * 100, 1)))
        for e in a["evidence"]:
            session.add(EvidenceItem(anomaly_id=a["id"], id=e["id"], seq=int(e["id"][1:]), source=e["source"],
                                     kind=e["kind"], timestamp_utc=at_hour(*e["at"], start),
                                     confidence=e["confidence"], stance=e["stance"], summary=e["summary"],
                                     fire_observation_id=e.get("fire_observation_id"), provenance=SIM))
        steps = build_steps(a["id"], **a["log"])
        if a.get("dismiss"):
            steps[6].status, steps[6].at_utc = "done", at_hour(*a["dismiss"]["at"], start)
            steps[6].actor, steps[6].note = "operator", a["dismiss"]["note"]
        session.add_all(steps)
        for cid, mode, (h, m) in a.get("requests", []):
            session.add(MonitoringRequest(id=f"REQ-{a['id']}-{cid}", run_id=None, anomaly_id=a["id"], camera_id=cid,
                                          mode=mode, requested_at_utc=at_hour(h, m, start),
                                          requested_by="duty_operator", status="pending", provenance=SIM))

    # W-01 is a potential fire, so it already has an open fire alert awaiting the operator (S.5.8).
    session.add(FireAlert(id="FA-0001", run_id=None, source_kind="wildlife_anomaly", anomaly_id="W-01",
                          row=22, col=38, raised_at_utc=at_hour(61, 20, start), state="potential_fire",
                          provenance=SIM))

    # ---------- demo baselines (snapshot only; the engine uses simulated_warmup)
    for species, per_day, src in (("Chital (spotted deer)", 6, "W-01"), ("Gaur (Indian bison)", 3, "W-03"),
                                  ("Asian elephant", 4, "W-05")):
        poly = next(a["baseline_range"] for a in ANOMALIES if a["id"] == src)
        session.add(SpeciesBaseline(id=f"BL-demo-{src}", scenario_id=scenario_id, species=species,
                                    baseline_detections_per_day=per_day, usual_range=[poly], method="demo_seed",
                                    provenance=SIM))

    # ---------- service status (static defaults; /health computes live values)
    session.execute(delete(ServiceStatus))
    for i, (name, kind, status, detail) in enumerate([
        ("Backend API", "api", "connected", ""),
        ("Fire risk model", "model", "connected", "rule_based_index 1.0 (not trained)"),
        ("Spread simulator", "model", "connected", "grid_arrival_time 1.0 (uncalibrated)"),
        ("Wildlife anomaly model", "model", "not_connected", "Scores are seeded demo values"),
        ("Camera image classifier", "model", "not_connected", "No image model installed (Part F.4 optional)"),
        ("Satellite detection feed", "feed", "not_connected", "Demo detections are simulated"),
        ("Camera telemetry", "feed", "not_connected", "Camera states are simulated"),
    ]):
        session.add(ServiceStatus(name=name, ordinal=i, kind=kind, status=status, detail=detail))

    # ---------- dataset rows for the simulated groups
    seed_ids = ("wildlife", "devices", "units")
    session.execute(delete(Dataset).where(Dataset.scenario_id == scenario_id, Dataset.id.in_(seed_ids)))
    session.add_all([
        Dataset(scenario_id=scenario_id, id="wildlife", ordinal=10, name="Wildlife observations and anomalies",
                source="PYRASENSE demo seed", provenance=SIM, timestamp="14 Mar 2021", crs="grid (row, col)",
                units="detections · m/s · degrees", validation="warnings", missing="Speed and species missing for W-07",
                note="No real wildlife data; herds and anomalies are simulated."),
        Dataset(scenario_id=scenario_id, id="devices", ordinal=11, name="Camera network (camera traps, thermal cameras)",
                source="PYRASENSE demo seed", provenance=SIM, timestamp="13 cameras", crs="grid (row, col)",
                units="battery %", validation="warnings", missing="Battery level not reported by 4 thermal cameras",
                note="Cameras are simulated devices; captures are synthetic records without images."),
        Dataset(scenario_id=scenario_id, id="units", ordinal=12, name="Firefighting units",
                source="PYRASENSE demo seed", provenance=SIM, timestamp="7 units", crs="grid (row, col)",
                units="km/h · min", validation="valid", missing="None", note="No real unit inventory; simulated"),
    ])
    audit(session, actor="system", action="seed", entity_type="scenario", entity_id=scenario_id,
          after={"cameras": len(CAMERAS), "units": len(UNITS), "anomalies": len(ANOMALIES), "herds": len(HERDS)})
    return {"cameras": len(CAMERAS), "units": len(UNITS), "zones": len(ZONES), "assets": len(ASSETS),
            "herds": len(HERDS), "anomalies": len(ANOMALIES), "sim_detections": len(SIM_DETECTIONS)}


def main() -> None:
    s = get_settings()
    with dbmod.SessionLocal() as session:
        with session.begin():
            counts = seed(session, s.scenario_id)
    print(f"seeded {s.scenario_id}: {counts}")


if __name__ == "__main__":
    main()
