// Detailed ground imagery for the story stages and the command map.
//
// The data is one value per 100 m cell. Drawn as-is it looks like soft blobs. This module paints the
// ground at several pixels per cell so it reads as a landscape:
//  - inside each cell, every pixel is tree, shrub or grass in the proportions the data gives for that cell
//    (tree_fraction, shrub_fraction, grass_fraction), arranged in organic patches by noise; cells whose
//    land cover is water, built-up, bare or cropland keep that cover;
//  - class edges are frayed by noise so they do not follow the 100 m grid;
//  - tree canopy is drawn as crowns, grass as fine streaks, steep ground (slope from the real DEM) as rock;
//  - a fine hillshade adds the real relief (Catmull-Rom interpolated) plus a small, purely visual roughness.
// The surface texture is a drawing choice, not a measurement: patch shapes, crowns and roughness are
// generated. Cover shares per cell, elevation and slope are the data's. Results are cached.
import { GRID } from '../config';
import type { TerrainCell } from '../types';
import { Dem, hillshade } from './dem';
import { studyPhoto } from './photo';

// ---------------------------------------------------------------- noise
function hash(ix: number, iy: number, s: number): number {
  let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(s, 982451653)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
function vnoise(x: number, y: number, s: number): number {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const a = hash(ix, iy, s), b = hash(ix + 1, iy, s), c = hash(ix, iy + 1, s), d = hash(ix + 1, iy + 1, s);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}
function fbm(x: number, y: number, s: number, oct: number): number {
  let v = 0, a = 0.5, f = 1, n = 0;
  for (let i = 0; i < oct; i++) { v += a * vnoise(x * f, y * f, s + i * 17); n += a; f *= 2.03; a *= 0.5; }
  return v / n;
}
/** Distance to the nearest jittered point (0 at a crown's centre, ~0.7+ between crowns) and that point's hash. */
function worley(x: number, y: number, s: number): [number, number, number, number] {
  const ix = Math.floor(x), iy = Math.floor(y);
  let best = 9, id = 0, ox = 0, oy = 0;
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    const cx = ix + i, cy = iy + j;
    const px = cx + 0.15 + 0.7 * hash(cx, cy, s), py = cy + 0.15 + 0.7 * hash(cx, cy, s + 1);
    const d = Math.hypot(px - x, py - y);
    if (d < best) { best = d; id = hash(cx, cy, s + 2); ox = x - px; oy = y - py; }
  }
  return [best, id, ox, oy];
}

/**
 * Where water would gather, from the real DEM: D8 flow accumulation on the elevation grid resampled
 * `s` times finer, mapped to 0..1 (0 = hillside, 1 = a main valley line) and widened a little.
 * This is derived from elevation, not a mapped stream network.
 */
function drainage(dem: Dem, s: number): { w: number; h: number; m: Float32Array } {
  const { w, h, z } = dem.resample(s);
  // a little noise so channels meander instead of following interpolation seams
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) z[y * w + x] += (fbm(x / s * 1.5, y / s * 1.5, 401, 3) - 0.5) * 3;
  const n = w * h;
  const order = new Uint32Array(n);
  for (let i = 0; i < n; i++) order[i] = i;
  order.sort((a, b) => z[b] - z[a]);
  const acc = new Float32Array(n).fill(1);
  for (const i of order) {
    const x = i % w, y = (i / w) | 0;
    let best = -1, drop = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const j = ny * w + nx;
      const dd = (z[i] - z[j]) / (dx && dy ? 1.414 : 1);
      if (dd > drop) { drop = dd; best = j; }
    }
    if (best >= 0) acc[best] += acc[i];
  }
  const lo = Math.log(25 * (s / 4) ** 2), hi = Math.log(2500 * (s / 4) ** 2);
  let m = new Float32Array(n);
  for (let i = 0; i < n; i++) m[i] = Math.min(1, Math.max(0, (Math.log(acc[i]) - lo) / (hi - lo)));
  // widen: two passes of a 3x3 max-blend
  for (let pass = 0; pass < 2; pass++) {
    const o = new Float32Array(n);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let v = m[y * w + x], sum = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = Math.min(w - 1, Math.max(0, x + dx)), ny = Math.min(h - 1, Math.max(0, y + dy));
        sum += m[ny * w + nx];
      }
      o[y * w + x] = Math.max(v, (sum / 9) * 1.6);
    }
    m = o;
  }
  return { w, h, m };
}

type RGB = [number, number, number];
const hex = (h: string): RGB => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

// Natural colours, muted for a dark interface. March in the Nilgiris: dry grass, dark shola and plantation.
const COL = {
  tree: [hex('#183d25'), hex('#3a7440')] as [RGB, RGB],
  shrub: [hex('#45602e'), hex('#829a4c')] as [RGB, RGB],
  grass: [hex('#8f8650'), hex('#cbbb7c')] as [RGB, RGB],
  cropland: [hex('#8a7146'), hex('#c4a466')] as [RGB, RGB],
  built: [hex('#6e6c66'), hex('#b4b0a6')] as [RGB, RGB],
  bare: [hex('#76624c'), hex('#ae967a')] as [RGB, RGB],
  water: [hex('#1d4a6a'), hex('#3a7fb0')] as [RGB, RGB],
  rock: [hex('#6c675e'), hex('#b3ada2')] as [RGB, RGB],
  // evergreen shola that lines the valleys, darker and bluer than plantation canopy
  shola: [hex('#123a28'), hex('#2a6a48')] as [RGB, RGB],
  stream: [hex('#1a3a4a'), hex('#3a6f88')] as [RGB, RGB],
};
type Kind = keyof typeof COL;

export interface Ground {
  /** Pixels per cell. */
  k: number;
  /** Natural-colour ground with its own fine shading (opaque). */
  color: HTMLCanvasElement;
  /** Neutral-grey (128 = no change) texture to blend with 'overlay' over any per-cell colour layer. */
  grain: HTMLCanvasElement;
  /** True when `color` is the satellite photo, which already carries its own light and texture. */
  photo?: boolean;
}

/** Ground from the satellite photo: the picture itself, and its fine light and dark as the grain. */
/** The ground from the photo. It reads two million pixels, so it stops for breath in between (`yield`). */
function* fromPhoto(p: ImageBitmap): Generator<void, Ground> {
  const cv = (n: number) => { const c = document.createElement('canvas'); c.width = c.height = n; return c; };
  const color = cv(p.width);
  color.getContext('2d')!.drawImage(p, 0, 0);
  yield;
  const n = 1024, fine = cv(n), low = cv(56), wide = cv(n);
  const f = fine.getContext('2d', { willReadFrequently: true })!, l = low.getContext('2d', { willReadFrequently: true })!, w = wide.getContext('2d', { willReadFrequently: true })!;
  for (const c of [f, l, w]) c.imageSmoothingQuality = 'high';
  f.drawImage(p, 0, 0, n, n);
  yield;
  l.drawImage(fine, 0, 0, 56, 56);
  yield;
  w.drawImage(low, 0, 0, n, n);
  yield;
  const a = f.getImageData(0, 0, n, n);
  yield;
  const b = w.getImageData(0, 0, n, n).data, d = a.data;
  yield;
  for (let i = 0; i < d.length; i += 4) {
    if (i && i % (d.length / 8) === 0) yield;
    const x = d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11, y = b[i] * 0.3 + b[i + 1] * 0.59 + b[i + 2] * 0.11 + 8;
    d[i] = d[i + 1] = d[i + 2] = Math.max(20, Math.min(236, 128 + (x / y - 1) * 104));
  }
  yield;
  f.putImageData(a, 0, 0);
  return { k: n / GRID.cols, color, grain: fine, photo: true };
}

const cache = new Map<string, Ground>();

/** Pixels per cell: sharp at story and map sizes, about 1 M pixels at most so the first build stays quick. */
export function groundScale(): number {
  return Math.max(6, Math.min(14, Math.floor(896 / Math.max(GRID.rows, GRID.cols))));
}

/** Have the photo's ground ready before it is asked for, in steps. Without a photo there is nothing to do. */
export function* readyGround(): Generator<void, void> {
  const pic = studyPhoto();
  if (!pic || cache.has('photo')) return;
  const got = yield* fromPhoto(pic);
  if (!cache.has('photo')) cache.set('photo', got);
}

export function ground(terrain: readonly TerrainCell[], k = groundScale()): Ground {
  const NR = GRID.rows, NC = GRID.cols, n = terrain.length;
  const pic = studyPhoto();
  if (pic) {
    let got = cache.get('photo');
    if (!got) {
      const work = fromPhoto(pic);
      let r = work.next();
      while (!r.done) r = work.next();
      cache.set('photo', got = r.value);
    }
    return got;
  }
  const key = `${NR}x${NC}/${k}/${n}/${terrain[0]?.elevation_m}/${terrain[n >> 1]?.elevation_m}/${terrain[n - 1]?.land_cover}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const W = NC * k, H = NR * k;
  // Fine height: the real relief plus a small visual roughness (metres), only for shading.
  const dem = new Dem(terrain as TerrainCell[]);
  const { z } = dem.resample(k);
  const rough = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    const gy = (y + 0.5) / k;
    for (let x = 0; x < W; x++) {
      const gx = (x + 0.5) / k;
      // ridged noise: sharp spurs and gullies a few tens of metres across
      const r = 1 - Math.abs(fbm(gx * 2.2, gy * 2.2, 301, 4) * 2 - 1);
      rough[y * W + x] = r * r * 9 + fbm(gx * 7, gy * 7, 307, 2) * 2.5;
    }
  }
  const zf = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) zf[i] = z[i] + rough[i];
  const shadeBig = hillshade(z, W, H, GRID.cellMeters / k, 315, 42, 2.0);
  const shadeFine = hillshade(zf, W, H, GRID.cellMeters / k, 315, 42, 1.0);
  const FLAT = Math.cos((48 * Math.PI) / 180);
  const DS = 4;
  const dr = drainage(dem, DS);
  const wetAt = (gx: number, gy: number) => {
    const x = Math.min(dr.w - 1, Math.max(0, gx * DS - 0.5)), y = Math.min(dr.h - 1, Math.max(0, gy * DS - 0.5));
    const x0 = x | 0, y0 = y | 0, x1 = Math.min(dr.w - 1, x0 + 1), y1 = Math.min(dr.h - 1, y0 + 1), fx = x - x0, fy = y - y0;
    const m = dr.m;
    return (m[y0 * dr.w + x0] * (1 - fx) + m[y0 * dr.w + x1] * fx) * (1 - fy) + (m[y1 * dr.w + x0] * (1 - fx) + m[y1 * dr.w + x1] * fx) * fy;
  };

  const cv = document.createElement('canvas'), gv = document.createElement('canvas');
  cv.width = gv.width = W; cv.height = gv.height = H;
  const cctx = cv.getContext('2d')!, gctx = gv.getContext('2d')!;
  const ci = cctx.createImageData(W, H), gi = gctx.createImageData(W, H);
  const cd = ci.data, gd = gi.data;
  const clampR = (v: number) => (v < 0 ? 0 : v >= NR ? NR - 1 : v);
  const clampC = (v: number) => (v < 0 ? 0 : v >= NC ? NC - 1 : v);

  for (let y = 0; y < H; y++) {
    const gy = (y + 0.5) / k;
    for (let x = 0; x < W; x++) {
      const gx = (x + 0.5) / k;
      const p = y * W + x;
      // frayed sampling position: patches do not follow the grid
      const wx = (fbm(gx * 0.8, gy * 0.8, 11, 3) - 0.5) * 1.0 + (vnoise(gx * 5, gy * 5, 13) - 0.5) * 0.3;
      const wy = (fbm(gx * 0.8, gy * 0.8, 12, 3) - 0.5) * 1.0 + (vnoise(gx * 5, gy * 5, 14) - 0.5) * 0.3;
      const cell = terrain[clampR(Math.floor(gy + wy)) * NC + clampC(Math.floor(gx + wx))];
      let kind: Kind;
      const lc = cell.land_cover;
      if (lc === 'water' || lc === 'built' || lc === 'bare' || lc === 'cropland') kind = lc;
      else {
        // mosaic in the cell's real proportions
        const t = cell.tree_fraction, s = cell.shrub_fraction, g = cell.grass_fraction;
        const sum = t + s + g;
        const u = fbm(gx * 2.6, gy * 2.6, 21, 3) * 0.85 + vnoise(gx * 9, gy * 9, 23) * 0.15;
        // fbm is centred near 0.5 with a narrow spread: stretch it to roughly uniform
        const q = Math.min(1, Math.max(0, (u - 0.5) * 2.6 + 0.5));
        if (sum <= 0.01) kind = lc;
        else if (q < t / sum) kind = 'tree';
        else if (q < (t + s) / sum) kind = 'shrub';
        else kind = 'grass';
      }
      // valley lines from the DEM: shola strips, and a dark thread where the most water gathers
      const flow = lc === 'water' || lc === 'built' ? 0 : wetAt(gx, gy);
      if (flow > 0.72) kind = 'stream';
      else if (flow > 0.3 + fbm(gx * 3, gy * 3, 431, 2) * 0.25 && kind !== 'bare' && kind !== 'cropland') kind = 'shola';
      const slope = cell.slope_deg;
      // steep ground shows rock through the cover
      if (kind !== 'water' && kind !== 'built' && kind !== 'stream' && kind !== 'shola' && slope > 24) {
        const rk = fbm(gx * 4, gy * 4, 41, 3);
        if (rk > 0.78 - (slope - 24) * 0.012) kind = 'rock';
      }

      // texture: 0..1 brightness variation and a grain value around 0
      let v = 0.5, grain = 0;
      switch (kind) {
        case 'shola':
        case 'tree': {
          const sc = kind === 'shola' ? 9 : 7;
          const [d, id, ox, oy] = worley(gx * sc, gy * sc, 51);
          const crown = Math.max(0, 1 - d * 1.55);
          // each crown lit from the north-west, its south-east side in shadow
          const lit = Math.max(-1, Math.min(1, -(ox + oy) * 1.6)) * crown;
          v = 0.22 + 0.45 * crown + 0.18 * id + 0.18 * lit;
          grain = crown * 0.5 - (kind === 'shola' ? 0.45 : 0.3) + lit * 0.35 + (id - 0.5) * 0.15;
          break;
        }
        case 'stream': {
          v = 0.3 + 0.4 * vnoise(gx * 12, gy * 12, 121);
          grain = -0.6;
          break;
        }
        case 'shrub': {
          const [d, id] = worley(gx * 11, gy * 11, 61);
          const b = Math.max(0, 1 - d * 1.8);
          v = 0.35 + 0.45 * b + 0.2 * fbm(gx * 6, gy * 6, 63, 2);
          grain = b * 0.4 - 0.18 + (id - 0.5) * 0.12;
          break;
        }
        case 'grass': {
          // streaks along the slope, broken up
          const st = vnoise(gx * 3, gy * 22, 71) * 0.6 + vnoise(gx * 14, gy * 14, 73) * 0.4;
          v = 0.35 + 0.5 * fbm(gx * 3, gy * 3, 75, 3) + 0.15 * st;
          grain = (st - 0.5) * 0.32;
          break;
        }
        case 'cropland': {
          const rows = 0.5 + 0.5 * Math.sin((gx * 0.7 + gy * 0.25) * 40);
          v = 0.4 + 0.3 * fbm(Math.floor(gx * 2) * 3.1, Math.floor(gy * 2) * 3.1, 81, 1) + 0.2 * rows;
          grain = (rows - 0.5) * 0.18;
          break;
        }
        case 'built': {
          const bx = gx * 6, by = gy * 6;
          const fx = bx - Math.floor(bx), fy = by - Math.floor(by);
          const roof = hash(Math.floor(bx), Math.floor(by), 91) > 0.45 && fx > 0.18 && fx < 0.82 && fy > 0.18 && fy < 0.82;
          v = roof ? 0.75 + 0.25 * hash(Math.floor(bx), Math.floor(by), 93) : 0.3;
          grain = roof ? 0.25 : -0.2;
          break;
        }
        case 'water': {
          v = 0.4 + 0.3 * fbm(gx * 2, gy * 2, 101, 2);
          grain = (vnoise(gx * 18, gy * 4, 103) - 0.5) * 0.08;
          break;
        }
        case 'rock':
        case 'bare': {
          const r = fbm(gx * 9, gy * 9, 111, 3);
          v = 0.3 + 0.6 * r;
          grain = (r - 0.5) * 0.5;
          break;
        }
      }
      const [lo, hi] = COL[kind];
      // broad variation across the landscape (aspect, age, dryness), so no two hillsides look alike
      const macro = fbm(gx * 0.22, gy * 0.22, 501, 3);
      v = Math.min(1, Math.max(0, v + (macro - 0.5) * 0.5));
      // valleys a touch greener and darker (wetter), from the real soil moisture
      const wet = Math.min(1, Math.max(0, (cell.soil_moisture - 0.12) / 0.14));
      const big = shadeBig[p] - FLAT, fine = shadeFine[p] - shadeBig[p];
      const lum = 1 + big * 0.9 + fine * 1.4;
      let r = (lo[0] + (hi[0] - lo[0]) * v) * lum, g = (lo[1] + (hi[1] - lo[1]) * v) * lum, b = (lo[2] + (hi[2] - lo[2]) * v) * lum;
      if (kind !== 'water' && kind !== 'built') { r *= 1 - wet * 0.15; b *= 1 + wet * 0.05; }
      const o = p * 4;
      cd[o] = r; cd[o + 1] = g; cd[o + 2] = b; cd[o + 3] = 255;
      const gv8 = 128 + (grain * 0.8 + fine * 2.2) * 128;
      gd[o] = gd[o + 1] = gd[o + 2] = gv8 < 0 ? 0 : gv8 > 255 ? 255 : gv8;
      gd[o + 3] = 255;
    }
  }
  cctx.putImageData(ci, 0, 0);
  gctx.putImageData(gi, 0, 0);
  const out = { k, color: cv, grain: gv };
  cache.set(key, out);
  return out;
}
