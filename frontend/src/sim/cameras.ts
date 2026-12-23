// Simulated cameras (Part S.5): camera traps see animals, people and nearby
// smoke in daylight; thermal cameras see heat day and night. Captures are
// synthetic records with labels, not images.
import type { Device } from '../types';
import { GRID } from '../config';
import { PARAMS } from './params';
import { rng } from './rng';
import { activityOf, makeHerds, stepHerds } from './wildlife';
import type { Capture, CaptureLabelKind, CameraView, Disturbance, HerdDef } from './types';
import { emit, isDaylight, nextId, shortSpecies, tMinOf, compass8, type CameraRT, type HerdRT, type World } from './world';

export function makeCameras(devices: Device[], overrides: Record<string, { status: Device['status'] }>): CameraRT[] {
  return [...devices].sort((a, b) => a.id.localeCompare(b.id)).map((dev, idx) => ({
    dev, idx,
    status: overrides[dev.id]?.status ?? dev.status,
    // Every run starts from normal sampling; old requests belong to the demo snapshot.
    sampling: 'normal' as const,
    elevatedUntil: -1,
    saw: null,
  }));
}

const canCapture = (c: CameraRT) => c.status === 'online' || (c.status === 'idle' && c.sampling === 'elevated');

/** Distance (cells) from point p to the segment a→b. */
function segDist(p: [number, number], a: [number, number], b: [number, number]): number {
  const dr = b[0] - a[0], dc = b[1] - a[1];
  const len2 = dr * dr + dc * dc;
  let t = len2 ? ((p[0] - a[0]) * dr + (p[1] - a[1]) * dc) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - (a[0] + t * dr), p[1] - (a[1] + t * dc));
}

const camCentre = (c: CameraRT): [number, number] => [c.dev.row + 0.5, c.dev.col + 0.5];

/** Animal detections by one camera trap this tick. Shared with the warm-up. */
function animalCaptures(
  c: CameraRT, herds: HerdRT[], seed: number, tick: number, tMin: number, disturbances: Disturbance[],
  push: (cap: Omit<Capture, 'id'>) => void,
) {
  const P = PARAMS.cameras.trap;
  const elevated = c.sampling === 'elevated';
  for (const h of herds) {
    const d = segDist(camCentre(c), [h.prevRow, h.prevCol], [h.row, h.col]) * GRID.cellMeters;
    if (d > P.range_m) continue;
    const g = rng(seed, 'camera', c.idx, tick, h.idx);
    if (g.random() >= (elevated ? P.p_elevated : P.p_normal)) continue;
    const count = Math.min(h.def.group_size, 1 + g.poisson(h.sp.lambda * activityOf(h, disturbances, tMin)));
    let label = h.def.species, conf = g.uniform(0.7, 0.95);
    if (g.random() < P.mislabel_p) {
      const others = Object.keys(PARAMS.herds.species).filter((s) => s !== h.def.species);
      label = others[Math.floor(g.random() * others.length)];
      conf = g.uniform(0.4, 0.6);
    }
    const heading = count >= 2 || elevated ? (((h.heading + g.normal(0, 15)) % 360) + 360) % 360 : null;
    push({
      tick, t_min: tMin, camera_id: c.dev.id, camera_kind: c.dev.kind, label, label_kind: 'species', confidence: conf,
      count, heading_deg: heading, max_temp_c: null, background_temp_c: null, located: [c.dev.row, c.dev.col],
      truth_herd_id: h.def.id, truth_herd_state: h.state,
    });
  }
}

function nearestBurning(w: World, c: CameraRT, maxCells: number): { count: number; nearest: number | null } {
  const p = camCentre(c);
  let count = 0, nearest: number | null = null, nd = Infinity;
  for (const k of w.burning) {
    const d = Math.hypot(Math.floor(k / GRID.cols) + 0.5 - p[0], (k % GRID.cols) + 0.5 - p[1]);
    if (d > maxCells) continue;
    count++;
    if (d < nd) { nd = d; nearest = k; }
  }
  return { count, nearest };
}

const cellOf = (k: number): [number, number] => [Math.floor(k / GRID.cols), k % GRID.cols];

/** Requests made in earlier ticks are answered (or time out) now. */
export function processRequests(w: World) {
  const T = PARAMS.cameras;
  for (const r of w.requests) {
    if (r.status !== 'pending' || r.tick >= w.tick) continue;
    const cam = w.cameras.find((c) => c.dev.id === r.camera_id)!;
    if (cam.status === 'no_response') {
      if (w.tick >= r.tick + T.timeout_ticks) {
        r.status = 'timed_out';
        r.resolved_tick = w.tick;
        emit(w, 'monitoring_timeout', 'camera', `${cam.dev.id} did not respond to the monitoring request`, { entity_id: cam.dev.id, row: cam.dev.row, col: cam.dev.col });
      }
      continue;
    }
    r.status = 'acknowledged';
    r.resolved_tick = w.tick;
    const wasIdle = cam.status === 'idle';
    cam.sampling = 'elevated';
    cam.elevatedUntil = w.tick + T.elevated_ticks;
    emit(w, 'monitoring_ack', 'camera', `${cam.dev.id} acknowledged${wasIdle ? ' and woke from idle' : ''}; capturing more often for 3 h (simulated)`,
      { entity_id: cam.dev.id, row: cam.dev.row, col: cam.dev.col });
  }
  for (const c of w.cameras) {
    if (c.sampling === 'elevated' && w.tick >= c.elevatedUntil) c.sampling = 'normal';
    if (c.sampling === 'requested' && !w.requests.some((r) => r.camera_id === c.dev.id && r.status === 'pending')) c.sampling = c.elevatedUntil > w.tick ? 'elevated' : 'normal';
  }
}

/** All camera captures for this tick. Returns the new captures. */
export function cameraCaptures(w: World): Capture[] {
  const P = PARAMS.cameras;
  const tick = w.tick, tMin = tMinOf(w);
  const out: Capture[] = [];
  const push = (cap: Omit<Capture, 'id'>) => { const full = { id: nextId(w, 'CAP', 4), ...cap }; out.push(full); w.captures.push(full); };
  const day = isDaylight(w, tMin);
  for (const c of w.cameras) {
    c.saw = null;
    if (!canCapture(c)) continue;
    const elevated = c.sampling === 'elevated';
    const before = out.length;
    if (c.dev.kind === 'camera_trap') {
      animalCaptures(c, w.herds, w.seed, tick, tMin, w.cfg.disturbances, push);
      if (day) {
        const { count, nearest } = nearestBurning(w, c, P.trap.smoke_range_m / GRID.cellMeters);
        const g = rng(w.seed, 'camera', c.idx, tick, 1000);
        if (count > 0) {
          const p = Math.min(0.95, Math.min(P.trap.smoke_pmax, P.trap.smoke_k * Math.sqrt(count)) * (elevated ? P.trap.smoke_elevated_mult : 1));
          if (g.random() < p) push(sign(c, tick, tMin, 'smoke', 'fire_sign', g.uniform(0.5, 0.9), nearest !== null ? cellOf(nearest) : null));
        } else if (w.weather.relative_humidity_pct >= P.trap.fog_rh && g.random() < P.trap.fog_p) {
          push(sign(c, tick, tMin, 'smoke', 'fire_sign', g.uniform(0.4, 0.6), [c.dev.row, c.dev.col]));
        }
        for (const d of w.cfg.disturbances) {
          if (d.kind !== 'human' || tMin < d.at_min || tMin >= d.at_min + d.duration_min) continue;
          if (Math.hypot(c.dev.row - d.row, c.dev.col - d.col) * GRID.cellMeters > d.radius_m) continue;
          const gp = rng(w.seed, 'camera', c.idx, tick, 2000);
          if (gp.random() < P.trap.people_p) {
            const label = gp.random() < P.trap.vehicle_share ? 'vehicle' : 'person';
            push(sign(c, tick, tMin, label, 'object', gp.uniform(0.7, 0.95), [c.dev.row, c.dev.col]));
          }
        }
      }
    } else {
      const scans = elevated || (tick + c.idx) % P.thermal.scan_every === 0;
      if (scans) {
        const g = rng(w.seed, 'camera', c.idx, tick, 3000);
        const { count, nearest } = nearestBurning(w, c, P.thermal.range_m / GRID.cellMeters);
        const bg = w.weather.temperature_c;
        if (count > 0 && g.random() < P.thermal.p) {
          const max = bg + 15 + 8 * Math.log(1 + count);
          const cap = sign(c, tick, tMin, 'hot_spot', 'hot_spot', Math.min(1, (max - bg) / 50), nearest !== null ? cellOf(nearest) : null);
          push({ ...cap, max_temp_c: +max.toFixed(1), background_temp_c: bg });
        } else if (count === 0 && g.random() < P.thermal.false_p) {
          const delta = g.uniform(12, 20);
          const cap = sign(c, tick, tMin, 'hot_spot', 'hot_spot', delta / 50, [c.dev.row, c.dev.col]);
          push({ ...cap, max_temp_c: +(bg + delta).toFixed(1), background_temp_c: bg });
        }
      }
    }
    // A camera asked for a closer look sends frames even when it sees nothing.
    if (out.length === before && elevated && (c.dev.kind === 'camera_trap' ? day : true)) {
      push(sign(c, tick, tMin, 'clear', 'clear', 0.6, null));
    }
    if (out.length > before) c.saw = strongest(out.slice(before));
  }
  for (const cap of out) logCapture(w, cap);
  return out;
}

function sign(c: CameraRT, tick: number, tMin: number, label: string, kind: CaptureLabelKind, conf: number, located: [number, number] | null): Omit<Capture, 'id'> {
  return {
    tick, t_min: tMin, camera_id: c.dev.id, camera_kind: c.dev.kind, label, label_kind: kind, confidence: conf,
    count: null, heading_deg: null, max_temp_c: null, background_temp_c: null, located, truth_herd_id: null, truth_herd_state: null,
  };
}

const RANK: CaptureLabelKind[] = ['clear', 'species', 'object', 'fire_sign', 'hot_spot'];
const strongest = (caps: Capture[]) => caps.reduce((a, b) => (RANK.indexOf(b.label_kind) > RANK.indexOf(a.label_kind) ? b : a)).label_kind;

function logCapture(w: World, cap: Capture) {
  const cam = w.cameras.find((c) => c.dev.id === cap.camera_id)!;
  const at = { entity_id: cap.camera_id, row: cam.dev.row, col: cam.dev.col };
  switch (cap.label_kind) {
    case 'species':
      emit(w, 'camera_detection', 'camera', `${cap.camera_id} sees ${cap.count} ${shortSpecies(cap.label)}${cap.heading_deg !== null ? ` heading ${compass8(cap.heading_deg)}` : ''}`, at);
      break;
    case 'fire_sign':
      emit(w, 'camera_fire_sign', 'fire', `${cap.camera_id} flags possible smoke (confidence ${cap.confidence.toFixed(2)})`, at);
      break;
    case 'hot_spot':
      emit(w, 'thermal_hot_spot', 'fire', `${cap.camera_id} hot spot ${Math.round((cap.max_temp_c ?? 0) - (cap.background_temp_c ?? 0))} °C above background (confidence ${cap.confidence.toFixed(2)})`, at);
      break;
    case 'object':
      emit(w, 'person_detected', 'camera', `${cap.camera_id} sees a ${cap.label} (confidence ${cap.confidence.toFixed(2)})`, at);
      break;
    default:
      break;
  }
}

export const cameraView = (c: CameraRT): CameraView => ({
  id: c.dev.id, kind: c.dev.kind, row: c.dev.row, col: c.dev.col, status: c.status, sampling: c.sampling, saw: c.saw,
});

// ---------- warm-up baselines (Part S.4.5) ----------

const baselineCache = new Map<string, { perDay: Record<string, number>; perCamera: Record<string, Record<string, number>>; ranges: Record<string, [number, number][][]> }>();

/**
 * Normal activity: herds and camera traps alone for several weeks, no fire, no
 * people. Gives animals per day for each species at each camera, which the
 * anomaly detector compares against ("is this many animals normal here?").
 */
export function warmupBaselines(herdDefs: HerdDef[], devices: Device[]) {
  const key = JSON.stringify([herdDefs, devices.map((d) => [d.id, d.row, d.col, d.kind])]);
  const hit = baselineCache.get(key);
  if (hit) return hit;
  const herds = makeHerds(herdDefs, 0);
  const cams = makeCameras(devices, {}).map((c) => ({ ...c, status: 'online' as const })).filter((c) => c.dev.kind === 'camera_trap');
  const totals: Record<string, number> = {};
  const perCam: Record<string, Record<string, number>> = {};
  const days = PARAMS.detector.warmup_days;
  for (let tick = 1; tick <= days * 144; tick++) {
    stepHerds(herds, 0, tick, tick * 10, [], null, []);
    for (const c of cams) animalCaptures(c, herds, 0, tick, tick * 10, [], (cap) => {
      const n = cap.count ?? 1;
      totals[cap.label] = (totals[cap.label] ?? 0) + n;
      (perCam[cap.label] ??= {})[cap.camera_id] = (perCam[cap.label]?.[cap.camera_id] ?? 0) + n;
    });
  }
  const perDay: Record<string, number> = {};
  const perCamera: Record<string, Record<string, number>> = {};
  const ranges: Record<string, [number, number][][]> = {};
  for (const h of herdDefs) {
    perDay[h.species] = (totals[h.species] ?? 0) / days;
    perCamera[h.species] = Object.fromEntries(Object.entries(perCam[h.species] ?? {}).map(([k, v]) => [k, v / days]));
    (ranges[h.species] ??= []).push(h.range);
  }
  const out = { perDay, perCamera, ranges };
  baselineCache.set(key, out);
  return out;
}
