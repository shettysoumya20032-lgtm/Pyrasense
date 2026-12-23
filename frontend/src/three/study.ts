// Where the study area lies on the mapped landscape of the Nilgiris. Kept small: the command centre needs it to decide which
// 3D view there is before it loads either.
import { DEPTH, fromLatLon, WIDTH } from '../nilgiris/region';
import type { Study } from '../nilgiris/render/burn';

/** UTM zone 43N coordinates of the region's middle; the study area's cells lie on whole hundreds of metres there. */
const E0 = 677190, N0 = 1265900;

/** The study area in the region, from its centre (longitude, latitude). Its edges snap to the 100 m grid the data was made on. */
export function studyAt(center: [number, number], rows: number, cols: number, cell: number): Study {
  const p = fromLatLon(center[1], center[0]), west = Math.round((p.x - (cols * cell) / 2 + E0) / cell) * cell, north = Math.round((N0 - p.z + (rows * cell) / 2) / cell) * cell;
  return { x: west - E0, z: N0 - north, rows, cols, cell };
}
export const xOf = (s: Study, col: number) => s.x + (col + 0.5) * s.cell;
export const zOf = (s: Study, row: number) => s.z + (row + 0.5) * s.cell;
/** Does the study area lie well inside the mapped region? */
export const covered = (s: Study) => s.x > -WIDTH / 2 + 2000 && s.z > -DEPTH / 2 + 2000 && s.x + s.cols * s.cell < WIDTH / 2 - 2000 && s.z + s.rows * s.cell < DEPTH / 2 - 2000;
