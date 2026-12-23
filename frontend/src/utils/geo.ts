import { GRID } from '../config';

// Approximate degrees per 100 m at the study-area latitude. Real data uses
// EPSG:32643; the backend should send cell polygons in EPSG:4326 later.
const LAT_PER_CELL = GRID.cellMeters / 110_574;
const LON_PER_CELL = GRID.cellMeters / (111_320 * Math.cos((GRID.center[1] * Math.PI) / 180));

const WEST = GRID.center[0] - (GRID.cols / 2) * LON_PER_CELL;
const NORTH = GRID.center[1] + (GRID.rows / 2) * LAT_PER_CELL;

export const BOUNDS: [[number, number], [number, number]] = [
  [WEST, NORTH - GRID.rows * LAT_PER_CELL],
  [WEST + GRID.cols * LON_PER_CELL, NORTH],
];

export function cellCorner(row: number, col: number): [number, number] {
  return [WEST + col * LON_PER_CELL, NORTH - row * LAT_PER_CELL];
}

export function cellCenter(row: number, col: number): [number, number] {
  return [WEST + (col + 0.5) * LON_PER_CELL, NORTH - (row + 0.5) * LAT_PER_CELL];
}

export function cellPolygon(row: number, col: number, size = 1): [number, number][] {
  const [x0, y0] = cellCorner(row, col);
  const x1 = x0 + size * LON_PER_CELL;
  const y1 = y0 - size * LAT_PER_CELL;
  return [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
}

export function lngLatToCell(lng: number, lat: number): { row: number; col: number } | null {
  const col = Math.floor((lng - WEST) / LON_PER_CELL);
  const row = Math.floor((NORTH - lat) / LAT_PER_CELL);
  if (row < 0 || col < 0 || row >= GRID.rows || col >= GRID.cols) return null;
  return { row, col };
}

/** Straight-line distance between two cells in km. */
export function cellDistanceKm(a: [number, number], b: [number, number]): number {
  return (Math.hypot(a[0] - b[0], a[1] - b[1]) * GRID.cellMeters) / 1000;
}

export const cellIndex = (row: number, col: number) => row * GRID.cols + col;

export function compass(deg: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return dirs[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
}
