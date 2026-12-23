// Chooses the 3D view: the realistic landscape where the study area lies in the mapped Nilgiris, the plain model elsewhere
// (demo data, test grids, other regions). If the landscape's files are missing, the plain model still works.
import { GRID, GRID_OVERRIDDEN } from '../config';
import { sourceInfo } from '../services/source';
import type { SimInputs } from '../sim/world';
import type { Landscape } from './landscape';
import type { View3D } from './scene3d';
import { covered, studyAt } from './study';

/** Is there a mapped landscape for the current study area? */
export const mapped = () => { const s = sourceInfo(); return s.kind === 'database' && s.terrainReal && !GRID_OVERRIDDEN && GRID.cellMeters === 100 && covered(studyAt(GRID.center, GRID.rows, GRID.cols, GRID.cellMeters)); };

// The landscape takes seconds to load, and the live simulation and the map pages show the same one. It is kept for a while
// after a page has closed it, then freed.
const KEEP = 25_000;
let kept: { view: Landscape; timer: number } | null = null;
const drop = () => { if (kept) { window.clearTimeout(kept.timer); kept.view.dispose(); kept = null; } };

/** Opens the right view. wanted: false once nobody waits for it any more. The result says whether it is the real landscape. */
export async function openView(host: HTMLElement, inputs: SimInputs, progress: (done: number) => void, wanted: () => boolean): Promise<{ view: View3D; real: boolean }> {
  if (mapped()) {
    if (kept && kept.view.alive && kept.view.terrain === inputs.terrain) {
      const { view, timer } = kept;
      window.clearTimeout(timer); kept = null;
      view.attach(host, inputs);
      return { view, real: true };
    }
    drop();
    try {
      const { Landscape } = await import('./landscape');
      return { view: await Landscape.open(host, inputs, progress, wanted), real: true };
    } catch (e) {
      if (!wanted()) throw e;
      console.warn('The realistic landscape could not be opened; the plain 3D model is shown instead.', e);
    }
  }
  const { Scene3D } = await import('./scene3d');
  return { view: new Scene3D(host, inputs), real: false };
}

/** Closes a view. The landscape waits a little in case another page asks for it. */
export function closeView(view: View3D) {
  const l = view as Landscape;
  if (typeof l.detach !== 'function' || !l.alive) { view.dispose(); return; }
  drop();
  l.detach();
  kept = { view: l, timer: window.setTimeout(drop, KEEP) };
}
