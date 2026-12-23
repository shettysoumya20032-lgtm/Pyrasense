// Shared helpers for the 3D simulation view.
// World units: 1 unit = one grid cell (100 m in the demo and the Nilgiris database). x runs east (cols), z runs south (rows),
// y is up. Elevation is exaggerated a little so the ridges read at a glance.
import * as THREE from 'three';
import type { TerrainCell } from '../types';
import { GRID } from '../config';

/** Grid size, read from the shared config when the 3D view loads. */
export const ROWS = GRID.rows;
export const COLS = GRID.cols;
export const HALF_R = ROWS / 2;
export const HALF_C = COLS / 2;
/** World units per metre of elevation: one cell is GRID.cellMeters wide, with 1.35x vertical exaggeration. */
export const V_SCALE = 1.35 / GRID.cellMeters;

export const toX = (col: number) => col + 0.5 - HALF_C;
export const toZ = (row: number) => row + 0.5 - HALF_R;
export const toCol = (x: number) => x + HALF_C - 0.5;
export const toRow = (z: number) => z + HALF_R - 0.5;

/** Terrain height per cell, sampled bilinearly between cell centres. */
export class HeightField {
  readonly h = new Float32Array(ROWS * COLS);
  readonly maxH: number;
  constructor(terrain: TerrainCell[]) {
    let minE = Infinity;
    for (const t of terrain) minE = Math.min(minE, t.elevation_m);
    let maxH = 0;
    for (const t of terrain) {
      const v = (t.elevation_m - minE) * V_SCALE - (t.land_cover === 'water' ? 0.3 : 0);
      if (t.row < 0 || t.col < 0 || t.row >= ROWS || t.col >= COLS) continue;
      this.h[t.row * COLS + t.col] = v;
      maxH = Math.max(maxH, v);
    }
    this.maxH = maxH;
  }
  /** Height at fractional (row, col), both measured between cell centres. */
  at(row: number, col: number): number {
    const r = Math.min(ROWS - 1, Math.max(0, row)), c = Math.min(COLS - 1, Math.max(0, col));
    const r0 = Math.floor(r), c0 = Math.floor(c);
    const r1 = Math.min(ROWS - 1, r0 + 1), c1 = Math.min(COLS - 1, c0 + 1);
    const fr = r - r0, fc = c - c0, h = this.h;
    const a = h[r0 * COLS + c0] * (1 - fc) + h[r0 * COLS + c1] * fc;
    const b = h[r1 * COLS + c0] * (1 - fc) + h[r1 * COLS + c1] * fc;
    return a * (1 - fr) + b * fr;
  }
  atXZ(x: number, z: number) { return this.at(toRow(z), toCol(x)); }
  /** Surface normal at (x, z), for laying flat things on slopes. */
  normalXZ(x: number, z: number, out = new THREE.Vector3()) {
    const e = 0.5;
    const dx = (this.atXZ(x + e, z) - this.atXZ(x - e, z)) / (2 * e);
    const dz = (this.atXZ(x, z + e) - this.atXZ(x, z - e)) / (2 * e);
    return out.set(-dx, 1, -dz).normalize();
  }
}

/** Small deterministic random generator, so the forest looks the same every load. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hash2(a: number, b: number) {
  let h = Math.imul(a, 374761393) + Math.imul(b, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const matCache = new Map<string, THREE.MeshStandardMaterial>();
/** Shared flat-shaded material, one per colour. */
export function flat(color: string, opts: { emissive?: string; rough?: number } = {}) {
  const key = `${color}|${opts.emissive ?? ''}|${opts.rough ?? 0.85}`;
  let m = matCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, roughness: opts.rough ?? 0.85, metalness: 0, flatShading: true });
    if (opts.emissive) { m.emissive = new THREE.Color(opts.emissive); m.emissiveIntensity = 1; }
    matCache.set(key, m);
  }
  return m;
}
export function clearMaterialCache() {
  for (const m of matCache.values()) m.dispose();
  matCache.clear();
}

/** Text label that floats above a 3D object (rendered as HTML by CSS2DRenderer). */
export function labelEl(text: string, color: string) {
  const el = document.createElement('div');
  el.className = 'mk-label three-label';
  el.textContent = text;
  el.style.color = color;
  return el;
}

export const smooth = (k: number, dt: number) => 1 - Math.exp(-k * dt);
export const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
