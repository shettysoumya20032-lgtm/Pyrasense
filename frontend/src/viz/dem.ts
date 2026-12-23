// Shared relief maths for the real elevation grid: smooth interpolation, hillshade and contour lines.
// Used by the story's 3D topographic stage and by the command centre's 2D relief base map.
// Nothing here adds detail that is not in the data: values between cell centres are interpolated
// (Catmull-Rom), which is a drawing choice, not a measurement.
import { GRID } from '../config';

export class Dem {
  readonly rows: number;
  readonly cols: number;
  /** Elevation in metres at cell centres, row-major. */
  readonly z: Float32Array;
  readonly min: number;
  readonly max: number;

  constructor(cells: readonly { elevation_m: number }[], rows = GRID.rows, cols = GRID.cols) {
    this.rows = rows;
    this.cols = cols;
    this.z = new Float32Array(rows * cols);
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < rows * cols; i++) {
      const v = cells[i]?.elevation_m;
      const e = Number.isFinite(v) ? (v as number) : NaN;
      this.z[i] = e;
      if (e < lo) lo = e;
      if (e > hi) hi = e;
    }
    if (!Number.isFinite(lo)) { lo = 0; hi = 1; }
    // a missing value takes the area's lowest height, so it never draws a spike
    for (let i = 0; i < this.z.length; i++) if (!Number.isFinite(this.z[i])) this.z[i] = lo;
    this.min = lo;
    this.max = hi - lo < 1 ? lo + 1 : hi;
  }

  private v(r: number, c: number) {
    const rr = r < 0 ? 0 : r >= this.rows ? this.rows - 1 : r;
    const cc = c < 0 ? 0 : c >= this.cols ? this.cols - 1 : c;
    return this.z[rr * this.cols + cc];
  }

  /** Elevation at a fractional position, in cell units measured from cell centres (row 0.0 = centre of row 0). */
  at(r: number, c: number): number {
    const r0 = Math.floor(r), c0 = Math.floor(c);
    const tr = r - r0, tc = c - c0;
    const row = (rr: number) => cr(this.v(rr, c0 - 1), this.v(rr, c0), this.v(rr, c0 + 1), this.v(rr, c0 + 2), tc);
    const out = cr(row(r0 - 1), row(r0), row(r0 + 1), row(r0 + 2), tr);
    // Catmull-Rom can overshoot a little; keep inside the data range
    return out < this.min ? this.min : out > this.max ? this.max : out;
  }

  /** The grid resampled k times finer. Sample (y, x) sits at cell position ((y + 0.5) / k - 0.5, (x + 0.5) / k - 0.5). */
  resample(k: number): { w: number; h: number; z: Float32Array } {
    const w = this.cols * k, h = this.rows * k;
    const z = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      const r = (y + 0.5) / k - 0.5;
      for (let x = 0; x < w; x++) z[y * w + x] = this.at(r, (x + 0.5) / k - 0.5);
    }
    return { w, h, z };
  }
}

function cr(p0: number, p1: number, p2: number, p3: number, t: number) {
  return p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)));
}

/**
 * Hillshade (0 = full shadow, 1 = full light) of a sampled grid.
 * `spacing` is metres between samples; light from azimuth `az` (degrees clockwise from north) at altitude `alt`.
 */
export function hillshade(z: Float32Array, w: number, h: number, spacing: number, az = 315, alt = 42, exag = 1.6): Float32Array {
  const out = new Float32Array(w * h);
  const zen = ((90 - alt) * Math.PI) / 180;
  const azr = ((360 - az + 90) * Math.PI) / 180;
  const at = (x: number, y: number) => z[(y < 0 ? 0 : y >= h ? h - 1 : y) * w + (x < 0 ? 0 : x >= w ? w - 1 : x)];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // Horn's method
      const a = at(x - 1, y - 1), b = at(x, y - 1), c = at(x + 1, y - 1);
      const d = at(x - 1, y), f = at(x + 1, y);
      const g = at(x - 1, y + 1), hh = at(x, y + 1), i = at(x + 1, y + 1);
      const dzdx = (((c + 2 * f + i) - (a + 2 * d + g)) / (8 * spacing)) * exag;
      const dzdy = (((g + 2 * hh + i) - (a + 2 * b + c)) / (8 * spacing)) * exag;
      const slope = Math.atan(Math.hypot(dzdx, dzdy));
      const aspect = Math.atan2(dzdy, -dzdx);
      const v = Math.cos(zen) * Math.cos(slope) + Math.sin(zen) * Math.sin(slope) * Math.cos(azr - aspect);
      out[y * w + x] = v < 0 ? 0 : v;
    }
  }
  return out;
}

/** Contour levels every `step` metres inside [min, max]. */
export function contourLevels(min: number, max: number, step: number): number[] {
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max; v += step) out.push(v);
  return out;
}

/**
 * Marching squares: line segments [x0, y0, x1, y1] (in sample coordinates, sample centres at integers)
 * where the surface crosses `level`.
 */
export function isoSegments(z: Float32Array, w: number, h: number, level: number): number[] {
  const seg: number[] = [];
  const lerp = (a: number, b: number) => (level - a) / (b - a);
  for (let y = 0; y < h - 1; y++) {
    for (let x = 0; x < w - 1; x++) {
      const tl = z[y * w + x], tr = z[y * w + x + 1], br = z[(y + 1) * w + x + 1], bl = z[(y + 1) * w + x];
      let code = 0;
      if (tl >= level) code |= 8;
      if (tr >= level) code |= 4;
      if (br >= level) code |= 2;
      if (bl >= level) code |= 1;
      if (code === 0 || code === 15) continue;
      const T: [number, number] = [x + lerp(tl, tr), y];
      const R: [number, number] = [x + 1, y + lerp(tr, br)];
      const B: [number, number] = [x + lerp(bl, br), y + 1];
      const L: [number, number] = [x, y + lerp(tl, bl)];
      const add = (p: [number, number], q: [number, number]) => seg.push(p[0], p[1], q[0], q[1]);
      switch (code) {
        case 1: case 14: add(L, B); break;
        case 2: case 13: add(B, R); break;
        case 3: case 12: add(L, R); break;
        case 4: case 11: add(T, R); break;
        case 6: case 9: add(T, B); break;
        case 7: case 8: add(L, T); break;
        case 5: { const mid = (tl + tr + br + bl) / 4; if (mid >= level) { add(L, T); add(B, R); } else { add(L, B); add(T, R); } break; }
        case 10: { const mid = (tl + tr + br + bl) / 4; if (mid >= level) { add(T, R); add(L, B); } else { add(L, T); add(B, R); } break; }
      }
    }
  }
  return seg;
}
