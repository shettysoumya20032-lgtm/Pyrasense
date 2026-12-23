// Simulated satellite overpasses (Part S.7). Twice-daily Terra and Aqua style
// passes look at the grid in about 1 km blocks. Cloud can hide a whole pass.
// These detections are kept apart from the real FIRMS archive.
import { GRID } from '../config';
import { PARAMS } from './params';
import { rng } from './rng';
import type { SatDetection } from './types';
import { emit, utcAt, type World } from './world';

/** Overpasses inside the step [t0, t1) minutes. Returns new detections. */
export function satellitePasses(w: World, t0: number, t1: number): SatDetection[] {
  const S = PARAMS.satellite;
  const out: SatDetection[] = [];
  const dayMs = 86_400_000;
  const startDay = Math.floor((w.startMs + t0 * 60_000) / dayMs);
  const endDay = Math.floor((w.startMs + t1 * 60_000) / dayMs);
  for (let day = startDay; day <= endDay; day++) {
    S.passes.forEach((p, i) => {
      const ms = day * dayMs + p.utc_min * 60_000;
      const tm = (ms - w.startMs) / 60_000;
      if (tm < t0 || tm >= t1) return;
      const passIndex = day * S.passes.length + i;
      const g = rng(w.seed, 'satellite', passIndex);
      if (g.random() < S.cloud_p) {
        emit(w, 'satellite_pass', 'satellite', `${p.satellite} overpass: cloud cover, nothing visible`);
        return;
      }
      const found: SatDetection[] = [];
      for (let r0 = 0; r0 < GRID.rows; r0 += S.block) {
        for (let c0 = 0; c0 < GRID.cols; c0 += S.block) {
          const r1 = Math.min(GRID.rows - 1, r0 + S.block - 1), c1 = Math.min(GRID.cols - 1, c0 + S.block - 1);
          let B = 0;
          for (const k of w.burning) {
            const r = Math.floor(k / GRID.cols), c = k % GRID.cols;
            if (r >= r0 && r <= r1 && c >= c0 && c <= c1) B++;
          }
          if (B < S.min_burning) continue;
          const gb = rng(w.seed, 'satellite', passIndex, r0 * GRID.cols + c0);
          if (gb.random() >= Math.min(0.95, 0.3 + 0.05 * B)) continue;
          const det: SatDetection = {
            id: `SAT-${String(w.sat.length + found.length + 1).padStart(2, '0')}`,
            tick: w.tick, t_min: w.tick * 10, utc: utcAt(w, tm), satellite: p.satellite,
            row: Math.floor((r0 + r1) / 2), col: Math.floor((c0 + c1) / 2), footprint: [r0, c0, r1, c1],
            confidence_pct: Math.round(Math.min(95, Math.max(30, 30 + 4 * B))),
            frp_mw: +(0.8 * B * gb.uniform(0.8, 1.2)).toFixed(1),
          };
          found.push(det);
        }
      }
      if (!found.length) emit(w, 'satellite_pass', 'satellite', `${p.satellite} overpass: clear sky, no fire detected`);
      for (const d of found) {
        emit(w, 'satellite_detection', 'satellite', `${d.satellite} detects a thermal anomaly in the 1 km block around ${d.row}, ${d.col} (${d.confidence_pct}%)`,
          { entity_id: d.id, row: d.row, col: d.col });
      }
      w.sat.push(...found);
      out.push(...found);
    });
  }
  return out;
}
