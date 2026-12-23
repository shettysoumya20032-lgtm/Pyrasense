// Wildlife simulation for the whole Nilgiris district.
//
// Every group of animals has a home and a plan for the day: walk to good feeding ground, feed, rest, go to water. Plans
// follow the species' habits (species.ts) and the real map (region.ts): ground cover, height, slope, rivers and lakes.
// Everything is computed from the seed and the clock, so the same moment always shows the same animals in the same places
// and the clock can be moved freely. A test fire can be added: groups that notice it leave.
// This is a simulation, not tracking data: no position stands for a real animal.
import { roll } from './planting';
import { DEPTH, fromLatLon, inside, KCELL, Kind, KX, KZ, WIDTH, type Region } from './region';
import { SPECIES, type Active, type Look, type Species } from './species';

export const DAY = 86400;

export type Doing = 'walking' | 'feeding' | 'resting' | 'watching' | 'drinking' | 'basking' | 'hunting' | 'flying' | 'soaring' | 'roosting' | 'fleeing';

export interface Animal { look: Look; size: number; seed: number; /** seconds behind the first animal */ lag: number }
export interface Group {
  id: number;
  sp: Species;
  seed: number;
  lone: boolean;
  /** middle of its home range */
  x: number; z: number;
  water: [number, number] | null;
  /** second of the day at which its plan starts: a time when it sleeps */
  shift: number;
  animals: Animal[];
}

/** One walk and the stay that follows it. */
interface Leg {
  t0: number; t1: number; until: number;
  /** planned length of the stay: it orders the small movements, also when a fire ends the stay early */
  stay: number;
  x0: number; z0: number; x1: number; z1: number;
  len: number; speed: number;
  /** sideways swing of the path, metres */
  w1: number; w2: number;
  /** which places in the group the animals hold at the start and at the end */
  k0: number; k1: number;
  doing: Doing;
  /** places in the group when a walk was cut short */
  from?: Float32Array;
  flee?: boolean;
}

/** Where one animal is and what it does, in region metres and radians. */
export interface Body {
  x: number; z: number;
  /** height above the ground, 0 when it stands */
  air: number;
  yaw: number; speed: number;
  graze: number; rest: number; alert: number; bank: number;
  sit: boolean; hidden: boolean;
  doing: Doing;
}
export const newBody = (): Body => ({ x: 0, z: 0, air: 0, yaw: 0, speed: 0, graze: 0, rest: 0, alert: 0, bank: 0, sit: false, hidden: false, doing: 'resting' });

/** A test fire placed by the user. It only serves to show how animals move away; its size is a plain circle. */
export interface Blaze { x: number; z: number; t0: number; t1: number }
/** radius of the burning ground, metres */
export const front = (b: Blaze, t: number) => (t < b.t0 ? 0 : Math.min(900, 45 + 0.07 * (Math.min(t, b.t1) - b.t0)));
/** how far away animals notice it */
export const fright = (b: Blaze, t: number) => (t < b.t0 || t > b.t1 ? 0 : front(b, t) + 750);
/** The same at a later moment, as far as anyone can know now: a fire that burns now is taken to go on burning. */
const expected = (b: Blaze, now: number, later: number) => (now < b.t0 || now > b.t1 ? 0 : Math.min(900, 45 + 0.07 * (later - b.t0)) + 750);

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const smooth = (a: number, b: number, v: number) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const TAU = Math.PI * 2;

/** How active a species is at this hour, 0 to 1. */
export function busy(a: Active, hour: number): number {
  const day = smooth(5.4, 7, hour) * (1 - smooth(17.6, 19, hour)), noon = smooth(10.5, 12.5, hour) * (1 - smooth(14.5, 16, hour));
  if (a === 'day') return day * (1 - 0.5 * noon);
  if (a === 'night') return Math.max(1 - smooth(5, 6.6, hour), smooth(17.8, 19.2, hour)) * 0.95 + 0.03;
  const dawn = smooth(4, 5.5, hour) * (1 - smooth(8.5, 10.5, hour)), dusk = smooth(15.5, 17, hour) * (1 - smooth(20.5, 22.5, hour));
  if (a === 'dusk') return Math.max(dawn, dusk, 0.28);
  return 0.72 - 0.3 * noon - 0.35 * smooth(1, 2, hour) * (1 - smooth(4, 5, hour));
}

/** Distance covered after s seconds when starting and stopping gently, and the speed at that moment. */
const EASE = 2.2;
let going = 0;
function covered(s: number, len: number, v: number): number {
  const e = Math.min(EASE, len / v), total = len / v + e;
  if (s <= 0) { going = 0; return 0; }
  if (s >= total) { going = 0; return len; }
  if (s < e) { going = (v * s) / e; return (v * s * s) / (2 * e); }
  if (s > total - e) { const r = total - s; going = (v * r) / e; return len - (v * r * r) / (2 * e); }
  going = v;
  return v * (s - e / 2);
}
const duration = (len: number, v: number) => (len < 0.05 ? 0 : len / v + Math.min(EASE, len / v));

export class Wildlife {
  readonly groups: Group[] = [];
  readonly blazes: Blaze[] = [];
  readonly region: Region;
  readonly seed: number;
  private plans = new Map<number, { c: number; legs: Leg[]; at: number }[]>();
  private p: [number, number] = [0, 0];

  constructor(region: Region, seed = 2026) {
    this.region = region; this.seed = seed;
    const banks = this.shores();
    SPECIES.forEach((sp, si) => this.settle(sp, si, banks));
  }

  get count() { return this.groups.reduce((n, g) => n + g.animals.length, 0); }

  // ---------------------------------------------------------------- homes

  private box(): [number, number, number, number] {
    let a = 1e9, b = -1e9, c = 1e9, d = -1e9;
    for (const r of this.region.map.district) for (let i = 0; i < r.length; i += 2) { a = Math.min(a, r[i]); b = Math.max(b, r[i]); c = Math.min(c, r[i + 1]); d = Math.max(d, r[i + 1]); }
    return [a, b, c, d];
  }
  /** Dry places right beside rivers and lakes of the district. */
  private shores(): number[] {
    const R = this.region, out: number[] = [], [a, b, c, d] = this.box();
    for (let j = Math.max(1, Math.floor((c + DEPTH / 2) / KCELL)); j < Math.min(KZ - 1, (d + DEPTH / 2) / KCELL); j++) for (let i = Math.max(1, Math.floor((a + WIDTH / 2) / KCELL)); i < Math.min(KX - 1, (b + WIDTH / 2) / KCELL); i++) {
      const s = (R.shore[j * KX + i] - 128) / 2;
      if (s > -15 && s < -2 && R.kinds[j * KX + i] !== Kind.Town) out.push((i + 0.5) * KCELL - WIDTH / 2, (j + 0.5) * KCELL - DEPTH / 2);
    }
    return out;
  }
  /** Is this a place where the species could stand? Returns how much it likes it, 0 for never. */
  private liking(sp: Species, x: number, z: number): number {
    const R = this.region;
    if (Math.abs(x) > WIDTH / 2 - 600 || Math.abs(z) > DEPTH / 2 - 600) return 0;
    const l = sp.likes[R.kind(x, z)] ?? 0;
    if (l <= 0) return 0;
    if (!sp.air && R.shoreAt(x, z) > (sp.bank ? -1.5 : -5)) return 0;
    const g = R.base(x, z), slope = Math.hypot(g.dx, g.dz);
    if (g.y < sp.alt[0] || g.y > sp.alt[1]) return 0;
    if (!sp.air && slope > (sp.id === 'tahr' ? 1.0 : 0.72)) return 0;
    return l * (sp.air ? 1 : 1.15 - slope * 0.5);
  }

  private settle(sp: Species, si: number, banks: number[]) {
    const R = this.region, [a, b, c, d] = this.box(), own: Group[] = [], n = sp.herds + (sp.lone ?? 0), circles = (sp.only ?? []).map(([la, lo, km]) => ({ ...fromLatLon(la, lo), r: km * 1000 }));
    for (let k = 0; k < n; k++) {
      const seed = Math.floor(roll(this.seed + si * 977, k, 7) * 2 ** 31), lone = k >= sp.herds;
      let best: [number, number] | null = null, far = -1, found = 0;
      // of a few good places the one furthest from its own kind wins, so that groups spread over the district
      for (let q = 0; q < 6000 && found < 7; q++) {
        const u = roll(seed, q, 1), v = roll(seed, q, 2);
        let x: number, z: number;
        if (sp.bank) { const i = Math.floor(u * (banks.length / 2)) * 2; x = banks[i]; z = banks[i + 1]; } else if (circles.length) {
          const o = circles[Math.floor(roll(seed, q, 3) * circles.length)], w = Math.sqrt(u) * o.r; x = o.x + Math.cos(v * TAU) * w; z = o.z + Math.sin(v * TAU) * w;
        } else { x = a + u * (b - a); z = c + v * (d - c); }
        if (sp.bank && circles.length && !circles.some((o) => Math.hypot(x - o.x, z - o.z) < o.r)) continue;
        const l = this.liking(sp, x, z);
        if (l <= 0 || l < roll(seed, q, 4) || !R.map.district.some((r) => inside(r, x, z))) continue;
        found++;
        const near = own.reduce((m, g) => Math.min(m, Math.hypot(g.x - x, g.z - z)), 1e9);
        if (near > far) { far = near; best = [x, z]; }
      }
      if (!best) continue;
      const g: Group = { id: this.groups.length, sp, seed, lone, x: best[0], z: best[1], water: null, shift: ((sp.active === 'night' ? 13 : 1) + roll(seed, 1, 5) * 1.6 - 0.8) * 3600, animals: [] };
      const count = lone ? 1 : Math.round(sp.size[0] + (sp.size[1] - sp.size[0]) * roll(seed, 2, 5) ** 1.3);
      for (let i = 0; i < count; i++) {
        const s = Math.floor(roll(seed, i, 11) * 2 ** 30), u = roll(s, 1, 12);
        // the first one leads: an adult, for single animals the big male
        let look = lone ? sp.looks[sp.looks.length - 1] : sp.looks[0];
        if (i > 0 || (count === 1 && !lone)) { let sum = 0; for (const l of sp.looks) { sum += l.share; look = l; if (u <= sum) break; } }
        const top = lone || i === 0, v = roll(s, 2, 12);
        g.animals.push({ look, seed: s, size: look.size[0] + (look.size[1] - look.size[0]) * (top ? 0.7 + 0.3 * v : v), lag: i === 0 ? 0 : (i * 0.8 + roll(s, 3, 12) * 1.6) * Math.max(1.2, sp.spread * 0.32) / Math.max(sp.walk, 0.4) * (sp.air ? 0.3 : 1) });
      }
      if (sp.way === 'graze' && !sp.bank) g.water = this.bankNear(g.x, g.z, Math.min(2200, sp.range), sp);
      own.push(g); this.groups.push(g);
    }
  }
  private bankNear(x: number, z: number, r: number, sp: Species): [number, number] | null {
    let best: [number, number] | null = null, bd = r;
    for (let v = -r; v <= r; v += 70) for (let u = -r; u <= r; u += 70) {
      const e = Math.hypot(u, v);
      if (e > bd || this.region.shoreAt(x + u, z + v) < -55) continue;
      const p = this.toBank(x + u, z + v, -7);
      if (p && this.liking(sp, p[0], p[1]) > 0) { best = p; bd = e; }
    }
    return best;
  }
  /** Moves a point to the given distance from the water's edge. */
  private toBank(x: number, z: number, want: number): [number, number] | null {
    const R = this.region;
    for (let i = 0; i < 7; i++) {
      const s = R.shoreAt(x, z), e = want - s;
      if (Math.abs(e) < 1.2) return [x, z];
      const gx = (R.shoreAt(x + 8, z) - R.shoreAt(x - 8, z)) / 16, gz = (R.shoreAt(x, z + 8) - R.shoreAt(x, z - 8)) / 16, g = gx * gx + gz * gz;
      if (g < 0.02) return null;
      x += (gx / Math.sqrt(g)) * clamp(e, -30, 30); z += (gz / Math.sqrt(g)) * clamp(e, -30, 30);
    }
    return null;
  }

  // ---------------------------------------------------------------- plans

  /** Where the group means to sleep at the start of day c, with the fires known at time now. */
  private camp(g: Group, c: number, now = -Infinity): [number, number] {
    let x = g.x, z = g.z;
    for (let q = 0; q < 12; q++) {
      const r = g.sp.range * 0.45 * Math.sqrt(roll(g.seed, c * 31 + q, 21)), a = roll(g.seed, c * 31 + q, 22) * TAU;
      let p: [number, number] | null = [g.x + Math.cos(a) * r, g.z + Math.sin(a) * r];
      if (g.sp.bank) p = this.toBank(p[0], p[1], -3.5);
      if (p && this.liking(g.sp, p[0], p[1]) > 0) { [x, z] = p; break; }
    }
    // nobody sleeps beside a fire
    const t = c * DAY + g.shift;
    for (const b of this.blazes) {
      const f = expected(b, now, t), d = Math.hypot(x - b.x, z - b.z);
      if (d >= f) continue;
      const q = this.away(g, x, z, b, f + 300, c);
      if (q) [x, z] = q;
    }
    return [x, z];
  }
  /** A place well away from a fire, straight away from it if the ground allows. */
  private away(g: Group, x: number, z: number, b: Blaze, dist: number, salt: number): [number, number] | null {
    const a0 = Math.atan2(z - b.z, x - b.x);
    for (let pass = 0; pass < 2; pass++) for (let q = 0; q < 24; q++) {
      const a = a0 + (q % 2 ? 1 : -1) * Math.ceil(q / 2) * 0.13 + (roll(g.seed, salt + q, 31) - 0.5) * 0.12, r = dist * (1 + 0.35 * roll(g.seed, salt + q, 32)), px = b.x + Math.cos(a) * r, pz = b.z + Math.sin(a) * r;
      // in need any dry ground will do
      const ok = pass ? Math.abs(px) < WIDTH / 2 - 600 && Math.abs(pz) < DEPTH / 2 - 600 && this.region.shoreAt(px, pz) < -5 : this.liking(g.sp, px, pz) > 0;
      if (ok && (g.sp.air || this.clear(x, z, px, pz, 0, 0))) return [px, pz];
    }
    return null;
  }

  private path(l: { x0: number; z0: number; x1: number; z1: number; len: number; w1: number; w2: number }, s: number): [number, number] {
    const k = l.len > 0 ? s / l.len : 1, w = l.w1 * Math.sin(Math.PI * k) + l.w2 * Math.sin(TAU * k), dx = l.x1 - l.x0, dz = l.z1 - l.z0, n = Math.hypot(dx, dz) || 1;
    this.p[0] = l.x0 + dx * k - (dz / n) * w; this.p[1] = l.z0 + dz * k + (dx / n) * w;
    return this.p;
  }
  /** Can animals walk this way: no water and no cliffs? */
  private clear(x0: number, z0: number, x1: number, z1: number, w1: number, w2: number): boolean {
    const len = Math.hypot(x1 - x0, z1 - z0), n = Math.ceil(len / 28), l = { x0, z0, x1, z1, len, w1, w2 };
    for (let i = 1; i < n; i++) {
      const [x, z] = this.path(l, (len * i) / n);
      if (this.region.shoreAt(x, z) > -2.5) return false;
      const g = this.region.base(x, z);
      if (g.dx * g.dx + g.dz * g.dz > 1.1) return false;
    }
    return true;
  }

  private pick(g: Group, x: number, z: number, t: number, j: number): { x: number; z: number; w1: number; w2: number; water: boolean } | null {
    const sp = g.sp, hour = (t / 3600) % 24, trip = Math.min(sp.range * 0.9, sp.walk * 2700), s = g.seed ^ (Math.floor(t / DAY) * 7919);
    const list: [number, number, number, boolean][] = [];
    if (g.water && ((hour > 9 && hour < 11.5) || (hour > 16 && hour < 19.5)) && roll(s, j, 41) < 0.4 && Math.hypot(g.water[0] - x, g.water[1] - z) < trip * 1.6) list.push([9, g.water[0], g.water[1], true]);
    for (let q = 0; q < (sp.bank ? 26 : 9); q++) {
      const r = sp.range * Math.sqrt(roll(s, j * 40 + q, 42)), a = roll(s, j * 40 + q, 43) * TAU;
      let px = g.x + Math.cos(a) * r, pz = g.z + Math.sin(a) * r;
      const d = Math.hypot(px - x, pz - z);
      if (d > trip) { px = x + ((px - x) * trip) / d; pz = z + ((pz - z) * trip) / d; }
      if (sp.bank) { const b = this.toBank(px, pz, -3 - 2 * roll(s, j * 40 + q, 44)); if (!b) continue; [px, pz] = b; }
      const l = this.liking(sp, px, pz);
      if (l > 0) list.push([l + 0.35 * roll(s, j * 40 + q, 45) - 0.2 * (Math.hypot(px - x, pz - z) / trip), px, pz, false]);
    }
    list.sort((p, q) => q[0] - p[0]);
    for (const [, px, pz, water] of list) {
      if (this.blazes.some((b) => t >= b.t0 && t <= b.t1 && Math.hypot(px - b.x, pz - b.z) < expected(b, t, t + 5400) + 150)) continue;
      const len = Math.hypot(px - x, pz - z), m = sp.bank ? 0 : Math.min(55, len * 0.09), w1 = (roll(s, j, 46) - 0.5) * 2 * m, w2 = (roll(s, j, 47) - 0.5) * m;
      if (sp.air || this.clear(x, z, px, pz, w1, w2)) return { x: px, z: pz, w1, w2, water };
      if (this.clear(x, z, px, pz, 0, 0)) return { x: px, z: pz, w1: 0, w2: 0, water };
    }
    return null;
  }

  private plan(g: Group, c: number): Leg[] {
    const sp = g.sp, start = c * DAY + g.shift, end = start + DAY, out: Leg[] = [], K = c * 997;
    // after a fire a day begins where the last one ended; what happened before the fire stays as it was
    const fires = this.near(g), first = Math.min(...fires.map((b) => b.t0));
    let [x, z] = c > Math.floor((first - g.shift) / DAY) ? this.ending(g, c - 1) : this.camp(g, c), next = this.camp(g, c + 1), known = 0, t = start, held: Float32Array | undefined;
    const leg = (px: number, pz: number, w1: number, w2: number, speed: number, stay: number, doing: Doing, last = false): Leg => {
      const len = Math.hypot(px - x, pz - z), t1 = t + duration(len, speed);
      const l: Leg = { t0: t, t1, until: last ? end : t1 + stay, stay: last ? end - t1 : stay, x0: x, z0: z, x1: px, z1: pz, len, speed, w1, w2, k0: K + out.length, k1: last ? (c + 1) * 997 : K + out.length + 1, doing, from: held };
      held = undefined;
      return l;
    };
    for (let j = 0; j < 400 && t < end - 1; j++) {
      const n = fires.reduce((k, b) => k + (b.t0 <= t ? 1 : 0) + (b.t1 < t ? 1 : 0), 0);
      if (n !== known) { known = n; next = this.camp(g, c + 1, t); }
      const hour = (t / 3600) % 24, a = busy(sp.active, hour), u = roll(g.seed, K + j, 51), need = Math.hypot(next[0] - x, next[1] - z) / sp.walk + 60, left = end - t;
      const idle: Doing = sp.air ? 'roosting' : sp.way === 'bask' && a > 0.2 ? 'basking' : 'resting';
      let l: Leg;
      if (left < need + 2400) l = leg(next[0], next[1], 0, 0, Math.max(sp.walk, (Math.hypot(next[0] - x, next[1] - z) / Math.max(60, left - 20))), 0, idle, true);
      else {
        const room = left - need - 900, go = roll(g.seed, K + j, 52) < a * (sp.way === 'bask' ? 0.3 : 0.94), p = go ? this.pick(g, x, z, t, j) : null;
        if (p) {
          const long = sp.way === 'prowl' ? 200 + 700 * u : sp.way === 'fly' ? 240 + 700 * u : sp.way === 'soar' ? 5 : sp.way === 'bask' ? 1500 + 3000 * u : 700 + 2000 * u;
          const doing: Doing = p.water ? 'drinking' : sp.way === 'prowl' ? 'hunting' : sp.way === 'bask' ? 'basking' : sp.way === 'fly' ? 'feeding' : sp.way === 'soar' ? 'soaring' : 'feeding';
          const speed = sp.way === 'soar' ? 3.2 : sp.walk;
          l = leg(p.x, p.z, p.w1, p.w2, speed, Math.max(30, Math.min(p.water ? 500 + 500 * u : long, room - Math.hypot(p.x - x, p.z - z) / speed)), doing);
          // too far to be back in time: stay instead
          if (l.until > end - need) { held = l.from; l = leg(x, z, 0, 0, sp.walk, Math.max(60, room), idle); }
        } else l = leg(x, z, 0, 0, sp.walk, Math.min(room, 1200 + 3600 * u), idle);
      }
      const cut = this.noticed(g, l);
      if (cut) {
        const { b, t: at } = cut;
        this.along(l, at);
        const [px, pz] = this.p, hold = new Float32Array(g.animals.length * 2);
        for (let i = 0; i < g.animals.length; i++) { this.offset(g, l, i, at); hold[i * 2] = this.p[0]; hold[i * 2 + 1] = this.p[1]; }
        if (at > l.t0 + 0.01) { l.until = at; l.t1 = Math.min(l.t1, at); if (at < l.t0 + duration(l.len, l.speed)) l.t1 = l.t0 + duration(l.len, l.speed); out.push(l); }
        x = px; z = pz; t = Math.max(at, l.t0); held = hold;
        const q = this.away(g, x, z, b, expected(b, t, t + 1800) + 350, K + j) ?? [x, z];
        const quick = sp.air ? sp.run : Math.min(sp.run * 0.45, 4.2), f = leg(q[0], q[1], 0, 0, quick, 900 + 1200 * u, sp.air ? 'roosting' : 'watching');
        f.flee = true;
        if (f.until > end) { f.until = Math.max(end, f.t1 + 1); f.stay = f.until - f.t1; }
        out.push(f); x = q[0]; z = q[1]; t = f.until;
        continue;
      }
      out.push(l); x = l.x1; z = l.z1; t = l.until;
    }
    return out;
  }
  /** Fires close enough to matter to a group. */
  private near(g: Group) { return this.blazes.filter((b) => Math.hypot(g.x - b.x, g.z - b.z) < g.sp.range * 1.6 + 6500); }
  /** Where day c ends. */
  private ending(g: Group, c: number): [number, number] { const L = this.day(g, c).legs, l = L[L.length - 1]; return [l.x1, l.z1]; }
  /** First moment of a leg at which the group notices a fire. */
  private noticed(g: Group, l: Leg): { b: Blaze; t: number } | null {
    for (const b of this.near(g)) {
      if (l.until < b.t0 || l.t0 > b.t1) continue;
      const from = Math.max(l.t0, b.t0) + roll(g.seed, 3, 61) * 90, to = Math.min(l.until, b.t1);
      for (let t = from; t <= to; t += 30) {
        this.along(l, t);
        if (Math.hypot(this.p[0] - b.x, this.p[1] - b.z) < fright(b, t)) return { b, t };
      }
    }
    return null;
  }

  private day(g: Group, c: number) {
    let e = this.plans.get(g.id)?.find((p) => p.c === c);
    if (!e) {
      e = { c, legs: this.plan(g, c), at: 0 };
      const list = this.plans.get(g.id) ?? [];
      list.push(e);
      if (list.length > 3) list.shift();
      this.plans.set(g.id, list);
    }
    return e;
  }
  private legAt(g: Group, t: number): Leg {
    const e = this.day(g, Math.floor((t - g.shift) / DAY)), L = e.legs;
    if (e.at >= L.length || L[e.at].t0 > t) e.at = 0;
    while (e.at < L.length - 1 && L[e.at].until <= t) e.at++;
    return L[e.at];
  }
  /** Works out plans that will be needed soon, for at most ms milliseconds. Returns false while some are missing. */
  prepare(t: number, ms: number): boolean {
    const t0 = performance.now();
    for (const g of this.groups) for (const at of [t, t + 2400]) {
      const c = Math.floor((at - g.shift) / DAY);
      if (this.plans.get(g.id)?.some((p) => p.c === c)) continue;
      this.legAt(g, at);
      if (performance.now() - t0 > ms) return false;
    }
    return true;
  }

  // ---------------------------------------------------------------- fire

  /** Starts a test fire. Groups that notice it change their plans from this moment on; nothing before it changes. */
  ignite(x: number, z: number, t: number): Blaze {
    const b: Blaze = { x, z, t0: t, t1: Infinity };
    this.blazes.push(b); this.forget(b);
    return b;
  }
  /** Puts a fire out at time t. */
  quench(b: Blaze, t: number) { b.t1 = Math.max(b.t0, t); this.forget(b); }
  /** Removes all fires, also from the past. */
  clearFires() { for (const b of this.blazes.splice(0)) this.forget(b); }
  private forget(b: Blaze) { for (const g of this.groups) if (Math.hypot(g.x - b.x, g.z - b.z) < g.sp.range * 1.6 + 6500) this.plans.delete(g.id); }

  // ---------------------------------------------------------------- where everybody is

  /** Place of the group on a leg at time t, left in this.p. */
  private along(l: Leg, t: number) {
    if (t >= l.t1 || l.len < 0.05) { this.p[0] = l.x1; this.p[1] = l.z1; going = 0; return; }
    this.path(l, covered(t - l.t0, l.len, l.speed));
  }
  /** An animal's own place in the group, relative to its middle. */
  private seat(g: Group, i: number, key: number, x: number, z: number) {
    const sp = g.sp, s = g.animals[i].seed;
    if (g.animals.length === 1) { this.p[0] = (roll(s, key, 71) - 0.5) * 5; this.p[1] = (roll(s, key, 72) - 0.5) * 5; } else {
      const a = i * 2.39996 + (g.seed % 628) / 100 + (roll(s, key, 71) - 0.5) * 0.7, r = sp.spread * (0.62 * Math.sqrt(i + 0.35) + (roll(s, key, 72) - 0.5) * 0.55);
      this.p[0] = Math.cos(a) * r; this.p[1] = Math.sin(a) * r;
    }
    if (sp.air) return;
    // nobody stands in the lake or on a cliff
    for (let k = 0; k < 4; k++) {
      const px = x + this.p[0], pz = z + this.p[1], b = this.region.base(px, pz);
      if (this.region.shoreAt(px, pz) < (sp.bank ? -0.6 : -1.5) && b.dx * b.dx + b.dz * b.dz < 1.3) return;
      if (k === 3) { this.p[0] = this.p[1] = 0; } else { this.p[0] *= 0.55; this.p[1] *= 0.55; }
    }
  }
  private step = { k: 0, moving: 0, yaw: 0, still: 0, left: 0 };
  /** Offset of animal i on a leg, left in this.p; how it moves is left in this.step. */
  private offset(g: Group, l: Leg, i: number, t: number) {
    const S = this.step;
    S.moving = 0; S.still = 0; S.left = 1e9; S.k = 0; S.yaw = NaN;
    if (t < l.t1) {
      const k = clamp(covered(t - l.t0, l.len, l.speed) / Math.max(l.len, 0.1), 0, 1), keep = going;
      let ax: number, az: number;
      if (l.from) { ax = l.from[i * 2]; az = l.from[i * 2 + 1]; } else { this.seat(g, i, l.k0, l.x0, l.z0); ax = this.p[0]; az = this.p[1]; }
      this.seat(g, i, l.k0, l.x1, l.z1);
      // they close up on the way and spread out again on arrival
      const near = Math.min(k, 1 - k) * l.len, tight = 1 - 0.62 * smooth(0, 60, near);
      this.p[0] = (ax + (this.p[0] - ax) * k) * tight; this.p[1] = (az + (this.p[1] - az) * k) * tight;
      going = keep;
      return;
    }
    // during a stay every animal shifts a few metres now and then; one that rests moves to its place once
    const stay = l.stay, s = g.animals[i].seed, quiet = l.doing === 'resting' || l.doing === 'roosting' || l.doing === 'basking' || l.doing === 'watching';
    const n = quiet ? 1 : Math.max(1, Math.round(stay / (45 + 70 * roll(s, 4, 73)))), p = stay / n, k = clamp(Math.floor((t - l.t1) / p), 0, n - 1), key = (q: number) => (q === 0 ? l.k0 : q === n ? l.k1 : l.k0 * 64 + q);
    if (k === 0 && l.from && l.len < 0.05) { this.p[0] = l.from[i * 2]; this.p[1] = l.from[i * 2 + 1]; } else this.seat(g, i, key(k), l.x1, l.z1);
    const ax = this.p[0], az = this.p[1];
    this.seat(g, i, key(k + 1), l.x1, l.z1);
    const dx = this.p[0] - ax, dz = this.p[1] - az, len = Math.hypot(dx, dz), at = t - l.t1 - k * p, v = Math.max(g.sp.walk * 0.62, len / Math.max(1, p - 4)), done = covered(at, len, v);
    S.k = k; S.moving = going; S.yaw = Math.atan2(dz, dx); S.still = at - duration(len, v); S.left = p - at;
    const f = len > 0 ? done / len : 1;
    this.p[0] = ax + dx * f; this.p[1] = az + dz * f;
  }

  /** Middle of the group: where it is on the map and what it is doing. */
  centre(g: Group, t: number, out: { x: number; z: number; doing: Doing; speed: number }) {
    const l = this.legAt(g, t);
    this.along(l, t);
    out.x = this.p[0]; out.z = this.p[1]; out.speed = t < l.t1 ? going : 0;
    out.doing = t < l.t1 ? (l.flee ? 'fleeing' : g.sp.way === 'fly' ? 'flying' : g.sp.way === 'soar' ? 'soaring' : 'walking') : l.doing;
  }

  /** One animal at time t. */
  body(g: Group, i: number, time: number, o: Body): Body {
    const an = g.animals[i], sp = g.sp;
    if (sp.way === 'soar') return this.soar(g, i, time, o);
    const t = time - Math.min(an.lag, 60), l = this.legAt(g, t), s = an.seed;
    this.along(l, t);
    const cx = this.p[0], cz = this.p[1], v = t < l.t1 ? going : 0;
    this.offset(g, l, i, t);
    const S = this.step;
    o.x = cx + this.p[0]; o.z = cz + this.p[1]; o.air = 0; o.bank = 0; o.hidden = false; o.sit = false; o.graze = o.rest = o.alert = 0;
    if (t < l.t1) {
      o.speed = v; o.doing = l.flee ? 'fleeing' : sp.way === 'fly' ? 'flying' : 'walking';
      // direction of the path itself, which swings a little
      const k = covered(t - l.t0, l.len, l.speed), e = Math.min(2, l.len / 4), a = this.path(l, Math.max(0, k - e)), ax = a[0], az = a[1], b = this.path(l, Math.min(l.len, k + e));
      o.yaw = Math.atan2(b[1] - az, b[0] - ax);
      if (sp.air) {
        const f = k / l.len, up = Math.min(1, Math.min(f, 1 - f) * l.len / 90);
        o.air = 17 + (sp.air[0] + (sp.air[1] - sp.air[0]) * roll(s, l.k0, 81) - 17) * smooth(0, 1, up);
        o.speed = Math.max(v, sp.walk * 0.6);
      }
      return o;
    }
    o.speed = S.moving; o.yaw = Number.isNaN(S.yaw) ? roll(s, l.k0, 82) * TAU : S.yaw; o.doing = l.doing;
    // birds in the crowns cannot be seen
    if (sp.air) { o.hidden = true; o.air = 17; return o; }
    if (S.moving > 0.02) return o;
    const ease = smooth(0, 3, S.still) * smooth(0, 3, S.left), watch = roll(s, l.k0 * 64 + S.k, 83);
    if (l.doing === 'resting' || l.doing === 'basking') {
      if (sp.way === 'sit') o.sit = true;
      else if (sp.way === 'peck' || watch < 0.2) o.alert = 0.3 * ease;
      else o.rest = ease;
    } else if (l.doing === 'watching' || watch < (sp.way === 'prowl' ? 0.6 : 0.24)) {
      if (sp.way === 'sit') o.sit = true;
      o.alert = ease;
    } else if (sp.way === 'sit') o.sit = watch < 0.8;
    else if (sp.way === 'graze' || sp.way === 'peck' || l.doing === 'drinking') o.graze = ease;
    return o;
  }

  /** Eagles and vultures circle on rising air and drift from place to place. */
  private soar(g: Group, i: number, t: number, o: Body): Body {
    const sp = g.sp, an = g.animals[i], s = an.seed, l = this.legAt(g, t), hour = (((t / 3600) % 24) + 24) % 24;
    this.along(l, t);
    const cx = this.p[0], cz = this.p[1];
    const R = 55 + 85 * roll(s, 1, 91), v = sp.walk * (0.9 + 0.2 * roll(s, 2, 91)), dir = roll(s, 3, 91) < 0.5 ? 1 : -1, a = roll(s, 4, 91) * TAU + (dir * v * (t % (DAY * 7))) / R;
    const ox = (roll(s, 5, 91) - 0.5) * sp.spread * 2, oz = (roll(s, 6, 91) - 0.5) * sp.spread * 2, [lo, hi] = sp.air!;
    o.x = cx + ox + Math.cos(a) * R; o.z = cz + oz + Math.sin(a) * R;
    o.air = lo + (hi - lo) * (0.5 + 0.5 * Math.sin(t / (210 + 160 * roll(s, 7, 91)) + s));
    o.yaw = a + (dir * Math.PI) / 2; o.speed = v; o.bank = dir * Math.atan((v * v) / (9.81 * R));
    o.graze = o.rest = o.alert = 0; o.sit = false;
    // no rising air before the ground has warmed up
    o.hidden = hour < 7.6 || hour > 17.8;
    o.doing = o.hidden ? 'roosting' : l.flee && t < l.t1 ? 'fleeing' : 'soaring';
    return o;
  }

  /** Has the group left the ground it normally uses? */
  displaced(g: Group, t: number): boolean {
    const l = this.legAt(g, t);
    if (l.flee) return true;
    this.along(l, t);
    return Math.hypot(this.p[0] - g.x, this.p[1] - g.z) > g.sp.range * 1.2 + 60;
  }
}

/** What the group is doing, in words. */
export function says(d: Doing, sp: Species): string {
  switch (d) {
    case 'walking': return 'On the move';
    case 'feeding': return sp.way === 'fly' ? 'Feeding in the treetops' : sp.way === 'sit' ? 'Feeding and resting in the trees' : 'Feeding';
    case 'resting': return 'Resting';
    case 'watching': return 'Standing and watching';
    case 'drinking': return 'At the water';
    case 'basking': return 'Lying in the sun';
    case 'hunting': return 'Looking for food';
    case 'flying': return 'Flying to another tree';
    case 'soaring': return 'Circling on warm air';
    case 'roosting': return 'On its roost';
    default: return 'Moving away from the fire';
  }
}
