// The simulation's arrival times without gaps, so that a fire front can be drawn as one smooth edge. Used by the 3D landscape
// (render/burn.ts) and by the 2D map (components/maps/fireLayer.ts), which must not load three.js.

/** Minutes before the end of the known times within which a front counts as still moving, and the minutes per cell of a fire that has only just begun. */
const LATE = 45, PACE = 30;
/**
 * Arrival times without gaps. Cells the fire never reaches take the mean of their neighbours, so the front has no dents beside them.
 * Where it still moved when the known times end, the cells ahead take the time it would need at its last pace, and in any case one
 * after that end, for it had not got there by then: otherwise there would be no front, and no flames, at the moment a run stops.
 */
export function fillGaps(arrival: ArrayLike<number>, rows: number, cols: number, rounds = 3): { time: Float32Array; known: Uint8Array } {
  const n = rows * cols, time = new Float32Array(n).fill(1e6), known = new Uint8Array(n);
  let have = new Uint8Array(n);
  let last = -Infinity;
  for (let k = 0; k < n; k++) if (Number.isFinite(arrival[k])) { time[k] = arrival[k]; known[k] = have[k] = 1; last = Math.max(last, arrival[k]); }
  /** Calls f with every reached neighbour of a cell and its distance in cells. */
  const round = (r: number, c: number, f: (k: number, far: number) => void) => {
    for (let y = Math.max(0, r - 1); y <= Math.min(rows - 1, r + 1); y++) for (let x = Math.max(0, c - 1); x <= Math.min(cols - 1, c + 1); x++) if ((y !== r || x !== c) && known[y * cols + x]) f(y * cols + x, y !== r && x !== c ? Math.SQRT2 : 1);
  };
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const k = r * cols + c;
    let ahead = -Infinity;
    if (!known[k]) round(r, c, (q, far) => {
      if (time[q] < last - LATE) return;
      let pace = 0;
      round(Math.floor(q / cols), q % cols, (p, d) => { pace = Math.max(pace, (time[q] - time[p]) / d); });
      ahead = Math.max(ahead, time[q] + far * Math.max(pace > 0 ? Math.min(70, pace) : PACE, 2.2 * (last - time[q] + 2)));
    });
    if (ahead > 0) { time[k] = ahead; have[k] = 1; }
  }
  for (let q = 0; q < rounds; q++) {
    const next = have.slice();
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const k = r * cols + c;
      if (have[k]) continue;
      let s = 0, w = 0;
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
        const y = r + dr, x = c + dc;
        if (y < 0 || x < 0 || y >= rows || x >= cols || !have[y * cols + x]) continue;
        const v = dr && dc ? 0.7 : 1; s += time[y * cols + x] * v; w += v;
      }
      if (w > 0) { time[k] = s / w; next[k] = 1; }
    }
    have = next;
  }
  return { time, known };
}
