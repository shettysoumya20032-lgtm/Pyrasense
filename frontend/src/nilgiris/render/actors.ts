// Turns "an animal is here and grazes" into a body in motion: steps that match the ground covered, slow turns, no sudden
// changes of posture, feet on the slope, and as much detail as its size on the screen deserves.
import * as THREE from 'three';
import { trunksNear } from '../planting';
import type { Region } from '../region';
import type { Body } from '../wildlife';
import type { Frame } from './frame';
import type { Herd } from './herd';
import { strideLength, type Pose } from './rig';

interface State { phase: number; yaw: number; bend: number; graze: number; rest: number; alert: number; y: number; climb: number; near: boolean; at: number; x: number; z: number; side: number; cell: number; trunks: number[] }

/** An animal that is on the picture; x, y, z: middle of the body relative to the eye, r: its size. */
export interface Drawn { key: number; x: number; y: number; z: number; r: number; d: number }

// colour corrections for models that are paler or darker than the living animal
export const TINT: Record<string, [number, number, number, number]> = { gaur: [0.56, 0.57, 0.6, 0.62], langur_nilgiri: [0.62, 0.66, 0.72, 0.62], langur_nilgiri_sit: [0.62, 0.66, 0.72, 0.62], liontail: [0.68, 0.72, 0.78, 0.55], liontail_sit: [0.68, 0.72, 0.78, 0.55], crocodile: [0.58, 0.6, 0.52, 1], monitor: [0.62, 0.58, 0.5, 1], muntjac: [0.92, 0.95, 0.98, 0.8], chousingha: [0.88, 0.88, 0.9, 0.85], chital: [0.95, 0.97, 1, 0.88], chital_doe: [0.95, 0.97, 1, 0.88], squirrel: [0.78, 0.95, 1, 0.6], dhole: [0.9, 0.96, 1, 0.82], mongoose_ruddy: [0.85, 0.92, 0.95, 0.8], bonnet: [0.86, 0.84, 0.82, 0.9] };
const LONG = new Set(['python', 'kingcobra', 'crocodile', 'monitor']);
const turnTo = (a: number, b: number) => { const d = b - a; return d - Math.PI * 2 * Math.round(d / (Math.PI * 2)); };

export class Actors {
  readonly drawn: Drawn[] = [];
  private states = new Map<number, State>();
  private pose: Pose = { x: 0, y: 0, z: 0, yaw: 0, size: 1, slopeX: 0, slopeZ: 0, speed: 0, phase: 0, graze: 0, rest: 0, alert: 0, look: 0, bend: 0, bank: 0, t: 0, seed: 0 };
  private tint = [1, 1, 1, 1];
  private frustum = new THREE.Frustum();
  private ball = new THREE.Sphere();
  private guests: number[] = [];
  private now = 0; private dt = 0; private rate = 1; private focal = 1; private cut = false;

  /** flora: bushes near big animals are pressed down */
  constructor(private frame: Frame, private herd: Herd, private region: Region, private flora?: { guests: number[] }) {}

  /** now: seconds of real time; rate: seconds of the simulation per real second; focal: pixels per radian; cut: the clock has jumped. */
  begin(cam: THREE.PerspectiveCamera, focal: number, now: number, dt: number, rate: number, cut: boolean) {
    this.frustum.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse), cam.coordinateSystem);
    this.focal = focal; this.now = now; this.dt = Math.min(dt, 0.1); this.rate = rate; this.cut = cut;
    this.drawn.length = 0; this.guests = [];
    this.herd.begin();
  }

  /** Smallest distance at which an animal of this size can no longer be seen. */
  sight(h: number) { return (h * this.focal) / 1.6; }

  /** Sideways step, to the right, that keeps a body of half width r clear of trunks and rocks. */
  private dodge(s: State, x: number, z: number, r: number): number {
    const cell = Math.round(x / 2.5) * 65536 + Math.round(z / 2.5);
    if (cell !== s.cell) { s.cell = cell; s.trunks = trunksNear(this.region, x, z); }
    const T = s.trunks, c = Math.cos(s.yaw), n = Math.sin(s.yaw);
    let left = 0, right = 0;
    for (let i = 0; i < T.length; i += 3) {
      const dx = T[i] - x, dz = T[i + 1] - z, along = dx * c + dz * n, side = dz * c - dx * n, R = r + T[i + 2], k = Math.abs(along) / (R * 2.4 + 0.4);
      if (k >= 1) continue;
      const need = R * Math.cos((k * Math.PI) / 2) - Math.abs(side);
      if (need > 0) { if (side > 0) left = Math.max(left, need); else right = Math.max(right, need); }
    }
    return right - left;
  }

  /** key: a number that belongs to this animal. Returns its height on the screen in pixels, 0 when it is not drawn. */
  put(key: number, id: string, size: number, seed: number, b: Body): number {
    const e = this.frame.eye, m = this.herd.model(id);
    let dx = b.x - e.x, dz = b.z - e.z;
    const flat = Math.hypot(dx, dz);
    if (!m) return 0;
    const g = this.region.base(b.x, b.z), gx = g.dx, gz = g.dz, gy = g.y, d = Math.hypot(flat, gy + b.air + m.h * size * 0.55 - e.y);
    const reach = m.reach * size, tall = (LONG.has(id) ? reach * 0.7 : Math.max(m.h, reach * 0.55)) * size, px = (tall / Math.max(d, 0.3)) * this.focal;
    if (px < 1.6) return 0;
    let s = this.states.get(key);
    const fresh = !s || this.cut || this.now - s.at > 1.5;
    if (!s) { s = { phase: seed * 7 % 1, yaw: b.yaw, bend: 0, graze: b.graze, rest: b.rest, alert: b.alert, y: gy + b.air, climb: 0, near: false, at: 0, x: b.x, z: b.z, side: 0, cell: NaN, trunks: [] }; this.states.set(key, s); }
    const wide = Math.min(m.h * size * 0.32, reach * 0.4), foot = b.air <= 0 && d < 170;
    if (fresh) { s.yaw = b.yaw; s.bend = 0; s.graze = b.graze; s.rest = b.rest; s.alert = b.alert; s.climb = 0; s.side = foot ? this.dodge(s, b.x, b.z, wide) : 0; }
    const dt = this.dt, quick = Math.max(1, this.rate), ease = 1 - Math.exp(-dt * 3.2 * Math.sqrt(quick));
    s.at = this.now;
    // turning: a real animal needs a second or two, and walks while it turns
    const want = turnTo(s.yaw, b.yaw), lim = (b.air > 0 ? 3 : 1.7 / Math.max(0.6, Math.sqrt(m.h * size))) * quick * dt, step = Math.max(-lim, Math.min(lim, want * (1 - Math.exp(-dt * 5 * quick))));
    s.yaw += step;
    const spin = dt > 0 ? step / dt / quick : 0;
    if (foot) s.side += (this.dodge(s, b.x, b.z, wide) - s.side) * Math.min(1, ease * 1.4);
    const px0 = b.x - Math.sin(s.yaw) * s.side, pz0 = b.z + Math.cos(s.yaw) * s.side, y0 = (flat < 420 ? this.region.height(px0, pz0) : gy) + b.air, dy = y0 + m.h * size * 0.55 - e.y;
    dx = px0 - e.x; dz = pz0 - e.z;
    if (fresh) s.y = y0;
    s.bend += (Math.max(-0.5, Math.min(0.5, spin * 0.45)) - s.bend) * ease;
    s.graze += (b.graze - s.graze) * ease; s.rest += (b.rest - s.rest) * ease * 0.6; s.alert += (b.alert - s.alert) * ease;
    const v = Math.max(b.speed, Math.min(0.5, Math.abs(spin) * m.h * size * 0.3));
    if (v > 0.01) {
      const cycles = Math.min((v * this.rate) / Math.max(0.05, strideLength(m.rig, v, size)), 3.2);
      s.phase += cycles * dt; s.phase -= Math.floor(s.phase);
    }
    const p = this.pose, c = Math.cos(s.yaw), n = Math.sin(s.yaw);
    if (b.air > 0) {
      const way = Math.hypot(b.x - s.x, b.z - s.z), up = way > 0.02 ? Math.max(-0.35, Math.min(0.35, (y0 - s.y) / way)) : 0;
      s.climb += (up - s.climb) * ease; p.slopeX = s.climb; p.slopeZ = 0;
    } else { p.slopeX = Math.max(-0.9, Math.min(0.9, gx * c + gz * n)); p.slopeZ = Math.max(-0.6, Math.min(0.6, gz * c - gx * n)); }
    s.x = b.x; s.z = b.z; s.y = y0;
    p.x = dx; p.y = y0 - e.y; p.z = dz; p.yaw = s.yaw; p.size = size; p.speed = v; p.phase = s.phase;
    p.graze = s.graze; p.rest = s.rest; p.alert = s.alert; p.bend = s.bend; p.bank = b.bank; p.look = 0;
    p.t = this.now + seed * 60; p.seed = seed;
    this.ball.center.set(dx, dy, dz); this.ball.radius = reach + 0.3;
    const seen = this.frustum.intersectsSphere(this.ball), shadow = d < 150 && b.air < 60;
    if (!seen && !shadow) return 0;
    s.near = px > (s.near ? 38 : 48);
    const T = TINT[id], k = 0.9 + 0.2 * ((seed * 13.7) % 1), warm = 1 + 0.05 * (((seed * 29.3) % 1) - 0.5);
    this.tint[0] = k * warm * (T?.[0] ?? 1); this.tint[1] = k * (T?.[1] ?? 1); this.tint[2] = (k / warm) * (T?.[2] ?? 1); this.tint[3] = T?.[3] ?? 1;
    const ok = this.herd.add(id, p, this.tint, s.near, seen, shadow);
    if (!ok || !seen) return 0;
    if (d < 70 && b.air <= 0 && wide > 0.12) this.guests.push(dx, dz, wide);
    this.drawn.push({ key, x: dx, y: dy, z: dz, r: Math.max(tall, 0.25), d });
    return px;
  }

  end() {
    this.herd.end();
    if (this.flora) this.flora.guests = this.guests;
    if (this.states.size > 1500) for (const [k, s] of this.states) if (this.now - s.at > 4) this.states.delete(k);
  }
}
