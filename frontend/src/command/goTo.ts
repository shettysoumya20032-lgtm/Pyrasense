// Where the maps of the command centre look. Panels, buttons and opening pages name a place here; the 2D map and the 3D view
// both follow, so that switching between them keeps the place.
import type { View3D } from '../three/scene3d';

export interface Place {
  row: number; col: number;
  /** cells across that should be in the picture */
  reach: number;
  /** zoom of the 2D map, if the reach is not to decide it */
  zoom?: number;
}

let place: Place | null = null, turn = 0, asked = -Infinity;
const subs = new Set<() => void>(), done = new WeakMap<object, number>();

/** null: the whole study area. */
export function lookAt(p: Place | null) { place = p; turn++; for (const f of subs) f(); }

/** "Show me this cell" from a panel. */
export function goTo(row: number, col: number, zoom?: number) { asked = performance.now(); lookAt({ row, col, reach: 2.2, zoom }); }

/** A panel named a place a moment ago: a page that opens now keeps it. */
export const justAsked = () => performance.now() - asked < 400;

/** Calls `go` with each new place, and at once if `map` has not followed the present one yet. */
export function followPlace(map: object, go: (p: Place | null) => void): () => void {
  const f = () => { if (done.get(map) !== turn) { done.set(map, turn); go(place); } };
  subs.add(f);
  f();
  return () => { subs.delete(f); };
}

export const follow3D = (v: View3D) => followPlace(v, (p) => { if (p) v.goTo?.(p.row, p.col, p.reach); else v.resetView(); });
