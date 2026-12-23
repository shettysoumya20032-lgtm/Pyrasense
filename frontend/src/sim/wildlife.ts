// Simulated animal herds (Part S.4). A herd is one agent with a position,
// heading and state. Herds flee from fire and from smoke drifting downwind,
// react to people and predators, and otherwise wander around a home range.
import { clampToGrid, GRID } from '../config';
import { PARAMS } from './params';
import { rng } from './rng';
import type { Disturbance, HerdDef, HerdState, HerdView, TickWeather } from './types';
import { emit, inPolygon, shortSpecies, type HerdRT, type World } from './world';

const RAD = Math.PI / 180;
const norm360 = (d: number) => ((d % 360) + 360) % 360;
/** Compass bearing (0 = north) of the vector (drow, dcol). Rows run south. */
export const bearingOf = (drow: number, dcol: number) => norm360(Math.atan2(dcol, -drow) / RAD);
const angleDiff = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

export function makeHerds(defs: HerdDef[], seed: number): HerdRT[] {
  return [...defs].sort((a, b) => a.id.localeCompare(b.id)).map((raw, idx) => {
    // Herd homes and ranges are written for the 64 x 64 demo area; pull them inside
    // smaller study areas so herds never start or wander outside the grid.
    const fit = (p: [number, number]) => clampToGrid(p[0], p[1]);
    const def: HerdDef = { ...raw, home: fit(raw.home), range: raw.range.map(fit) };
    const sp = PARAMS.herds.species[def.species];
    if (!sp) throw new Error(`No species parameters for ${def.species}`);
    const g = rng(seed, 'herd', idx, -1);
    return {
      def, idx, sp,
      row: def.home[0], col: def.home[1], prevRow: def.home[0], prevCol: def.home[1],
      heading: g.uniform(0, 360), speed: sp.normal_m_s, state: 'normal' as HerdState,
      clearTicks: 0, displacedLeft: 0, disturbedLeft: 0,
    };
  });
}

export function activityOf(h: HerdRT, disturbances: Disturbance[], tMin: number): number {
  let a = PARAMS.herds.activity[h.state];
  for (const d of disturbances) if (d.kind === 'weather' && tMin >= d.at_min && tMin < d.at_min + d.duration_min) a *= 0.5;
  return a;
}

/**
 * Moves every herd one tick. `burning` = indices of cells burning at the end of
 * the step; pass [] for a world without fire (the warm-up).
 */
export function stepHerds(
  herds: HerdRT[], seed: number, tick: number, tMin: number, burning: number[], weather: TickWeather | null,
  disturbances: Disturbance[], onChange?: (h: HerdRT, from: HerdState) => void,
) {
  const P = PARAMS.herds;
  const windTo = weather ? norm360(weather.wind_from_deg + 180) : 0;
  for (const h of herds) {
    const g = rng(seed, 'herd', h.idx, tick);
    const before = h.state;
    h.prevRow = h.row; h.prevCol = h.col;
    const pos: [number, number] = [h.row, h.col];

    // 1. Fire and smoke.
    let nearestM = Infinity, smokeCue = false, wr = 0, wc = 0, wsum = 0;
    const cueCells = (P.smoke_cue_factor * h.sp.trigger_m) / GRID.cellMeters;
    for (const k of burning) {
      const fr = Math.floor(k / GRID.cols) + 0.5, fc = (k % GRID.cols) + 0.5;
      const dr = pos[0] - fr, dc = pos[1] - fc;
      const dCells = Math.hypot(dr, dc);
      nearestM = Math.min(nearestM, dCells * GRID.cellMeters);
      if (dCells <= 20) { const wgt = 1 / Math.max(0.5, dCells); wr += fr * wgt; wc += fc * wgt; wsum += wgt; }
      if (!smokeCue && weather && dCells <= cueCells && angleDiff(bearingOf(dr, dc), windTo) < P.smoke_cue_angle_deg) smokeCue = true;
    }
    const threatened = nearestM <= h.sp.trigger_m || smokeCue;

    let step = 0;
    if (threatened && wsum > 0) {
      h.state = 'fleeing';
      h.clearTicks = 0;
      h.heading = norm360(bearingOf(pos[0] - wr / wsum, pos[1] - wc / wsum) + g.normal(0, P.flee_jitter_deg));
      h.speed = h.sp.flee_m_s;
    } else if (h.state === 'fleeing') {
      h.clearTicks++;
      if (h.clearTicks >= P.clear_ticks_to_displaced) {
        h.state = 'displaced';
        h.displacedLeft = P.displaced_ticks;
        h.speed = h.sp.normal_m_s;
      } else {
        h.heading = norm360(h.heading + g.normal(0, P.flee_jitter_deg));
        h.speed = h.sp.flee_m_s;
      }
    } else {
      // 2. Disturbances (people, predators, weather).
      let handled = false;
      for (const d of disturbances) {
        if (tMin < d.at_min || tMin >= d.at_min + d.duration_min || d.kind === 'weather') continue;
        const dCells = Math.hypot(pos[0] - (d.row + 0.5), pos[1] - (d.col + 0.5));
        if (dCells * GRID.cellMeters > d.radius_m + P.disturbance_margin_m) continue;
        h.disturbedLeft = P.disturbed_hold_ticks;
        if (d.kind === 'human') {
          h.state = 'disturbed';
          h.heading = norm360(bearingOf(pos[0] - (d.row + 0.5), pos[1] - (d.col + 0.5)) + g.normal(0, 25));
          h.speed = 0.5 * h.sp.flee_m_s;
        } else {
          h.state = 'aggregated';
          h.heading = norm360(h.heading + g.normal(0, 90));
          h.speed = 0.3 * h.sp.normal_m_s;
        }
        handled = true;
        break;
      }
      if (!handled && (h.state === 'disturbed' || h.state === 'aggregated') && h.disturbedLeft > 0) {
        // Still reacting after leaving the disturbed area: keep going the same way.
        h.disturbedLeft--;
        h.heading = norm360(h.heading + g.normal(0, h.state === 'disturbed' ? 15 : 60));
        h.speed = h.state === 'disturbed' ? 0.5 * h.sp.flee_m_s : 0.3 * h.sp.normal_m_s;
        handled = true;
      }
      if (!handled) {
        if (h.state === 'displaced') {
          h.displacedLeft--;
          h.heading = norm360(h.heading + g.normal(0, P.walk_jitter_deg));
          if (h.displacedLeft <= 0) h.state = 'normal';
        } else {
          h.state = 'normal';
          h.heading = norm360(h.heading + g.normal(0, P.walk_jitter_deg));
          if (!inPolygon(pos, h.def.range)) {
            const home = bearingOf(h.def.home[0] - pos[0], h.def.home[1] - pos[1]);
            const delta = ((home - h.heading + 540) % 360) - 180;
            h.heading = norm360(h.heading + P.homing * delta);
          }
        }
        h.speed = h.sp.normal_m_s * (h.state === 'normal' ? g.uniform(0.5, 1.5) : 1);
      }
    }
    step = (h.speed * 600) / GRID.cellMeters;

    // 3. Move, reflecting at the edge of the grid.
    let nr = h.row - Math.cos(h.heading * RAD) * step;
    let nc = h.col + Math.sin(h.heading * RAD) * step;
    if (nr < 0) { nr = -nr; h.heading = norm360(180 - h.heading); }
    if (nr >= GRID.rows) { nr = 2 * GRID.rows - nr - 1e-6; h.heading = norm360(180 - h.heading); }
    if (nc < 0) { nc = -nc; h.heading = norm360(-h.heading); }
    if (nc >= GRID.cols) { nc = 2 * GRID.cols - nc - 1e-6; h.heading = norm360(-h.heading); }
    h.row = nr; h.col = nc;
    if (h.state !== before) onChange?.(h, before);
  }
}

const STATE_TEXT: Record<HerdState, string> = {
  normal: 'back to normal movement', fleeing: 'starts fleeing', displaced: 'is displaced from its range',
  disturbed: 'is disturbed by people', aggregated: 'bunches together (predator nearby)',
};

export function herdChangeEvent(w: World) {
  return (h: HerdRT) => emit(w, 'herd_state_change', 'wildlife',
    `${h.def.id} ${shortSpecies(h.def.species)} herd ${STATE_TEXT[h.state]} (simulation truth)`,
    { entity_id: h.def.id, row: Math.floor(h.row), col: Math.floor(h.col) });
}

export const herdView = (h: HerdRT): HerdView => ({
  id: h.def.id, species: h.def.species, group_size: h.def.group_size,
  row: h.row, col: h.col, heading_deg: h.heading, speed_m_s: h.speed, state: h.state,
});
