// Adaptive multi-front replanning (Wind Shift mission), used when policy.replan === 'adaptive'.
// A port of the backend's sim/replan.py onto this engine. What it does at minute T, with the weather in force:
//
// 1. Fronts. The active fire (burning cells plus reached cells that still border unreached ones) is split
//    into connected areas. Only areas within 1.5 km of a known alert are planned for: the planner never acts
//    on a fire nobody has reported. Every cell is attributed to its nearest area. Areas that share their first
//    alert (one reported fire split by a line) form one front.
// 2. Cost. A plan is scored by running the same fire model forward `horizon_min` with the current weather and
//    the planned lines: new hectares + `asset_penalty_ha` for each protected place the fire newly reaches,
//    counted only on cells attributed to known fronts. So a fire nobody has reported changes neither the cost,
//    nor the places counted as threatened, nor the line positions.
// 3. Releasable units. A committed unit whose unbuilt line saves less than `keep_margin_ha` may be moved.
//    What it already built stays.
// 4. Greedy rounds. For every free or releasable unit and every front, try the two best reachable positions
//    (the same head score as the first dispatch, using the unit's real ETA from where it is now), simulate each,
//    and commit the single assignment that cuts the cost most. Moving a unit that has a task must gain
//    `reassign_extra_ha` more. Stop when nothing gains `min_gain_ha`.
//
// Constraints: units leave from where they are, at their own speed, after their remaining cooldown or break-off
// time; one task per unit; failed units are never used; no unit is ever added; burned cells and built lines
// are never undone. NONE of the parameters are calibrated: results are "in this simulation".
import { GRID } from '../config';
import { LINE, N } from '../utils/spread';
import { activeCells, attribute, components } from './fronts';
import { PARAMS } from './params';
import { assignUnit, etaFrom, isFree, releaseUnit } from './response';
import type { FireAlert, FrontView, ReplanAssignment, ReplanRecord, TickWeather } from './types';
import { emit, nextId, type UnitRT, type World } from './world';

interface Front { index: number; id: string; alert_ids: string[]; incident_id: string | null; cells: number[]; centroid: [number, number]; first_tick: number; label: string; }

const fw = (w: TickWeather) => ({ wind_speed_m_s: w.wind_speed_m_s, wind_from_deg: w.wind_from_deg, rh_pct: w.relative_humidity_pct });

function knownAlerts(w: World): FireAlert[] {
  const ok = w.policy.dispatch_on === 'verified_incident' ? ['verified_incident'] : ['verified_incident', 'potential_fire'];
  return w.alerts.filter((a) => ok.includes(a.state)).sort((a, b) => a.raised_tick - b.raised_tick || a.id.localeCompare(b.id));
}

/** Known fronts (in order of their first alert) and, when asked, the attribution of every cell to a fire area. */
export function findFronts(w: World, T: number, withLabels = true): { fronts: Front[]; label: Int32Array | null } {
  const comps = components(activeCells(w, T));
  const label = withLabels ? (comps.length ? attribute(comps) : new Int32Array(N).fill(-1)) : null;
  const link = PARAMS.replan.front_link_cells;
  const alerts = knownAlerts(w);
  const out: Front[] = [];
  // A front is named after its first alert. When a fire splits (a line cuts it, or two arms burn apart), the pieces
  // still belong to the same reported fire: merge them into one front, so each front has one id.
  const byId = new Map<string, Front>();
  const remap = new Map<number, number>();
  comps.forEach((comp, index) => {
    const linked = alerts.filter((al) => {
      const pts = [[al.row, al.col] as [number, number], ...(w.alertPoints.get(al.id) ?? [])];
      return comp.some((k) => { const r = Math.floor(k / GRID.cols), c = k % GRID.cols; return pts.some(([pr, pc]) => Math.hypot(pr - r, pc - c) <= link); });
    });
    if (!linked.length) return;
    const prev = byId.get(linked[0].id);
    if (prev) {
      prev.cells = prev.cells.concat(comp);
      for (const al of linked) if (!prev.alert_ids.includes(al.id)) prev.alert_ids.push(al.id);
      prev.incident_id ??= linked.find((al) => al.incident_id)?.incident_id ?? null;
      remap.set(index, prev.index);
      return;
    }
    const f: Front = {
      index, id: linked[0].id, alert_ids: linked.map((al) => al.id), incident_id: linked.find((al) => al.incident_id)?.incident_id ?? null,
      cells: comp, centroid: [0, 0], first_tick: linked[0].raised_tick, label: '',
    };
    byId.set(f.id, f);
    out.push(f);
  });
  for (const f of out) {
    let sr = 0, sc = 0;
    for (const k of f.cells) { sr += Math.floor(k / GRID.cols); sc += k % GRID.cols; }
    f.centroid = [Math.round(sr / f.cells.length), Math.round(sc / f.cells.length)];
  }
  if (label && remap.size) for (let k = 0; k < N; k++) { const to = remap.get(label[k]); if (to !== undefined) label[k] = to; }
  out.sort((a, b) => a.first_tick - b.first_tick || a.id.localeCompare(b.id));
  out.forEach((f, i) => { f.label = `Front ${i + 1}`; });
  return { fronts: out, label };
}

/** The fronts as the UI shows them. */
export function frontViews(w: World, T: number): FrontView[] {
  return findFronts(w, T, false).fronts.map((f) => ({
    id: f.id, label: f.label, alert_ids: f.alert_ids, active_cells: f.cells.length, centroid: f.centroid,
    units: w.units.filter((u) => u.front === f.id && u.target).map((u) => u.unit.id).sort(),
  }));
}

function planCost(w: World, f: Float64Array, T: number, H: number, reachedBefore: Set<string>) {
  const end = T + H;
  let burned = 0;
  for (let k = 0; k < N; k++) if (T < f[k] && f[k] <= end) burned++;
  const threatened = w.assets.filter((a) => !reachedBefore.has(a.id) && a.cells.some(([r, c]) => f[r * GRID.cols + c] <= end)).map((a) => a.name);
  return { cost: burned + PARAMS.replan.asset_penalty_ha * threatened.length, burned, threatened };
}

/** For every cell, the first protected place the forecast reaches that lies within 5 cells of it. */
function threatenedMask(w: World, f: Float64Array, radius = 5): (string | null)[] {
  const out: (string | null)[] = new Array(N).fill(null);
  const rad = Math.ceil(radius);
  for (const a of w.assets) {
    if (!a.cells.some(([r, c]) => f[r * GRID.cols + c] < Infinity)) continue;
    for (const [ar, ac] of a.cells)
      for (let dr = -rad; dr <= rad; dr++)
        for (let dc = -rad; dc <= rad; dc++) {
          const r = ar + dr, c = ac + dc;
          if (r < 0 || c < 0 || r >= GRID.rows || c >= GRID.cols || Math.hypot(dr, dc) > radius) continue;
          if (out[r * GRID.cols + c] === null) out[r * GRID.cols + c] = a.name;
        }
  }
  return out;
}

/** Top two (score, cell, eta) line positions for unit u on this front that it can reach before the fire. */
function candidates(w: World, u: UnitRT, front: Front, f: Float64Array, label: Int32Array, near: (string | null)[], T: number,
  chosen: [number, number][], wx: TickWeather, readyAt: number, k = 2): [number, number, number][] {
  const wt = ((wx.wind_from_deg + 180) * Math.PI) / 180;
  const sw = Math.sin(wt), cw = Math.cos(wt);
  const [orow, ocol] = front.centroid;
  let scored: [number, number, number][] = [];
  for (const [lo, hi] of [[15, 75], [15, 150]]) { // the head window first, then a wider flank window
    for (let cell = 0; cell < N; cell++) {
      const fc = f[cell];
      if (fc === Infinity || fc <= T || label[cell] !== front.index) continue;
      const kr = Math.floor(cell / GRID.cols), kc = cell % GRID.cols;
      if (chosen.some(([tr, tc]) => Math.hypot(kr - tr, kc - tc) < 9)) continue;
      const eta = etaFrom(w, u, [kr, kc], T, readyAt);
      const rel = fc - T;
      if (!(eta + lo <= rel && rel <= eta + hi)) continue;
      const dr = kr - orow, dc = kc - ocol;
      const ln = Math.hypot(dr, dc) || 1;
      const align = (sw * dc - cw * dr) / ln;
      scored.push([2 * align + (near[cell] ? 1.6 : 0) + 0.3 * w.risks[cell].score - eta / 120, cell, eta]);
    }
    if (scored.length) break;
  }
  scored = scored.sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  return scored.slice(0, k);
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** Re-plans every free or releasable unit across the known fronts at minute T. */
export function replan(w: World, T: number, reasons: string[]): ReplanRecord {
  const t0 = now();
  const P = PARAMS.replan;
  const H = P.horizon_min;
  const wx = w.weather;
  const arrNow = w.fire.arrival;
  const reachedBefore = new Set(w.assets.filter((a) => a.cells.some(([r, c]) => arrNow[r * GRID.cols + c] <= T)).map((a) => a.id));
  const { fronts, label } = findFronts(w, T);
  // Cells attributed to a known front. Forecast growth anywhere else is a fire nobody has reported: the planner
  // can neither know about it nor act on it, so every forecast is cut to these cells.
  const frontIndex = new Set(fronts.map((f) => f.index));
  const known = new Uint8Array(N);
  for (let k = 0; k < N; k++) known[k] = frontIndex.has(label![k]) ? 1 : 0;
  let evaluations = 0;
  const forecast = (extra: Parameters<World['fire']['forecast']>[3] = [], lineAt?: Float64Array) => {
    evaluations++;
    const f = w.fire.forecast(T, H, fw(wx), extra, lineAt);
    for (let k = 0; k < N; k++) if (!known[k]) f[k] = Infinity;
    return f;
  };

  const fNow = forecast();
  const now0 = planCost(w, fNow, T, H, reachedBefore);

  // Committed units whose unbuilt line no longer pays for itself may be moved.
  const committed = w.units.filter((u) => u.target !== null && !u.failed);
  const releasable: UnitRT[] = [], kept: UnitRT[] = [];
  for (const u of committed) {
    const fWo = forecast([], w.fire.lineAtIfCut(new Set([u.unit.id]), T));
    const value = planCost(w, fWo, T, H, reachedBefore).cost - now0.cost;
    // With no known front there is nothing to plan for, so nobody is released.
    (fronts.length > 0 && value < P.keep_margin_ha ? releasable : kept).push(u);
  }
  const order = (u: UnitRT) => w.units.indexOf(u);
  const pool = [...w.units.filter(isFree), ...releasable].sort((a, b) => order(a) - order(b));
  const baseLayout = w.fire.lineAtIfCut(new Set(releasable.map((u) => u.unit.id)), T);
  let fCur = releasable.length ? forecast([], baseLayout) : fNow;
  let costCur = planCost(w, fCur, T, H, reachedBefore).cost;
  type Pick = { u: UnitRT; front: Front; d: Omit<ReplanAssignment, 'from' | 'front' | 'front_label' | 'eta_min' | 'gain_ha'> & { half_len: number; build_min_per_cell: number; axis_deg: number }; gain: number; net: number; cost: number; f: Float64Array; eta: number };
  const plan: Pick['d'][] = [];
  const picks: Pick[] = [];
  const chosen = kept.map((u) => u.target!) as [number, number][];
  const axis = (wx.wind_from_deg + 90) % 360;

  for (let round = 0; round < (fronts.length ? P.max_rounds : 0); round++) {
    const near = threatenedMask(w, fCur);
    let best: Pick | null = null;
    for (const u of pool) {
      const readyAt = Math.max(u.availableAt, u.target ? T + P.redeploy_min : T);
      for (const front of fronts) {
        for (const [, cell, eta] of candidates(w, u, front, fCur, label!, near, T, chosen, wx, readyAt)) {
          const kr = Math.floor(cell / GRID.cols), kc = cell % GRID.cols;
          const why = near[cell] ? `Replan: holds the line in front of ${near[cell]!.toLowerCase()}` : `Replan: cuts off the ${front.label.toLowerCase()} head`;
          const d = {
            unit_id: u.unit.id, unit_name: u.unit.name, target: [kr, kc] as [number, number], arrival_min: T + eta,
            half_len: LINE[u.unit.kind].half, build_min_per_cell: LINE[u.unit.kind].rate, axis_deg: axis, reason: why,
          };
          const fTry = forecast([...plan, d], baseLayout);
          const cTry = planCost(w, fTry, T, H, reachedBefore).cost;
          const gain = costCur - cTry;
          const net = gain - (u.target ? P.reassign_extra_ha : 0); // switching has a cost
          if (!best || net > best.net) best = { u, front, d, gain, net, cost: cTry, f: fTry, eta };
        }
      }
    }
    if (!best || best.net < P.min_gain_ha) break;
    plan.push(best.d);
    picks.push(best);
    pool.splice(pool.indexOf(best.u), 1);
    chosen.push(best.d.target);
    costCur = best.cost;
    fCur = best.f;
  }

  // Released units that were not picked keep their old tasks, so the final forecast is recomputed.
  const picked = new Set(picks.map((p) => p.u.unit.id));
  const finalLayout = w.fire.lineAtIfCut(new Set(releasable.filter((u) => picked.has(u.unit.id)).map((u) => u.unit.id)), T);
  const fAfter = picks.length ? forecast(plan, finalLayout) : fNow;
  const after = planCost(w, fAfter, T, H, reachedBefore);

  const rid = nextId(w, 'RP');
  const assignments: ReplanAssignment[] = [];
  for (const p of picks) {
    const origin = p.u.target ? 'reassigned' : 'idle';
    if (origin === 'reassigned') { releaseUnit(w, p.u, T, `reassigned by ${rid}`); w.unitsReassigned++; }
    assignUnit(w, p.u, p.d, T, p.front.incident_id ?? p.front.id, p.front.id, ` ${rid}, ${p.front.label}.`);
    assignments.push({
      unit_id: p.u.unit.id, unit_name: p.u.unit.name, from: origin, front: p.front.id, front_label: p.front.label,
      target: p.d.target, eta_min: p.eta, arrival_min: p.d.arrival_min, gain_ha: Math.round(p.gain * 100) / 100, reason: p.d.reason,
    });
  }
  w.evaluations += evaluations;
  w.planWeather = { ...wx };

  const attributed = new Map<number, number>();
  for (let k = 0; k < N; k++) if (T < fAfter[k] && fAfter[k] < Infinity && label![k] >= 0) attributed.set(label![k], (attributed.get(label![k]) ?? 0) + 1);
  const rec: ReplanRecord = {
    replan_id: rid, tick: w.tick, t_min: T, reasons,
    weather: { wind_from_deg: wx.wind_from_deg, wind_speed_m_s: wx.wind_speed_m_s, relative_humidity_pct: wx.relative_humidity_pct },
    fronts: fronts.map((f) => ({
      id: f.id, label: f.label, alert_ids: f.alert_ids, active_cells: f.cells.length, centroid: f.centroid,
      forecast_new_ha: attributed.get(f.index) ?? 0,
      units: w.units.filter((u) => u.front === f.id && u.target).map((u) => u.unit.id).sort(),
    })),
    assignments, kept: kept.map((u) => u.unit.id), horizon_min: H,
    before: { cost: Math.round(now0.cost * 100) / 100, new_ha: now0.burned, assets_threatened: now0.threatened },
    after: { cost: Math.round(after.cost * 100) / 100, new_ha: after.burned, assets_threatened: after.threatened },
    evaluations, elapsed_ms: Math.round((now() - t0) * 10) / 10,
  };
  w.replans.push(rec);
  const moved = assignments.length ? assignments.map((a) => `${a.unit_name} to ${a.front_label}`).join(', ') : 'no unit moved (nothing gains enough)';
  emit(w, 'replan', 'unit', `Replan ${rid} (${reasons.map((r) => r.split(':')[0].replace('_', ' ')).join(', ')}): ${moved}. 3 h forecast ${now0.burned} → ${after.burned} ha new.`,
    { entity_id: rid });
  return rec;
}

/** A wind change since the last plan big enough to re-plan for, or null. */
export function windDrift(w: World): string | null {
  const pw = w.planWeather;
  if (!pw) return null;
  const P = PARAMS.replan;
  const x = w.weather;
  const dd = Math.abs(((((x.wind_from_deg - pw.wind_from_deg + 180) % 360) + 360) % 360) - 180);
  const rel = Math.abs(x.wind_speed_m_s - pw.wind_speed_m_s) / Math.max(pw.wind_speed_m_s, 1);
  if ((dd >= P.wind_shift_deg && Math.max(x.wind_speed_m_s, pw.wind_speed_m_s) >= 2) || rel >= P.wind_speed_rel) {
    return `wind_change: from ${pw.wind_from_deg.toFixed(0)}° at ${pw.wind_speed_m_s.toFixed(1)} m/s to ${x.wind_from_deg.toFixed(0)}° at ${x.wind_speed_m_s.toFixed(1)} m/s since the last plan`;
  }
  return null;
}
