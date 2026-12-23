// One Earth for the whole page: the opening flies with it, the closing section borrows it.
import { EarthStage } from './EarthStage';
import { webglAvailable } from '../topo';

export type { EarthStage, FrameInfo, Place } from './EarthStage';
let stage: EarthStage | null = null;
let users = 0;

/** The shared stage, created on first use. Null when this browser cannot draw WebGL. */
export function takeEarth(): EarthStage | null {
  if (!stage && webglAvailable()) {
    try {
      stage = new EarthStage({ small: Math.min(window.innerWidth, window.innerHeight) < 700, reduced: window.matchMedia('(prefers-reduced-motion: reduce)').matches });
    } catch (e) { console.warn('[earth] 3D is not available', e); }
  }
  if (import.meta.env.DEV) (window as unknown as { __earth: unknown }).__earth = stage; // tuning only
  if (stage) users++;
  return stage;
}

/** Call when a section no longer needs it; the last one out frees the graphics memory. */
export function releaseEarth() {
  users = Math.max(0, users - 1);
  // wait a moment: React's development double-mount releases and takes it straight back
  setTimeout(() => { if (!users && stage) { stage.destroy(); stage = null; } }, 400);
}
