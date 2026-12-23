// The "free area" is the part of the full-screen map that no floating panel covers.
// The 2D map frames the study area inside it, and the 3D view centres its camera on it.

export interface Insets { top: number; right: number; bottom: number; left: number }

const ZERO: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
let current: Insets = ZERO;
const subs = new Set<(i: Insets) => void>();

export function freeInsets(): Insets { return current; }

export function setFreeInsets(i: Insets) {
  if (i.top === current.top && i.right === current.right && i.bottom === current.bottom && i.left === current.left) return;
  current = i;
  for (const f of subs) f(i);
}

export function onFreeInsets(f: (i: Insets) => void): () => void {
  subs.add(f);
  return () => { subs.delete(f); };
}

/** Buttons, chips and cards that stand in the free area, in window pixels. Names on the maps keep clear of them. */
export const solidBoxes = () => Array.from(document.querySelectorAll('[data-map-root] [data-solid]'), (e) => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; }).filter((b) => b.r > b.l);
