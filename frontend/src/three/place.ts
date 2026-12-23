// Where the simulation's cells lie on the real landscape of the Nilgiris, and what stands there: parked vehicles, crews at
// their line, houses, camera traps, herds. Pure functions without a scene; placetest.ts checks them in Node.
import { roll, trunksNear } from '../nilgiris/planting';
import type { Region } from '../nilgiris/region';
import type { Strip, Study } from '../nilgiris/render/burn';
import { SPECIES, type Look, type Species } from '../nilgiris/species';
import type { Body } from '../nilgiris/wildlife';
import { along, type BuiltLine } from './built';
import { xOf, zOf } from './study';

export { along, builtAt, type BuiltLine } from './built';
export { covered, studyAt, xOf, zOf } from './study';

/** Middle difference between the simulation's heights and the landscape: tells whether both show the same place. */
export function mismatch(r: Region, s: Study, elevation: (row: number, col: number) => number): number {
  const d: number[] = [];
  for (let row = 1; row < s.rows; row += 3) for (let col = 1; col < s.cols; col += 3) d.push(Math.abs(r.base(xOf(s, col), zOf(s, row)).y - elevation(row, col)));
  return d.sort((a, b) => a - b)[d.length >> 1] ?? Infinity;
}

// ------------------------------------------------------------------ fire lines

/** Ground scraped bare. A real fire line is a few metres wide, however large the simulation's cells are. */
export function stripOf(s: Study, l: BuiltLine, wide = 5): Strip {
  const [e, d] = along(l.axis_deg), x = xOf(s, l.target[1]), z = zOf(s, l.target[0]), k = l.half * s.cell;
  return { ax: x - e * k, az: z - d * k, bx: x + e * k, bz: z + d * k, wide };
}

// ------------------------------------------------------------------ places to stand

/** Free space for something `r` metres wide near a point: dry, not steep, and as few trunks as possible. */
export function parking(region: Region, x: number, z: number, r: number, reach = 42): { x: number; z: number } {
  let best = { x, z }, least = Infinity;
  for (let i = 0; i < 60; i++) {
    const d = reach * Math.sqrt(i / 60), a = i * 2.39996, px = x + Math.cos(a) * d, pz = z + Math.sin(a) * d, g = region.base(px, pz), T = trunksNear(region, px, pz, r);
    let cost = d * 0.02 + Math.hypot(g.dx, g.dz) * 4 + (region.shoreAt(px, pz) > -4 ? 60 : 0);
    for (let k = 0; k < T.length; k += 3) if (Math.hypot(T[k] - px, T[k + 1] - pz) < r + T[k + 2]) cost += 1;
    if (cost < least) { least = cost; best = { x: px, z: pz }; }
  }
  return best;
}

export interface Hamlet { x: number; z: number; /** metres of cleared ground round the middle */ yard: number; houses: { x: number; z: number; yaw: number }[] }
/** Hamlets on the cells of a settlement: a few houses round a swept yard, on gentle dry ground, well apart from each other. */
export function hamlets(region: Region, s: Study, cells: readonly [number, number][], n: number, seed = 1): Hamlet[] {
  const out: Hamlet[] = [], places = cells.flatMap(([row, col], i) => [0, 1, 2].map((q) => { const x = xOf(s, col) + (roll(seed, i * 3 + q, 302) - 0.5) * 0.7 * s.cell, z = zOf(s, row) + (roll(seed, i * 3 + q, 303) - 0.5) * 0.7 * s.cell; let slope = 0; for (let k = 0; k < 8; k++) { const g = region.base(x + Math.cos(k * 0.785) * 22, z + Math.sin(k * 0.785) * 22); slope = Math.max(slope, Math.hypot(g.dx, g.dz)); } return { x, z, slope }; })).sort((a, b) => a.slope - b.slope);
  for (const p of places) {
    if (out.length >= n) break;
    if (p.slope > 0.34 || region.shoreAt(p.x, p.z) > -45 || out.some((o) => Math.hypot(o.x - p.x, o.z - p.z) < 130)) continue;
    const id = out.length, many = 5 + Math.floor(roll(seed, id, 305) * 3), houses: Hamlet['houses'] = [];
    for (let i = 0; i < many; i++) {
      const a = ((i + 0.3 * roll(seed + id, i, 306)) / many) * Math.PI * 2 + roll(seed, id, 307) * 6, r = 17 + 6 * roll(seed + id, i, 308);
      // the doors look into the yard
      houses.push({ x: p.x + Math.cos(a) * r, z: p.z + Math.sin(a) * r, yaw: a + Math.PI + (roll(seed + id, i, 309) - 0.5) * 0.5 });
    }
    out.push({ x: p.x, z: p.z, yard: 31, houses });
  }
  return out;
}

/** A camera trap hangs on the nearest good trunk, looking into the open; without one it stands on a post. */
export function trapPlace(region: Region, x: number, z: number): { x: number; z: number; yaw: number; post: boolean } {
  const T = trunksNear(region, x, z, 24);
  let best = -1, least = Infinity;
  for (let k = 0; k < T.length; k += 3) { const d = Math.hypot(T[k] - x, T[k + 1] - z) + (T[k + 2] < 0.18 || T[k + 2] > 0.7 ? 30 : 0); if (d < least) { least = d; best = k; } }
  const open = (px: number, pz: number) => {
    let yaw = 0, far = -1;
    for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2; let d = 14; for (let k = 0; k < T.length; k += 3) { const dx = T[k] - px, dz = T[k + 1] - pz, l = dx * Math.cos(a) + dz * Math.sin(a); if (l > 0.6 && Math.abs(dx * Math.sin(a) - dz * Math.cos(a)) < T[k + 2] + 0.5) d = Math.min(d, l); } if (d > far + 0.01) { far = d; yaw = a; } }
    return yaw;
  };
  if (best < 0 || least > 24) return { x, z, yaw: open(x, z), post: true };
  const yaw = open(T[best], T[best + 1]), r = T[best + 2] * 0.92 + 0.05;
  return { x: T[best] + Math.cos(yaw) * r, z: T[best + 1] + Math.sin(yaw) * r, yaw, post: false };
}

// ------------------------------------------------------------------ herds

export interface Flock { id: string; sp: Species; animals: { look: Look; size: number; seed: number }[] }
const plain = (s: string) => s.toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
/** Words that name an animal, whatever the list calls it exactly ("Gaur (Indian bison)", "Chital (spotted deer)"). */
const WORDS: [RegExp, string][] = [[/chital|spotted deer|axis/, 'chital'], [/gaur|bison/, 'gaur'], [/elephant/, 'elephant'], [/boar|pig/, 'boar'], [/sambar/, 'sambar'], [/barking|muntjac/, 'muntjac'], [/dhole|wild dog/, 'dhole'], [/sloth/, 'sloth'], [/tiger/, 'tiger'], [/leopard/, 'leopard'], [/tahr/, 'tahr'], [/blackbuck/, 'blackbuck']];
export function speciesOf(name: string): Species {
  const n = plain(name), own = SPECIES.find((s) => plain(s.en) === n || plain(s.also ?? '-') === n), id = own?.id ?? WORDS.find(([w]) => w.test(n))?.[1];
  return SPECIES.find((s) => s.id === id) ?? SPECIES.find((s) => s.id === 'chital')!;
}
const code = (s: string) => { let h = 7; for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0; return h >>> 4; };
/** The single animals of a herd: a grown one leads, the others come in the shares of the species list. */
export function flock(id: string, species: string, n: number): Flock {
  const sp = speciesOf(species), key = code(id);
  return {
    id, sp, animals: Array.from({ length: Math.max(1, Math.round(n)) }, (_, i) => {
      const seed = Math.floor(roll(key, i, 311) * 2 ** 30), u = roll(seed, 1, 312), v = roll(seed, 2, 312);
      let look = sp.looks[0], sum = 0;
      if (i > 0) for (const l of sp.looks) { sum += l.share; look = l; if (u <= sum) break; }
      return { look, seed, size: look.size[0] + (look.size[1] - look.size[0]) * (i ? v : 0.7 + 0.3 * v) };
    }),
  };
}

const seat = (f: Flock, i: number, k: number): [number, number] => {
  const s = f.animals[i].seed, a = i * 2.39996 + (s % 628) / 100 / 6 + (roll(s, k, 321) - 0.5) * 0.9, r = f.sp.spread * (0.6 * Math.sqrt(i + 0.35) + (roll(s, k, 322) - 0.5) * 0.5);
  return [Math.cos(a) * r, Math.sin(a) * r];
};
const ease = (t: number) => { const k = Math.min(1, Math.max(0, t)); return k * k * (3 - 2 * k); };
/**
 * What one animal does at second t, relative to the middle of its herd (x east, z south, metres): it grazes or looks up, and
 * now and then walks a few steps to another spot. going: speed of the whole herd on the screen, heading: its direction.
 */
export function stray(f: Flock, i: number, t: number, o: { tight: number; going: number; heading: number; still?: boolean }, out: Body): Body {
  const sp = f.sp, s = f.animals[i].seed, P = 32 + 46 * roll(s, 1, 331), u = (o.still ? 0 : t) / P + roll(s, 2, 331) * 9, k = Math.floor(u), at = (u - k) * P, a = seat(f, i, k), b = seat(f, i, k + 1), len = Math.hypot(b[0] - a[0], b[1] - a[1]) * o.tight, v = sp.walk * 0.62, time = len / v + 1.4;
  out.air = 0; out.bank = 0; out.hidden = false; out.sit = false; out.graze = out.rest = out.alert = 0;
  const q = ease(at / time), run = Math.min(1, Math.max(0, (o.going - 0.25) / 0.5));
  out.x = (a[0] + (b[0] - a[0]) * q) * o.tight; out.z = (a[1] + (b[1] - a[1]) * q) * o.tight;
  if (run > 0.5) {
    // the herd is on its way: everybody goes along, faces that way and keeps the head up
    out.yaw = o.heading + (roll(s, 3, 331) - 0.5) * 0.3; out.speed = Math.min(sp.run, o.going * (0.92 + 0.16 * roll(s, 4, 331))); out.alert = out.speed > sp.walk * 1.6 ? 0.4 : 0; out.doing = out.speed > sp.walk * 1.6 ? 'fleeing' : 'walking';
    return out;
  }
  out.yaw = Math.atan2(b[1] - a[1], b[0] - a[0]);
  if (at < time) { out.speed = o.still ? 0 : (v * 6 * (at / time) * (1 - at / time)) / 1.5; out.doing = 'walking'; return out; }
  const still = ease((at - time) / 2.5) * ease((P - at) / 2.5);
  out.speed = 0; out.doing = 'feeding';
  if (roll(s, k, 332) < 0.27) { out.alert = still; out.doing = 'watching'; } else out.graze = still;
  return out;
}
