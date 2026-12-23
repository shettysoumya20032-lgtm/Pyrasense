// Base map imagery for the command centre's 2D map.
//
// In the mapped Nilgiris the map shows an aerial picture (aerial.ts) and a theme lies over it as a see-through layer with soft
// edges: themeImage. Elsewhere (demo data, test grids) there is no such picture and the ground is drawn: the thematic layer (risk, land cover, slope, moisture, elevation) is painted one pixel per cell, scaled
// up smoothly and shaded with the high-resolution relief (viz/relief.ts), then shown as a single image
// under the vector overlays. Contour lines come from the same upsampled elevation grid.
import type { Feature, FeatureCollection, MultiLineString } from 'geojson';
import { GRID } from '../../config';
import { ELEVATION_STOPS, elevationRange, LANDCOVER_COLOR, RISK_COLOR } from '../../theme';
import { RISK_FROM } from '../../utils/risk';
import type { CellRisk, TerrainCell } from '../../types';
import { cellCorner } from '../../utils/geo';
import { Dem, isoSegments } from '../../viz/dem';
import { reliefOverlay } from '../../viz/relief';
import { ground as groundDetail } from '../../viz/ground';

export type BaseTheme = 'none' | 'risk' | 'landcover' | 'slope' | 'moisture' | 'elevation';

type RGB = [number, number, number];
const hex = (h: string): RGB => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
function ramp(stops: [number, string][], v: number): RGB {
  if (v <= stops[0][0]) return hex(stops[0][1]);
  for (let i = 1; i < stops.length; i++) {
    if (v <= stops[i][0]) return mix(hex(stops[i - 1][1]), hex(stops[i][1]), (v - stops[i - 1][0]) / (stops[i][0] - stops[i - 1][0]));
  }
  return hex(stops[stops.length - 1][1]);
}

/** Same colours and opacities as the map legend uses for each theme. */
export const THEME_OPACITY: Record<Exclude<BaseTheme, 'none'>, number> = { risk: 0.5, landcover: 0.62, slope: 0.6, moisture: 0.6, elevation: 0.62 };

function themeColor(theme: Exclude<BaseTheme, 'none'>, terrain: TerrainCell[], risks: CellRisk[]): (i: number) => RGB {
  switch (theme) {
    case 'risk': return (i) => hex(RISK_COLOR[risks[i]?.risk ?? 'low']);
    case 'landcover': return (i) => hex(LANDCOVER_COLOR[terrain[i].land_cover] ?? '#555555');
    case 'slope': { const c = themeRamp(theme, terrain); return (i) => c(terrain[i].slope_deg); }
    case 'moisture': { const c = themeRamp(theme, terrain); return (i) => c(terrain[i].soil_moisture); }
    case 'elevation': { const c = themeRamp(theme, terrain); return (i) => c(terrain[i].elevation_m); }
  }
}

/** Colour of a value of the themes that are measured, not classed. */
function themeRamp(theme: 'slope' | 'moisture' | 'elevation', terrain: TerrainCell[]): (v: number) => RGB {
  if (theme === 'slope') return (v) => ramp([[0, '#16222c'], [10, '#3b5568'], [20, '#8aa3b5'], [30, '#e8eef2']], v);
  if (theme === 'moisture') return (v) => ramp([[0.07, '#5a4630'], [0.14, '#5a6a64'], [0.22, '#3f7fb5'], [0.34, '#8cc4f0']], v);
  const [lo, hi] = elevationRange(terrain), stops = ELEVATION_STOPS.map((c, k) => [lo + ((hi - lo) * k) / (ELEVATION_STOPS.length - 1), c] as [number, string]);
  return (v) => ramp(stops, v);
}

function perCell(fn: (i: number) => RGB): HTMLCanvasElement {
  const cv = document.createElement('canvas');
  cv.width = GRID.cols; cv.height = GRID.rows;
  const ctx = cv.getContext('2d')!;
  const img = ctx.createImageData(GRID.cols, GRID.rows);
  for (let i = 0; i < GRID.rows * GRID.cols; i++) {
    const [r, g, b] = fn(i);
    img.data[i * 4] = r; img.data[i * 4 + 1] = g; img.data[i * 4 + 2] = b; img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return cv;
}

/**
 * The finished base image: dark ground tinted by land cover, the chosen theme at `opacity`,
 * then the relief. Returned canvas is relief resolution (several pixels per cell).
 */
export function composeBase(theme: BaseTheme, terrain: TerrainCell[], risks: CellRisk[], opacity?: number): HTMLCanvasElement {
  const shade = reliefOverlay(terrain);
  const cv = document.createElement('canvas');
  cv.width = shade.width; cv.height = shade.height;
  const ctx = cv.getContext('2d')!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  // ground: land cover, darkened and desaturated so overlays stay readable
  // ground: detailed natural colour (viz/ground.ts), darkened so overlays stay readable
  let detail: ReturnType<typeof groundDetail> | null = null;
  try { detail = groundDetail(terrain); } catch { detail = null; }
  if (detail) {
    ctx.drawImage(detail.color, 0, 0, cv.width, cv.height);
    ctx.fillStyle = 'rgba(8,10,14,0.2)';
    ctx.fillRect(0, 0, cv.width, cv.height);
  } else {
    const ground = perCell((i) => {
      const c = hex(LANDCOVER_COLOR[terrain[i].land_cover] ?? '#3a3b36');
      return mix(mix(c, [40, 46, 40], 0.45), [0, 0, 0], 0.42);
    });
    ctx.drawImage(ground, 0, 0, cv.width, cv.height);
  }
  if (theme !== 'none') {
    ctx.globalAlpha = opacity ?? THEME_OPACITY[theme];
    if (theme === 'risk') {
      // Low risk stays clear so the ground shows; elevated classes are tinted, the worst most strongly.
      const W: Record<string, number> = { low: 0, moderate: 0.5, high: 0.95, critical: 1 };
      const cv2 = perCell(themeColor(theme, terrain, risks));
      const c2 = cv2.getContext('2d')!;
      const img = c2.getImageData(0, 0, cv2.width, cv2.height);
      for (let i = 0; i < terrain.length; i++) img.data[i * 4 + 3] = 255 * (W[risks[i]?.risk ?? 'low'] ?? 0);
      c2.putImageData(img, 0, 0);
      ctx.globalAlpha = Math.min(1, (opacity ?? THEME_OPACITY.risk) * 1.5);
      ctx.drawImage(cv2, 0, 0, cv.width, cv.height);
    } else ctx.drawImage(perCell(themeColor(theme, terrain, risks)), 0, 0, cv.width, cv.height);
    ctx.globalAlpha = 1;
  }
  ctx.globalCompositeOperation = 'overlay';
  if (detail) { ctx.globalAlpha = 0.7; ctx.drawImage(detail.grain, 0, 0, cv.width, cv.height); }
  ctx.globalAlpha = 0.45;
  ctx.drawImage(shade, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
  return cv;
}

/** Weights of the four values round a place between the second and the third (Catmull-Rom: it passes through all of them). */
const cubic = (t: number) => [t * (-0.5 + t * (1 - 0.5 * t)), 1 + t * t * (-2.5 + 1.5 * t), t * (0.5 + t * (2 - 1.5 * t)), t * t * (-0.5 + 0.5 * t)];

/** One value per cell as a smooth field with k x k samples per cell. Every cell keeps its own value at its centre. */
export function smoothField(v: ArrayLike<number>, rows: number, cols: number, k: number): Float32Array {
  const w = cols * k, h = rows * k, mid = new Float32Array(rows * w), out = new Float32Array(h * w);
  const at = Array.from({ length: k }, (_, i) => { const t = (i + 0.5) / k - 0.5, c = Math.floor(t); return { c, W: cubic(t - c) }; });
  const inside = (i: number, n: number) => Math.min(n - 1, Math.max(0, i));
  for (let x = 0; x < w; x++) {
    const { c, W } = at[x % k], b = Math.floor(x / k) + c, q = [0, 1, 2, 3].map((i) => inside(b + i - 1, cols));
    for (let r = 0; r < rows; r++) { const o = r * cols; mid[r * w + x] = W[0] * v[o + q[0]] + W[1] * v[o + q[1]] + W[2] * v[o + q[2]] + W[3] * v[o + q[3]]; }
  }
  for (let y = 0; y < h; y++) {
    const { c, W } = at[y % k], b = Math.floor(y / k) + c, q = [0, 1, 2, 3].map((i) => inside(b + i - 1, rows) * w);
    for (let x = 0; x < w; x++) out[y * w + x] = W[0] * mid[q[0] + x] + W[1] * mid[q[1] + x] + W[2] * mid[q[2] + x] + W[3] * mid[q[3] + x];
  }
  return out;
}

const soft = (from: number, to: number, v: number) => { const t = Math.min(1, Math.max(0, (v - from) / (to - from))); return t * t * (3 - 2 * t); };

/**
 * A theme as a see-through layer over the aerial picture. Low risk stays clear, so that the forest shows; the classes above it
 * meet in soft edges at the model's own limits, and every cell has its true class at its centre.
 */
export function themeImage(theme: Exclude<BaseTheme, 'none'>, terrain: TerrainCell[], risks: CellRisk[], strength = 1, k = 8): HTMLCanvasElement {
  const { rows, cols } = GRID, cv = document.createElement('canvas');
  cv.width = cols * k; cv.height = rows * k;
  const ctx = cv.getContext('2d')!, img = ctx.createImageData(cv.width, cv.height), d = img.data, n = cv.width * cv.height;
  const put = (i: number, c: RGB, a: number) => { d[i * 4] = c[0]; d[i * 4 + 1] = c[1]; d[i * 4 + 2] = c[2]; d[i * 4 + 3] = 255 * a * strength; };
  if (theme === 'risk') {
    const f = smoothField(risks.map((r) => r.score), rows, cols, k), M = hex(RISK_COLOR.moderate), H = hex(RISK_COLOR.high), X = hex(RISK_COLOR.critical), e = 0.022;
    for (let i = 0; i < n; i++) {
      const v = f[i];
      if (v < RISK_FROM.moderate - e) continue;
      const m = soft(RISK_FROM.moderate - e, RISK_FROM.moderate + e, v), h = soft(RISK_FROM.high - e, RISK_FROM.high + e, v), x = soft(RISK_FROM.critical - e, RISK_FROM.critical + e, v);
      put(i, mix(mix(M, H, h), X, x), 0.3 * m + 0.22 * h + 0.12 * x);
    }
  } else if (theme === 'landcover') {
    // every class as a smooth field of its own; the strongest one wins, which rounds the corners of the cells
    const kinds = [...new Set(terrain.map((t) => t.land_cover))], fields = kinds.map((q) => smoothField(terrain.map((t) => (t.land_cover === q ? 1 : 0)), rows, cols, k)), colour = kinds.map((q) => hex(LANDCOVER_COLOR[q] ?? '#555555'));
    for (let i = 0; i < n; i++) { let b = 0; for (let q = 1; q < kinds.length; q++) if (fields[q][i] > fields[b][i]) b = q; put(i, colour[b], 0.52); }
  } else {
    const value = (t: TerrainCell) => (theme === 'slope' ? t.slope_deg : theme === 'moisture' ? t.soil_moisture : t.elevation_m), v = terrain.map(value), f = smoothField(v, rows, cols, k);
    // the colours are worked out for 256 steps between the lowest and the highest value
    const lo = Math.min(...v), hi = Math.max(...v), paint = themeRamp(theme, terrain), table = Array.from({ length: 256 }, (_, q) => paint(lo + ((hi - lo) * q) / 255));
    for (let i = 0; i < n; i++) put(i, table[Math.min(255, Math.max(0, Math.round(((f[i] - lo) / Math.max(hi - lo, 1e-9)) * 255)))], 0.55);
  }
  ctx.putImageData(img, 0, 0);
  return cv;
}

/** Slanted lines over the cells for which `on` is true, with rounded borders. Lines, not a pattern, so that they stay fine at every zoom. */
export function hatchLines(on: (i: number) => boolean, gap = 0.9): FeatureCollection<MultiLineString> {
  const { rows, cols } = GRID, k = 4, w = cols * k, f = smoothField(Array.from({ length: rows * cols }, (_, i) => (on(i) ? 1 : 0)), rows, cols, k), lines: [number, number][][] = [];
  const inside = (r: number, c: number) => r >= 0 && c >= 0 && r < rows && c < cols && f[Math.floor(r * k) * w + Math.floor(c * k)] > 0.5;
  for (let s = gap; s < rows + cols; s += gap) {
    let from: number | null = null;
    for (let c = Math.max(0, s - rows); c <= Math.min(cols, s) + 0.13; c += 0.12) {
      const yes = inside(s - c, c);
      if (yes && from === null) from = c;
      if (!yes && from !== null) { if (c - from > 0.3) lines.push([cellCorner(s - from, from), cellCorner(s - c + 0.12, c - 0.12)]); from = null; }
    }
  }
  return { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates: lines } }] };
}

/** Image corners for MapLibre: top-left, top-right, bottom-right, bottom-left. */
export function gridCorners(): [[number, number], [number, number], [number, number], [number, number]] {
  return [cellCorner(0, 0), cellCorner(0, GRID.cols), cellCorner(GRID.rows, GRID.cols), cellCorner(GRID.rows, 0)];
}

/** Contour lines every `step` metres, with every `majorEvery`-th line marked major. */
export function contourLines(terrain: TerrainCell[], step = 40, majorEvery = 5, k = 4): FeatureCollection<MultiLineString> {
  const dem = new Dem(terrain);
  const { w, h, z } = dem.resample(k);
  const features: Feature<MultiLineString>[] = [];
  const first = Math.ceil(dem.min / step) * step;
  for (let level = first; level <= dem.max; level += step) {
    const s = isoSegments(z, w, h, level);
    if (!s.length) continue;
    const lines: [number, number][][] = [];
    for (let i = 0; i < s.length; i += 4) {
      // sample (x, y) sits at cell position ((y + 0.5) / k, (x + 0.5) / k) measured from the grid's corner
      lines.push([cellCorner((s[i + 1] + 0.5) / k, (s[i] + 0.5) / k), cellCorner((s[i + 3] + 0.5) / k, (s[i + 2] + 0.5) / k)]);
    }
    features.push({ type: 'Feature', properties: { level, major: Math.round(level / step) % majorEvery === 0 }, geometry: { type: 'MultiLineString', coordinates: lines } });
  }
  return { type: 'FeatureCollection', features };
}
