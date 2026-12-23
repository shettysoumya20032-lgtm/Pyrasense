export const APP_NAME = 'PYRASENSE';
export const APP_TAGLINE = 'See the signals before the flames.';

// Study-area grid. Defaults match the official 64 x 64 / 100 m grid; with the database the
// values come from its scenarios row (applyStudyArea). With demo data the cells are
// generated locally, so the geography is approximate.
// Every part of the app (simulation, 2D map, 3D view, story) reads the grid size from
// here, so a study area of a different size only needs these numbers changed.
export const GRID = {
  rows: 64,
  cols: 64,
  cellMeters: 100,
  center: [76.46, 11.5] as [number, number], // lon, lat
  regionLabel: 'Nilgiris study area, 6.4 km square',
};

// Development only: open the app with ?grid=48x80 to test a study area of another size.
// The demo data is regenerated to fit; nothing changes in a production build.
if (import.meta.env?.DEV) {
  const m = /[?&]grid=(\d{1,3})x(\d{1,3})/.exec(globalThis.location?.search ?? '');
  if (m) {
    GRID.rows = Math.max(8, Math.min(256, +m[1]));
    GRID.cols = Math.max(8, Math.min(256, +m[2]));
    GRID.regionLabel = `Test grid ${GRID.rows} × ${GRID.cols}`;
  }
}

/** Demo ignition used by the Scenario Lab and the story: in the south of the study area, kept inside smaller test grids. */
const demoIgnition = (): [number, number] => [Math.min(48, GRID.rows - 2), Math.min(32, Math.floor(GRID.cols / 2))];
export let DEFAULT_IGNITION: [number, number] = demoIgnition();

/** Number of cells, and the index of (row, col) in row-major per-cell arrays. */
export const cellCount = () => GRID.rows * GRID.cols;
export const cellIndex = (row: number, col: number) => row * GRID.cols + col;
export const inGrid = (row: number, col: number) => row >= 0 && col >= 0 && row < GRID.rows && col < GRID.cols;
/** Pull a (possibly fractional) position inside the grid. */
export function clampToGrid<T extends number>(row: T, col: T): [number, number] {
  return [Math.min(GRID.rows - 0.5, Math.max(0, row)), Math.min(GRID.cols - 0.5, Math.max(0, col))];
}

// Replay window of the weather series (hours) and the "now" index. These defaults match
// the demo data; with the database they are set from its scenario row before the app
// loads (see services/source.ts), so they are `let` (ES modules export live bindings).
export let HOURS = 72;
export let NOW_INDEX = 62;
export let SERIES_START_UTC = Date.UTC(2021, 2, 12, 0, 0, 0);

/** True when the dev URL asks for a test grid (?grid=40x90); the database grid then does not apply. */
export const GRID_OVERRIDDEN = !!(import.meta.env?.DEV && /[?&]grid=\d/.test(globalThis.location?.search ?? ''));

/** Called once, before the app's modules load, with the study area from the database. */
export function applyStudyArea(a: {
  rows: number; cols: number; cellMeters: number; center: [number, number]; label: string;
  windowStartUtc: string; windowHours: number; nowIndex: number;
}) {
  if (!GRID_OVERRIDDEN) {
    GRID.rows = a.rows;
    GRID.cols = a.cols;
    GRID.cellMeters = a.cellMeters;
    GRID.center = a.center;
    GRID.regionLabel = a.label;
  }
  DEFAULT_IGNITION = demoIgnition();
  const start = Date.parse(a.windowStartUtc);
  if (Number.isFinite(start)) SERIES_START_UTC = start;
  HOURS = Math.max(2, a.windowHours);
  NOW_INDEX = Math.min(HOURS - 1, Math.max(0, a.nowIndex));
}

/**
 * Where data comes from. 'database' (default): the SQLite database, served by the local
 * Vite server (server/pyrasenseDb.mjs); falls back to the built-in demo data, clearly
 * labelled, if it cannot be reached. 'online' (npm run build:online): a copy of the database's contents
 * inside the build, for a web host that only sends files. 'mock': always the built-in demo data.
 */
export const DATA_SOURCE: 'database' | 'online' | 'mock' = import.meta.env.VITE_DATA_SOURCE === 'mock' ? 'mock' : import.meta.env.MODE === 'online' ? 'online' : 'database';
