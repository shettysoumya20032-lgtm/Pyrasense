// Which plant stands where. The satellite data says what kind of vegetation covers a place and how densely; the single
// plants are drawn from a fixed random sequence per grid cell, so the same forest grows on every visit and on every machine.
import { Kind, type Region } from './region';

export const PLANTS = [
  'shola_a', 'shola_b', 'shola_c', 'evergreen_a', 'evergreen_b', 'gum_a', 'gum_b', 'wattle', 'pine', 'moist_a', 'moist_b', 'teak_a', 'teak_b',
  'acacia_a', 'acacia_b', 'silver', 'rhodo', 'bare', 'bamboo', 'bush_a', 'bush_b', 'tea', 'fern', 'rock_a', 'rock_b', 'log',
] as const;
export type PlantId = (typeof PLANTS)[number];

type Mix = [PlantId, number][];
interface Rule { p: number; mix: Mix }
const K = Kind;

/** Trees: chance per 6 m cell under full tree cover, and which species. */
const TREES: Record<number, Rule> = {
  [K.Shola]: { p: 0.88, mix: [['shola_a', 0.36], ['shola_b', 0.28], ['shola_c', 0.31], ['rhodo', 0.05]] },
  [K.Evergreen]: { p: 0.5, mix: [['evergreen_a', 0.28], ['evergreen_b', 0.3], ['shola_c', 0.24], ['moist_a', 0.18]] },
  [K.MoistForest]: { p: 0.4, mix: [['moist_a', 0.36], ['moist_b', 0.3], ['evergreen_b', 0.06], ['bamboo', 0.15], ['teak_a', 0.13]] },
  [K.DryForest]: { p: 0.34, mix: [['teak_a', 0.34], ['teak_b', 0.24], ['moist_b', 0.14], ['bare', 0.07], ['bamboo', 0.1], ['acacia_a', 0.11]] },
  [K.Scrub]: { p: 0.11, mix: [['acacia_a', 0.42], ['acacia_b', 0.48], ['bare', 0.1]] },
  [K.Gum]: { p: 0.74, mix: [['gum_a', 0.5], ['gum_b', 0.5]] },
  [K.Pine]: { p: 0.62, mix: [['wattle', 0.62], ['pine', 0.38]] },
  [K.Shade]: { p: 0.34, mix: [['silver', 0.42], ['moist_a', 0.22], ['moist_b', 0.16], ['shola_c', 0.1], ['evergreen_b', 0.1]] },
  [K.River]: { p: 0.55, mix: [['moist_a', 0.4], ['shola_c', 0.2], ['moist_b', 0.2], ['bamboo', 0.2]] },
  [K.Tea]: { p: 0.034, mix: [['silver', 1]] },
  [K.Field]: { p: 0.02, mix: [['shola_b', 0.3], ['gum_b', 0.3], ['silver', 0.4]] },
  [K.Town]: { p: 0.05, mix: [['moist_a', 0.3], ['silver', 0.4], ['gum_b', 0.3]] },
  [K.HighGrass]: { p: 0.012, mix: [['rhodo', 0.55], ['shola_b', 0.3], ['wattle', 0.15]] },
  [K.DryGrass]: { p: 0.035, mix: [['acacia_a', 0.3], ['acacia_b', 0.35], ['moist_b', 0.2], ['bare', 0.15]] },
  [K.Rock]: { p: 0.01, mix: [['acacia_b', 1]] },
};
/** Bushes, ferns, stones and fallen trunks: chance per 3.6 m cell. */
const BUSHES: Record<number, Rule> = {
  [K.Shola]: { p: 0.27, mix: [['fern', 0.5], ['bush_b', 0.36], ['log', 0.07], ['rock_a', 0.04], ['rock_b', 0.03]] },
  [K.Evergreen]: { p: 0.25, mix: [['fern', 0.45], ['bush_a', 0.18], ['bush_b', 0.27], ['log', 0.05], ['rock_a', 0.05]] },
  [K.MoistForest]: { p: 0.17, mix: [['bush_a', 0.56], ['bush_b', 0.24], ['fern', 0.1], ['log', 0.05], ['rock_b', 0.05]] },
  [K.DryForest]: { p: 0.13, mix: [['bush_a', 0.5], ['bush_b', 0.35], ['log', 0.06], ['rock_a', 0.04], ['rock_b', 0.05]] },
  [K.Scrub]: { p: 0.17, mix: [['bush_a', 0.3], ['bush_b', 0.56], ['rock_a', 0.05], ['rock_b', 0.09]] },
  [K.Gum]: { p: 0.07, mix: [['fern', 0.7], ['bush_b', 0.3]] },
  [K.Pine]: { p: 0.05, mix: [['fern', 0.7], ['bush_b', 0.3]] },
  [K.Shade]: { p: 0.3, mix: [['bush_b', 0.8], ['bush_a', 0.2]] },
  [K.River]: { p: 0.24, mix: [['bush_a', 0.36], ['fern', 0.3], ['rock_a', 0.2], ['rock_b', 0.1], ['log', 0.04]] },
  [K.Field]: { p: 0.008, mix: [['bush_a', 1]] },
  [K.Town]: { p: 0.03, mix: [['bush_a', 1]] },
  [K.HighGrass]: { p: 0.026, mix: [['fern', 0.58], ['bush_b', 0.2], ['rock_a', 0.09], ['rock_b', 0.13]] },
  [K.DryGrass]: { p: 0.06, mix: [['bush_a', 0.26], ['bush_b', 0.5], ['rock_a', 0.08], ['rock_b', 0.12], ['log', 0.04]] },
  [K.Rock]: { p: 0.2, mix: [['bush_b', 0.2], ['rock_a', 0.45], ['rock_b', 0.35]] },
};

const compile = (rules: Record<number, Rule>) => {
  const out: { p: number; id: number[]; upTo: number[] }[] = [];
  for (let k = 0; k < 16; k++) {
    const r = rules[k];
    if (!r) { out.push({ p: 0, id: [], upTo: [] }); continue; }
    let s = 0;
    const total = r.mix.reduce((a, m) => a + m[1], 0);
    out.push({ p: r.p, id: r.mix.map((m) => PLANTS.indexOf(m[0])), upTo: r.mix.map((m) => (s += m[1] / total)) });
  }
  return out;
};
const TREE_RULES = compile(TREES), BUSH_RULES = compile(BUSHES);

/** Random number 0 to 1 that depends only on the cell and the question asked. */
export function roll(a: number, b: number, salt: number): number {
  let h = Math.imul(a, 374761393) ^ Math.imul(b, 668265263) ^ Math.imul(salt, 0x85ebca77);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d); h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

/** x, y, z, scale, yaw, plant index, tint, priority */
export const STRIDE = 8;
export const TREE_CELL = 6, BUSH_CELL = 3.6, TEA_CELL = 1.28;
const STONE = PLANTS.indexOf('rock_a'), TEA = PLANTS.indexOf('tea');
const FOREST = new Set<number>([K.Shola, K.Evergreen, K.MoistForest, K.DryForest, K.Gum, K.Pine, K.Shade, K.River]);

/** What grows in cell i, j. Writes it at out[o] and returns true, or returns false for an empty cell. */
function plantAt(region: Region, trees: boolean, i: number, j: number, out: Float32Array, o: number): boolean {
  const salt = trees ? 0 : 50, u = roll(i, j, salt + 1);
  if (u > 0.92) return false;
  const cell = trees ? TREE_CELL : BUSH_CELL, x = (i + (roll(i, j, salt + 2) - 0.5) * 0.86) * cell, z = (j + (roll(i, j, salt + 3) - 0.5) * 0.86) * cell;
  const k = region.kind(x, z), r = (trees ? TREE_RULES : BUSH_RULES)[k];
  if (r.p === 0) return false;
  const c = region.cover(x, z), dense = FOREST.has(k) ? 0.3 + 0.8 * c : 0.35 + 2.4 * c;
  if (u > r.p * dense || region.shoreAt(x, z) > -2.5) return false;
  const g = region.base(x, z), slope = Math.hypot(g.dx, g.dz);
  // hardly anything holds on to a cliff
  if (slope > 0.85 && roll(i, j, salt + 4) < (slope - 0.85) / 0.55) return false;
  const m = roll(i, j, salt + 5);
  let q = 0;
  while (q < r.upTo.length - 1 && m > r.upTo[q]) q++;
  const a = roll(i, j, salt + 6), stone = r.id[q] >= STONE, size = trees ? (a < 0.16 ? 0.45 + a * 2 : 0.78 + 0.45 * a) : stone ? 0.35 + 1.5 * a * a : 0.65 + 0.7 * a;
  out[o] = x; out[o + 1] = region.height(x, z) - 0.1 * size - Math.min(0.6, slope * (stone ? 0.12 : 0.3)); out[o + 2] = z; out[o + 3] = size;
  out[o + 4] = roll(i, j, salt + 7) * Math.PI * 2; out[o + 5] = r.id[q]; out[o + 6] = roll(i, j, salt + 8); out[o + 7] = roll(i, j, salt + 9);
  return true;
}

/** All plants of one layer in a square. Whole cells only, so neighbouring squares never repeat or miss one. */
export function plantsIn(region: Region, layer: 'trees' | 'bushes' | 'tea', x0: number, z0: number, size: number): Float32Array {
  if (layer === 'tea') return teaIn(region, x0, z0, size);
  const trees = layer === 'trees', cell = trees ? TREE_CELL : BUSH_CELL;
  const i0 = Math.ceil(x0 / cell), i1 = Math.ceil((x0 + size) / cell), j0 = Math.ceil(z0 / cell), j1 = Math.ceil((z0 + size) / cell);
  let out = new Float32Array(1024 * STRIDE), n = 0;
  for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) {
    if ((n + 1) * STRIDE > out.length) { const w = new Float32Array(out.length * 2); w.set(out); out = w; }
    if (plantAt(region, trees, i, j, out, n * STRIDE)) n++;
  }
  return out.slice(0, n * STRIDE);
}

/** Half the width of a trunk, clump or rock at size 1, metres. */
const GIRTH: Partial<Record<PlantId, number>> = { shola_a: 0.45, shola_b: 0.4, shola_c: 0.4, evergreen_a: 0.55, evergreen_b: 0.5, bamboo: 0.9, rock_a: 0.8, rock_b: 0.75, log: 1.1, acacia_a: 0.25, acacia_b: 0.25, rhodo: 0.3 };
const GIRTHS = PLANTS.map((p) => GIRTH[p] ?? 0.32);
const one = new Float32Array(STRIDE);
export const isStone = (plant: number) => plant >= STONE;
/** Things an animal has to walk round, within about r metres: x, z, half width, x, z, half width, ... all: with bushes */
export function trunksNear(region: Region, x: number, z: number, r = 5, all = false): number[] {
  const out: number[] = [];
  for (const trees of [true, false]) {
    const c = trees ? TREE_CELL : BUSH_CELL, i0 = Math.round((x - r) / c), i1 = Math.round((x + r) / c), j0 = Math.round((z - r) / c), j1 = Math.round((z + r) / c);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (plantAt(region, trees, i, j, one, 0) && (trees || all || isStone(one[5]))) out.push(one[0], one[2], (trees || isStone(one[5]) ? GIRTHS[one[5]] : 0.9) * one[3]);
  }
  return out;
}

/** Tea: closed rows with footpaths in between. */
function teaIn(region: Region, x0: number, z0: number, size: number): Float32Array {
  const c = TEA_CELL, i0 = Math.ceil(x0 / c), i1 = Math.ceil((x0 + size) / c), j0 = Math.ceil(z0 / c), j1 = Math.ceil((z0 + size) / c);
  const out = new Float32Array(Math.max(0, (i1 - i0) * (j1 - j0)) * STRIDE);
  let n = 0;
  // most squares of the district have no tea at all
  let any = false;
  for (let b = 0; b <= 8 && !any; b++) for (let a = 0; a <= 8 && !any; a++) any = region.kind(x0 + (size * a) / 8, z0 + (size * b) / 8) === K.Tea;
  if (!any) return out.slice(0, 0);
  for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) {
    if (((i % 14) + 14) % 14 === 0 || ((j % 31) + 31) % 31 === 0 || roll(i, j, 101) > 0.965) continue;
    const x = (i + (roll(i, j, 102) - 0.5) * 0.24) * c, z = (j + (roll(i, j, 103) - 0.5) * 0.24) * c;
    if (region.kind(x, z) !== K.Tea) continue;
    const o = n++ * STRIDE;
    out[o] = x; out[o + 1] = region.height(x, z) - 0.05; out[o + 2] = z; out[o + 3] = 0.78 + 0.16 * roll(i, j, 104);
    out[o + 4] = roll(i, j, 105) * Math.PI * 2; out[o + 5] = TEA; out[o + 6] = roll(i, j, 106); out[o + 7] = roll(i, j, 107);
  }
  return out.slice(0, n * STRIDE);
}
