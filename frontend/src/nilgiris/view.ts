// The wildlife view: the whole Nilgiris in 3D with its simulated animals, a clock, a free camera and markers.
// React (Nilgiris.tsx) only tells it what to show and hears back what was picked.
import * as THREE from 'three';
import { Actors } from './render/actors';
import { Border } from './render/border';
import { picture } from './render/frame';
import { Orbit, type Subject, type View } from './render/orbit';
import { Overlay, type Mark, type Spot } from './render/overlay';
import { World, type Quality } from './render/world';
import { trunksNear } from './planting';
import { fromLatLon, Kind, toLatLon } from './region';
import { DAY, newBody, Wildlife, type Blaze, type Doing, type Group } from './wildlife';

export interface Pick { group: Group; animal: number }
/** What the screen shows in words, sent four times a second. */
export interface Status {
  /** seconds since the first midnight, and day of the year */
  time: number; hour: number; day: number;
  lat: number; lon: number; alt: number; above: number;
  /** animals drawn, groups that have left their usual ground */
  drawn: number; unusual: number;
  fps: number; sharp: number; calls: number;
  chosen: { doing: Doing; hidden: boolean; speed: number; alt: number; lat: number; lon: number; unusual: boolean; kind: number } | null;
}

/** 14 March: the dry season, the same time of year as the fire scenario of the command centre */
export const FIRST_DAY = 73;
const WOODS = new Set<number>([Kind.Evergreen, Kind.MoistForest, Kind.DryForest, Kind.River, Kind.Shola, Kind.Pine, Kind.Gum]);
const DEG = Math.PI / 180;
/** The whole district from the south, tilted enough to show the relief. */
export const HOME: View = { x: 1500, z: 1200, dist: 56000, yaw: 0, pitch: 44 * DEG };
const SHORT: Record<string, string> = { 'Udhagamandalam (Ooty)': 'Ooty' };
/** how far away the camera stops, metres */
const REACH: Record<Mark['kind'], number> = { town: 6500, village: 3600, peak: 5200, lake: 3200, reserve: 17000 };
const WAYS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
/** the looks that show a species best, where males and females differ */
const STARS = new Set(['peacock', 'junglefowl', 'chital', 'blackbuck', 'tahr', 'gaur', 'sambar', 'elephant_cow', 'tiger']);

export class NilgirisView {
  readonly world: World;
  orbit!: Orbit;
  wild!: Wildlife;
  time: number;
  /** seconds of the simulation per second */
  rate = 1;
  playing = true;
  names = true;
  pins = true;
  chosen: Pick | null = null;
  following = false;
  onPick: (p: Pick | null) => void = () => {};
  onStatus: (s: Status) => void = () => {};
  /** direction of view in degrees clockwise from north, and tilt; called while the camera moves */
  onTurn: (heading: number, tilt: number) => void = () => {};
  onFollow: (on: boolean) => void = () => {};
  /** next click on the land places the test fire */
  onGround: ((x: number, z: number) => void) | null = null;
  readonly still: boolean;
  private actors!: Actors;
  private over: Overlay;
  private border: Border | null = null;
  private spots: Spot[] = [];
  private marks: Mark[] = [];
  private canvas: HTMLCanvasElement;
  private raf = 0; private last = 0; private real = 0; private tick = 0; private turn = 0; private lit = NaN; private cut = true; private gone = false;
  private watch: ResizeObserver;
  private pointer: { x: number; y: number } | null = null;
  private hover: Pick | null = null;
  private body = newBody();
  private mid = { x: 0, z: 0, doing: 'resting' as Doing, speed: 0 };
  private p = new THREE.Vector3();
  private m = new THREE.Matrix4();
  private focal = 1000;
  private off: (() => void)[] = [];
  private seed: number;
  private glow = 1;
  private aim = new THREE.Vector2(0.5, 0.5);
  private room = new THREE.Vector2(0.8, 0.8);
  /** the followed animal is in a tree or den */
  private away = false;
  /** the chosen animal's model is still on its way, so its size is not known yet */
  private guess = false;
  private start: View;

  constructor(canvas: HTMLCanvasElement, overlay: HTMLCanvasElement, o: { base: string; quality?: Quality; time?: number; view?: View; still?: boolean; seed?: number; onLost?: () => void; keep?: boolean }) {
    this.canvas = canvas; this.time = o.time ?? 8.4 * 3600; this.still = !!o.still; this.seed = o.seed ?? 2026; this.start = o.view ?? HOME;
    this.world = new World(canvas, { base: o.base, quality: o.quality, onLost: () => { cancelAnimationFrame(this.raf); o.onLost?.(); }, keep: o.keep });
    this.base = o.base;
    this.over = new Overlay(overlay);
    this.watch = new ResizeObserver(() => this.fit());
    this.watch.observe(canvas);
    const on = <K extends keyof HTMLElementEventMap>(k: K, f: (e: HTMLElementEventMap[K]) => void) => { canvas.addEventListener(k, f); this.off.push(() => canvas.removeEventListener(k, f)); };
    on('pointermove', (e) => { const b = canvas.getBoundingClientRect(); this.pointer = e.pointerType === 'mouse' && !e.buttons ? { x: e.clientX - b.left, y: e.clientY - b.top } : null; });
    on('pointerleave', () => { this.pointer = null; });
  }
  private base: string;

  async load(progress: (done: number) => void = () => {}) {
    const { world: w } = this;
    await Promise.all([w.load((k) => progress(k * 0.97)), picture(`${this.base}faces.webp`, { mip: false }).then((t) => this.over.setFaces(t.image as ImageBitmap), () => {}), document.fonts?.ready]);
    if (this.gone || w.lost) return;
    const R = w.region;
    this.wild = new Wildlife(R, this.seed);
    this.actors = new Actors(w.frame, w.herd, R, w.flora);
    this.orbit = new Orbit(this.canvas, (x, z) => R.height(x, z), this.start);
    this.orbit.still = this.still; this.orbit.fov = w.cam.fov;
    this.orbit.ray = (x, y, out) => w.ray(x, y, out);
    this.orbit.onTap = (x, y, touch) => this.tap(x, y, touch);
    this.orbit.onGrab = () => { this.guess = false; };
    this.spots = this.wild.groups.map((g) => ({ g, sx: 0, sy: 0, on: false, d: 0, px: 0, unusual: false, shown: true, big: 0, alpha: 0 }));
    const mark = (name: string, kind: Mark['kind'], x: number, z: number, note?: string): Mark => ({ name: SHORT[name] ?? name, note, kind, x, y: R.base(x, z).y, z, sx: 0, sy: 0, on: false, d: 0, alpha: 0 });
    const M = R.map;
    this.marks = [
      ...M.places.map((p) => mark(p.name, p.kind as Mark['kind'], p.x, p.z, p.kind === 'peak' ? `${Math.round(p.y).toLocaleString('en-IN')} m` : undefined)),
      ...M.lakes.map((l) => mark(l.name, 'lake', l.x, l.z)),
      ...M.reserves.map((r) => { const l = r.lines[0]; let x = 0, z = 0; for (let i = 0; i < l.length; i += 2) { x += l[i]; z += l[i + 1]; } return mark(r.name, 'reserve', (x * 2) / l.length, (z * 2) / l.length); }).filter((m) => Math.abs(m.x) < 45000 && Math.abs(m.z) < 29500),
    ];
    this.border = new Border(w.frame, R, M.district, 1.7, [0.75, 0.86, 1, 0.62]);
    w.scene.add(this.border.mesh);
    this.fit();
    progress(1);
    this.last = performance.now();
    this.loop(this.last);
  }

  private fit() { const b = this.canvas.getBoundingClientRect(); if (b.width < 2 || b.height < 2) return; const d = window.devicePixelRatio || 1; this.world.size(b.width, b.height, d); this.over.size(b.width, b.height, d); }
  private loop = (now: number) => {
    this.raf = requestAnimationFrame(this.loop);
    const ms = now - this.last;
    if (ms < 9.5) return; // about 80 pictures a second are enough; more only heats the computer
    this.last = now;
    if (document.hidden) return;
    this.world.adapt(ms);
    this.step(Math.min(ms / 1000, 0.1));
  };

  /** Jumps to another moment. */
  setTime(t: number) { if (Math.abs(t - this.time) > 1) this.cut = true; this.time = Math.max(0, t); }

  /** Works out and draws one frame. */
  step(dt: number) {
    const w = this.world;
    if (!w.ready || w.lost || !this.orbit) return;
    if (this.playing) this.time += dt * this.rate;
    this.real += dt;
    const t = this.time, u = w.frame.u;
    u.uTime.value = this.real % 3600;
    (w.flora.wind.value as THREE.Vector4).z = this.still ? 0.25 : 1;
    if (!(Math.abs(t - this.lit) < 4)) { w.frame.setTime(FIRST_DAY + Math.floor(t / DAY), (t / 3600) % 24); if (Math.abs(t - this.lit) > 1800) w.wake(); this.lit = t; }
    this.wild.prepare(t, 1.5);
    const o = this.orbit;
    if (this.guess && this.chosen && this.world.herd.model(this.chosen.group.animals[this.chosen.animal].look.id)) { this.guess = false; if (this.following) this.follow(true); }
    o.update(dt);
    w.mid.lerp(this.aim, this.cut || this.still ? 1 : 1 - Math.exp(-dt * 7));
    w.look(o.eye, o.yaw, o.pitch, this.following ? o.now.dist : Infinity);
    const H = this.canvas.clientHeight || 1, W = this.canvas.clientWidth || 1;
    this.focal = w.height / (2 * Math.tan((w.cam.fov * DEG) / 2));
    this.populate(dt);
    // sharp shadows where the camera looks
    const f = this.p.subVectors(o.focus, o.eye), d = f.length(), half = Math.min(70, Math.max(9, d * 0.95));
    if (d > 60) f.multiplyScalar(60 / d);
    // branches and grass give way in front of the animal that is followed
    const c = w.flora.clear.value as THREE.Vector4, s = this.following && !this.away ? this.subject() : null;
    if (s) { const x = s.x - o.eye.x, y = s.y - o.eye.y, z = s.z - o.eye.z, n = Math.hypot(x, y, z); c.set(x / n, y / n, z / n, n); w.flora.body.value = s.size; } else c.set(0, 0, -1, 0);
    this.border?.update(w.r.domElement.width, w.height, w.height / H, o.eye.y - w.region.base(o.eye.x, o.eye.z).y);
    // the eye gets used to the shade under a closed canopy
    const under = Math.max(0, 1 - (o.eye.y - w.region.base(o.eye.x, o.eye.z).y) / 22) * (WOODS.has(w.region.kind(o.eye.x, o.eye.z)) ? w.region.cover(o.eye.x, o.eye.z) : 0);
    this.glow += (1 + 0.55 * under - this.glow) * (this.cut ? 1 : Math.min(1, dt * 1.6));
    w.draw(f, half, dt, o.flying ? 7 : 4, this.glow);
    this.label(W, H, dt);
    this.cut = false;
    const a = (((o.yaw / DEG) % 360) + 360) % 360, q = a * 1000 + Math.round(o.pitch * 100);
    if (Math.abs(q - this.turn) > 0.4) { this.turn = q; this.onTurn(a, -o.pitch / DEG); }
    this.tick += dt;
    if (this.tick > 0.25) { this.tick = 0; this.onStatus(this.status()); }
  }

  /** Puts every animal that can be seen into the picture. */
  private populate(dt: number) {
    const w = this.world, R = w.region, e = w.frame.eye, A = this.actors, t = this.time, now = this.tick === 0;
    A.begin(w.cam, this.focal, this.real, dt, this.playing ? this.rate : 0, this.cut);
    const near: Spot[] = [];
    for (const s of this.spots) {
      const g = s.g, c = this.mid;
      this.wild.centre(g, t, c);
      const air = g.sp.air ? (c.doing === 'roosting' ? 20 : (g.sp.air[0] + g.sp.air[1]) / 2) : 0, y = R.base(c.x, c.z).y + air;
      s.d = Math.hypot(c.x - e.x, y - e.y, c.z - e.z);
      this.p.set(c.x - e.x, y - e.y, c.z - e.z);
      s.sx = this.p.x; s.sy = this.p.y; s.on = true; s.px = 0;
      (s as Spot & { rz: number }).rz = this.p.z;
      if (now || this.cut) s.unusual = this.wild.displaced(g, t);
      if (s.shown && s.d < 4200) near.push(s);
    }
    near.sort((a, b) => a.d - b.d);
    for (const s of near) {
      const g = s.g, look = g.animals[0].look, size = this.world.herd.model(look.id)?.h ?? 0.8;
      if (s.d - g.sp.spread * 3 - (g.sp.air ? 300 : 0) > A.sight(size * 2)) continue;
      let top = 0;
      for (let i = 0; i < g.animals.length; i++) {
        const an = g.animals[i], b = this.wild.body(g, i, t, this.body);
        if (this.chosen?.group === g && this.chosen.animal === i) this.away = b.hidden;
        if (b.hidden) continue;
        top = Math.max(top, A.put(g.id * 64 + i, b.sit && an.look.sit ? an.look.sit : an.look.id, an.size, (an.seed % 9973) / 9973, b));
      }
      s.px = top / (this.world.height / Math.max(1, this.canvas.clientHeight));
    }
    A.end();
  }

  /** Projects markers and names, finds what is under the pointer and draws the flat layer. */
  private label(W: number, H: number, dt: number) {
    const w = this.world, cam = w.cam, v = this.p, M = this.m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse), turn = Math.floor(this.real * 60) % 6;
    const place = (o: { sx: number; sy: number; on: boolean }, x: number, y: number, z: number, i: number, seen: boolean) => {
      v.set(x, y, z);
      const q = M.elements, ww = q[3] * x + q[7] * y + q[11] * z + q[15];
      if (ww < 0.1) { o.on = false; return; }
      v.applyMatrix4(M);
      o.sx = (v.x * 0.5 + 0.5) * W; o.sy = (0.5 - v.y * 0.5) * H;
      if (o.sx < -40 || o.sx > W + 40 || o.sy < -20 || o.sy > H + 60) { o.on = false; return; }
      // looking through the hills takes time: a sixth of the markers per frame
      o.on = this.cut || i % 6 === turn ? !this.behind(x, y, z) : seen;
    };
    // close to an animal, markers of far-away ones would only be in the way
    const D = this.orbit.now.dist, close = this.following && D < 300, far = close ? 0 : Math.max(2500, D * 60);
    this.spots.forEach((s, i) => { const o = s as Spot & { rz: number; was?: boolean }, was = o.was ?? false; if (s.d > far && s.g !== this.chosen?.group) { s.on = false; return; } place(s, s.sx, s.sy, o.rz, i, was); o.was = s.on; });
    this.marks.forEach((m, i) => { const o = m as Mark & { was?: boolean }, e = w.frame.eye; m.d = Math.hypot(m.x - e.x, m.y - e.y, m.z - e.z); place(m, m.x - e.x, m.y + (m.kind === 'peak' ? 25 : 12) - e.y, m.z - e.z, i, o.was ?? false); o.was = m.on; });
    const P = this.pointer;
    this.hover = P && !this.orbit.flying ? this.find(P.x, P.y, 2) : null;
    this.over.draw(this.spots, this.marks, { chosen: this.chosen?.group ?? null, hover: this.hover?.group ?? null, names: this.names && !close, pins: this.pins, dt, jump: this.cut });
    this.canvas.style.cursor = this.onGround ? 'crosshair' : this.hover ? 'pointer' : '';
    if (this.hover && P) {
      const h = this.hover, a = this.shown(h), s = this.spots[h.group.id], who = h.group.animals[h.animal].look.who;
      this.over.tag(a?.x ?? s.sx, a ? a.y - a.r : s.sy - 7 - this.over.r * 2, h.group.sp.en, h.group.sp.ta + (a && who ? `, ${who}` : ''), h.group === this.chosen?.group);
    }
  }
  /** Is a hill between the eye and this place? Coordinates relative to the eye. */
  private behind(x: number, y: number, z: number): boolean {
    const R = this.world.region, e = this.world.frame.eye, d = Math.hypot(x, y, z), n = Math.min(26, 6 + Math.floor(d / 700));
    for (let i = 1; i < n; i++) { const k = (i / n) ** 0.8 * 0.985; if (R.base(e.x + x * k, e.z + z * k).y - 2 > e.y + y * k + d * 0.0015) return true; }
    return false;
  }

  /** Where an animal stands on the picture, in CSS pixels. */
  private shown(p: Pick): { x: number; y: number; r: number } | null {
    const key = p.group.id * 64 + p.animal, a = this.actors.drawn.find((q) => q.key === key);
    if (!a) return null;
    const v = new THREE.Vector3(a.x, a.y, a.z).applyMatrix4(this.m), k = (this.focal / this.world.height) * this.canvas.clientHeight;
    return { x: (v.x * 0.5 + 0.5) * this.canvas.clientWidth, y: (0.5 - v.y * 0.5) * this.canvas.clientHeight, r: Math.max(6, (a.r * 0.6 * k) / a.d) };
  }
  private find(x: number, y: number, slack: number): Pick | null {
    let best: Pick | null = null, bd = Infinity;
    const W = this.canvas.clientWidth, H = this.canvas.clientHeight, k = (this.focal / this.world.height) * H, v = this.p;
    for (const a of this.actors.drawn) {
      const r = Math.max(9, (a.r * 0.62 * k) / a.d) + slack;
      if (r < 10 + slack && a.d > 600) continue;
      v.set(a.x, a.y, a.z).applyMatrix4(this.m);
      const d = Math.hypot((v.x * 0.5 + 0.5) * W - x, (0.5 - v.y * 0.5) * H - y);
      if (d < r && a.d < bd) { bd = a.d; best = { group: this.wild.groups[Math.floor(a.key / 64)], animal: a.key % 64 }; }
    }
    const s = this.pins ? this.over.hit(x, y, slack) : null;
    return best ?? (s ? { group: s.g, animal: 0 } : null);
  }
  private tap(x: number, y: number, touch: boolean) {
    if (this.onGround) { const p = this.orbit.cast(x / this.canvas.clientWidth, y / this.canvas.clientHeight); if (p) this.onGround(p.x, p.z); return; }
    const p = this.find(x, y, touch ? 12 : 3);
    if (p) this.onPick(p);
  }

  // ---------------------------------------------------------------- what React asks for

  /** Shows only these species; null for all. */
  filter(ids: Set<string> | null) { for (const s of this.spots) s.shown = !ids || ids.has(s.g.sp.id); }

  /** The chosen animal's place, size and height of the middle of its body. */
  private subject = (): Subject | null => {
    const c = this.chosen;
    if (!c) return null;
    const g = c.group, an = g.animals[c.animal], b = this.wild.body(g, c.animal, this.time, newBody()), m = this.world.herd.model(an.look.id), h = (m?.h ?? 0.8) * an.size;
    const y = this.world.region.height(b.x, b.z) + b.air, live = this.actors.drawn.find((a) => a.key === g.id * 64 + c.animal), e = this.world.frame.eye;
    // the drawn body may stand a little beside the planned place, where a tree is in the way
    return live ? { x: live.x + e.x, y: live.y + e.y, z: live.z + e.z, size: h } : { x: b.x, y: y + h * 0.55, z: b.z, size: h };
  };
  /** Chooses an animal and flies to it, or lets go of the last one. */
  choose(p: Pick | null, fly = true) {
    this.chosen = p;
    if (!p) { this.follow(false); return; }
    if (fly) this.follow(true);
  }
  follow(on: boolean) {
    const was = this.following;
    this.following = on && !!this.chosen;
    this.orbit.subject = this.following ? this.subject : null;
    if (this.following) {
      const c = this.chosen!, m = this.world.herd.model(c.group.animals[c.animal].look.id), size = c.group.animals[c.animal].size, fly = !!c.group.sp.air, away = this.wild.body(c.group, c.animal, this.time, newBody()).hidden;
      this.guess = !m;
      const reach = Math.max(m?.reach ?? 1.6, 0.35) * size, group = c.group.animals.length > 1 && !fly ? Math.min(2.5, c.group.sp.spread * 0.25) : 0;
      // out of sight in a tree or den: look at the place from a little further away
      // the animal takes up about two thirds of the space that no panel covers
      const see = 2 * Math.tan((this.world.cam.fov * DEG) / 2), wide = (this.room.x * this.world.cam.aspect * see * 2) / 3, tall = this.room.y * see * 0.55, fit = Math.max((reach * 1.9) / wide, ((m?.h ?? 0.8) * size) / tall);
      const dist = away ? 42 : fly ? Math.max(reach * 5 + 3, fit * 1.3) : Math.max(1.2, fit + group), pitch = away ? 0.3 : fly ? -0.06 : 0.14;
      this.orbit.fly({ dist, pitch, yaw: fly || away ? this.sunny() : this.clear(dist, pitch) });
    } else if (was) { const w = this.orbit.want; this.orbit.want = { ...w }; }
    if (was !== this.following) this.onFollow(this.following);
  }
  /** The direction from which the chosen animal is seen best: no trunks or hills in between, side on, the sun behind. */
  private clear(dist: number, pitch: number): number {
    const s = this.subject(), R = this.world.region, sun = this.sunny();
    if (!s) return sun;
    const T = trunksNear(R, s.x, s.z, dist + 4, true), b = this.wild.body(this.chosen!.group, this.chosen!.animal, this.time, newBody());
    let best = sun, least = Infinity;
    for (let i = 0; i < 32; i++) {
      const yaw = sun + (i / 32) * Math.PI * 2, fx = Math.sin(yaw), fz = -Math.cos(yaw), ex = s.x - fx * dist, ez = s.z - fz * dist;
      let cost = 1.1 * (1 - Math.cos(yaw - sun)) + 0.9 * Math.abs(Math.sin(yaw - b.yaw) + 0.35);
      for (let k = 0; k < T.length; k += 3) {
        // how far the trunk stands from the line of sight, and how close to the lens
        const dx = T[k] - ex, dz = T[k + 1] - ez, along = dx * fx + dz * fz, off = Math.abs(dx * fz - dz * fx) - T[k + 2];
        if (along > -1.5 && along < dist - 0.4) { const free = 0.4 + s.size * 0.8 * Math.max(0, along / dist); if (off < free) cost += 1.6 + (free - off); }
        if (Math.hypot(dx, dz) < T[k + 2] + 1.3) cost += 3;
      }
      const y = s.y + Math.sin(pitch) * dist;
      for (let q = 0.15; q < 1.01; q += 0.17) cost += Math.max(0, R.height(s.x - fx * dist * q, s.z - fz * dist * q) + 0.5 - (s.y + (y - s.y) * q)) * 2.5;
      if (cost < least) { least = cost; best = yaw; }
    }
    return best;
  }
  /** A direction of view with the sun behind and to one side. */
  private sunny() { const s = this.world.frame.u.uSun.value as THREE.Vector3; return Math.atan2(-s.x, s.z) + 0.75; }

  /** The part of the picture that no panel covers, as shares of its width and height; the camera looks at its middle. */
  open(x0: number, y0: number, x1: number, y1: number) { this.aim.set((x0 + x1) / 2, (y0 + y1) / 2); this.room.set(x1 - x0, y1 - y0); if (!this.orbit) this.world.mid.copy(this.aim); }
  home() { this.follow(false); this.orbit.fly({ ...HOME }); }
  /** North up, straight down. */
  north() { this.orbit.fly({ yaw: 0 }, 0.7); }
  tilt() { const p = this.orbit.now.pitch; this.orbit.fly({ pitch: p > 1.1 ? 0.45 : 1.5 }, 0.9); }
  zoom(f: number) { this.orbit.zoom(f, this.world.mid.x, this.world.mid.y); }
  goTo(lat: number, lon: number, dist: number, yaw?: number, pitch = 0.4) { this.follow(false); const p = fromLatLon(lat, lon); this.orbit.fly({ x: p.x, z: p.z, dist, pitch, ...(yaw === undefined ? {} : { yaw }) }); }
  get places(): readonly Mark[] { return this.marks; }
  /** Flies to a town, peak, lake or park. */
  visit(m: Mark) { this.follow(false); this.orbit.fly({ x: m.x, z: m.z, dist: REACH[m.kind], pitch: 0.5 }); }

  /** The animal of this species to look at first: awake and in sight, showing the species well, and close to where the camera is. */
  best(id: string): Pick | null {
    const o = this.orbit.now, b = this.body;
    let best: Pick | null = null, least = Infinity;
    for (const group of this.wild.groups) {
      if (group.sp.id !== id) continue;
      const star = group.animals.findIndex((a) => STARS.has(a.look.id)), animal = Math.max(0, star);
      this.wild.body(group, animal, this.time, b);
      const cost = Math.hypot(b.x - o.x, b.z - o.z) + (b.hidden ? 60000 : 0) + (b.doing === 'resting' || b.doing === 'roosting' ? 15000 : 0) + (star < 0 && STARS.has(group.sp.looks[0].id) ? 8000 : 0);
      if (cost < least) { least = cost; best = { group, animal }; }
    }
    return best;
  }
  /** Another group of the same species, and which one it is. */
  next(p: Pick, step = 1): Pick {
    const all = this.wild.groups.filter((g) => g.sp === p.group.sp), group = all[(all.indexOf(p.group) + step + all.length) % all.length];
    return { group, animal: Math.max(0, group.animals.findIndex((a) => STARS.has(a.look.id))) };
  }
  /** The next moment at which this animal is up and can be seen, within a day. */
  awake(p: Pick): number | null {
    for (let t = this.time + 60; t < this.time + DAY; t += 60) { // a hornbill's flight takes only minutes
      const b = this.wild.body(p.group, p.animal, t, this.body);
      if (!b.hidden && b.doing !== 'resting' && b.doing !== 'roosting') return t;
    }
    return null;
  }
  /** The nearest town or village to an animal. */
  nearest(p: Pick) { const b = this.wild.body(p.group, p.animal, this.time, this.body); return this.near(b.x, b.z); }
  /** Distance and direction from the nearest town or village. */
  near(x: number, z: number): { name: string; km: number; way: string } | null {
    let best: Mark | null = null, d = Infinity;
    for (const m of this.marks) if (m.kind === 'town' || m.kind === 'village') { const q = Math.hypot(m.x - x, m.z - z); if (q < d) { d = q; best = m; } }
    return best && { name: best.name, km: d / 1000, way: WAYS[Math.round(((Math.atan2(x - best.x, best.z - z) / Math.PI) * 4 + 8) % 8) % 8] };
  }

  ignite(x: number, z: number): Blaze { return this.wild.ignite(x, z, this.time); }

  status(): Status {
    const w = this.world, e = w.frame.eye, ll = toLatLon(e.x, e.z), c = this.chosen, R = w.region;
    let chosen: Status['chosen'] = null;
    if (c) {
      const b = this.wild.body(c.group, c.animal, this.time, newBody()), p = toLatLon(b.x, b.z);
      this.wild.centre(c.group, this.time, this.mid);
      chosen = { doing: b.doing, hidden: b.hidden, speed: b.speed, alt: R.base(b.x, b.z).y + b.air, lat: p.lat, lon: p.lon, unusual: this.wild.displaced(c.group, this.time), kind: R.kind(b.x, b.z) };
    }
    return { time: this.time, hour: (this.time / 3600) % 24, day: FIRST_DAY + Math.floor(this.time / DAY), ...ll, alt: e.y, above: e.y - R.base(e.x, e.z).y, drawn: this.actors.drawn.length, unusual: this.spots.reduce((n, s) => n + (s.unusual ? 1 : 0), 0), fps: w.fps, sharp: w.sharp, calls: w.r.info.render.calls, chosen };
  }

  dispose() {
    this.gone = true;
    cancelAnimationFrame(this.raf);
    this.watch.disconnect();
    for (const f of this.off) f();
    this.orbit?.dispose();
    this.border?.dispose();
    this.world.dispose();
  }
}
