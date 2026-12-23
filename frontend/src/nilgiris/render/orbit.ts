// Camera for looking at the land: slide over it, turn round a point, zoom to the cursor, fly to a place, follow an animal.
// Mouse, touch and keyboard. The camera never goes under the ground and climbs over hills that hide what it looks at.
import * as THREE from 'three';

export interface View {
  x: number; z: number;
  /** metres from the eye to the point it looks at */
  dist: number;
  /** direction of view, radians clockwise from north */
  yaw: number;
  /** downward tilt, radians */
  pitch: number;
}
/** What is followed: middle of the body (y above the sea) and its size in metres. */
export interface Subject { x: number; y: number; z: number; size: number }

const LOW = -0.25, HIGH = 1.55;
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const wrap = (a: number) => a - Math.PI * 2 * Math.round(a / (Math.PI * 2));

export class Orbit {
  now: View;
  want: View;
  /** the animal that is followed, if any */
  subject: (() => Subject | null) | null = null;
  readonly eye = new THREE.Vector3();
  /** the point looked at */
  readonly focus = new THREE.Vector3();
  /** what the camera really does after climbing over obstacles */
  yaw = 0; pitch = 0;
  /** a click or tap that was not a drag: pixels from the top left */
  onTap: (x: number, y: number, touch: boolean) => void = () => {};
  /** the user took hold of the camera */
  onGrab: () => void = () => {};
  /** direction of a point on the picture, 0 to 1 */
  ray: (x: number, y: number, out: THREE.Vector3) => THREE.Vector3 = (_x, _y, o) => o;
  fov = 42;
  /** jump instead of flying */
  still = false;
  far = 62000;
  /** the point looked at stays inside: west, north, east, south, in region metres */
  bounds: [number, number, number, number] = [-45200, -29900, 45200, 29900];
  private el: HTMLElement;
  private ground: (x: number, z: number) => number;
  private flight: { t: number; time: number; from: View; to: View; path: (k: number) => [number, number] } | null = null;
  private y = NaN; private raise = 0; private last: Subject | null = null;
  private fingers = new Map<number, { x: number; y: number }>();
  private moved = 0; private turning = false;
  private keys = new Set<string>();
  private d = new THREE.Vector3();
  private off: (() => void)[] = [];

  constructor(el: HTMLElement, ground: (x: number, z: number) => number, start: View) {
    this.el = el; this.ground = ground; this.now = { ...start }; this.want = { ...start };
    const on = <K extends keyof HTMLElementEventMap>(k: K, f: (e: HTMLElementEventMap[K]) => void, o?: AddEventListenerOptions) => { el.addEventListener(k, f, o); this.off.push(() => el.removeEventListener(k, f, o)); };
    on('pointerdown', (e) => this.down(e)); on('pointermove', (e) => this.move(e)); on('pointerup', (e) => this.up(e)); on('pointercancel', (e) => { this.fingers.delete(e.pointerId); });
    on('wheel', (e) => this.wheel(e), { passive: false });
    on('contextmenu', (e) => e.preventDefault());
    on('dblclick', (e) => { const b = el.getBoundingClientRect(), p = this.cast((e.clientX - b.left) / b.width, (e.clientY - b.top) / b.height); if (p && !this.subject) this.fly({ x: p.x, z: p.z, dist: Math.max(12, this.want.dist * 0.35) }); });
    on('keydown', (e) => { if (KEYS.has(e.key.toLowerCase()) && !e.ctrlKey && !e.metaKey && !e.altKey) { this.keys.add(e.key.toLowerCase()); this.keys[e.shiftKey ? 'add' : 'delete']('shift'); e.preventDefault(); this.grab(); } });
    on('keyup', (e) => { this.keys.delete(e.key.toLowerCase()); if (e.key === 'Shift') this.keys.delete('shift'); });
    on('blur', () => this.keys.clear());
  }
  dispose() { for (const f of this.off) f(); }

  private grab() { this.land(); this.onGrab(); }
  /** Ends a flight where it is. */
  private land() { if (this.flight) { this.flight = null; this.want = { ...this.now }; } }
  get flying() { return !!this.flight; }

  private down(e: PointerEvent) {
    this.el.setPointerCapture(e.pointerId);
    this.fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.fingers.size === 1) this.moved = 0; else this.moved = 99;
    this.turning = e.button === 2 || e.button === 1 || e.ctrlKey || e.shiftKey;
  }
  private move(e: PointerEvent) {
    const p = this.fingers.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y, w = this.want, all = [...this.fingers.values()];
    if (!dx && !dy) return;
    if (this.moved < 5) { this.moved += Math.abs(dx) + Math.abs(dy); if (this.moved >= 5) this.grab(); }
    if (all.length >= 2) {
      const q = all.find((o) => o !== p)!, d0 = Math.hypot(p.x - q.x, p.y - q.y), a0 = Math.atan2(p.y - q.y, p.x - q.x), d1 = Math.hypot(e.clientX - q.x, e.clientY - q.y), a1 = Math.atan2(e.clientY - q.y, e.clientX - q.x);
      const b = this.el.getBoundingClientRect();
      this.zoom(clamp(d0 / Math.max(20, d1), 0.8, 1.25), ((p.x + q.x) / 2 - b.left) / b.width, ((p.y + q.y) / 2 - b.top) / b.height);
      w.yaw -= wrap(a1 - a0); w.pitch = clamp(w.pitch + dy * 0.0025, LOW, HIGH);
    } else if (this.turning || this.subject) { w.yaw += dx * 0.0042; w.pitch = clamp(w.pitch + dy * 0.0036, LOW, HIGH); } else this.slide(-dx, -dy);
    p.x = e.clientX; p.y = e.clientY;
  }
  private up(e: PointerEvent) {
    const had = this.fingers.delete(e.pointerId);
    if (!had || this.moved >= 5 || this.fingers.size || e.button === 2) return;
    const b = this.el.getBoundingClientRect();
    this.onTap(e.clientX - b.left, e.clientY - b.top, e.pointerType === 'touch');
  }
  /** Moves the ground by screen pixels. */
  private slide(px: number, py: number) {
    const w = this.want, k = (2 * w.dist * Math.tan((this.fov * Math.PI) / 360)) / Math.max(1, this.el.clientHeight), f = k / Math.max(0.28, Math.sin(Math.max(0.05, w.pitch))), s = Math.sin(w.yaw), c = Math.cos(w.yaw);
    this.put(w.x + c * px * k - s * py * f, w.z + s * px * k + c * py * f);
  }
  private put(x: number, z: number) { const [w, n, e, s] = this.bounds; this.want.x = clamp(x, w, e); this.want.z = clamp(z, n, s); }
  private wheel(e: WheelEvent) {
    e.preventDefault(); this.grab();
    const b = this.el.getBoundingClientRect(), d = clamp(e.deltaY * (e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? 400 : 1), -300, 300);
    this.zoom(Math.exp(d * (e.ctrlKey ? 0.008 : 0.0016)), (e.clientX - b.left) / b.width, (e.clientY - b.top) / b.height);
  }
  /** Changes the distance; the ground under the given point of the picture (0 to 1) stays where it is. */
  zoom(f: number, x = 0.5, y = 0.5) {
    const w = this.want, s = this.subject?.() ?? null, d = clamp(w.dist * f, s ? s.size * 1.1 + 0.6 : 5, this.far), k = d / w.dist, p = s ? null : this.cast(x, y);
    // from far away towards the horizon the point under the cursor can be very far: go there in smaller steps
    if (p) { const m = Math.min(1, (w.dist * 2.5) / Math.max(1, Math.hypot(p.x - w.x, p.z - w.z))); this.put(w.x + (p.x - w.x) * (1 - k) * m, w.z + (p.z - w.z) * (1 - k) * m); }
    w.dist = d;
  }
  /** Ground under a point of the picture (0 to 1), or null for the sky. */
  cast(x: number, y: number): THREE.Vector3 | null {
    const d = this.ray(x, y, this.d), e = this.eye;
    let t = 0.3, last = 0;
    for (let i = 0; i < 260 && t < 130000; i++) {
      const h = e.y + d.y * t - this.ground(e.x + d.x * t, e.z + d.z * t);
      if (h < 0) {
        let a = last, b = t;
        for (let j = 0; j < 24; j++) { const m = (a + b) / 2; if (e.y + d.y * m - this.ground(e.x + d.x * m, e.z + d.z * m) < 0) b = m; else a = m; }
        return new THREE.Vector3(e.x + d.x * b, e.y + d.y * b, e.z + d.z * b);
      }
      last = t; t += Math.max(0.4, h * 0.55, t * 0.004);
    }
    return null;
  }

  /** Flies to another view: out, across and in again, as one smooth movement. */
  fly(to: Partial<View>, seconds?: number) {
    const a = this.now, s = this.subject?.() ?? null, b: View = { ...this.want, ...to };
    if (s) { b.x = s.x; b.z = s.z; }
    b.x = clamp(b.x, this.bounds[0], this.bounds[2]); b.z = clamp(b.z, this.bounds[1], this.bounds[3]); b.dist = clamp(b.dist, 2, this.far); b.pitch = clamp(b.pitch, LOW, HIGH); b.yaw = a.yaw + wrap(b.yaw - a.yaw);
    if (this.still) { this.want = { ...b }; this.now = { ...b }; this.flight = null; this.y = NaN; this.raise = 0; return; }
    // van Wijk and Nuij, "Smooth and efficient zooming and panning"
    const D = Math.hypot(b.x - a.x, b.z - a.z), w0 = a.dist, w1 = b.dist, r = 1.35, r2 = r * r;
    let S: number, path: (k: number) => [number, number];
    if (D < w0 * 0.02) { S = Math.abs(Math.log(w1 / w0)) / r; path = (k) => [k, w0 * Math.exp(Math.log(w1 / w0) * k)]; } else {
      const at = (w: number, o: number, q: number) => (w1 * w1 - w0 * w0 + q * r2 * r2 * D * D) / (2 * w * r2 * D) + o, b0 = at(w0, 0, 1), b1 = at(w1, 0, -1), l = (v: number) => Math.log(Math.sqrt(v * v + 1) - v), r0 = l(b0), r1 = l(b1);
      S = (r1 - r0) / r;
      const c0 = Math.cosh(r0), s0 = Math.sinh(r0);
      path = (k) => { const q = r * k * S + r0; return [(w0 / (r2 * D)) * (c0 * Math.tanh(q) - s0), (w0 * c0) / Math.cosh(q)]; };
    }
    this.flight = { t: 0, time: seconds ?? clamp(0.55 * S + 0.35 * Math.abs(wrap(b.yaw - a.yaw)), 0.7, 4.6), from: { ...a }, to: b, path };
  }

  update(dt: number) {
    const s = this.subject?.() ?? null, n = this.now, w = this.want, k = 1 - Math.exp(-dt * 11);
    if (s && this.last && !this.flight) { n.x += s.x - this.last.x; n.z += s.z - this.last.z; }
    this.last = s ? { ...s } : null;
    const F = this.flight;
    let quick = false;
    if (F) {
      F.t = Math.min(1, F.t + dt / F.time);
      const e = F.t < 0.5 ? 4 * F.t ** 3 : 1 - (-2 * F.t + 2) ** 3 / 2, [u, d] = F.path(e);
      if (s) { F.to.x = s.x; F.to.z = s.z; }
      n.x = F.from.x + (F.to.x - F.from.x) * u; n.z = F.from.z + (F.to.z - F.from.z) * u; n.dist = d;
      n.yaw = F.from.yaw + (F.to.yaw - F.from.yaw) * e;
      // seen from high up the land is looked at from above
      const top = clamp(Math.log(d / Math.max(F.from.dist, F.to.dist)) * 0.4, 0, 0.5);
      n.pitch = Math.max(F.from.pitch + (F.to.pitch - F.from.pitch) * e, top);
      if (F.t >= 1) { this.now = { ...F.to }; this.flight = null; }
      this.want = { ...this.now };
      quick = true;
    } else {
      this.drive(dt);
      if (s) { w.x = s.x; w.z = s.z; }
      n.x += (w.x - n.x) * k; n.z += (w.z - n.z) * k; n.yaw += (w.yaw - n.yaw) * k; n.pitch += (w.pitch - n.pitch) * k;
      n.dist *= Math.exp(Math.log(w.dist / n.dist) * k);
    }
    const v = this.now, g = s ? s.y : this.ground(v.x, v.z) + Math.min(1.5, v.dist * 0.12);
    this.y = Number.isNaN(this.y) || quick ? g : this.y + (g - this.y) * k;
    const cp = Math.cos(v.pitch), sp = Math.sin(v.pitch), fx = Math.sin(v.yaw) * cp, fz = -Math.cos(v.yaw) * cp, e = this.eye;
    this.focus.set(v.x, this.y, v.z);
    e.set(v.x - fx * v.dist, this.y + sp * v.dist, v.z - fz * v.dist);
    const x = clamp(e.x, -46000, 46000), z = clamp(e.z, -30600, 30600);
    e.x = x; e.z = z;
    // over the ground, and over anything between the eye and what it looks at
    const c = clamp(v.dist * 0.05, 0.7, 60), floor = this.ground(e.x, e.z) + c;
    let need = floor;
    for (let i = 1; i < 9; i++) { const q = i / 9, h = this.ground(v.x + (e.x - v.x) * q, v.z + (e.z - v.z) * q) + c * 0.35 * q; need = Math.max(need, this.y + (h - this.y) / q); }
    need = Math.max(0, Math.min(need, floor + v.dist * 0.6) - e.y);
    this.raise += (need - this.raise) * (1 - Math.exp(-dt * (need > this.raise ? 7 : 2.5)));
    this.raise = Math.max(this.raise, this.ground(e.x, e.z) + c * 0.45 - e.y, 0);
    e.y += this.raise;
    this.d.subVectors(this.focus, e);
    this.yaw = Math.hypot(this.d.x, this.d.z) > v.dist * 0.01 ? Math.atan2(this.d.x, -this.d.z) : v.yaw;
    this.pitch = Math.atan2(this.d.y, Math.hypot(this.d.x, this.d.z));
  }
  private drive(dt: number) {
    const K = this.keys;
    if (!K.size) return;
    const w = this.want, has = (...k: string[]) => (k.some((q) => K.has(q)) ? 1 : 0), x = has('arrowright', 'd') - has('arrowleft', 'a'), y = has('arrowdown', 's') - has('arrowup', 'w');
    if (K.has('shift') || this.subject) { w.yaw += x * dt * 1.3; w.pitch = clamp(w.pitch - y * dt * 0.8, LOW, HIGH); } else if (x || y) this.slide(x * dt * 620, y * dt * 420);
    w.yaw += (has('e') - has('q')) * dt * 1.3;
    const zoom = has('-', '_') - has('+', '=');
    if (zoom) this.zoom(Math.exp(zoom * dt * 1.6));
  }
}
const KEYS = new Set(['arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'w', 'a', 's', 'd', 'q', 'e', '+', '=', '-', '_']);
