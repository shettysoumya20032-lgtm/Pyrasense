"""Simulation runs over the database: configs, batch / interactive runs, replay, state, actions, comparisons."""
from __future__ import annotations

import copy
import threading
import time
import uuid
from collections import OrderedDict
from datetime import timedelta

import numpy as np
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from ... import db as dbmod
from ...models import (Camera, SimComparison, SimComparisonRun, SimConfig, SimEvent, SimFrame, SimMetric,
                       SimOperatorAction, SimRun, Zone)
from ..spread import INF
from ...schemas.sim import Policy, SimConfigCreate
from .. import bootstrap as bs
from ..anomalies import STATE_ORDER
from ..common import APIError, audit, cell_center_latlon, iso, utc_now
from ..risk import compute_risk
from . import persist
from .engine import FINAL, Run
from .params import DEFAULT_PARAMS, ENGINE_VERSION, deep_merge, effective_params
from .world import floor_hour, load_world, terrain_and_grid, weather_rows

LIVE: dict[str, Run] = {}
_REPLAY: OrderedDict[tuple[str, int], Run] = OrderedDict()
_REPLAY_MAX = 8
_LOCKS: dict[str, threading.Lock] = {}
_GUARD = threading.Lock()


def _lock(run_id: str) -> threading.Lock:
    with _GUARD:
        return _LOCKS.setdefault(run_id, threading.Lock())


def _validation(prefix: str, exc: ValidationError) -> APIError:
    e = exc.errors()[0]
    loc = ".".join(str(p) for p in (prefix, *e.get("loc", ())) if p != "")
    return APIError(422, "VALIDATION_ERROR", f"{loc}: {e.get('msg', 'invalid')}")


# ------------------------------------------------------------------ configs
def config_json(c: SimConfig) -> dict:
    return {"id": c.id, "scenario_id": c.scenario_id, "name": c.name, "description": c.description,
            "start_utc": iso(c.start_utc), "duration_min": c.duration_min, "step_seconds": c.step_seconds,
            "ignitions": c.ignitions, "disturbances": c.disturbances, "disruptions": c.disruptions or [],
            "weather": c.weather,
            "unit_overrides": c.unit_overrides, "camera_overrides": c.camera_overrides, "params": c.params,
            "policy": c.policy, "seed": c.seed, "created_at": iso(c.created_at), "provenance": c.provenance}


def get_config(db: Session, cid: str) -> SimConfig:
    c = db.get(SimConfig, cid)
    if c is None:
        raise APIError(404, "NOT_FOUND", f"sim config {cid} not found")
    return c


def list_configs(db: Session, sid: str) -> list[dict]:
    bs.get_scenario(db, sid)
    return [config_json(c) for c in db.scalars(select(SimConfig).where(SimConfig.scenario_id == sid)
                                               .order_by(SimConfig.created_at, SimConfig.id))]


def _check_params(over: dict, base: dict, path: str = "params") -> None:
    for k, v in over.items():
        if k not in base:
            raise APIError(422, "VALIDATION_ERROR", f"{path}.{k}: unknown engine parameter")
        if isinstance(base[k], dict):
            if not isinstance(v, dict):
                raise APIError(422, "VALIDATION_ERROR", f"{path}.{k}: must be an object")
            _check_params(v, base[k], f"{path}.{k}")
        elif isinstance(v, dict) or isinstance(v, bool) != isinstance(base[k], bool):
            raise APIError(422, "VALIDATION_ERROR", f"{path}.{k}: wrong type")


def create_config(db: Session, sid: str, body: SimConfigCreate) -> dict:
    scen = bs.get_scenario(db, sid)
    weather_rows(db, sid, body.start_utc, body.duration_min)            # 422 when outside the loaded weather
    terrain, grid = terrain_and_grid(db, scen)
    for i, ig in enumerate(body.ignitions):
        if ig.at_min >= body.duration_min:
            raise APIError(422, "VALIDATION_ERROR", f"ignitions.{i}.at_min: must be < duration_min "
                                                    f"({body.duration_min})")
        if not grid.burnable(ig.row * 64 + ig.col):
            raise APIError(422, "VALIDATION_ERROR", f"ignitions.{i}: cell [{ig.row}, {ig.col}] is "
                                                    f"{terrain[ig.row * 64 + ig.col]['land_cover']} and cannot burn")
    units = {u.id for u in bs.ordered_units(db, sid)}
    cams = set(db.scalars(select(Camera.id).where(Camera.scenario_id == sid)))
    for uid in body.unit_overrides:
        if uid not in units:
            raise APIError(422, "VALIDATION_ERROR", f"unit_overrides.{uid}: unknown unit id")
    for i, d in enumerate(body.disruptions):
        if d.at_min >= body.duration_min:
            raise APIError(422, "VALIDATION_ERROR", f"disruptions.{i}.at_min: must be < duration_min "
                                                    f"({body.duration_min})")
        for uid in d.unit_failures:
            if uid not in units:
                raise APIError(422, "VALIDATION_ERROR", f"disruptions.{i}.unit_failures: unknown unit id {uid}")
        for j, c in enumerate(d.ignitions):
            if not grid.burnable(c.row * 64 + c.col):
                raise APIError(422, "VALIDATION_ERROR", f"disruptions.{i}.ignitions.{j}: cell [{c.row}, {c.col}] "
                                                        f"is {terrain[c.row * 64 + c.col]['land_cover']} and cannot burn")
    for cid in body.camera_overrides:
        if cid not in cams:
            raise APIError(422, "VALIDATION_ERROR", f"camera_overrides.{cid}: unknown camera id")
    _check_params(body.params, DEFAULT_PARAMS)
    cid = body.id or f"CFG-{uuid.uuid4().hex[:8]}"
    if db.get(SimConfig, cid) is not None:
        raise APIError(409, "CONFLICT", f"sim config {cid} already exists")
    policy = body.policy.model_dump()
    if policy["operator"]["auto"] is None:
        del policy["operator"]["auto"]
    cfg = SimConfig(id=cid, scenario_id=sid, name=body.name, description=body.description, start_utc=body.start_utc,
                    duration_min=body.duration_min, step_seconds=600,
                    ignitions=[i.model_dump() for i in body.ignitions],
                    disturbances=[d.model_dump() for d in body.disturbances],
                    disruptions=[d.as_json() for d in body.disruptions], weather=body.weather.as_json(),
                    unit_overrides={k: v.model_dump(exclude_none=True) for k, v in body.unit_overrides.items()},
                    camera_overrides={k: v.model_dump() for k, v in body.camera_overrides.items()},
                    params=body.params, policy=policy, seed=body.seed, provenance="simulated")
    db.add(cfg)
    db.flush()
    audit(db, actor="system", action="create_sim_config", entity_type="sim_config", entity_id=cid,
          after={"name": body.name})
    db.commit()
    return config_json(cfg)


def merged_policy(base: dict, override: dict, mode: str, prefix: str = "policy") -> dict:
    try:
        p = Policy.model_validate(deep_merge(base, override or {})).model_dump()
    except ValidationError as exc:
        raise _validation(prefix, exc) from None
    if p["operator"]["auto"] is None:
        p["operator"]["auto"] = mode == "batch"
    return p


def config_dict(c: SimConfig) -> dict:
    return {"start_utc": c.start_utc, "duration_min": c.duration_min, "ignitions": c.ignitions,
            "disturbances": c.disturbances, "disruptions": c.disruptions or [], "weather": c.weather,
            "unit_overrides": c.unit_overrides, "camera_overrides": c.camera_overrides}


# ------------------------------------------------------------------ runs
def _new_run_id(db: Session) -> str:
    while True:   # the 8-hex short id prefixes every row id of the run, so it must be unique
        rid = str(uuid.uuid4())
        if db.scalar(select(SimRun.id).where(SimRun.id.like(rid[:8] + "%"))) is None:
            return rid


def get_run_row(db: Session, run_id: str) -> SimRun:
    row = db.get(SimRun, run_id)
    if row is None:
        raise APIError(404, "NOT_FOUND", f"sim run {run_id} not found")
    return row


def build_run(db: Session, row: SimRun, cfg: SimConfig | None = None) -> Run:
    cfg = cfg or get_config(db, row.config_id)
    world, grid = load_world(db, cfg.scenario_id, cfg.start_utc, cfg.duration_min)
    try:
        run = Run(run_id=row.id, seed=row.seed, config=config_dict(cfg), policy=copy.deepcopy(row.policy),
                  params=row.params, world=world, grid=grid)
    except ValueError as exc:
        raise APIError(409, "NOT_READY", str(exc)) from None
    for a in db.scalars(select(SimOperatorAction).where(SimOperatorAction.run_id == row.id)
                        .order_by(SimOperatorAction.tick, SimOperatorAction.id)):
        run.queue_action({"tick": a.tick, "id": a.id, "action": a.action, "target_id": a.target_id,
                          "payload": a.payload or {}, "actor": a.actor})
    return run


def _metrics_flat(m: dict | None) -> dict | None:
    return None if m is None else {k: v["value"] for k, v in m.items()}


def _execute_batch(db: Session, row: SimRun, cfg: SimConfig) -> tuple[Run, int]:
    t0 = time.perf_counter()
    run = build_run(db, row, cfg)
    run.run_to(run.total_ticks)
    elapsed = round((time.perf_counter() - t0) * 1000)
    persist.append_frames_events(db, run, 0, 0)
    persist.write_domain(db, run, cfg.scenario_id)
    persist.write_metrics(db, run)
    row.status, row.current_tick, row.fire_arrival_min = "done", run.tick, run.fire_arrival_min()
    row.finished_at = utc_now()
    return run, elapsed


def create_run(db: Session, cfg_id: str, mode: str, seed: int | None, policy_override: dict) -> dict:
    cfg = get_config(db, cfg_id)
    policy = merged_policy(cfg.policy, policy_override, mode)
    row = SimRun(id=_new_run_id(db), config_id=cfg.id, mode=mode, policy=policy, params=effective_params(cfg.params),
                 seed=cfg.seed if seed is None else seed, engine_version=ENGINE_VERSION, status="running",
                 current_tick=0, total_ticks=cfg.duration_min // 10, provenance="simulated")
    db.add(row)
    db.flush()
    if mode == "batch":
        try:
            run, elapsed = _execute_batch(db, row, cfg)
        except APIError:
            db.rollback()
            raise
        except Exception as exc:
            db.rollback()
            row = SimRun(id=row.id, config_id=cfg.id, mode=mode, policy=policy, params=effective_params(cfg.params),
                         seed=row.seed, engine_version=ENGINE_VERSION, status="failed", current_tick=0,
                         total_ticks=cfg.duration_min // 10, error=f"{type(exc).__name__}: {exc}")
            db.add(row)
            db.commit()
            raise APIError(500, "RUN_FAILED", f"simulation run failed: {exc}") from exc
        audit(db, actor="system", action="sim_run", entity_type="sim_run", entity_id=row.id, run_id=row.id,
              after={"mode": mode, "seed": row.seed, "elapsed_ms": elapsed})
        db.commit()
        return {"run_id": row.id, "status": "done", "total_ticks": row.total_ticks, "elapsed_ms": elapsed,
                "metrics": _metrics_flat(run.metrics), "provenance": "simulated"}
    run = build_run(db, row, cfg)
    persist.append_frames_events(db, run, 0, 0)
    run.saved_events = len(run.events)
    row.status = "paused"
    audit(db, actor="system", action="sim_run", entity_type="sim_run", entity_id=row.id, run_id=row.id,
          after={"mode": mode, "seed": row.seed})
    db.commit()
    LIVE[row.id] = run
    return {"run_id": row.id, "status": "paused", "current_tick": 0, "total_ticks": row.total_ticks,
            "provenance": "simulated"}


def live_run(db: Session, row: SimRun) -> Run:
    """The in-memory engine of an interactive run; rebuilt by replay after a restart."""
    run = LIVE.get(row.id)
    if run is not None and run.tick == row.current_tick:
        return run
    run = build_run(db, row)
    run.run_to(row.current_tick)
    # Actions recorded for the next tick were applied live (and persisted) before the restart.
    for act in sorted((a for a in run.pending_actions if a["tick"] == run.tick + 1), key=lambda a: a["id"]):
        run.apply_now(act)
        run.pending_actions.remove(act)
    run.saved_events = len(run.events)
    LIVE[row.id] = run
    return run


def run_at(db: Session, row: SimRun, tick: int) -> Run:
    if tick < 0 or tick > row.current_tick:
        raise APIError(400, "BAD_INPUT", f"tick must be between 0 and {row.current_tick}")
    if row.mode == "interactive" and row.status != "done" and tick == row.current_tick:
        return live_run(db, row)
    key = (row.id, tick)
    if key in _REPLAY:
        _REPLAY.move_to_end(key)
        return _REPLAY[key]
    run = build_run(db, row)
    run.run_to(tick)
    _REPLAY[key] = run
    while len(_REPLAY) > _REPLAY_MAX:
        _REPLAY.popitem(last=False)
    return run


def event_json(e) -> dict:
    g = (lambda k: e[k]) if isinstance(e, dict) else (lambda k: getattr(e, k))
    return {"tick": g("tick"), "t_min": g("t_min"), "kind": g("kind"), "entity_type": g("entity_type"),
            "entity_id": g("entity_id"), "row": g("row"), "col": g("col"), "payload": g("payload")}


def _save_live(db: Session, row: SimRun, run: Run, scenario_id: str) -> list[dict]:
    new_events = run.events[run.saved_events:]
    persist.append_frames_events(db, run, row.current_tick + 1, run.saved_events)
    run.saved_events = len(run.events)
    persist.delete_domain(db, run.run_id)
    persist.write_domain(db, run, scenario_id)
    row.current_tick = run.tick
    if run.done:
        persist.write_metrics(db, run)
        row.status, row.fire_arrival_min, row.finished_at = "done", run.fire_arrival_min(), utc_now()
    return [event_json(e) for e in new_events]


def advance(db: Session, run_id: str, ticks: int) -> dict:
    row = get_run_row(db, run_id)
    if row.mode != "interactive":
        raise APIError(409, "STATE_CONFLICT", "only interactive runs can be advanced")
    with _lock(run_id):
        db.refresh(row)
        if row.status == "done":
            raise APIError(409, "STATE_CONFLICT", "run already finished")
        cfg = get_config(db, row.config_id)
        run = live_run(db, row)
        for _ in range(ticks):
            if run.done:
                break
            run.step()
        events = _save_live(db, row, run, cfg.scenario_id)
        if run.done:
            row.status = "done"
            LIVE.pop(run_id, None)
        else:
            row.status = "paused"
        db.commit()
    return {"current_tick": run.tick, "t_min": run.tick * 10, "timestamp_utc": iso(run.time_at(run.tick)),
            "events": events, "status": row.status, "provenance": "simulated"}


def run_json(db: Session, row: SimRun) -> dict:
    cfg = db.get(SimConfig, row.config_id)
    metrics = metrics_json(db, row.id) if row.status == "done" else None
    return {"id": row.id, "config_id": row.config_id, "config_name": cfg.name if cfg else None, "mode": row.mode,
            "policy": row.policy, "seed": row.seed, "engine_version": row.engine_version, "status": row.status,
            "current_tick": row.current_tick, "total_ticks": row.total_ticks, "error": row.error,
            "created_at": iso(row.created_at), "finished_at": iso(row.finished_at), "metrics": metrics,
            "provenance": row.provenance}


def list_runs(db: Session, sid: str, config_id: str | None) -> list[dict]:
    bs.get_scenario(db, sid)
    q = select(SimRun).join(SimConfig, SimRun.config_id == SimConfig.id).where(SimConfig.scenario_id == sid)
    if config_id:
        q = q.where(SimRun.config_id == config_id)
    return [run_json(db, r) for r in db.scalars(q.order_by(SimRun.created_at.desc(), SimRun.id))]


def metrics_json(db: Session, run_id: str) -> dict:
    return {m.metric: {"value": m.value, "unit": m.unit, "detail": m.detail}
            for m in db.scalars(select(SimMetric).where(SimMetric.run_id == run_id).order_by(SimMetric.metric))}


def frames_json(db: Session, run_id: str, frm: int, to: int | None) -> list[dict]:
    get_run_row(db, run_id)
    to = frm + 143 if to is None else min(to, frm + 143)
    rows = db.scalars(select(SimFrame).where(SimFrame.run_id == run_id, SimFrame.tick >= frm, SimFrame.tick <= to)
                      .order_by(SimFrame.tick))
    return [{"tick": f.tick, "t_min": f.t_min, "timestamp_utc": iso(f.timestamp_utc), "weather": f.weather,
             "burning_cells": f.burning_cells, "burned_cells": f.burned_cells, "line_cells": f.line_cells,
             "herds": f.herds, "units": f.units, "cameras": f.cameras} for f in rows]


def events_json(db: Session, run_id: str, frm: int | None, to: int | None, kind: str | None) -> list[dict]:
    get_run_row(db, run_id)
    q = select(SimEvent).where(SimEvent.run_id == run_id)
    if frm is not None:
        q = q.where(SimEvent.tick >= frm)
    if to is not None:
        q = q.where(SimEvent.tick <= to)
    if kind:
        q = q.where(SimEvent.kind.in_(kind.split(",")))
    return [event_json(e) for e in db.scalars(q.order_by(SimEvent.tick, SimEvent.id))]


# ------------------------------------------------------------------ operator actions on runs
def run_action(db: Session, run_id: str, action: str, target_id: str, payload: dict, actor: str):
    row = get_run_row(db, run_id)
    if row.mode != "interactive" or row.status == "done":
        raise APIError(409, "STATE_CONFLICT", "actions apply only to interactive runs that are not finished "
                                              "(batch runs use the automatic operator policy)")
    with _lock(run_id):
        cfg = get_config(db, row.config_id)
        run = live_run(db, row)
        a = next((x for x in run.anomalies if x["id"] == target_id), None)
        al = run.alert_by_id.get(target_id)
        if a is None and al is None:
            raise APIError(404, "NOT_FOUND", f"{target_id} is not an anomaly or alert of run {run_id}")
        state = a["state"] if a else al["state"]
        if action == "verify" and (a and state not in ("potential_fire", "corroborated")
                                   or al and state != "potential_fire"):
            raise APIError(409, "STATE_CONFLICT", f"{target_id} is {state}; it cannot be verified")
        if action in ("dismiss", "request_monitoring") and state in FINAL:
            raise APIError(409, "STATE_CONFLICT", f"{target_id} is already {state}")
        if action == "request_monitoring":
            if a is None:
                raise APIError(400, "BAD_INPUT", "monitoring requests are made for anomalies")
            ids = payload.get("camera_ids") or [c for c, _ in a["cameras"]]
            if not ids:
                raise APIError(400, "BAD_INPUT", "no cameras to request")
            unknown = [i for i in ids if i not in run.cam_by_id]
            if unknown:
                raise APIError(400, "BAD_INPUT", f"unknown camera id(s): {', '.join(unknown)}")
            payload = {**payload, "camera_ids": ids}
        rec = SimOperatorAction(run_id=run_id, tick=run.tick + 1, action=action, target_id=target_id,
                                payload=payload, actor=actor)
        db.add(rec)
        db.flush()
        act = {"tick": rec.tick, "id": rec.id, "action": action, "target_id": target_id, "payload": payload,
               "actor": actor}
        result = run.apply_now(act)
        _save_live(db, row, run, cfg.scenario_id)
        audit(db, actor=actor, action=action, entity_type="anomaly" if a else "fire_alert", entity_id=target_id,
              before={"state": state}, after={"state": (a or al)["state"]}, run_id=run_id,
              reason=payload.get("reason") or payload.get("note"))
        db.commit()
    if action == "request_monitoring":
        requested, unreachable = result
        return {"requested": requested, "unreachable": unreachable, "anomaly": run.anomaly_json(a)}
    if a is not None:
        out = run.anomaly_json(a)
        if action == "verify":
            out["incident_id"] = result
        return out
    out = next(x for x in run.alerts_json() if x["id"] == target_id)
    if action == "verify":
        out["incident_id"] = result
    return out


def state_json(db: Session, run_id: str, tick: int | None) -> dict:
    row = get_run_row(db, run_id)
    return run_at(db, row, row.current_tick if tick is None else tick).state_json()


# ------------------------------------------------------------------ bootstrap for a run (S.11)
def run_bootstrap(db: Session, sid: str, run_id: str, tick: int | None) -> dict:
    row = get_run_row(db, run_id)
    cfg = get_config(db, row.config_id)
    if cfg.scenario_id != sid:
        raise APIError(404, "NOT_FOUND", f"run {run_id} does not belong to scenario {sid}")
    tick = row.current_tick if tick is None else tick
    run = run_at(db, row, tick)
    scen = bs.get_scenario(db, sid)
    terrain = bs.load_terrain(db, scen)
    now_t = run.time_at(tick)
    weather = bs.load_window_weather(db, scen, start=floor_hour(now_t) - timedelta(hours=scen.now_index))
    now = weather[scen.now_index]
    soil = now["soil_moisture_0_7cm_m3_m3"]
    risk = compute_risk(terrain, now, soil)
    anomalies = sorted((run.anomaly_json(a) for a in run.anomalies), key=lambda x: x["last_seen_utc"], reverse=True)
    anomalies.sort(key=lambda x: STATE_ORDER.index(x["state"]))
    last_cap: dict[str, int] = {}
    for c in run.captures:
        last_cap[c["camera_id"]] = c["tick"]
    cam_state = {c["id"]: c for c in run.cameras}
    devices = []
    for c in db.scalars(select(Camera).where(Camera.scenario_id == sid).order_by(Camera.ordinal, Camera.id)):
        st = cam_state[c.id]
        devices.append({"id": c.id, "kind": c.kind, "row": c.row, "col": c.col, "status": st["status"],
                        "battery_pct": c.battery_pct,
                        "last_packet_utc": iso(run.time_at(last_cap[c.id]) if c.id in last_cap else run.start),
                        "sampling": st["sampling"], "provenance": "simulated"})
    run_units = {u["id"]: u for u in run.units_json()}
    units = []
    for u in bs.ordered_units(db, sid):
        j = bs.unit_json(u)
        ru = run_units[u.id]
        j.update(row=int(round(ru["row"])), col=int(round(ru["col"])), status=ru["status"], provenance="simulated")
        units.append(j)
    detections = []
    for d in run.sat_detections:
        lat, lon = cell_center_latlon(d["row"], d["col"])
        detections.append({"id": d["id"], "timestamp_utc": iso(d["time"]), "latitude": lat, "longitude": lon,
                           "row": d["row"], "col": d["col"], "satellite": d["satellite"],
                           "confidence_pct": d["confidence_pct"], "frp_mw": d["frp_mw"], "scan_km": 1.0,
                           "track_km": 1.0, "provenance": "simulated"})
    datasets = bs.datasets_json(db, sid) + [{
        "id": "sim-run", "name": f"Simulation run {run.short}", "source": f"PYRASENSE engine {ENGINE_VERSION}",
        "provenance": "simulated", "timestamp": f"tick {tick} · {iso(now_t)}", "crs": "grid (row, col)",
        "units": "10-minute ticks", "validation": "valid", "missing": "None",
        "note": "Everything in this run is simulated with uncalibrated parameters; results describe the simulation."}]
    return {
        "terrain": [{"row": t["row"], "col": t["col"], "elevation_m": t["elevation_m"], "slope_deg": t["slope_deg"],
                     "aspect_deg": t["aspect_deg"], "land_cover": t["land_cover"],
                     "tree_fraction": t["tree_fraction"], "shrub_fraction": t["shrub_fraction"],
                     "grass_fraction": t["grass_fraction"], "soil_moisture": soil} for t in terrain],
        "shade": [t["hillshade"] for t in terrain],
        "weather": weather,
        "detections": detections,
        "anomalies": anomalies,
        "devices": devices,
        "units": units,
        "zones": bs.zones_json(db, scen, risk),
        "assets": [{"id": a["id"], "name": a["name"], "kind": a["kind"], "cells": a["cells"]} for a in run.assets],
        "datasets": datasets,
        "services": bs.services_json(db),
        "sim": {"run_id": run.run_id, "tick": tick, "t_min": tick * 10, "timestamp_utc": iso(now_t),
                "fire_state": run.fire_state(), "herds": run.herds_json(), "alerts": run.alerts_json()},
    }


# ------------------------------------------------------------------ Wind Shift: disruptions on a live run
def run_disruption(db: Session, run_id: str, spec: dict, actor: str) -> dict:
    """Apply a disruption to an interactive run now (start of the next tick), without restarting it.
    Recorded in sim_operator_actions, so a replay (or a restart of the server) re-applies it exactly."""
    row = get_run_row(db, run_id)
    if row.mode != "interactive" or row.status == "done":
        raise APIError(409, "STATE_CONFLICT", "disruptions apply to interactive runs that are not finished; "
                                              "for batch runs put them in the config (disruptions[])")
    with _lock(run_id):
        cfg = get_config(db, row.config_id)
        run = live_run(db, row)
        t_now = 10 * run.tick
        by_id = {u["id"]: u for u in run.units}
        for uid in spec["unit_failures"]:
            if uid not in by_id:
                raise APIError(400, "BAD_INPUT", f"unknown unit id {uid}")
            if by_id[uid]["failed"]:
                raise APIError(409, "STATE_CONFLICT", f"unit {uid} has already failed")
        for c in spec["ignitions"]:
            cell = c["row"] * 64 + c["col"]
            if not run.grid.burnable(cell):
                raise APIError(400, "BAD_INPUT", f"cell [{c['row']}, {c['col']}] is {run.land_cover[cell]} "
                                                 "and cannot burn")
            queued = any(ig["row"] * 64 + ig["col"] == cell and ig["at_min"] >= t_now for ig in run.ignitions)
            if run.fire.arrival[cell] <= t_now or queued:
                raise APIError(409, "STATE_CONFLICT", f"cell [{c['row']}, {c['col']}] is already burning, burned "
                                                      "or about to ignite")
        rec = SimOperatorAction(run_id=run_id, tick=run.tick + 1, action="disrupt", target_id="disruption",
                                payload=spec, actor=actor)
        db.add(rec)
        db.flush()
        act = {"tick": rec.tick, "id": rec.id, "action": "disrupt", "target_id": "disruption", "payload": spec,
               "actor": actor}
        result = run.apply_now(act)
        _save_live(db, row, run, cfg.scenario_id)
        audit(db, actor=actor, action="disrupt", entity_type="sim_run", entity_id=run_id, run_id=run_id,
              after={"disruption_id": result["id"], "wind": spec.get("wind"),
                     "unit_failures": spec["unit_failures"], "ignitions": spec["ignitions"],
                     "replan_id": result["replan_id"]}, reason=spec.get("note"))
        db.commit()
    plan = result.pop("replan")
    return {"disruption": result, "replan": plan, "current_tick": run.tick, "applied_at_tick": rec.tick,
            "policy": {"strategy": run.policy["strategy"], "replan": run.policy.get("replan", "none")},
            "note": "Applied at the start of the next tick. Replanning happens at once in adaptive runs; "
                    "a new ignition is planned for only after the sensors detect it.",
            "provenance": "simulated"}


def assessment_json(db: Session, run_id: str, tick: int | None, horizon_min: int) -> dict:
    """Predictive reassessment at a tick: fire forecast under the weather now in force, the zones and
    assets in its path, known fronts, and the rule-based risk index recomputed for that weather."""
    row = get_run_row(db, run_id)
    cfg = get_config(db, row.config_id)
    run = run_at(db, row, row.current_tick if tick is None else tick)
    T = 10 * run.tick
    w = run.weather.for_tick(max(run.tick, 1))
    f = run.fire.forecast(T, horizon_min, w)
    arr = run.fire.arrival
    end = T + horizon_min
    zones = []
    for z in db.scalars(select(Zone).where(Zone.scenario_id == cfg.scenario_id).order_by(Zone.ordinal, Zone.id)):
        cells = [r * 64 + c for r, c in z.cells]
        hit = [f[i] for i in cells if T < f[i] <= end]
        zones.append({"id": z.id, "name": z.name, "cells": len(cells),
                      "burned_cells": sum(1 for i in cells if arr[i] <= T), "forecast_cells": len(hit),
                      "earliest_arrival_min": round(min(hit), 1) if hit else None,
                      "status": "affected" if hit else "clear"})
    assets = []
    for a in run.assets:
        cells = [r * 64 + c for r, c in a["cells"]]
        burned = any(arr[i] <= T for i in cells)
        hit = [f[i] for i in cells if T < f[i] <= end]
        assets.append({"id": a["id"], "name": a["name"], "kind": a["kind"],
                       "status": "reached" if burned else "threatened" if hit else "safe",
                       "earliest_arrival_min": round(min(hit), 1) if hit else None})
    scen = bs.get_scenario(db, cfg.scenario_id)
    terrain, _ = terrain_and_grid(db, scen)
    risk_now = compute_risk(terrain, w, w["soil_moisture_0_7cm_m3_m3"])
    order = ("low", "moderate", "high", "critical")
    counts_now = {k: sum(1 for c in risk_now if c["risk"] == k) for k in order}
    counts_start = {k: sum(1 for c in run.risk_class if c == k) for k in order}
    raised = sum(1 for c, s in zip(risk_now, run.risk_class) if order.index(c["risk"]) > order.index(s))
    return {
        "run_id": run.run_id, "tick": run.tick, "t_min": T, "timestamp_utc": iso(run.time_at(run.tick)),
        "weather": {k: w[k] for k in ("temperature_c", "relative_humidity_pct", "wind_speed_m_s", "wind_from_deg",
                                      "soil_moisture_0_7cm_m3_m3")},
        "horizon_min": horizon_min,
        "forecast_arrival_min": [None if a == INF else round(a, 1) for a in f],
        "forecast_new_ha": sum(1 for a in f if T < a <= end),
        "fronts": run.fronts_json(), "zones": zones, "assets": assets,
        "risk": {"kind": "relative_risk_index", "score": [round(c["score"], 3) for c in risk_now],
                 "class": [c["risk"] for c in risk_now], "class_counts": counts_now,
                 "class_counts_at_start": counts_start, "cells_raised_since_start": raised,
                 "note": "Rule-based relative index (F.1) recomputed for the weather now in force. It is not a "
                         "calibrated ignition probability: no local fire records exist to calibrate one."},
        "note": "Forecast = the simulation's own fire model run forward with today's lines and constant weather.",
        "provenance": "simulated",
    }


def _branch(db: Session, src: SimRun, cfg: SimConfig, replan: str, extra: dict | None) -> SimRun:
    """A batch run with the source run's config, seed, policy (replan overridden) and recorded actions."""
    policy = {**copy.deepcopy(src.policy), "replan": replan}
    row = SimRun(id=_new_run_id(db), config_id=cfg.id, mode="batch", policy=policy, params=src.params,
                 seed=src.seed, engine_version=ENGINE_VERSION, status="running", current_tick=0,
                 total_ticks=src.total_ticks, provenance="simulated")
    db.add(row)
    db.flush()
    old, new = src.id.replace("-", "")[:8], row.id.replace("-", "")[:8]
    for a in db.scalars(select(SimOperatorAction).where(SimOperatorAction.run_id == src.id)
                        .order_by(SimOperatorAction.tick, SimOperatorAction.id)):
        db.add(SimOperatorAction(run_id=row.id, tick=a.tick, action=a.action, target_id=a.target_id.replace(old, new),
                                 payload=a.payload, actor=a.actor))
    if extra:
        db.add(SimOperatorAction(run_id=row.id, tick=extra["tick"], action="disrupt", target_id="disruption",
                                 payload=extra["spec"], actor="what_if"))
    db.flush()
    return row


def compare_strategies(db: Session, run_id: str, spec: dict | None, at_tick: int | None) -> dict:
    """Original (replan none) vs adaptive on identical conditions: same config, seed and recorded actions
    (disruptions included), plus an optional what-if disruption. Both branches are stepped in lockstep
    to find the first tick where they differ, then stored as ordinary batch runs."""
    src = get_run_row(db, run_id)
    cfg = get_config(db, src.config_id)
    extra = None
    if spec is not None:
        tick = (src.current_tick + 1) if at_tick is None else at_tick
        if not 1 <= tick <= src.total_ticks:
            raise APIError(400, "BAD_INPUT", f"at_tick must be between 1 and {src.total_ticks}")
        units = {u.id for u in bs.ordered_units(db, cfg.scenario_id)}
        terrain, grid = terrain_and_grid(db, bs.get_scenario(db, cfg.scenario_id))
        for uid in spec["unit_failures"]:
            if uid not in units:
                raise APIError(400, "BAD_INPUT", f"unknown unit id {uid}")
        for c in spec["ignitions"]:
            if not grid.burnable(c["row"] * 64 + c["col"]):
                raise APIError(400, "BAD_INPUT", f"cell [{c['row']}, {c['col']}] is "
                                                 f"{terrain[c['row'] * 64 + c['col']]['land_cover']} and cannot burn")
        extra = {"tick": tick, "spec": spec}
    t0 = time.perf_counter()
    rows = {"original": _branch(db, src, cfg, "none", extra), "adaptive": _branch(db, src, cfg, "adaptive", extra)}
    runs = {k: build_run(db, r, cfg) for k, r in rows.items()}
    diverged = None
    while not runs["original"].done:
        runs["original"].step()
        runs["adaptive"].step()
        if diverged is None and runs["original"].state_hash() != runs["adaptive"].state_hash():
            diverged = runs["original"].tick
    out = {}
    for name, r in rows.items():
        run = runs[name]
        persist.append_frames_events(db, run, 0, 0)
        persist.write_domain(db, run, cfg.scenario_id)
        persist.write_metrics(db, run)
        r.status, r.current_tick, r.fire_arrival_min, r.finished_at = "done", run.tick, run.fire_arrival_min(), utc_now()
        ms = [p["elapsed_ms"] for p in run.replans]
        out[name] = {"run_id": r.id, "policy": {"strategy": r.policy["strategy"], "replan": r.policy["replan"]},
                     "metrics": _metrics_flat(run.metrics),
                     "area_by_ignition": run.metrics["final_area_ha"]["detail"]["by_ignition"],
                     "assets_reached": run.metrics["assets_reached"]["detail"]["names"],
                     "replans": [{"replan_id": p["replan_id"], "t_min": p["t_min"], "reasons": p["reasons"],
                                  "assignments": len(p["assignments"]), "elapsed_ms": p["elapsed_ms"]}
                                 for p in run.replans],
                     "replan_ms": {"max": max(ms), "mean": round(sum(ms) / len(ms), 1), "n": len(ms)} if ms else None}
        audit(db, actor="system", action="sim_run", entity_type="sim_run", entity_id=r.id, run_id=r.id,
              after={"mode": "batch", "seed": r.seed, "branch_of": src.id, "variant": name})
    db.commit()
    keys = ("final_area_ha", "area_added_after_disruption_ha", "assets_reached", "assets_reached_after_disruption",
            "unit_busy_after_disruption_pct", "units_reassigned", "replans")
    o, a = out["original"]["metrics"], out["adaptive"]["metrics"]
    diff = {k: (None if o.get(k) is None or a.get(k) is None else round(a[k] - o[k], 2)) for k in keys}
    return {"source_run_id": src.id, "config_id": cfg.id, "seed": src.seed,
            "what_if": extra, "identical_until_tick": (diverged - 1) if diverged else src.total_ticks,
            "branches": out, "difference_adaptive_minus_original": diff,
            "elapsed_ms": round((time.perf_counter() - t0) * 1000),
            "note": "One seed, simulation only, uncalibrated parameters. Use a comparison over many seeds "
                    "(POST /sim-configs/{id}/comparisons with replan variants) before drawing any conclusion.",
            "provenance": "simulated"}


# ------------------------------------------------------------------ comparisons
def create_comparison(db: Session, cfg_id: str, name: str, seeds: list[int], variants: list[dict]) -> SimComparison:
    cfg = get_config(db, cfg_id)
    for i, v in enumerate(variants):
        merged_policy(cfg.policy, v["policy"], "batch", prefix=f"variants.{i}.policy")
    comp = SimComparison(id=str(uuid.uuid4()), config_id=cfg_id, name=name, seeds=seeds, variants=variants,
                         status="running")
    db.add(comp)
    audit(db, actor="system", action="create_comparison", entity_type="sim_comparison", entity_id=comp.id,
          after={"runs": len(seeds) * len(variants)})
    db.commit()
    return comp


def run_comparison(comp_id: str) -> None:
    """Background task: len(seeds) × len(variants) batch runs, then the summary."""
    with dbmod.SessionLocal() as db:
        comp = db.get(SimComparison, comp_id)
        try:
            cfg = get_config(db, comp.config_id)
            for v in comp.variants:
                for seed in comp.seeds:
                    res = create_run(db, cfg.id, "batch", seed, v["policy"])
                    db.add(SimComparisonRun(comparison_id=comp.id, run_id=res["run_id"], variant_name=v["name"],
                                            seed=seed))
                    db.commit()
            comp.summary = summarize(db, comp)
            comp.status = "done"
        except Exception as exc:  # recorded on the row; the API reports it
            db.rollback()
            comp = db.get(SimComparison, comp_id)
            comp.status, comp.summary = "failed", {"error": f"{type(exc).__name__}: {exc}"}
        db.commit()


def summarize(db: Session, comp: SimComparison) -> dict:
    links = db.scalars(select(SimComparisonRun).where(SimComparisonRun.comparison_id == comp.id)).all()
    by_variant: dict[str, list[dict]] = {v["name"]: [] for v in comp.variants}
    for link in links:
        by_variant[link.variant_name].append(metrics_json(db, link.run_id))
    out = {}
    for name, runs in by_variant.items():
        names = sorted({k for m in runs for k in m})
        out[name] = {}
        for metric in names:
            vals = [m[metric]["value"] for m in runs if metric in m]
            happened = [v for v in vals if v is not None]
            if happened:
                p25, med, p75 = (float(x) for x in np.percentile(happened, [25, 50, 75]))
            else:
                p25 = med = p75 = None
            out[name][metric] = {"median": med, "p25": p25, "p75": p75, "n_happened": len(happened), "n": len(vals),
                                 "unit": runs[0][metric]["unit"] if runs and metric in runs[0] else None}
    # Replanning wall-clock time (not a metric: it is not reproducible), from the replan events.
    ms_by_variant: dict[str, list[float]] = {v["name"]: [] for v in comp.variants}
    for link in links:
        for e in db.scalars(select(SimEvent).where(SimEvent.run_id == link.run_id, SimEvent.kind == "replan")):
            ms_by_variant[link.variant_name].append(float(e.payload.get("elapsed_ms", 0.0)))
    for name, ms in ms_by_variant.items():
        if ms:
            p25, med, p75 = (float(x) for x in np.percentile(ms, [25, 50, 75]))
            out[name]["replan_elapsed_ms"] = {"median": med, "p25": p25, "p75": p75, "max": max(ms),
                                              "n_happened": len(ms), "n": len(ms), "unit": "ms (wall clock)"}
    return out


def comparison_json(db: Session, comp_id: str) -> dict:
    comp = db.get(SimComparison, comp_id)
    if comp is None:
        raise APIError(404, "NOT_FOUND", f"comparison {comp_id} not found")
    links = db.scalars(select(SimComparisonRun).where(SimComparisonRun.comparison_id == comp.id)).all()
    order = {v["name"]: i for i, v in enumerate(comp.variants)}
    links = sorted(links, key=lambda x: (order.get(x.variant_name, 99), x.seed))
    return {"id": comp.id, "config_id": comp.config_id, "name": comp.name, "status": comp.status,
            "seeds": comp.seeds, "variants": comp.variants, "summary": comp.summary,
            "runs": [{"run_id": x.run_id, "variant_name": x.variant_name, "seed": x.seed,
                      "metrics": {k: v["value"] for k, v in metrics_json(db, x.run_id).items()}} for x in links],
            "note": "Simulation results under uncalibrated assumptions; not real-world performance.",
            "provenance": "simulated"}
