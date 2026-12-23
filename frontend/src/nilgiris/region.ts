// The Nilgiris as data: heights, what grows where, and where the water is. Used by the simulation and by the 3D view.
// World coordinates are metres with the origin in the middle of the region: x east, z south, y up (UTM zone 43N underneath).

export const WIDTH = 92160;
export const DEPTH = 61440;
/** height grid: 30 m cells (Copernicus DEM) */
export const HX = 3072, HZ = 2048, HCELL = 30;
/** ground kinds and shorelines: 20 m cells; share of trees: 40 m cells */
export const KX = 4608, KZ = 3072, KCELL = 20;
export const CX = 2304, CZ = 1536, CCELL = 40;

const UTM_X0 = 631110, UTM_Y1 = 1296620;

/** what covers the ground, as stored in kinds.bin */
export const Kind = {
  Water: 0, Town: 1, Field: 2, Tea: 3, HighGrass: 4, DryGrass: 5, Scrub: 6, DryForest: 7, MoistForest: 8, Evergreen: 9, Shola: 10, Gum: 11, Pine: 12, Shade: 13, River: 14, Rock: 15,
} as const;
export type Kind = number;
export const KIND_NAMES = [
  'Water', 'Town or village', 'Farm fields', 'Tea', 'Montane grassland', 'Dry grass', 'Thorn scrub', 'Dry deciduous forest', 'Moist deciduous forest',
  'Evergreen forest', 'Shola forest', 'Blue gum plantation', 'Pine and wattle', 'Coffee and home gardens', 'Riverside forest', 'Rock',
];

export interface MapFile {
  district: number[][];
  reserves: { name: string; km2: number; lines: number[][] }[];
  rivers: { name: string; lines: number[][] }[];
  places: { name: string; ta?: string; kind: string; x: number; z: number; y: number }[];
  lakes: { name: string; x: number; z: number; y: number; km2: number }[];
}

export async function unpack(url: string): Promise<Uint8Array> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  const b = await r.arrayBuffer(), u = new Uint8Array(b);
  if (u[0] !== 0x1f || u[1] !== 0x8b) return u;
  return new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
}

export function decodeHeights(raw: Uint8Array, w = HX, h = HZ): Float32Array {
  const n = w * h, q = new Int32Array(n), out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const v = raw[i] | (raw[i + n] << 8), d = v & 1 ? -((v + 1) >> 1) : v >> 1;
    const x = i % w;
    const p = i < w ? (x ? q[i - 1] : 0) : x ? q[i - 1] + q[i - w] - q[i - w - 1] : q[i - w];
    q[i] = p + d;
    out[i] = q[i] / 10;
  }
  return out;
}

/** Small bumps in the ground, repeated every 256 m. The shader reads the same numbers. */
export const MICRO = 256;
export function microRelief(): Float32Array {
  const N = MICRO, out = new Float32Array(N * N);
  let s = 12345;
  const rnd = () => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return s / 4294967296; };
  let total = 0;
  for (const [cells, amp] of [[4, 1], [8, 0.75], [16, 0.5], [32, 0.34], [64, 0.2]] as const) {
    const g = new Float32Array(cells * cells).map(() => rnd() * 2 - 1), k = cells / N;
    total += amp;
    for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) {
      const u = x * k, v = z * k, i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j;
      const fa = a * a * a * (a * (a * 6 - 15) + 10), fb = b * b * b * (b * (b * 6 - 15) + 10);
      const at = (p: number, q: number) => g[(q % cells) * cells + (p % cells)];
      out[z * N + x] += amp * ((at(i, j) * (1 - fa) + at(i + 1, j) * fa) * (1 - fb) + (at(i, j + 1) * (1 - fa) + at(i + 1, j + 1) * fa) * fb);
    }
  }
  for (let i = 0; i < out.length; i++) out[i] /= total * 0.5;
  return out;
}

export interface Ground { y: number; dx: number; dz: number }

export class Region {
  readonly heights: Float32Array;
  readonly kinds: Uint8Array;
  /** share of the ground under trees or bushes, 0 to 15 */
  readonly trees: Uint8Array;
  readonly shore: Uint8Array;
  readonly map: MapFile;
  readonly micro = microRelief();
  private g: Ground = { y: 0, dx: 0, dz: 0 };

  constructor(heights: Float32Array, kinds: Uint8Array, shore: Uint8Array, map: MapFile) {
    this.heights = heights; this.shore = shore; this.map = map;
    this.kinds = kinds.subarray(0, KX * KZ); this.trees = kinds.subarray(KX * KZ, KX * KZ + CX * CZ);
  }

  static async load(base: string, progress: (done: number) => void = () => {}): Promise<Region> {
    let n = 0;
    const step = <T>(p: Promise<T>) => p.then((v) => { progress(++n / 4); return v; });
    const [h, k, w, m] = await Promise.all([step(unpack(`${base}region/height.bin`)), step(unpack(`${base}region/kinds.bin`)), step(unpack(`${base}region/water.bin`)), step(fetch(`${base}region/map.json`).then((r) => r.json() as Promise<MapFile>))]);
    return new Region(decodeHeights(h), k, w, m);
  }

  /** Smooth height and slope (cubic B-spline through the 30 m grid), without the small bumps. */
  base(x: number, z: number, out: Ground = this.g): Ground {
    const H = this.heights;
    const u = (x + WIDTH / 2) / HCELL - 0.5, v = (z + DEPTH / 2) / HCELL - 0.5;
    const i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j;
    const a2 = a * a, a3 = a2 * a, b2 = b * b, b3 = b2 * b;
    const w0 = (1 - 3 * a + 3 * a2 - a3) / 6, w1 = (4 - 6 * a2 + 3 * a3) / 6, w2 = (1 + 3 * a + 3 * a2 - 3 * a3) / 6, w3 = a3 / 6;
    const d0 = (-1 + 2 * a - a2) / 2, d1 = (-4 * a + 3 * a2) / 2, d2 = (1 + 2 * a - 3 * a2) / 2, d3 = a2 / 2;
    const y0 = (1 - 3 * b + 3 * b2 - b3) / 6, y1 = (4 - 6 * b2 + 3 * b3) / 6, y2 = (1 + 3 * b + 3 * b2 - 3 * b3) / 6, y3 = b3 / 6;
    const e0 = (-1 + 2 * b - b2) / 2, e1 = (-4 * b + 3 * b2) / 2, e2 = (1 + 2 * b - 3 * b2) / 2, e3 = b2 / 2;
    let y = 0, dx = 0, dz = 0;
    const x0 = clampi(i - 1, HX), x1 = clampi(i, HX), x2 = clampi(i + 1, HX), x3 = clampi(i + 2, HX);
    for (let n = 0; n < 4; n++) {
      const r = clampi(j - 1 + n, HZ) * HX, p = H[r + x0], q = H[r + x1], s = H[r + x2], t = H[r + x3];
      const wy = n === 0 ? y0 : n === 1 ? y1 : n === 2 ? y2 : y3, ey = n === 0 ? e0 : n === 1 ? e1 : n === 2 ? e2 : e3;
      const row = p * w0 + q * w1 + s * w2 + t * w3;
      y += row * wy; dz += row * ey;
      dx += (p * d0 + q * d1 + s * d2 + t * d3) * wy;
    }
    out.y = y; out.dx = dx / HCELL; out.dz = dz / HCELL;
    return out;
  }

  private bump(x: number, z: number): number {
    const N = MICRO, u = x - Math.floor(x / N) * N, v = z - Math.floor(z / N) * N, i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, m = this.micro;
    const i1 = (i + 1) % N, j1 = (j + 1) % N, i0 = i % N, j0 = j % N;
    return (m[j0 * N + i0] * (1 - a) + m[j0 * N + i1] * a) * (1 - b) + (m[j1 * N + i0] * (1 - a) + m[j1 * N + i1] * a) * b;
  }

  /** Ground height as drawn close to the eye: smooth relief plus small bumps, which are larger on slopes and vanish at the shore. */
  height(x: number, z: number): number {
    const g = this.base(x, z), s = Math.hypot(g.dx, g.dz), dry = clamp((-this.shoreAt(x, z) - 2) / 26, 0, 1);
    return g.y + this.bump(x, z) * Math.min(1.7, 0.28 + 1.5 * s) * dry * dry * (3 - 2 * dry);
  }

  /** Metres from the water's edge: positive on the water. */
  shoreAt(x: number, z: number): number {
    const u = clamp((x + WIDTH / 2) / KCELL - 0.5, 0, KX - 1.001), v = clamp((z + DEPTH / 2) / KCELL - 0.5, 0, KZ - 1.001), i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, s = this.shore, o = j * KX + i;
    return ((s[o] * (1 - a) + s[o + 1] * a) * (1 - b) + (s[o + KX] * (1 - a) + s[o + KX + 1] * a) * b - 128) / 2;
  }
  private cell(x: number, z: number) {
    return clampi(Math.floor((z + DEPTH / 2) / KCELL), KZ) * KX + clampi(Math.floor((x + WIDTH / 2) / KCELL), KX);
  }
  kind(x: number, z: number): Kind { return this.kinds[this.cell(x, z)]; }
  /** Share of the ground under trees or bushes, 0 to 1. */
  cover(x: number, z: number): number {
    const u = clamp((x + WIDTH / 2) / CCELL - 0.5, 0, CX - 1.001), v = clamp((z + DEPTH / 2) / CCELL - 0.5, 0, CZ - 1.001), i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, t = this.trees, o = j * CX + i;
    return ((t[o] * (1 - a) + t[o + 1] * a) * (1 - b) + (t[o + CX] * (1 - a) + t[o + CX + 1] * a) * b) / 15;
  }

  inDistrict(x: number, z: number): boolean { return this.map.district.some((r) => inside(r, x, z)); }
}

/** Is the point inside the ring [x0, z0, x1, z1, ...]? */
export function inside(r: number[], x: number, z: number): boolean {
  let c = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    if ((r[i + 1] > z) !== (r[j + 1] > z) && x < ((r[j] - r[i]) * (z - r[i + 1])) / (r[j + 1] - r[i + 1]) + r[i]) c = !c;
  }
  return c;
}

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const clampi = (v: number, n: number) => (v < 0 ? 0 : v >= n ? n - 1 : v);

/** Region metres to degrees (inverse transverse Mercator, zone 43N), good to a few centimetres here. */
export function toLatLon(x: number, z: number): { lat: number; lon: number } {
  const E = x + WIDTH / 2 + UTM_X0 - 500000, N = UTM_Y1 - (z + DEPTH / 2), a = 6378137, f = 1 / 298.257223563, k0 = 0.9996, e2 = f * (2 - f), ep = e2 / (1 - e2);
  const m = N / k0, mu = m / (a * (1 - e2 / 4 - (3 * e2 * e2) / 64)), e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));
  const p = mu + ((3 * e1) / 2 - (27 * e1 ** 3) / 32) * Math.sin(2 * mu) + ((21 * e1 * e1) / 16) * Math.sin(4 * mu) + ((151 * e1 ** 3) / 96) * Math.sin(6 * mu);
  const s = Math.sin(p), c = Math.cos(p), t = Math.tan(p), n = a / Math.sqrt(1 - e2 * s * s), r = (a * (1 - e2)) / (1 - e2 * s * s) ** 1.5, d = E / (n * k0), C = ep * c * c, T = t * t;
  const lat = p - ((n * t) / r) * ((d * d) / 2 - ((5 + 3 * T + 10 * C - 4 * C * C - 9 * ep) * d ** 4) / 24);
  const lon = (d - ((1 + 2 * T + C) * d ** 3) / 6 + ((5 - 2 * C + 28 * T) * d ** 5) / 120) / c;
  return { lat: (lat * 180) / Math.PI, lon: 75 + (lon * 180) / Math.PI };
}
/** Degrees to region metres. */
export function fromLatLon(lat: number, lon: number): { x: number; z: number } {
  const a = 6378137, f = 1 / 298.257223563, k0 = 0.9996, e2 = f * (2 - f), ep = e2 / (1 - e2), p = (lat * Math.PI) / 180, l = ((lon - 75) * Math.PI) / 180;
  const s = Math.sin(p), c = Math.cos(p), T = Math.tan(p) ** 2, C = ep * c * c, A = l * c, n = a / Math.sqrt(1 - e2 * s * s);
  const M = a * ((1 - e2 / 4 - (3 * e2 * e2) / 64 - (5 * e2 ** 3) / 256) * p - ((3 * e2) / 8 + (3 * e2 * e2) / 32 + (45 * e2 ** 3) / 1024) * Math.sin(2 * p) + ((15 * e2 * e2) / 256 + (45 * e2 ** 3) / 1024) * Math.sin(4 * p) - ((35 * e2 ** 3) / 3072) * Math.sin(6 * p));
  const E = 500000 + k0 * n * (A + ((1 - T + C) * A ** 3) / 6 + ((5 - 18 * T + T * T + 72 * C - 58 * ep) * A ** 5) / 120);
  const N = k0 * (M + n * Math.tan(p) * ((A * A) / 2 + ((5 - T + 9 * C + 4 * C * C) * A ** 4) / 24));
  return { x: E - UTM_X0 - WIDTH / 2, z: UTM_Y1 - N - DEPTH / 2 };
}
