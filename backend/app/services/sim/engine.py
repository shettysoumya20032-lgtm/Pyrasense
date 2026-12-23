"""S.1 — the simulation Run: init, step() in the fixed 12-stage order, operator actions, state, hash.

A Run is pure in-memory Python. It takes plain-data inputs (see `world` in __init__)
and never touches the database, the wall clock, `random`, `hash()` or unordered
iteration, so the same config + seed + operator actions always give the same run.
"""
from __future__ import annotations

import hashlib
import json
import math
from datetime import datetime, timedelta

import numpy as np

from ..spread import INF, SpreadGrid
from ..state_machine import next_state
from . import cameras as cammod
from . import detector, metrics, response, satellite, wildlife
from . import replan as replanner
from .fire import BURNED, BURNING, LINE, FireModel
from .params import ENGINE_VERSION
from .weather import WeatherSeries

STEP_LABELS = ("Anomaly detected", "Nearby devices identified", "Monitoring requested", "Device response received",
               "Evidence analysed", "Event classified", "Operator notified")
FINAL = ("dismissed", "verified_incident")


def _iso(d: datetime) -> str:
    return d.strftime("%Y-%m-%dT%H:%M:%SZ")


def _actor_kind(who: str) -> str:
    return who if who in ("system", "operator_policy") else "operator"


class Run:
    def __init__(self, *, run_id: str, seed: int, config: dict, policy: dict, params: dict, world: dict,
                 grid: SpreadGrid | None = None):
        """world: terrain [dict] row-major, weather_hourly [dict], herds, cameras, units, assets, zones,
        baselines {species: {per_day, ranges}}, risk [dict] (F.1 at the run's start hour)."""
        self.run_id, self.short = run_id, run_id.replace("-", "")[:8]
        self.seed = int(seed)
        self.cfg = config
        self.policy = policy
        self.params = params
        self.signals = set(policy["signals"])
        self.start: datetime = config["start_utc"]
        self.total_ticks = config["duration_min"] // 10
        self.tick = 0
        self.engine_version = ENGINE_VERSION

        terrain = world["terrain"]
        self.land_cover = [t["land_cover"] for t in terrain]
        self.slope = [t["slope_deg"] for t in terrain]
        self.grid = grid or SpreadGrid(self.land_cover, [t["elevation_m"] for t in terrain])
        self.fire = FireModel(self.grid, self.land_cover, params["fire"]["burn_min"])
        self.weather = WeatherSeries(world["weather_hourly"], self.start, config.get("weather") or {"mode": "era5"})
        self.risk_score = [c["score"] for c in world["risk"]]
        self.risk_class = [c["risk"] for c in world["risk"]]
        self.assets = world["assets"]
        self.disturbances = list(config.get("disturbances") or [])
        self.ignitions = sorted(config["ignitions"], key=lambda i: (i["at_min"], i["row"], i["col"]))
        self.herds = wildlife.init_herds(self.seed, world["herds"])
        self.species_list = sorted({h["species"] for h in self.herds})
        self.cameras = cammod.init_cameras(world["cameras"], config.get("camera_overrides") or {})
        self.cam_by_id = {c["id"]: c for c in self.cameras}
        self.smoke_mask, self.thermal_mask = cammod.build_masks(self.cameras, params)
        self.units = response.init_units(world["units"], config.get("unit_overrides") or {})
        self.baselines = world.get("baselines") or {}
        if "wildlife" in self.signals and not self.baselines:
            raise ValueError("species baselines missing: run `python -m app.services.sim.warmup` first")

        self.events: list[dict] = []
        self.frames: list[dict] = []
        self.requests: list[dict] = []
        self.captures: list[dict] = []
        self.observations: list[dict] = []
        self.anomalies: list[dict] = []
        self.alerts: list[dict] = []
        self.alert_by_id: dict[str, dict] = {}
        self.incidents: list[dict] = []
        self.sat_detections: list[dict] = []
        self.counters: dict[str, int] = {}
        self.firsts: dict[str, float] = {}
        self.first_ignition_min: float | None = None
        self.assets_reached: set[str] = set()
        self.milestones = 0
        self.pending_actions: list[dict] = []   # interactive: [{tick, id, action, target_id, payload, actor}]
        # Wind Shift: scheduled disruptions (config) apply at the start of tick at_min // 10 + 1.
        self.scheduled = sorted((dict(d) for d in (config.get("disruptions") or [])),
                                key=lambda d: d["at_min"])
        self.disruption_log: list[dict] = []
        self.first_disruption_min: float | None = None
        self.plan_made = False                  # the first dispatch has happened
        self.plan_weather: dict | None = None   # weather the current plan was made for
        self.replans: list[dict] = []
        self.replan_count = 0
        self.units_reassigned = 0
        self.evaluations = 0
        self.metrics: dict | None = None
        self.saved_events = 0                   # how many events the service has persisted
        self._arr = self.fire.arrival_np()
        self._burning = np.array([], dtype=int)
        self._tick_captures: list[dict] = []
        self._tick_sats: list[dict] = []

        self.emit("run_started", "simulation", run_id, None, None,
                  {"seed": self.seed, "total_ticks": self.total_ticks, "policy": policy})
        self.frames.append(self._frame(0))

    # ------------------------------------------------------------------ helpers
    def time_at(self, tick: int) -> datetime:
        return self.start + timedelta(minutes=10 * tick)

    def next_id(self, prefix: str) -> str:
        n = self.counters.get(prefix, 0) + 1
        self.counters[prefix] = n
        return f"{prefix}-{self.short}-{n:02d}"

    def emit(self, kind, entity_type, entity_id, row, col, payload) -> None:
        self.events.append({"tick": self.tick, "t_min": self.tick * 10, "kind": kind, "entity_type": entity_type,
                            "entity_id": entity_id, "row": None if row is None else int(row),
                            "col": None if col is None else int(col), "payload": payload or {}})

    def track_first(self, key: str, t_min: float) -> None:
        if key not in self.firsts:
            self.firsts[key] = t_min

    @property
    def done(self) -> bool:
        return self.tick >= self.total_ticks

    # ------------------------------------------------------------------ the tick
    def step(self) -> None:
        if self.done:
            raise RuntimeError("run already finished")
        self.tick += 1
        k = self.tick
        t0, T = 10 * (k - 1), 10 * k
        t_mid = T - 5
        self._tick_captures, self._tick_sats = [], []

        # 1. operator actions queued for this tick, in (tick, id) order
        for act in sorted((a for a in self.pending_actions if a["tick"] == k), key=lambda a: (a["tick"], a["id"])):
            self.apply_action(act, t0)
        #    then disruptions scheduled in the config for this tick
        for d in self.scheduled:
            if d["at_min"] // 10 + 1 == k:
                self.apply_disruption(d, t0, "scheduled", "system")
        # 2. weather for the interval
        w = self.weather.for_tick(k)
        # 3. ignitions in [t0, T)
        for ig in self.ignitions:
            if t0 <= ig["at_min"] < T and self.fire.ignite(ig["row"] * 64 + ig["col"], ig["at_min"]):
                if self.first_ignition_min is None:
                    self.first_ignition_min = float(ig["at_min"])
                self.emit("ignition", "cell", f"{ig['row']},{ig['col']}", ig["row"], ig["col"], {"at_min": ig["at_min"]})
        # 4. fire to T
        self.fire.advance(T, w)
        self._arr = self.fire.arrival_np()
        self._burning = self.fire.burning_cells(T, self._arr)
        self._fire_events(T)
        # 5. units
        response.move_units(self, k, T)
        # 6. herds
        for h, old, new in wildlife.step_herds(self, k, self._burning, w["wind_from_deg"], t_mid):
            self.emit("herd_state_change", "herd", h["id"], int(h["row"]), int(h["col"]),
                      {"from": old, "to": new, "species": h["species"]})
        # 7. cameras: requests, then detections
        cammod.process_requests(self, k)
        mid = self.time_at(k) - timedelta(minutes=5)
        caps = cammod.detect_all(self, k, self._burning, w, mid.hour * 60 + mid.minute, t_mid)
        self._tick_captures = caps
        for cap in caps:
            for d in cap["detections"]:
                if d["label_kind"] == "fire_sign" and d["confidence"] >= .5:
                    self.track_first("camera_fire_sign", T)
                if d["label_kind"] == "hot_spot" and d["confidence"] >= .5:
                    self.track_first("thermal_hot_spot", T)
            if cap["request_id"]:
                self._step4_from_capture(cap)
        # 8. satellite
        for when, sat, pidx in satellite.passes_in(self.time_at(k - 1), self.time_at(k), self.params):
            dets = satellite.overpass(self, k, when, sat, pidx, self._arr)
            self._tick_sats += dets
            if "satellite" in self.signals:
                for d in dets:
                    self.raise_alert("satellite", d["row"], d["col"], k, T, sat=d)
        # 9. wildlife anomaly detector
        updates = []
        if "wildlife" in self.signals:
            wt = self.params["detector"]["window_ticks"]
            window = [{key: o[key] for key in ("id", "tick", "camera_id", "row", "col", "species",
                                                "species_confidence", "count", "heading")}
                      for o in self.observations if o["tick"] > k - wt]
            hold = self.params["detector"].get("suppress_after_final_ticks", 0)
            open_a = [{"id": a["id"], "species": a["species"], "row": a["row"], "col": a["col"]}
                      for a in self.anomalies
                      if a["state"] not in FINAL or (a["final_tick"] is not None and k - a["final_tick"] < hold)]
            updates = detector.detect(window, self.baselines, open_a, k, self.params)
        # 10. investigation + camera pathway alerts
        self._investigate(k, T, updates)
        # 11. operator policy, then dispatch; adaptive runs replan when a new front appears or the wind moves
        deferred = response.operator_step(self, k, T, w)
        if self.plan_made and self.plan_weather is None:
            self.plan_weather = dict(w)
        if self.policy.get("replan") == "adaptive" and self.plan_made:
            reasons = [f"new_alert: {al['id']} at [{al['row']}, {al['col']}]" for al in deferred]
            drift = self._wind_drift(w)
            if drift:
                reasons.append(drift)
            if reasons:
                replanner.replan(self, T, reasons)
        # 12. frame (persistence is done by the caller)
        self.frames.append(self._frame(k))
        if self.done:
            self._finish()

    def run_to(self, tick: int) -> None:
        while self.tick < min(tick, self.total_ticks):
            self.step()

    # ------------------------------------------------------------------ fire events
    def _fire_events(self, T: float) -> None:
        reached = self._arr <= T
        for a in self.assets:
            if a["name"] in self.assets_reached:
                continue
            if any(reached[r * 64 + c] for r, c in a["cells"]):
                self.assets_reached.add(a["name"])
                first = min(((self._arr[r * 64 + c], r, c) for r, c in a["cells"] if reached[r * 64 + c]))
                self.emit("asset_reached", "asset", a["id"], first[1], first[2], {"name": a["name"]})
        total = int(reached.sum())
        step = self.params["fire"]["milestone_ha"]
        while total >= (self.milestones + 1) * step:
            self.milestones += 1
            self.emit("fire_area_milestone", "fire", None, None, None, {"burned_ha": self.milestones * step})

    # ------------------------------------------------------------------ investigation (S.5.8)
    def _set_step(self, a: dict, n: int, tick: int, actor: str, note: str | None = None) -> None:
        s = a["steps"][n - 1]
        if s["status"] != "done":
            s["status"], s["tick"], s["actor"] = "done", tick, actor
        if note is not None:
            s["note"] = note
        seen_open = False
        for st in a["steps"]:
            if st["status"] in ("done", "skipped"):
                continue
            st["status"] = "pending" if seen_open else "active"
            seen_open = True

    def _movement_summary(self, u: dict) -> str:
        return (f"{u['detections']} detections in 3 h against a baseline of about {round(u['baseline'])} per day; "
                f"{round(u['outside_frac'] * 100)}% outside the usual range.")

    def _create_anomaly(self, u: dict, k: int) -> dict:
        aid = self.next_id("W")
        obs_by_id = {o["id"]: o for o in self.observations}
        a = {"id": aid, "n": self.counters["W"], "title": u["title"], "state": "detected", "species": u["species"],
             "species_confidence": u["species_confidence"], "detections": u["detections"], "baseline": u["baseline"],
             "heading": u["heading"], "speed": u["speed"], "score": u["score"], "pattern": u["pattern"],
             "row": u["row"], "col": u["col"], "track": u["track"], "baseline_range": u["baseline_range"],
             "created_tick": k, "last_tick": k, "cameras": [], "evidence": [], "alert_id": None,
             "dismiss_reason": None, "first_contra_tick": None, "final_tick": None, "neutral_cams": set(),
             "sats_seen": set(),
             "fire_sign_dets": [],
             # evaluation only (truth): did the creation window contain a detection of a fleeing herd?
             "true": any(obs_by_id[i]["truth_fleeing"] for i in u["obs_ids"] if i in obs_by_id),
             "steps": [{"step": i + 1, "label": lbl, "status": "pending", "tick": None, "actor": None, "note": None}
                       for i, lbl in enumerate(STEP_LABELS)]}
        self.anomalies.append(a)
        self.emit("anomaly_created", "anomaly", aid, a["row"], a["col"],
                  {"species": a["species"], "score": a["score"], "pattern": a["pattern"]})
        self._set_step(a, 1, k, "system")
        near_m = self.params["investigation"]["nearby_km"] * 1000
        cams = sorted(((math.hypot(c["row"] - a["row"], c["col"] - a["col"]) * 100, c["id"]) for c in self.cameras))
        a["cameras"] = [(cid, round(d, 1)) for d, cid in cams if d <= near_m]
        self._set_step(a, 2, k, "system")
        self._add_evidence(a, k, "movement", "Movement model", u["score"], "supports", self._movement_summary(u))
        if self.policy.get("auto_request_monitoring", True):
            self.request_monitoring(a, [c for c, _ in a["cameras"]], None, "system", k)
        return a

    def _update_anomaly(self, a: dict, u: dict, k: int) -> None:
        for key in ("score", "pattern", "row", "col", "track", "heading", "speed", "detections", "species_confidence",
                    "title"):
            a[key] = u[key]
        a["last_tick"] = k
        e1 = a["evidence"][0]
        e1["confidence"], e1["summary"], e1["tick"] = u["score"], self._movement_summary(u), k

    def request_monitoring(self, a: dict, camera_ids: list[str], mode: str | None, requested_by: str, k: int) -> tuple:
        requested, unreachable = [], []
        for cid in camera_ids:
            cam = self.cam_by_id.get(cid)
            if cam is None:
                continue
            open_req = any(r["anomaly_id"] == a["id"] and r["camera_id"] == cid and r["status"] in
                           ("pending", "acknowledged") for r in self.requests)
            if cam["status"] == "offline":
                unreachable.append(cid)
                if open_req:
                    continue
                req = self._new_request(a, cam, mode, requested_by, k, "unreachable")
                self.emit("monitoring_unreachable", "camera", cid, cam["row"], cam["col"],
                          {"request_id": req["id"], "anomaly_id": a["id"]})
                continue
            if cam["status"] == "no_response":
                unreachable.append(cid)
            else:
                requested.append(cid)
            if open_req:
                continue
            self._new_request(a, cam, mode, requested_by, k, "pending")
            if cam["sampling"] != "elevated":
                cam["sampling"] = "requested"
        if camera_ids:
            note = ("Requested " + ", ".join(requested) + " (simulated)") if requested else "No camera reachable"
            if unreachable:
                note += f"; unreachable: {', '.join(unreachable)}"
            self._set_step(a, 3, k, _actor_kind(requested_by), note)
            self._apply_state_machine(a, k)
        return requested, unreachable

    def _new_request(self, a, cam, mode, requested_by, k, status) -> dict:
        req = {"id": self.next_id("REQ"), "tick": k, "anomaly_id": a["id"], "camera_id": cam["id"],
               "mode": mode or ("thermal_scan" if cam["kind"] == "thermal_camera" else "burst"),
               "requested_by": requested_by, "status": status, "responded_tick": k if status == "unreachable" else None,
               "note": "Camera offline" if status == "unreachable" else None}
        self.requests.append(req)
        self.emit("monitoring_requested", "camera", cam["id"], cam["row"], cam["col"],
                  {"request_id": req["id"], "anomaly_id": a["id"], "mode": req["mode"], "requested_by": requested_by})
        return req

    def on_monitoring_ack(self, req: dict) -> None:
        a = next((x for x in self.anomalies if x["id"] == req["anomaly_id"]), None)
        if a is not None and a["state"] not in FINAL:
            self._set_step(a, 4, self.tick, "system", f"{req['camera_id']} acknowledged (simulated)")

    def _step4_from_capture(self, cap: dict) -> None:
        req = next((r for r in self.requests if r["id"] == cap["request_id"]), None)
        if req:
            self.on_monitoring_ack(req)

    def _add_evidence(self, a, k, kind, source, confidence, stance, summary, capture_id=None, sat_id=None) -> dict:
        e = {"id": f"E{len(a['evidence']) + 1}", "seq": len(a["evidence"]) + 1, "source": source, "kind": kind,
             "tick": k, "confidence": round(float(confidence), 4), "stance": stance, "summary": summary,
             "capture_id": capture_id, "sat_id": sat_id}
        a["evidence"].append(e)
        if kind != "movement":
            self.emit("evidence_added", "anomaly", a["id"], a["row"], a["col"],
                      {"evidence_id": e["id"], "kind": kind, "stance": stance, "confidence": e["confidence"]})
            self._set_step(a, 5, k, "system")
            if stance == "contradicts" and e["confidence"] >= self.params["operator"]["contradict_conf"] \
                    and a["first_contra_tick"] is None:
                a["first_contra_tick"] = k
        return e

    def _classify_capture(self, a: dict, cap: dict, k: int) -> None:
        cam = self.cam_by_id[cap["camera_id"]]
        kind = "thermal" if cam["kind"] == "thermal_camera" else "camera"
        src = f"{cam['id']} {'thermal camera' if kind == 'thermal' else 'camera trap'}"
        dets = cap["detections"]
        fire = [d for d in dets if d["label_kind"] in ("fire_sign", "hot_spot") and d["confidence"] >= .5]
        people = [d for d in dets if d["label"] in ("person", "vehicle") and d["confidence"] >= .6]
        if fire:
            d = max(fire, key=lambda x: x["confidence"])
            text = ("Hot spot " + f"{cap['max_temp_c'] - cap['background_temp_c']:.0f} °C above background"
                    if d["label_kind"] == "hot_spot" else "Smoke/flame detector flags smoke in frame")
            self._add_evidence(a, k, kind, src, d["confidence"], "supports", text + " (simulated).", capture_id=cap["id"])
            a["fire_sign_dets"] += [x for x in fire if x["label_kind"] == "fire_sign"]
        elif people:
            d = max(people, key=lambda x: x["confidence"])
            self._add_evidence(a, k, kind, src, d["confidence"], "contradicts", "Human activity in frame",
                               capture_id=cap["id"])
        elif dets and all(d["label_kind"] == "species" for d in dets) and cam["id"] not in a["neutral_cams"]:
            a["neutral_cams"].add(cam["id"])
            self._add_evidence(a, k, kind, src, max(d["confidence"] for d in dets), "neutral",
                               "Animals in frame; no smoke or flame", capture_id=cap["id"])

    def _apply_state_machine(self, a: dict, k: int) -> None:
        if a["state"] in FINAL:
            return
        has_req = any(r["anomaly_id"] == a["id"] for r in self.requests)
        new = next_state(a["state"], a["evidence"], a["fire_sign_dets"], has_req)
        if new == a["state"]:
            return
        old = a["state"]
        a["state"] = new
        self.emit("anomaly_state_change", "anomaly", a["id"], a["row"], a["col"], {"from": old, "to": new})
        if new in ("corroborated", "potential_fire"):
            sup = sum(1 for e in a["evidence"] if e["stance"] == "supports")
            label = "potential fire" if new == "potential_fire" else "corroborated"
            self._set_step(a, 6, k, "system", f"Classified as {label}: {sup} of {len(a['evidence'])} sources support.")
        if new == "potential_fire":
            self.raise_alert("wildlife_anomaly", a["row"], a["col"], k, k * 10, anomaly=a)
            a["steps"][6]["status"] = "active" if a["steps"][6]["status"] != "done" else "done"

    def _investigate(self, k: int, T: float, updates: list[dict]) -> None:
        by_id = {a["id"]: a for a in self.anomalies}
        for u in updates:
            if u["action"] == "create":
                self._create_anomaly(u, k)
            elif by_id[u["anomaly_id"]]["state"] not in FINAL:   # closed ones only absorb (suppress) matches
                self._update_anomaly(by_id[u["anomaly_id"]], u, k)
        sat_m = self.params["investigation"]["satellite_km"] * 1000
        for a in self.anomalies:
            if a["state"] in FINAL:
                continue
            near = {c for c, _ in a["cameras"]}
            for cap in self._tick_captures:
                if cap["camera_id"] in near and cap["tick"] > a["created_tick"]:
                    self._classify_capture(a, cap, k)
            for d in self.sat_detections:
                if d["id"] in a["sats_seen"] or d["tick"] < a["created_tick"]:
                    continue
                dist = min(math.hypot(r - a["row"], c - a["col"]) for r, c in d["footprint"]) * 100
                if dist <= sat_m:
                    a["sats_seen"].add(d["id"])
                    self._add_evidence(a, k, "satellite", f"MODIS {d['satellite']} pass", d["confidence_pct"] / 100,
                                       "supports", f"Hot pixel ({d['confidence_pct']:.0f}% confidence) within 1 km "
                                                   "(simulated).", sat_id=d["id"])
            self._apply_state_machine(a, k)
        if "camera" in self.signals:
            thr = self.params["alerts"]["camera_conf"]
            for cap in self._tick_captures:
                for d in cap["detections"]:
                    if d["label_kind"] in ("fire_sign", "hot_spot") and d["confidence"] >= thr:
                        cam = self.cam_by_id[cap["camera_id"]]
                        src = "thermal" if d["label_kind"] == "hot_spot" else "camera"
                        self.raise_alert(src, cam["row"], cam["col"], k, T, capture=cap)
                        break

    # ------------------------------------------------------------------ alerts, verification
    def raise_alert(self, source_kind: str, row: int, col: int, k: int, T: float, anomaly=None, capture=None,
                    sat=None) -> dict:
        merge_m = self.params["alerts"]["merge_km"] * 1000
        for al in self.alerts:
            if al["state"] != "dismissed" and math.hypot(al["row"] - row, al["col"] - col) * 100 <= merge_m:
                # One merge event per new source (pathway + place, or anomaly), not one per repeat sighting.
                key = f"A:{anomaly['id']}" if anomaly else f"{source_kind}:{row},{col}"
                if key not in al["merged"]:
                    al["merged"].append(key)
                    self.emit("alert_merged", "fire_alert", al["id"], row, col,
                              {"into": al["id"], "source_kind": source_kind,
                               "anomaly_id": anomaly["id"] if anomaly else None})
                if anomaly is not None:
                    anomaly["alert_id"] = al["id"]
                    al["anomaly_ids"].append(anomaly["id"])
                return al
        burning = self._burning
        if len(burning):
            d = np.hypot(burning // 64 - row, burning % 64 - col) * 100
            false = not bool((d <= 1000).any())
        else:
            false = True
        al = {"id": self.next_id("FA"), "n": self.counters["FA"], "source_kind": source_kind,
              "anomaly_id": anomaly["id"] if anomaly else None, "anomaly_ids": [anomaly["id"]] if anomaly else [],
              "capture_id": capture["id"] if capture else None, "sat_id": sat["id"] if sat else None,
              "row": int(row), "col": int(col), "raised_tick": k, "state": "potential_fire", "resolved_tick": None,
              "resolved_by": None, "dismiss_reason": None, "dispatched": False, "incident_id": None, "false": false,
              "merged": [f"A:{anomaly['id']}" if anomaly else f"{source_kind}:{row},{col}"]}
        self.alerts.append(al)
        self.alert_by_id[al["id"]] = al
        if anomaly is not None:
            anomaly["alert_id"] = al["id"]
        self.emit("alert_raised", "fire_alert", al["id"], row, col, {"source_kind": source_kind})
        return al

    def verify_alert(self, al: dict, actor: str, note: str | None, k: int) -> str | None:
        if al["state"] != "potential_fire":
            return al.get("incident_id")
        al["state"], al["resolved_tick"], al["resolved_by"] = "verified_incident", k, actor
        inc = {"id": self.next_id("INC"), "alert_id": al["id"], "anomaly_id": al["anomaly_id"], "verified_tick": k,
               "verified_by": actor, "row": al["row"], "col": al["col"], "status": "active", "note": note}
        self.incidents.append(inc)
        al["incident_id"] = inc["id"]
        self.emit("verified", "fire_alert", al["id"], al["row"], al["col"],
                  {"incident_id": inc["id"], "actor": actor, "source_kind": al["source_kind"]})
        for aid in al["anomaly_ids"]:
            a = next(x for x in self.anomalies if x["id"] == aid)
            if a["state"] not in FINAL:
                self._finalise_anomaly(a, "verified_incident", actor, note or "Verified as incident", k)
        return inc["id"]

    def verify_anomaly(self, a: dict, actor: str, note: str | None, k: int) -> str | None:
        if a["state"] not in ("potential_fire", "corroborated"):
            return None
        if a["alert_id"] is None:
            self.raise_alert("wildlife_anomaly", a["row"], a["col"], k, k * 10, anomaly=a)
        al = self.alert_by_id[a["alert_id"]]
        if al["state"] == "potential_fire":
            return self.verify_alert(al, actor, note, k)
        self._finalise_anomaly(a, "verified_incident", actor, note or "Verified as incident", k)
        return al.get("incident_id")

    def dismiss_anomaly(self, a: dict, actor: str, reason: str, k: int) -> None:
        if a["state"] in FINAL:
            return
        a["dismiss_reason"] = reason
        self._finalise_anomaly(a, "dismissed", actor, f"Dismissed: {reason}", k)
        self.emit("dismissed", "anomaly", a["id"], a["row"], a["col"], {"reason": reason, "actor": actor})
        al = self.alert_by_id.get(a["alert_id"]) if a["alert_id"] else None
        if al and al["state"] == "potential_fire" and al["source_kind"] == "wildlife_anomaly" \
                and al["anomaly_id"] == a["id"]:
            self.dismiss_alert(al, actor, reason, k)

    def dismiss_alert(self, al: dict, actor: str, reason: str, k: int) -> None:
        if al["state"] != "potential_fire":
            return
        al["state"], al["resolved_tick"], al["resolved_by"], al["dismiss_reason"] = "dismissed", k, actor, reason
        self.emit("dismissed", "fire_alert", al["id"], al["row"], al["col"], {"reason": reason, "actor": actor})
        for aid in al["anomaly_ids"]:
            a = next(x for x in self.anomalies if x["id"] == aid)
            if a["state"] not in FINAL:
                self.dismiss_anomaly(a, actor, reason, k)

    def _finalise_anomaly(self, a: dict, state: str, actor: str, note: str, k: int) -> None:
        old = a["state"]
        a["state"], a["final_tick"] = state, k
        self._set_step(a, 7, k, _actor_kind(actor), note)
        self.emit("anomaly_state_change", "anomaly", a["id"], a["row"], a["col"], {"from": old, "to": state})

    # ------------------------------------------------------------------ operator actions (interactive)
    def queue_action(self, action: dict) -> None:
        self.pending_actions.append(action)

    def apply_now(self, act: dict):
        """Apply an operator action between ticks, exactly as step() would at the start of act['tick']
        (= current tick + 1). The caller records it in sim_operator_actions so replay re-applies it there."""
        saved = self.tick
        self.tick = act["tick"]
        try:
            return self.apply_action(act, 10 * (act["tick"] - 1))
        finally:
            self.tick = saved

    def apply_action(self, act: dict, t_now: float):
        k, p, who = self.tick, act.get("payload") or {}, act["actor"]
        target = act["target_id"]
        a = next((x for x in self.anomalies if x["id"] == target), None)
        al = self.alert_by_id.get(target)
        if act["action"] == "request_monitoring" and a and a["state"] not in FINAL:
            ids = p.get("camera_ids") or [c for c, _ in a["cameras"]]
            return self.request_monitoring(a, ids, p.get("mode"), who, k)
        elif act["action"] == "verify":
            if a:
                return self.verify_anomaly(a, who, p.get("note"), k)
            elif al:
                return self.verify_alert(al, who, p.get("note"), k)
        elif act["action"] == "dismiss":
            if a:
                self.dismiss_anomaly(a, who, p["reason"], k)
            elif al:
                self.dismiss_alert(al, who, p["reason"], k)
        elif act["action"] == "disrupt":
            return self.apply_disruption(p, t_now, "operator", who)
        elif act["action"] == "dispatch":
            u = next((x for x in self.units if x["id"] == target), None)
            if u and u["task"] is None and not u["failed"] and p.get("target"):
                saved = self.policy["strategy"]
                self.policy["strategy"] = "baseline"
                response.dispatch(self, k, t_now, tuple(p["target"]), None, self.weather.for_tick(k), units=[u])
                self.policy["strategy"] = saved
        elif act["action"] == "set_strategy" and p.get("strategy") in ("baseline", "optimised", "none"):
            self.policy["strategy"] = p["strategy"]

    # ------------------------------------------------------------------ disruptions (Wind Shift)
    def apply_disruption(self, d: dict, t_now: float, source: str, actor: str) -> dict:
        """Apply a disruption at t_now (the start of tick self.tick) without restarting anything.

        d: {wind: {wind_from_deg | shift_deg, wind_speed_m_s | speed_factor, relative_humidity_pct},
            unit_failures: [unit_id], ignitions: [{row, col}], note}
        Burned cells and built lines are never undone; failed units are never dispatched again.
        """
        k = self.tick
        did = self.next_id("DSR")
        rec = {"id": did, "tick": k, "t_min": t_now, "source": source, "actor": actor, "note": d.get("note"),
               "wind": None, "unit_failures": [], "ignitions": []}
        reasons = []
        wind = {key: v for key, v in (d.get("wind") or {}).items() if v is not None}
        if wind:
            before = dict(self.weather.for_tick(max(k - 1, 1)))
            self.weather.add_shift(k, wind)
            after = dict(self.weather.for_tick(k))
            retimed = self.fire.reweather(t_now, before, after)
            rec["wind"] = {"spec": wind, "before": {x: before[x] for x in ("wind_from_deg", "wind_speed_m_s",
                                                                          "relative_humidity_pct")},
                           "after": {x: after[x] for x in ("wind_from_deg", "wind_speed_m_s",
                                                           "relative_humidity_pct")},
                           "cells_retimed": retimed}
            self.emit("wind_shift", "weather", did, None, None, rec["wind"])
            reasons.append(f"wind_shift: from {before['wind_from_deg']:.0f}° at {before['wind_speed_m_s']:.1f} m/s "
                           f"to {after['wind_from_deg']:.0f}° at {after['wind_speed_m_s']:.1f} m/s")
        for uid in d.get("unit_failures") or []:
            u = next((x for x in self.units if x["id"] == uid), None)
            if u is None or u["failed"]:
                continue
            kept = dropped = 0
            if u["task"] is not None:
                kept, dropped = self.fire.cut_line(uid, t_now)
            was = response.frontend_status(u)
            u.update(failed=True, task=None, front=None, status="unavailable", base_row=u["row"], base_col=u["col"])
            rec["unit_failures"].append({"unit_id": uid, "was": was, "line_cells_kept": kept,
                                         "line_cells_dropped": dropped})
            self.emit("unit_failed", "unit", uid, int(round(u["row"])), int(round(u["col"])),
                      {"disruption_id": did, "was": was, "line_cells_kept": kept, "line_cells_dropped": dropped})
            reasons.append(f"unit_failure: {uid}")
        for ig in d.get("ignitions") or []:
            cell = ig["row"] * 64 + ig["col"]
            if not self.grid.burnable(cell) or self.fire.arrival[cell] <= t_now:
                continue
            self.ignitions.append({"row": ig["row"], "col": ig["col"], "at_min": int(t_now)})
            rec["ignitions"].append({"row": ig["row"], "col": ig["col"], "at_min": int(t_now)})
            self.emit("secondary_ignition", "cell", f"{ig['row']},{ig['col']}", ig["row"], ig["col"],
                      {"disruption_id": did, "at_min": int(t_now)})
            # Not a replan reason by itself: the planner only acts once the new fire is detected.
        if self.first_disruption_min is None:
            self.first_disruption_min = float(t_now)
        self.disruption_log.append(rec)
        self.emit("disruption", "simulation", did, None, None,
                  {k2: rec[k2] for k2 in ("source", "note", "wind", "unit_failures", "ignitions")})
        rec["replan_id"] = None
        plan = None
        if self.policy.get("replan") == "adaptive" and self.plan_made and reasons:
            plan = replanner.replan(self, t_now, reasons)
            rec["replan_id"] = plan["replan_id"]
        return {**rec, "replan": plan}

    def _wind_drift(self, w: dict) -> str | None:
        pw = self.plan_weather
        if pw is None:
            return None
        P = self.params["replan"]
        dd = abs((w["wind_from_deg"] - pw["wind_from_deg"] + 180) % 360 - 180)
        rel = abs(w["wind_speed_m_s"] - pw["wind_speed_m_s"]) / max(pw["wind_speed_m_s"], 1.0)
        if (dd >= P["wind_shift_deg"] and max(w["wind_speed_m_s"], pw["wind_speed_m_s"]) >= 2) \
                or rel >= P["wind_speed_rel"]:
            return (f"wind_change: from {pw['wind_from_deg']:.0f}° at {pw['wind_speed_m_s']:.1f} m/s to "
                    f"{w['wind_from_deg']:.0f}° at {w['wind_speed_m_s']:.1f} m/s since the last plan")
        return None

    # ------------------------------------------------------------------ outputs
    def _frame(self, k: int) -> dict:
        T = 10 * k
        st = self.fire.state_at(T, self._arr)
        return {"tick": k, "t_min": T, "timestamp_utc": self.time_at(k),
                "weather": self.weather.for_tick(max(k, 1)),
                "burning_cells": int((st == BURNING).sum()), "burned_cells": int((st == BURNED).sum()),
                "line_cells": int((st == LINE).sum()),
                "herds": self.herds_json(), "units": self.units_json(), "cameras": self.cameras_json()}

    def herds_json(self) -> list[dict]:
        return [{"id": h["id"], "species": h["species"], "row": round(h["row"], 3), "col": round(h["col"], 3),
                 "heading_deg": round(h["heading"], 1), "speed_m_s": round(h["speed_m_s"], 3), "state": h["state"]}
                for h in self.herds]

    def units_json(self) -> list[dict]:
        return [{"id": u["id"], "row": round(u["row"], 2), "col": round(u["col"], 2),
                 "status": response.frontend_status(u), "task": response.unit_phase(u) and "line",
                 "target": u["task"]["target"] if u["task"] else None,
                 "phase": response.unit_phase(u), "failed": u["failed"], "front": u["front"]} for u in self.units]

    def lines_json(self) -> list[dict]:
        T = 10 * self.tick
        return [{"unit_id": ln["unit_id"], "cut_at": ln["cut_at"],
                 "built": [c for c, t in ln["cells"] if t <= T and (ln["cut_at"] is None or t <= ln["cut_at"])],
                 "planned": [c for c, t in ln["cells"] if t > T and ln["cut_at"] is None]}
                for ln in self.fire.lines]

    def cameras_json(self) -> list[dict]:
        return [{"id": c["id"], "status": c["status"], "sampling": c["sampling"]} for c in self.cameras]

    def anomaly_json(self, a: dict) -> dict:
        log = []
        for s in a["steps"]:
            item = {"step": s["step"], "label": s["label"], "status": s["status"],
                    "at_utc": _iso(self.time_at(s["tick"])) if s["tick"] is not None else None,
                    "actor": s["actor"]}
            if s["note"] is not None:
                item["note"] = s["note"]
            log.append(item)
        return {"id": a["id"], "title": a["title"], "state": a["state"], "provenance": "simulated",
                "species": a["species"], "species_confidence": a["species_confidence"], "detections": a["detections"],
                "baseline_detections_per_day": a["baseline"], "heading_deg": a["heading"], "speed_m_s": a["speed"],
                "anomaly_score": a["score"], "pattern": a["pattern"], "location": {"row": a["row"], "col": a["col"]},
                "last_seen_utc": _iso(self.time_at(a["last_tick"])), "track": a["track"],
                "baseline_range": a["baseline_range"], "nearby_device_ids": [c for c, _ in a["cameras"]],
                "evidence": [{"id": e["id"], "source": e["source"], "kind": e["kind"], "provenance": "simulated",
                              "timestamp_utc": _iso(self.time_at(e["tick"])), "confidence": e["confidence"],
                              "stance": e["stance"], "summary": e["summary"]} for e in a["evidence"]],
                "log": log}

    def alerts_json(self) -> list[dict]:
        return [{"id": al["id"], "source_kind": al["source_kind"], "state": al["state"], "row": al["row"],
                 "col": al["col"], "raised_tick": al["raised_tick"], "anomaly_id": al["anomaly_id"],
                 "incident_id": al["incident_id"]} for al in self.alerts]

    def satellite_json(self) -> list[dict]:
        return [{"id": d["id"], "tick": d["tick"], "timestamp_utc": _iso(d["time"]), "satellite": d["satellite"],
                 "row": d["row"], "col": d["col"], "confidence_pct": d["confidence_pct"], "frp_mw": d["frp_mw"],
                 "provenance": "simulated"} for d in self.sat_detections]

    def fire_state(self) -> list[int]:
        return self.fire.state_at(10 * self.tick, self._arr).tolist()

    def state_json(self) -> dict:
        st = self.fire.state_at(10 * self.tick, self._arr)
        w = self.weather.for_tick(max(self.tick, 1))
        return {"run_id": self.run_id, "tick": self.tick, "t_min": 10 * self.tick,
                "timestamp_utc": _iso(self.time_at(self.tick)),
                "weather": {k: w[k] for k in ("temperature_c", "relative_humidity_pct", "wind_speed_m_s",
                                              "wind_from_deg", "soil_moisture_0_7cm_m3_m3")},
                "fire": {"state": st.tolist(), "burning_ha": int((st == BURNING).sum()),
                         "burned_ha": int((st == BURNED).sum()), "line_cells": int((st == LINE).sum())},
                "herds": self.herds_json(), "units": self.units_json(), "cameras": self.cameras_json(),
                "anomalies": [self.anomaly_json(a) for a in self.anomalies], "alerts": self.alerts_json(),
                "satellite": self.satellite_json(), "lines": self.lines_json(),
                "fronts": self.fronts_json(), "disruptions": self.disruption_log,
                "replans": self.replans, "policy": {"strategy": self.policy["strategy"],
                                                    "replan": self.policy.get("replan", "none")},
                "provenance": "simulated"}

    def fronts_json(self) -> list[dict]:
        fr, _ = replanner.fronts(self, 10 * self.tick)
        return [{"id": f["id"], "label": f["label"], "alert_ids": f["alert_ids"], "active_cells": len(f["cells"]),
                 "centroid": list(f["centroid"]),
                 "units": sorted(u["id"] for u in self.units if u["front"] == f["id"] and u["task"])} for f in fr]

    def state_hash(self) -> str:
        """SHA-256 over fire arrays, herd positions (1e-6), units, cameras, anomaly and alert states.
        Uses run-local counters (not the run id), so different runs of the same world compare equal."""
        payload = {
            "arrival": [None if a == INF else a for a in self.fire.arrival],
            "line_at": [None if a == INF else a for a in self.fire.line_at],
            "herds": [(h["id"], round(h["row"], 6), round(h["col"], 6), h["state"]) for h in self.herds],
            "units": [(u["id"], round(u["row"], 6), round(u["col"], 6), response.unit_phase(u), u["failed"])
                      for u in self.units],
            "cameras": [(c["id"], c["status"], c["sampling"]) for c in self.cameras],
            "anomalies": [(a["n"], a["state"]) for a in self.anomalies],
            "alerts": [(al["n"], al["state"]) for al in self.alerts],
        }
        return hashlib.sha256(json.dumps(payload, separators=(",", ":")).encode()).hexdigest()

    def _finish(self) -> None:
        self.metrics = metrics.compute(self)
        cm = self.metrics["containment_min"]["value"]
        if cm is not None:
            self.emit("contained", "fire", None, None, None, {"containment_min": cm})
        self.emit("run_finished", "simulation", self.run_id, None, None,
                  {"final_area_ha": self.metrics["final_area_ha"]["value"]})

    def fire_arrival_min(self) -> list[float | None]:
        end = self.total_ticks * 10
        return [None if a >= end else round(a, 6) for a in self.fire.arrival]
