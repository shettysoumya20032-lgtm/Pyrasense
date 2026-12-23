// Operator, dispatch and unit movement (Part S.8).
import type { Unit } from '../types';
import { GRID } from '../config';
import { DEPLOYABLE, etaMinutes } from '../utils/allocation';
import { LINE, N } from '../utils/spread';
import { PARAMS } from './params';
import { ownFireMask } from './fronts';
import { applyStateMachine, isOpenAlert, requestMonitoring, setStep } from './investigation';
import type { DispatchRecord, FireAlert, UnitPhase, UnitView } from './types';
import { cellDist, emit, nextId, tMinOf, type OperatorAction, type UnitRT, type World } from './world';

export function makeUnits(units: Unit[], overrides: Record<string, { status: Unit['status'] }>): UnitRT[] {
  return [...units].sort((a, b) => a.id.localeCompare(b.id)).map((u) => {
    const status = overrides[u.id]?.status ?? u.status;
    const unit = { ...u, status };
    const deployable = DEPLOYABLE.includes(status);
    return {
      unit, deployable,
      phase: status === 'available' ? 'standby' : status === 'cooldown' ? 'cooldown' : 'unavailable',
      from: [u.row, u.col] as [number, number], target: null, dispatchedMin: null, arrivalMin: null, lineDoneMin: null,
      arrivedLogged: false, doneLogged: false,
      pos: [u.row, u.col] as [number, number], availableAt: u.cooldown_min, failed: false, front: null, activeAfterMin: 0,
    };
  });
}

/** Minutes for a unit to reach `target` from where it is now, counting only the cooldown still left at T. */
export function etaFrom(w: World, u: UnitRT, target: [number, number], T: number, readyAt = u.availableAt, slope = true): number {
  const view = { ...u.unit, row: u.pos[0], col: u.pos[1], cooldown_min: Math.max(0, readyAt - T) };
  return etaMinutes(view, target, slope ? w.terrain : undefined);
}

/** Deployable now: not failed, not held for another incident, and without a task. */
export const isFree = (u: UnitRT) => u.deployable && !u.failed && u.target === null && u.phase !== 'unavailable';

/** Gives unit `u` a dispatch from where it is now and registers its line in the fire model. */
export function assignUnit(w: World, u: UnitRT, d: Omit<DispatchRecord, 'incident_or_alert' | 'strategy' | 'from' | 'dispatched_min' | 'unit_kind'>,
  T: number, ref: string, front: string | null, note = '') {
  const rec: DispatchRecord = {
    ...d, unit_kind: u.unit.kind, from: [u.pos[0], u.pos[1]], dispatched_min: T, incident_or_alert: ref, strategy: w.policy.strategy,
  };
  w.dispatches.push(rec);
  w.fire.addLine(rec, u.unit.id);
  u.from = [u.pos[0], u.pos[1]];
  u.phase = 'en_route';
  u.target = d.target;
  u.dispatchedMin = T;
  u.arrivalMin = d.arrival_min;
  u.lineDoneMin = d.arrival_min + d.half_len * d.build_min_per_cell;
  u.arrivedLogged = false;
  u.front = front;
  emit(w, 'dispatched', 'unit', `${d.unit_name} sent to ${d.target[0]}, ${d.target[1]} for ${ref}, arriving at T+${Math.round(d.arrival_min)} min. ${d.reason}.${note}`,
    { entity_id: d.unit_id, row: d.target[0], col: d.target[1] });
}

/** Takes a unit off its task at T: its built line stays, the unbuilt part goes, and breaking off takes time. */
export function releaseUnit(w: World, u: UnitRT, T: number, why: string) {
  const { kept, dropped } = w.fire.cutLine(u.unit.id, T);
  u.target = null;
  u.dispatchedMin = null;
  u.arrivalMin = null;
  u.lineDoneMin = null;
  u.front = null;
  u.from = [u.pos[0], u.pos[1]];
  u.phase = 'standby';
  u.availableAt = Math.max(u.availableAt, T + PARAMS.replan.redeploy_min);
  emit(w, 'unit_released', 'unit', `${u.unit.name} breaks off its line (${kept} cells built stay, ${dropped} not built): ${why}`,
    { entity_id: u.unit.id, row: Math.round(u.pos[0]), col: Math.round(u.pos[1]) });
}

/** A disruption takes a unit out for good. Its built line stays; it is never dispatched again. */
export function failUnit(w: World, u: UnitRT, T: number) {
  const was: UnitPhase = u.phase;
  const { kept, dropped } = u.target ? w.fire.cutLine(u.unit.id, T) : { kept: 0, dropped: 0 };
  u.failed = true;
  u.deployable = false;
  u.target = null;
  u.dispatchedMin = null;
  u.arrivalMin = null;
  u.lineDoneMin = null;
  u.front = null;
  u.from = [u.pos[0], u.pos[1]];
  u.phase = 'unavailable';
  return { unit_id: u.unit.id, was, line_cells_kept: kept, line_cells_dropped: dropped };
}

// ---------- operator ----------

export function verifyAlert(w: World, al: FireAlert, by: string, note?: string) {
  if (al.state !== 'potential_fire') return;
  const t = tMinOf(w);
  al.state = 'verified_incident';
  al.resolved_min = t;
  al.resolved_by = by;
  const inc = { id: nextId(w, 'INC'), alert_id: al.id, row: al.row, col: al.col, verified_min: t, verified_by: by };
  al.incident_id = inc.id;
  w.incidents.push(inc);
  emit(w, 'verified', 'operator', `${by === 'operator_policy' ? 'Operator policy' : 'Operator'} verified ${al.id}: incident ${inc.id} at ${al.row}, ${al.col}`, { entity_id: inc.id, row: al.row, col: al.col });
  const an = al.anomaly_id ? w.anomalies.find((x) => x.a.id === al.anomaly_id) : null;
  if (an && an.a.state !== 'dismissed' && an.a.state !== 'verified_incident') {
    an.a.state = 'verified_incident';
    setStep(w, an.a, 7, 'done', by === 'operator_policy' ? 'operator_policy' : 'operator', note ?? `Verified as incident ${inc.id}.`);
  }
  if (w.policy.dispatch_on === 'verified_incident') dispatch(w, inc.id, [inc.row, inc.col]);
}

export function dismissAnomaly(w: World, id: string, by: string, reason: string) {
  const an = w.anomalies.find((x) => x.a.id === id);
  if (!an || an.a.state === 'dismissed' || an.a.state === 'verified_incident') return;
  an.a.state = 'dismissed';
  setStep(w, an.a, 7, 'done', by === 'operator_policy' ? 'operator_policy' : 'operator', `Dismissed: ${reason}.`);
  emit(w, 'dismissed', 'operator', `${by === 'operator_policy' ? 'Operator policy' : 'Operator'} dismissed ${id}: ${reason.toLowerCase()}`, { entity_id: id, row: an.a.location.row, col: an.a.location.col });
  const al = an.alertId ? w.alerts.find((x) => x.id === an.alertId) : null;
  if (al && al.state === 'potential_fire') { al.state = 'dismissed'; al.dismiss_reason = reason; al.resolved_min = tMinOf(w); al.resolved_by = by; }
}

export function dismissAlert(w: World, id: string, by: string, reason: string) {
  const al = w.alerts.find((x) => x.id === id);
  if (!al || al.state !== 'potential_fire') return;
  al.state = 'dismissed';
  al.dismiss_reason = reason;
  al.resolved_min = tMinOf(w);
  al.resolved_by = by;
  emit(w, 'dismissed', 'operator', `Operator dismissed alert ${id}: ${reason.toLowerCase()}`, { entity_id: id, row: al.row, col: al.col });
  if (al.anomaly_id) dismissAnomaly(w, al.anomaly_id, by, reason);
}

/** Applies an action from the UI (manual operator mode). */
export function applyAction(w: World, act: OperatorAction) {
  switch (act.kind) {
    case 'verify_alert': {
      const al = w.alerts.find((x) => x.id === act.id);
      if (al) verifyAlert(w, al, act.by, act.note);
      break;
    }
    case 'dismiss_alert': dismissAlert(w, act.id, act.by, act.reason); break;
    case 'dismiss_anomaly': dismissAnomaly(w, act.id, act.by, act.reason); break;
    case 'disrupt': break; // the engine applies disruptions at the start of the next step
    case 'request_monitoring': {
      const an = w.anomalies.find((x) => x.a.id === act.id);
      if (an) { requestMonitoring(w, an, 'operator'); applyStateMachine(w, an); }
      break;
    }
  }
}

/** The written operator policy used in batch runs (operator.auto = true). */
export function autoOperator(w: World) {
  if (!w.policy.operator.auto) return;
  const t = tMinOf(w);
  for (const al of w.alerts) {
    if (al.state === 'potential_fire' && t - al.raised_min >= w.policy.operator.verify_delay_min) {
      verifyAlert(w, al, 'operator_policy', `Verified by operator policy after ${t - al.raised_min} min.`);
    }
  }
  if (!w.policy.operator.dismiss_contradicted) return;
  for (const an of w.anomalies) {
    const s = an.a.state;
    if (s === 'dismissed' || s === 'verified_incident' || s === 'potential_fire' || an.contradictedSinceTick === null) continue;
    const supported = an.a.evidence.some((e) => e.kind !== 'movement' && e.stance === 'supports');
    if (!supported && w.tick - an.contradictedSinceTick >= PARAMS.operator.dismiss_after_ticks) dismissAnomaly(w, an.a.id, 'operator_policy', 'Human activity');
  }
  for (const an of w.anomalies) {
    const s = an.a.state;
    if (s !== 'detected' && s !== 'investigating') continue;
    const supported = an.a.evidence.some((e) => e.kind !== 'movement' && e.stance === 'supports');
    if (!supported && w.tick - an.createdTick >= PARAMS.operator.unsupported_after_ticks) {
      dismissAnomaly(w, an.a.id, 'operator_policy', 'No fire sign from nearby cameras or satellites after 3 h');
    }
  }
}

/** Alerts dispatch straight away when the policy pre-positions on potential fires. */
export function dispatchOnAlerts(w: World) {
  if (w.policy.dispatch_on !== 'potential_fire') return;
  for (const al of w.alerts) {
    if (!isOpenAlert(al) || w.dispatches.some((d) => d.incident_or_alert === al.id)) continue;
    dispatch(w, al.id, [al.row, al.col]);
  }
}

// ---------- dispatch ----------

export function dispatch(w: World, ref: string, target: [number, number]) {
  if (w.policy.strategy === 'none') return;
  const alertRef = w.incidents.find((i) => i.id === ref)?.alert_id;
  if (alertRef && w.dispatches.some((d) => d.incident_or_alert === alertRef)) return; // already pre-positioned
  // Adaptive runs plan a later fire together with the first one (sim/replan.ts) instead of sending
  // whatever is idle. The very first dispatch is the same in both modes.
  if (w.policy.replan === 'adaptive' && w.planMade) { w.deferred.push(alertRef ?? ref); return; }
  const front = alertRef ?? ref; // a front is named after its first alert
  const pool = w.units.filter(isFree);
  if (!pool.length) {
    emit(w, 'no_units', 'alert', `No units left to send to ${ref}: the fire at ${target[0]}, ${target[1]} has no response`, { entity_id: ref, row: target[0], col: target[1] });
    return;
  }
  const t = tMinOf(w);
  const axis = (w.weather.wind_from_deg + 90) % 360;
  const out: (Omit<DispatchRecord, 'incident_or_alert' | 'strategy'> & { u: UnitRT })[] = [];
  const baselineFor = (u: UnitRT, reason: string) => ({
    u, unit_id: u.unit.id, unit_name: u.unit.name, unit_kind: u.unit.kind, from: [u.pos[0], u.pos[1]] as [number, number], target,
    dispatched_min: t, arrival_min: t + etaFrom(w, u, target, t),
    half_len: LINE[u.unit.kind].half, build_min_per_cell: LINE[u.unit.kind].rate, axis_deg: axis, reason,
  });
  if (w.policy.strategy === 'baseline') {
    for (const u of pool) out.push(baselineFor(u, 'Direct attack at the reported location'));
  } else {
    // Forecast with no new lines, holding this step's weather, for the next 6 hours.
    const forecast = w.fire.clone();
    forecast.advance(t + 360, { wind_speed_m_s: w.weather.wind_speed_m_s, wind_from_deg: w.weather.wind_from_deg, rh_pct: w.weather.relative_humidity_pct });
    const f = forecast.arrival;
    // Only plan around the fire this alert came from: another fire may be burning that nobody has reported.
    const own = ownFireMask(w, t, target);
    const threatened = w.assets.filter((a) => a.cells.some(([r, c]) => f[r * GRID.cols + c] <= t + 360 && (!own || own[r * GRID.cols + c])));
    const windTo = ((w.weather.wind_from_deg + 180) * Math.PI) / 180;
    const ranked = [...pool].sort((a, b) => etaFrom(w, a, target, t, a.availableAt, false) - etaFrom(w, b, target, t, b.availableAt, false) || a.unit.id.localeCompare(b.unit.id));
    for (const u of ranked) {
      let best: { k: number; score: number; eta: number; why: string } | null = null;
      for (let k = 0; k < N; k++) {
        const rel = f[k] - t;
        if (!isFinite(rel) || rel < 0 || (own && !own[k])) continue;
        const r = Math.floor(k / GRID.cols), c = k % GRID.cols;
        const eta = etaFrom(w, u, [r, c], t);
        if (rel < eta + 15 || rel > eta + 75) continue;
        if (out.some((d) => cellDist(d.target, [r, c]) < 9)) continue;
        const dr = r - target[0], dc = c - target[1];
        const len = Math.hypot(dr, dc) || 1;
        const align = (Math.sin(windTo) * dc - Math.cos(windTo) * dr) / len;
        const nearAsset = threatened.find((a) => a.cells.some(([ar, ac]) => Math.hypot(ar - r, ac - c) < 5));
        const score = 2 * align + (nearAsset ? 1.6 : 0) + 0.3 * w.risks[k].score - eta / 120;
        if (!best || score > best.score) best = { k, score, eta, why: nearAsset ? `Holds a line in front of ${nearAsset.name.toLowerCase()}` : 'Cuts off the downwind head before it arrives' };
      }
      if (best) {
        out.push({ ...baselineFor(u, best.why), target: [Math.floor(best.k / GRID.cols), best.k % GRID.cols], arrival_min: t + best.eta });
      } else {
        out.push(baselineFor(u, 'No head position reachable in time; attacks at the reported location'));
      }
    }
  }
  for (const { u, ...d } of out) assignUnit(w, u, d, t, ref, front);
  if (out.length) w.planMade = true;
}

/** Updates unit phases for the end of this step. */
export function moveUnits(w: World) {
  const t = tMinOf(w);
  const after = w.firstDisruptionMin !== null && t > w.firstDisruptionMin;
  for (const u of w.units) {
    if (u.arrivalMin === null || !u.target || u.dispatchedMin === null) continue;
    // Straight line from where it was dispatched, over the whole ETA: never faster than its speed, never a jump.
    const f = t >= u.arrivalMin ? 1 : Math.max(0, (t - u.dispatchedMin) / Math.max(1e-9, u.arrivalMin - u.dispatchedMin));
    u.pos = [u.from[0] + (u.target[0] - u.from[0]) * f, u.from[1] + (u.target[1] - u.from[1]) * f];
    if (after && (t < u.arrivalMin || (u.lineDoneMin !== null && t <= u.lineDoneMin))) u.activeAfterMin += 10;
    if (t < u.arrivalMin) { u.phase = 'en_route'; continue; }
    if (u.phase === 'holding') continue;
    u.phase = 'building_line';
    if (!u.arrivedLogged) { u.arrivedLogged = true; emit(w, 'unit_arrived', 'unit', `${u.unit.name} arrived and started building a fire line`, { entity_id: u.unit.id, row: u.target![0], col: u.target![1] }); }
  }
}

const N8: [number, number][] = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [-1, 1], [1, -1], [1, 1]];

/**
 * Initial-attack containment (Part S.8.5). The classic rule: a fire is
 * contained once the fire line built by the units working on it catches up
 * with its open edge. Edges against water, bare rock or a finished line are
 * already closed. A contained fire is sealed and stops spreading. Found early,
 * a fire has a short edge and is contained quickly; found late, the edge grows
 * faster than crews can build and the fire escapes.
 */
export function containmentStep(w: World) {
  const T = tMinOf(w);
  const { arrival, blocked, lineAt } = w.fire;
  const comp = new Int32Array(N).fill(-1);
  const fires: number[][] = [];
  for (let k = 0; k < N; k++) {
    if (arrival[k] > T || comp[k] >= 0) continue;
    const id = fires.length, cells = [k];
    comp[k] = id;
    for (let i = 0; i < cells.length; i++) {
      const u = cells[i], ur = Math.floor(u / GRID.cols), uc = u % GRID.cols;
      for (const [dr, dc] of N8) {
        const r = ur + dr, c = uc + dc;
        if (r < 0 || c < 0 || r >= GRID.rows || c >= GRID.cols) continue;
        const v = r * GRID.cols + c;
        if (arrival[v] <= T && comp[v] < 0) { comp[v] = id; cells.push(v); }
      }
    }
    fires.push(cells);
  }
  const status = [];
  for (const cells of fires) {
    let anchor = cells[0], edges = 0;
    const frontier = new Set<number>();
    for (const u of cells) {
      anchor = Math.min(anchor, u);
      const ur = Math.floor(u / GRID.cols), uc = u % GRID.cols;
      N8.forEach(([dr, dc], i) => {
        const r = ur + dr, c = uc + dc;
        if (r < 0 || c < 0 || r >= GRID.rows || c >= GRID.cols) return;
        const v = r * GRID.cols + c;
        if (arrival[v] <= T || blocked[v] || !w.fire.canBurn(v) || lineAt[v] <= T) return;
        frontier.add(v);
        if (i < 4) edges++;
      });
    }
    const perimeter = edges * GRID.cellMeters;
    let line = 0;
    const crew: string[] = [];
    for (const u of w.units) {
      if (u.arrivalMin === null || u.arrivalMin > T || !u.target || u.failed) continue;
      const [tr, tc] = u.target;
      if (!cells.some((k) => Math.hypot(Math.floor(k / GRID.cols) - tr, (k % GRID.cols) - tc) <= 15)) continue;
      crew.push(u.unit.id);
      line += ((T - u.arrivalMin) * GRID.cellMeters) / LINE[u.unit.kind].rate;
    }
    let contained = w.containedFires.get(anchor) ?? null;
    if (contained === null && frontier.size === 0) {
      contained = T;
      emit(w, 'contained', 'fire', `Fire around ${Math.floor(anchor / GRID.cols)}, ${anchor % GRID.cols} burned out against natural barriers`, { row: Math.floor(anchor / GRID.cols), col: anchor % GRID.cols });
    } else if (contained === null && crew.length && line >= perimeter) {
      w.fire.seal([...frontier], T);
      contained = T;
      const at = cells[Math.floor(cells.length / 2)];
      emit(w, 'contained', 'unit', `Fire contained: ${(line / 1000).toFixed(1)} km of line now matches its ${(perimeter / 1000).toFixed(1)} km open edge (${cells.length} ha burned)`, { row: Math.floor(at / GRID.cols), col: at % GRID.cols });
    }
    if (contained !== null) {
      w.containedFires.set(anchor, contained);
      for (const u of w.units) if (crew.includes(u.unit.id)) u.phase = 'holding';
    }
    status.push({ anchor, area_ha: cells.length, perimeter_m: perimeter, line_m: Math.round(line), units: crew, contained_min: contained });
  }
  w.containment = status;
}

export function unitView(u: UnitRT, t: number): UnitView {
  let row = u.pos[0], col = u.pos[1];
  if (u.target && u.dispatchedMin !== null && u.arrivalMin !== null) {
    const f = t >= u.arrivalMin ? 1 : Math.max(0, (t - u.dispatchedMin) / Math.max(1e-9, u.arrivalMin - u.dispatchedMin));
    row = u.from[0] + (u.target[0] - u.from[0]) * f;
    col = u.from[1] + (u.target[1] - u.from[1]) * f;
  }
  return {
    id: u.unit.id, name: u.unit.name, kind: u.unit.kind, row, col, phase: u.phase, target: u.target, arrival_min: u.arrivalMin,
    failed: u.failed, front: u.front,
  };
}

