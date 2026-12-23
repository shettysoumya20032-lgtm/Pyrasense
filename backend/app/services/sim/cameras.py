"""S.5.1–S.5.6b — simulated cameras: requests, sampling, animal / smoke / heat / people detections.

Captures are synthetic records with detection labels and no image file.
"""
from __future__ import annotations

import math

import numpy as np

from .geom import segment_point_dist
from .rng import FOG, PERSON, SMOKE, THERMAL, THERMAL_FALSE, rng
from .wildlife import CELL_C, CELL_R, activity, active_disturbances


def init_cameras(cam_rows: list[dict], overrides: dict) -> list[dict]:
    cams = []
    for i, c in enumerate(sorted(cam_rows, key=lambda x: x["id"])):
        ov = (overrides or {}).get(c["id"], {})
        cams.append({"id": c["id"], "idx": i, "kind": c["kind"], "row": c["row"], "col": c["col"],
                     "status": ov.get("status", c["status"]), "sampling": "normal", "elevated_until": -1,
                     "range_m": float(c["view_range_m"]), "last_capture_tick": None, "ordinal": c.get("ordinal", i)})
    return cams


def build_masks(cams: list[dict], params: dict) -> tuple[dict, dict]:
    """Per camera: boolean masks of cells within smoke range (traps) and thermal range (thermal cameras)."""
    smoke, thermal = {}, {}
    for c in cams:
        d = np.hypot(CELL_R - (c["row"] + .5), CELL_C - (c["col"] + .5)) * 100
        if c["kind"] == "camera_trap":
            smoke[c["id"]] = d <= params["cameras"]["trap"]["smoke_range_m"]
        else:
            thermal[c["id"]] = d <= c["range_m"]
    return smoke, thermal


def can_produce(cam: dict) -> bool:
    return cam["status"] == "online" or (cam["status"] == "idle" and cam["sampling"] == "elevated")


def is_daylight(minute_of_day: float, params: dict) -> bool:
    a, b = params["cameras"]["daylight_utc"]
    lo = int(a[:2]) * 60 + int(a[3:])
    hi = int(b[:2]) * 60 + int(b[3:])
    return lo <= minute_of_day < hi


def process_requests(run, tick: int) -> None:
    """Expire elevated sampling, then acknowledge / time out pending requests (S.5.2–S.5.3)."""
    cp = run.params["cameras"]
    for cam in run.cameras:
        if cam["sampling"] == "elevated" and tick >= cam["elevated_until"]:
            pending = any(r["camera_id"] == cam["id"] and r["status"] == "pending" for r in run.requests)
            cam["sampling"] = "requested" if pending else "normal"
    for req in run.requests:
        if req["status"] != "pending":
            continue
        cam = run.cam_by_id[req["camera_id"]]
        if cam["status"] == "no_response" and tick >= req["tick"] + cp["timeout_ticks"]:
            req["status"], req["responded_tick"] = "timed_out", tick
            req["note"] = "Camera did not respond"
            run.emit("monitoring_timeout", "camera", cam["id"], cam["row"], cam["col"],
                     {"request_id": req["id"], "anomaly_id": req["anomaly_id"]})
            if not any(r["camera_id"] == cam["id"] and r["status"] == "pending" for r in run.requests):
                cam["sampling"] = "normal" if cam["sampling"] == "requested" else cam["sampling"]
        elif cam["status"] in ("online", "idle") and tick >= req["tick"] + 1:
            req["status"], req["responded_tick"] = "acknowledged", tick
            cam["sampling"], cam["elevated_until"] = "elevated", tick + cp["elevated_ticks"]
            run.emit("monitoring_ack", "camera", cam["id"], cam["row"], cam["col"],
                     {"request_id": req["id"], "anomaly_id": req["anomaly_id"]})
            run.on_monitoring_ack(req)


def _capture(run, cam: dict, tick: int, media_kind: str, detections: list[dict], max_temp=None, bg_temp=None) -> dict:
    cap = {"id": run.next_id("CAP"), "tick": tick, "camera_id": cam["id"], "request_id": None,
           "media_kind": media_kind, "max_temp_c": max_temp, "background_temp_c": bg_temp, "detections": detections}
    acked = [r for r in run.requests if r["camera_id"] == cam["id"] and r["status"] == "acknowledged"]
    if acked:
        cap["request_id"] = acked[0]["id"]
        for r in acked:
            r["status"] = "completed"
    cam["last_capture_tick"] = tick
    run.captures.append(cap)
    return cap


def detect_animals(run, tick: int, cam: dict, out_obs: list | None = None) -> list[dict]:
    """S.5.4 for one camera trap. Returns new captures."""
    tp = run.params["cameras"]["trap"]
    elevated = cam["sampling"] == "elevated"
    centre = (cam["row"] + .5, cam["col"] + .5)
    caps = []
    for h in run.herds:
        dmin = segment_point_dist((h["prev_row"], h["prev_col"]), (h["row"], h["col"]), centre) * 100
        if dmin > cam["range_m"]:
            continue
        g = rng(run.seed, "camera", cam["idx"], tick, h["idx"])
        u = g.random()
        lam = run.params["herds"]["species"][h["species"]]["activity_lambda"] * activity(h, run.params)
        pois = int(g.poisson(lam))
        m, pick = g.random(), int(g.integers(0, 1_000_000))
        c_true, c_mis, hj = g.uniform(.70, .95), g.uniform(.40, .60), g.normal(0, 15)
        if u >= (tp["p_elevated"] if elevated else tp["p_normal"]):
            continue
        count = min(h["group_size"], 1 + pois)
        others = [s for s in run.species_list if s != h["species"]]
        if m < tp["mislabel_p"] and others:
            label, conf = others[pick % len(others)], c_mis
        else:
            label, conf = h["species"], c_true
        heading = (h["heading"] + hj) % 360 if (count >= 2 or elevated) else None
        det = {"label": label, "label_kind": "species", "confidence": round(float(conf), 4)}
        cap = _capture(run, cam, tick, "synthetic", [det])
        obs = {"id": run.next_id("OBS"), "tick": tick, "camera_id": cam["id"], "capture_id": cap["id"],
               "row": cam["row"], "col": cam["col"], "species": label, "species_confidence": det["confidence"],
               "count": count, "heading": None if heading is None else round(float(heading), 3),
               "truth_herd_id": h["id"], "truth_fleeing": h["state"] == "fleeing"}
        run.observations.append(obs)
        if out_obs is not None:
            out_obs.append(obs)
        run.emit("camera_detection", "camera", cam["id"], cam["row"], cam["col"],
                 {"label": label, "count": count, "confidence": det["confidence"]})
        caps.append(cap)
    return caps


def detect_all(run, tick: int, burning: np.ndarray, weather: dict, minute_of_day: float, t_mid: float) -> list[dict]:
    """S.5.4–S.5.6b for every camera able to produce. Returns this tick's new captures."""
    cp = run.params["cameras"]
    tp, thp = cp["trap"], cp["thermal"]
    day = is_daylight(minute_of_day, run.params)
    humans = [(i, d) for i, d in active_disturbances(run.disturbances, t_mid) if d["kind"] == "human"]
    new = []
    for cam in run.cameras:
        if not can_produce(cam):
            continue
        elevated = cam["sampling"] == "elevated"
        if cam["kind"] == "camera_trap":
            new += detect_animals(run, tick, cam)
            if day:
                B = int(run.smoke_mask[cam["id"]][burning].sum()) if len(burning) else 0
                g = rng(run.seed, "camera", cam["idx"], tick, SMOKE)
                u, conf = g.random(), g.uniform(.5, .9)
                if B > 0:
                    p = min(.9, .12 * math.sqrt(B))
                    if elevated:
                        p = min(.95, p * 1.6)
                    if u < p:
                        new.append(_capture(run, cam, tick, "synthetic",
                                            [{"label": "smoke", "label_kind": "fire_sign",
                                              "confidence": round(float(conf), 4)}]))
                        run.emit("camera_fire_sign", "camera", cam["id"], cam["row"], cam["col"],
                                 {"label": "smoke", "confidence": round(float(conf), 4), "burning_in_range": B})
                if weather["relative_humidity_pct"] >= tp["fog_rh_pct"]:
                    g = rng(run.seed, "camera", cam["idx"], tick, FOG)
                    u, conf = g.random(), g.uniform(.40, .60)
                    if u < tp["fog_p"]:
                        new.append(_capture(run, cam, tick, "synthetic",
                                            [{"label": "smoke", "label_kind": "fire_sign",
                                              "confidence": round(float(conf), 4)}]))
                        run.emit("camera_fire_sign", "camera", cam["id"], cam["row"], cam["col"],
                                 {"label": "smoke", "confidence": round(float(conf), 4), "false_positive": "fog"})
                for i, d in humans:
                    dist = math.hypot(d["row"] - cam["row"], d["col"] - cam["col"]) * 100
                    # People move around inside the disturbance area, so count its radius as reach.
                    if dist > cam["range_m"] + d["radius_m"]:
                        continue
                    g = rng(run.seed, "camera", cam["idx"], tick, PERSON, i)
                    u, v, conf = g.random(), g.random(), g.uniform(.7, .95)
                    if u < tp["person_p"]:
                        label = "vehicle" if v < tp["vehicle_share"] else "person"
                        new.append(_capture(run, cam, tick, "synthetic",
                                            [{"label": label, "label_kind": "object",
                                              "confidence": round(float(conf), 4)}]))
                        run.emit("person_detected", "camera", cam["id"], cam["row"], cam["col"],
                                 {"label": label, "confidence": round(float(conf), 4), "disturbance": i})
        else:
            if not (elevated or (tick + cam["idx"]) % thp["scan_every"] == 0):
                continue
            B = int(run.thermal_mask[cam["id"]][burning].sum()) if len(burning) else 0
            g = rng(run.seed, "camera", cam["idx"], tick, THERMAL)
            u = g.random()
            gf = rng(run.seed, "camera", cam["idx"], tick, THERMAL_FALSE)
            uf, delta_false = gf.random(), gf.uniform(12, 20)
            bg = weather["temperature_c"]
            if B > 0 and u < thp["p"]:
                mx = bg + 15 + 8 * math.log(1 + B)
            elif uf < thp["false_p"]:
                mx = bg + delta_false                               # sun-heated rock
            else:
                continue
            conf = round(min(1.0, (mx - bg) / 50), 4)
            new.append(_capture(run, cam, tick, "thermal_frame",
                                [{"label": "hot_spot", "label_kind": "hot_spot", "confidence": conf}],
                                max_temp=round(mx, 2), bg_temp=round(bg, 2)))
            run.emit("thermal_hot_spot", "camera", cam["id"], cam["row"], cam["col"],
                     {"confidence": conf, "max_temp_c": round(mx, 2), "background_temp_c": round(bg, 2),
                      "burning_in_range": B})
    return new
