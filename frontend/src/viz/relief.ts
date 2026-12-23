// Shaded relief for flat maps.
// The 100 m elevation grid is upsampled with Catmull-Rom (viz/dem.ts) and hillshaded, giving a grey image
// where 128 is flat ground, lighter is a slope facing the light (north-west) and darker faces away.
// Drawn with the 'overlay' blend on top of any per-cell colour layer, it adds the shape of the land
// without changing what the colours mean. Results are cached per study area and resolution.
import { Dem, hillshade } from './dem';
import { GRID } from '../config';

const cache = new Map<string, HTMLCanvasElement>();

const ALT = 42; // light altitude, degrees
const FLAT = Math.cos(((90 - ALT) * Math.PI) / 180); // hillshade value of level ground

/** Pixels per cell that give a sharp relief at typical map sizes without a slow first build. */
export function reliefScale(): number {
  return Math.max(4, Math.min(12, Math.round(768 / Math.max(GRID.rows, GRID.cols))));
}

/**
 * Grey relief canvas, `k` pixels per cell, for blending with 'overlay'.
 * `exag` exaggerates the slopes so gentle relief still reads.
 */
export function reliefOverlay(terrain: readonly { elevation_m: number }[], k = reliefScale(), exag = 2.0): HTMLCanvasElement {
  const n = terrain.length;
  const key = `${GRID.rows}x${GRID.cols}/${GRID.cellMeters}/${k}/${exag}/${n}/${terrain[0]?.elevation_m}/${terrain[n >> 1]?.elevation_m}/${terrain[n - 1]?.elevation_m}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const dem = new Dem(terrain);
  const { w, h, z } = dem.resample(k);
  const hs = hillshade(z, w, h, GRID.cellMeters / k, 315, ALT, exag);
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d')!;
  const img = ctx.createImageData(w, h);
  for (let i = 0; i < w * h; i++) {
    const v = Math.max(0, Math.min(255, 128 + (hs[i] - FLAT) * 250));
    img.data[i * 4] = v; img.data[i * 4 + 1] = v; img.data[i * 4 + 2] = v; img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  cache.set(key, cv);
  return cv;
}

/**
 * A finished colour relief: `colors` (one canvas pixel per cell, any per-cell layer) scaled up smoothly
 * and shaded by the relief. Used as the command centre's base map image.
 */
export function colorRelief(colors: HTMLCanvasElement, terrain: readonly { elevation_m: number }[], strength = 0.9): HTMLCanvasElement {
  const shade = reliefOverlay(terrain);
  const cv = document.createElement('canvas');
  cv.width = shade.width; cv.height = shade.height;
  const ctx = cv.getContext('2d')!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(colors, 0, 0, cv.width, cv.height);
  ctx.globalCompositeOperation = 'overlay';
  ctx.globalAlpha = strength;
  ctx.drawImage(shade, 0, 0);
  return cv;
}
