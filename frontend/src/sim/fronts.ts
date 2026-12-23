// Separate fire areas: which cells are actively burning, how they group into fires, and which fire every
// cell is nearest to. Shared by the first dispatch (sim/response.ts) and the replanner (sim/replan.ts).
import { GRID } from '../config';
import { N, STEPS } from '../utils/spread';
import type { World } from './world';

const LINK: [number, number][] = [];
for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) if (dr || dc) LINK.push([dr, dc]);

/** Burning cells, plus reached cells that still border a cell the fire has not reached yet. */
export function activeCells(w: World, T: number): number[] {
  const { arrival, burnMin } = w.fire;
  const out: number[] = [];
  for (let u = 0; u < N; u++) {
    const a = arrival[u];
    if (a > T) continue;
    if (T < a + burnMin[u]) { out.push(u); continue; }
    const ur = Math.floor(u / GRID.cols), uc = u % GRID.cols;
    for (const [dr, dc] of STEPS) {
      const r = ur + dr, c = uc + dc;
      if (r < 0 || c < 0 || r >= GRID.rows || c >= GRID.cols) continue;
      const av = arrival[r * GRID.cols + c];
      if (T < av && av < Infinity) { out.push(u); break; }
    }
  }
  return out;
}

/** Cells within 2 cells of each other are one fire (a fire with a small gap is still one fire). */
export function components(cells: number[]): number[][] {
  const member = new Set(cells);
  const seen = new Set<number>();
  const comps: number[][] = [];
  for (const s of [...cells].sort((a, b) => a - b)) {
    if (seen.has(s)) continue;
    seen.add(s);
    const stack = [s], members = [s];
    while (stack.length) {
      const u = stack.pop()!;
      const r = Math.floor(u / GRID.cols), c = u % GRID.cols;
      for (const [dr, dc] of LINK) {
        const rr = r + dr, cc = c + dc;
        if (rr < 0 || cc < 0 || rr >= GRID.rows || cc >= GRID.cols) continue;
        const v = rr * GRID.cols + cc;
        if (member.has(v) && !seen.has(v)) { seen.add(v); stack.push(v); members.push(v); }
      }
    }
    comps.push(members.sort((a, b) => a - b));
  }
  return comps;
}

/** Labels every cell with its nearest fire area (multi-source breadth-first search). */
export function attribute(comps: number[][]): Int32Array {
  const label = new Int32Array(N).fill(-1);
  let frontier: number[] = [];
  comps.forEach((comp, i) => { for (const k of comp) { label[k] = i; frontier.push(k); } });
  while (frontier.length) {
    const next: number[] = [];
    for (const u of frontier) {
      const r = Math.floor(u / GRID.cols), c = u % GRID.cols;
      for (const [dr, dc] of STEPS) {
        const rr = r + dr, cc = c + dc;
        if (rr < 0 || cc < 0 || rr >= GRID.rows || cc >= GRID.cols) continue;
        const v = rr * GRID.cols + cc;
        if (label[v] === -1) { label[v] = label[u]; next.push(v); }
      }
    }
    frontier = next;
  }
  return label;
}

/**
 * The fire area a dispatch for `target` may plan around: cells nearest to the fire the alert came from.
 * Keeps a first dispatch from planning around a fire nobody has reported yet. null when no fire is active.
 */
export function ownFireMask(w: World, T: number, target: [number, number]): Int32Array | null {
  const comps = components(activeCells(w, T));
  if (!comps.length) return null;
  let best = 0, bd = Infinity;
  comps.forEach((comp, i) => {
    for (const k of comp) {
      const d = Math.hypot(Math.floor(k / GRID.cols) - target[0], (k % GRID.cols) - target[1]);
      if (d < bd) { bd = d; best = i; }
    }
  });
  const label = attribute(comps);
  for (let k = 0; k < N; k++) label[k] = label[k] === best ? 1 : 0;
  return label;
}
