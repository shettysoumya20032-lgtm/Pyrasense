// Investigation automation, evidence, the anomaly state machine and fire alerts
// (Parts C.5 and S.5.8). An anomaly is never a fire: it only becomes a
// "potential fire" with camera or satellite fire signs, and only an operator
// (or the written operator policy) can verify it.
import type { EvidenceItem, InvestigationStep, WildlifeAnomaly } from '../types';
import { GRID } from '../config';
import { PARAMS } from './params';
import type { AlertSource, Capture, FireAlert, SatDetection } from './types';
import { cellDist, emit, nextId, shortSpecies, tMinOf, utcAt, type AnomalyRT, type World } from './world';

const isOpen = (s: WildlifeAnomaly['state']) => s !== 'dismissed' && s !== 'verified_incident';

export function setStep(w: World, a: WildlifeAnomaly, step: number, status: InvestigationStep['status'], actor: InvestigationStep['actor'] = 'system', note?: string) {
  const s = a.log[step - 1];
  if (s.status === 'done' && status !== 'done') return;
  s.status = status;
  if (status === 'done') { s.at_utc = utcAt(w, tMinOf(w)); s.actor = actor; }
  if (note !== undefined) s.note = note;
  // The first step that is not done is the active one.
  let activeSet = false;
  for (const x of a.log) {
    if (x.status === 'done' || x.status === 'skipped') continue;
    if (!activeSet && isOpen(a.state)) { x.status = 'active'; activeSet = true; } else x.status = 'pending';
  }
}

export function onAnomalyCreated(w: World, an: AnomalyRT) {
  const a = an.a;
  const near = w.cameras
    .map((c) => ({ c, d: cellDist([c.dev.row, c.dev.col], [a.location.row, a.location.col]) }))
    .filter((x) => x.d <= PARAMS.investigation.nearby_cells)
    .sort((x, y) => x.d - y.d || x.c.dev.id.localeCompare(y.c.dev.id));
  a.nearby_device_ids = near.map((x) => x.c.dev.id);
  setStep(w, a, 1, 'done', 'system', `Score ${a.anomaly_score.toFixed(2)} from ${a.detections} camera-trap sightings.`);
  setStep(w, a, 2, 'done', 'system', near.length ? `${near.length} camera${near.length === 1 ? '' : 's'} within 1.5 km.` : 'No camera within 1.5 km.');
  emit(w, 'anomaly_created', 'wildlife', `Wildlife anomaly ${a.id}: ${a.title.toLowerCase()} (score ${a.anomaly_score.toFixed(2)})`,
    { entity_id: a.id, row: a.location.row, col: a.location.col });
  if (w.policy.auto_request_monitoring) requestMonitoring(w, an, 'system');
  // Review what the nearby cameras recorded over the detector window: people
  // or smoke seen shortly before the anomaly matter to the investigation.
  const from = w.tick - PARAMS.detector.window_ticks;
  const archive = w.captures.filter((c) => c.tick >= from && c.tick <= w.tick && a.nearby_device_ids.includes(c.camera_id)
    && (c.label_kind === 'object' || c.label_kind === 'fire_sign' || c.label_kind === 'hot_spot'));
  if (archive.length) gatherEvidence(w, archive, [], an);
}

export function requestMonitoring(w: World, an: AnomalyRT, by: 'system' | 'operator') {
  const a = an.a;
  if (!isOpen(a.state)) return;
  const requested: string[] = [], unreachable: string[] = [];
  for (const id of a.nearby_device_ids) {
    const cam = w.cameras.find((c) => c.dev.id === id)!;
    const live = w.requests.some((r) => r.camera_id === id && r.anomaly_id === a.id && (r.status === 'pending' || r.status === 'acknowledged'));
    if (live) continue;
    const offline = cam.status === 'offline';
    w.requests.push({ id: nextId(w, 'REQ', 3), tick: w.tick, anomaly_id: a.id, camera_id: id, requested_by: by, status: offline ? 'unreachable' : 'pending', resolved_tick: offline ? w.tick : null });
    if (offline) unreachable.push(id);
    else { requested.push(id); if (cam.sampling === 'normal') cam.sampling = 'requested'; }
  }
  if (!requested.length && !unreachable.length) return;
  setStep(w, a, 3, 'done', by, `Requested ${requested.join(', ') || 'none'} (simulated).${unreachable.length ? ` ${unreachable.join(', ')} offline.` : ''}`);
  if (a.state === 'detected') changeState(w, an, 'investigating');
  emit(w, 'monitoring_requested', 'camera', `Closer look requested from ${requested.join(', ') || 'no reachable camera'} for ${a.id}${unreachable.length ? ` (${unreachable.join(', ')} offline)` : ''}`,
    { entity_id: a.id, row: a.location.row, col: a.location.col });
}

function changeState(w: World, an: AnomalyRT, next: WildlifeAnomaly['state']) {
  if (an.a.state === next) return;
  an.a.state = next;
  emit(w, 'anomaly_state_change', next === 'potential_fire' ? 'alert' : 'wildlife', `${an.a.id} is now ${next.replace('_', ' ')}`, { entity_id: an.a.id, row: an.a.location.row, col: an.a.location.col });
}

function addEvidence(w: World, an: AnomalyRT, key: string, make: () => Omit<EvidenceItem, 'id'>, conf: number, summary: string) {
  const full = `${an.a.id}|${key}`;
  const old = w.evidenceIndex.get(full);
  if (old) {
    if (conf > old.confidence) { old.confidence = +conf.toFixed(2); old.summary = summary; old.timestamp_utc = utcAt(w, tMinOf(w)); }
    return false;
  }
  const item: EvidenceItem = { id: `E${an.a.evidence.length + 1}`, ...make() };
  an.a.evidence.push(item);
  w.evidenceIndex.set(full, item);
  emit(w, 'evidence_added', item.stance === 'supports' ? 'alert' : 'info', `${an.a.id} evidence from ${item.source}: ${item.stance}`, { entity_id: an.a.id });
  return true;
}

/** Where the strongest supporting fire sign places the fire. */
const fireLoc = new WeakMap<AnomalyRT, { loc: [number, number]; conf: number }>();

/**
 * Folds captures and satellite detections into every open anomaly (or only
 * into `review`, when it is checking archived frames from before it existed).
 */
export function gatherEvidence(w: World, caps: Capture[], sats: SatDetection[], review?: AnomalyRT) {
  const at = utcAt(w, tMinOf(w));
  for (const an of review ? [review] : w.anomalies) {
    const a = an.a;
    if (!isOpen(a.state) || (!review && w.tick < an.evidenceFromTick)) continue;
    let touched = false;
    for (const cap of caps) {
      if (!a.nearby_device_ids.includes(cap.camera_id)) continue;
      const thermal = cap.camera_kind === 'thermal_camera';
      const earlier = cap.tick < w.tick ? `Recorded ${utcAt(w, cap.t_min).slice(11, 16)} UTC, before the anomaly. ` : '';
      const src = `${cap.camera_id} ${thermal ? 'thermal camera' : 'camera trap'}`;
      const kind = thermal ? 'thermal' as const : 'camera' as const;
      const base = { source: src, kind, provenance: 'simulated' as const, timestamp_utc: utcAt(w, cap.t_min) };
      if ((cap.label_kind === 'fire_sign' || cap.label_kind === 'hot_spot') && cap.confidence >= 0.5) {
        const text = earlier + (thermal
          ? `Hot spot ${Math.round((cap.max_temp_c ?? 0) - (cap.background_temp_c ?? 0))} °C above background.`
          : 'Smoke/flame detector flags a plume in frame.');
        addEvidence(w, an, `${cap.camera_id}|supports`, () => ({ ...base, confidence: +cap.confidence.toFixed(2), stance: 'supports', summary: text }), cap.confidence, text);
        const prev = fireLoc.get(an);
        if (cap.located && (!prev || cap.confidence > prev.conf)) fireLoc.set(an, { loc: cap.located, conf: cap.confidence });
        touched = true;
      } else if (cap.label_kind === 'object' && cap.confidence >= 0.6) {
        const text = `${earlier}People or a vehicle in frame (${cap.label}); a human cause for the movement is likely.`;
        addEvidence(w, an, `${cap.camera_id}|contradicts`, () => ({ ...base, confidence: +cap.confidence.toFixed(2), stance: 'contradicts', summary: text }), cap.confidence, text);
        touched = true;
      } else if (cap.label_kind === 'clear' && thermal) {
        const inRange = cellDist([a.location.row, a.location.col], camAt(w, cap.camera_id)) * GRID.cellMeters <= PARAMS.cameras.thermal.range_m;
        const text = inRange ? 'No hot spot in view, and the anomaly is within thermal range.' : 'No hot spot in view (anomaly is beyond thermal range).';
        addEvidence(w, an, `${cap.camera_id}|clear`, () => ({ ...base, confidence: inRange ? 0.6 : 0.3, stance: inRange ? 'contradicts' : 'neutral', summary: text }), inRange ? 0.6 : 0.3, text);
        touched = true;
      } else if (cap.label_kind !== 'object') {
        const text = cap.label_kind === 'species' ? `Animals in frame (${shortSpecies(cap.label)}); no smoke or flame.`
          : cap.label_kind === 'fire_sign' ? 'Possible faint haze, low confidence (fog is likely).'
            : cap.label_kind === 'hot_spot' ? 'Weak heat signature, likely sun-warmed rock.' : 'No smoke or flame in frame.';
        addEvidence(w, an, `${cap.camera_id}|neutral`, () => ({ ...base, confidence: 0.4, stance: 'neutral', summary: text }), 0.4, text);
        touched = true;
      }
    }
    for (const d of sats) {
      const dr = Math.max(d.footprint[0] - a.location.row, 0, a.location.row - d.footprint[2]);
      const dc = Math.max(d.footprint[1] - a.location.col, 0, a.location.col - d.footprint[3]);
      if (Math.hypot(dr, dc) > PARAMS.investigation.satellite_near_cells) continue;
      const text = `${d.satellite} thermal anomaly (~1 km pixel) at ${d.row}, ${d.col}, ${d.confidence_pct}% confidence.`;
      addEvidence(w, an, `${d.id}|supports`, () => ({ source: `Satellite ${d.id}`, kind: 'satellite', provenance: 'simulated', timestamp_utc: at, confidence: d.confidence_pct / 100, stance: 'supports', summary: text }), d.confidence_pct / 100, text);
      const prev = fireLoc.get(an);
      if (!prev) fireLoc.set(an, { loc: [d.row, d.col], conf: d.confidence_pct / 100 });
      touched = true;
    }
    if (touched) {
      if (!review && a.log[3].status !== 'done' && a.log[2].status === 'done') setStep(w, a, 4, 'done', 'system', 'Camera frames received (simulated).');
      if (a.evidence.some((e) => e.kind !== 'movement')) setStep(w, a, 5, 'done', 'system', `${a.evidence.length - 1} camera or satellite item${a.evidence.length === 2 ? '' : 's'} analysed.`);
    }
    applyStateMachine(w, an);
  }
}

const camAt = (w: World, id: string): [number, number] => { const c = w.cameras.find((x) => x.dev.id === id)!; return [c.dev.row, c.dev.col]; };

/** Part C.5, plus raising a fire alert when an anomaly becomes a potential fire. */
export function applyStateMachine(w: World, an: AnomalyRT) {
  const a = an.a;
  if (!isOpen(a.state)) return;
  const others = a.evidence.filter((e) => e.kind !== 'movement');
  const sup = others.filter((e) => e.stance === 'supports');
  const strongContra = others.some((e) => e.stance === 'contradicts' && e.confidence >= PARAMS.operator.dismiss_conf);
  if (strongContra && an.contradictedSinceTick === null) an.contradictedSinceTick = w.tick;
  if (sup.length && (a.state === 'detected' || a.state === 'investigating')) {
    changeState(w, an, 'corroborated');
    setStep(w, a, 6, 'done', 'system', `Corroborated: ${sup.length} of ${others.length} camera or satellite sources support.`);
  }
  const strong = sup.some((e) => e.confidence >= 0.6) || new Set(sup.map((e) => e.source)).size >= 2;
  if (a.state === 'corroborated' && strong) {
    changeState(w, an, 'potential_fire');
    setStep(w, a, 6, 'done', 'system', `Classified as potential fire: ${sup.length} of ${others.length} sources support.`);
    const loc = fireLoc.get(an)?.loc ?? [a.location.row, a.location.col];
    const alert = raiseAlert(w, 'wildlife_anomaly', a.id, loc, `${a.title} near cameras with fire signs`, a.id);
    an.alertId = alert.id;
    setStep(w, a, 7, 'active', null, w.policy.operator.auto ? 'Awaiting verification by the operator policy.' : 'Awaiting operator verification.');
  }
}

export const isOpenAlert = (al: FireAlert) => al.state !== 'dismissed';

/** Raises a fire alert, or returns the open alert already within 1 km. */
export function raiseAlert(w: World, source: AlertSource, ref: string, loc: [number, number], summary: string, anomalyId: string | null = null): FireAlert {
  const near = w.alerts.find((al) => isOpenAlert(al) && (w.alertPoints.get(al.id) ?? [[al.row, al.col]]).some((p) => cellDist(p, loc) <= PARAMS.alerts.merge_cells));
  if (near) {
    const pts = w.alertPoints.get(near.id)!;
    if (!pts.some((p) => p[0] === loc[0] && p[1] === loc[1])) pts.push([loc[0], loc[1]]);
    if (anomalyId && !near.anomaly_id) near.anomaly_id = anomalyId;
    emit(w, 'alert_merged', 'info', `${source.replace('_', ' ')} signal joins existing alert ${near.id}`, { entity_id: near.id, row: near.row, col: near.col });
    if (anomalyId && near.state === 'verified_incident') {
      const an = w.anomalies.find((x) => x.a.id === anomalyId);
      if (an && isOpen(an.a.state)) { an.a.state = 'verified_incident'; setStep(w, an.a, 7, 'done', 'system', `Joined verified incident ${near.incident_id}.`); }
    }
    return near;
  }
  const t = tMinOf(w);
  const al: FireAlert = {
    id: nextId(w, 'FA'), source_kind: source, anomaly_id: anomalyId, source_ref: ref, row: loc[0], col: loc[1],
    raised_tick: w.tick, raised_min: t, state: 'potential_fire', resolved_min: null, resolved_by: null, dismiss_reason: null, incident_id: null, summary,
  };
  w.alerts.push(al);
  w.alertPoints.set(al.id, [[loc[0], loc[1]]]);
  const what = { wildlife_anomaly: 'wildlife anomaly', camera: 'camera trap smoke', thermal: 'thermal hot spot', satellite: 'satellite detection' }[source];
  emit(w, 'alert_raised', 'alert', `Fire alert ${al.id} raised from a ${what} at ${loc[0]}, ${loc[1]}: potential fire`, { entity_id: al.id, row: loc[0], col: loc[1] });
  return al;
}

/** Camera and satellite pathways (only when those signals are switched on). */
export function directAlerts(w: World, caps: Capture[], sats: SatDetection[]) {
  if (w.policy.signals.includes('camera')) {
    for (const cap of caps) {
      if ((cap.label_kind !== 'fire_sign' && cap.label_kind !== 'hot_spot') || cap.confidence < PARAMS.alerts.camera_conf || !cap.located) continue;
      const thermal = cap.label_kind === 'hot_spot';
      raiseAlert(w, thermal ? 'thermal' : 'camera', cap.id, cap.located, thermal ? `${cap.camera_id} hot spot ${Math.round((cap.max_temp_c ?? 0) - (cap.background_temp_c ?? 0))} °C above background` : `${cap.camera_id} sees smoke`);
    }
  }
  if (w.policy.signals.includes('satellite')) {
    for (const d of sats) raiseAlert(w, 'satellite', d.id, [d.row, d.col], `${d.satellite} thermal anomaly, ${d.confidence_pct}% confidence, ~1 km pixel`);
  }
}
