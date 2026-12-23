// Rule-based wildlife anomaly detector (Part S.5.7).
// It only sees what the camera traps reported (labelled species, counts,
// headings, camera positions). It never reads the simulation truth, and it
// never decides that something is a fire: it raises anomalies to investigate.
import type { EvidenceItem, InvestigationStep, WildlifeAnomaly } from '../types';
import { PARAMS } from './params';
import type { Capture } from './types';
import { cellDist, nextId, shortSpecies, tMinOf, utcAt, type AnomalyRT, type World } from './world';

export const STEP_LABELS = [
  'Anomaly detected', 'Nearby devices identified', 'Monitoring requested', 'Device response received',
  'Evidence analysed', 'Event classified', 'Operator notified',
];

const isOpen = (an: AnomalyRT) => an.a.state !== 'dismissed' && an.a.state !== 'verified_incident';

/** Groups detections of one species whose cameras are within 1.5 km of each other. */
function clusters(obs: Capture[]): Capture[][] {
  const parent = obs.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < obs.length; i++)
    for (let j = i + 1; j < obs.length; j++)
      if (cellDist(obs[i].located!, obs[j].located!) <= PARAMS.detector.cluster_cells) parent[find(i)] = find(j);
  const groups = new Map<number, Capture[]>();
  obs.forEach((o, i) => { const r = find(i); groups.set(r, [...(groups.get(r) ?? []), o]); });
  return [...groups.values()];
}

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

interface Summary {
  species: string;
  total: number;
  score: number;
  pattern: WildlifeAnomaly['pattern'];
  location: [number, number];
  track: [number, number][];
  heading: number | null;
  speed: number | null;
  speciesConf: number;
  outside: number;
  rate: number;
  normalPerDay: number;
  cameras: string[];
  hasFleeingTruth: boolean;
}

function summarise(w: World, species: string, group: Capture[]): Summary | null {
  const D = PARAMS.detector;
  const total = group.reduce((s, o) => s + (o.count ?? 1), 0);
  if (total < D.min_animals) return null;
  // "Normal" comes from the warm-up: how many of this species each camera usually records.
  const pc = w.perCamera[species] ?? {};
  const cameras = [...new Set(group.map((o) => o.camera_id))].sort();
  const normalPerDay = cameras.reduce((sum, id) => sum + (pc[id] ?? 0), 0);
  const windowDays = (D.window_ticks * PARAMS.tick_min) / (24 * 60);
  const rate = total / Math.max(D.expected_floor, normalPerDay * windowDays);
  const outside = group.filter((o) => (pc[o.camera_id] ?? 0) < D.familiar_per_day).length / group.length;
  const hs = group.filter((o) => o.heading_deg !== null).map((o) => (o.heading_deg! * Math.PI) / 180);
  let R = 0, heading: number | null = null;
  if (hs.length) {
    const sx = hs.reduce((s, a) => s + Math.sin(a), 0), cx = hs.reduce((s, a) => s + Math.cos(a), 0);
    heading = ((Math.atan2(sx, cx) * 180) / Math.PI + 360) % 360;
    if (hs.length >= 2) R = Math.hypot(sx, cx) / hs.length;
  }
  const recentFrom = w.tick - 12 + 1; // last 2 h
  const perCam = new Map<string, number>();
  for (const o of group) if (o.tick >= recentFrom) perCam.set(o.camera_id, (perCam.get(o.camera_id) ?? 0) + (o.count ?? 1));
  let agg = 0;
  for (const [id, n] of perCam) agg = Math.max(agg, clamp01((n / Math.max(D.expected_floor, ((pc[id] ?? 0) * 2) / 24) - 1) / 4));
  const score = clamp01(0.35 * clamp01((rate - 2) / 6) + 0.3 * outside + 0.2 * R + 0.15 * agg);
  const pattern: WildlifeAnomaly['pattern'] = outside >= 0.5 ? 'displacement' : agg >= 0.5 ? 'aggregation' : R >= 0.7 ? 'direction_change' : 'activity_spike';
  const recent = group.filter((o) => o.tick > w.tick - D.recent_ticks);
  const basis = recent.length ? recent : group.slice(-1);
  const wsum = basis.reduce((s, o) => s + (o.count ?? 1), 0);
  const location: [number, number] = [
    Math.round(basis.reduce((s, o) => s + o.located![0] * (o.count ?? 1), 0) / wsum),
    Math.round(basis.reduce((s, o) => s + o.located![1] * (o.count ?? 1), 0) / wsum),
  ];
  const ordered = [...group].sort((a, b) => a.tick - b.tick || a.id.localeCompare(b.id));
  const track: [number, number][] = [];
  for (const o of ordered) {
    const last = track[track.length - 1];
    if (!last || last[0] !== o.located![0] || last[1] !== o.located![1]) track.push([o.located![0], o.located![1]]);
  }
  let speed: number | null = null;
  if (track.length >= 2) {
    const secs = (ordered[ordered.length - 1].tick - ordered[0].tick) * PARAMS.tick_min * 60;
    if (secs > 0) speed = +((cellDist(track[0], track[track.length - 1]) * 100) / secs).toFixed(2);
  }
  return {
    species, total, score, pattern, location, track: track.slice(-12), heading: heading === null ? null : Math.round(heading), speed,
    speciesConf: group.reduce((s, o) => s + o.confidence, 0) / group.length, outside, rate, normalPerDay, cameras,
    hasFleeingTruth: group.some((o) => o.truth_herd_state === 'fleeing'),
  };
}

function titleFor(s: Summary): string {
  const sp = shortSpecies(s.species);
  const Sp = sp.charAt(0).toUpperCase() + sp.slice(1);
  switch (s.pattern) {
    case 'displacement': return `${Sp} moving out of their usual range`;
    case 'aggregation': return `${Sp} gathering in one place`;
    case 'direction_change': return `${Sp} moving together in one direction`;
    default: return `Activity spike: ${sp}`;
  }
}

function movementSummary(s: Summary): string {
  const dir = s.heading === null ? '' : ` Reported headings average ${Math.round(s.heading)}°.`;
  const normal = s.normalPerDay < 0.5 ? 'almost never seen there' : `normally about ${s.normalPerDay.toFixed(1)} a day there`;
  return `${s.total} ${shortSpecies(s.species)} recorded in 3 h at ${s.cameras.join(', ')} (${normal}). ${Math.round(s.outside * 100)}% of sightings at cameras where this species is rarely recorded.${dir}`;
}

function nearestRange(w: World, species: string, loc: [number, number]): [number, number][] {
  const polys = w.ranges[species] ?? [];
  let best = polys[0] ?? [], bd = Infinity;
  for (const p of polys) {
    const cr = p.reduce((s, v) => s + v[0], 0) / p.length, cc = p.reduce((s, v) => s + v[1], 0) / p.length;
    const d = cellDist([cr, cc], loc);
    if (d < bd) { bd = d; best = p; }
  }
  return best;
}

/** Runs the detector for this tick. Returns newly created anomalies. */
export function detectAnomalies(w: World): AnomalyRT[] {
  const D = PARAMS.detector;
  const from = w.tick - D.window_ticks + 1;
  const created: AnomalyRT[] = [];
  const window: Capture[] = [];
  for (let i = w.captures.length - 1; i >= 0 && w.captures[i].tick >= from; i--) {
    const c = w.captures[i];
    if (c.label_kind === 'species' && c.located) window.push(c);
  }
  window.reverse();
  const bySpecies = new Map<string, Capture[]>();
  for (const o of window) bySpecies.set(o.label, [...(bySpecies.get(o.label) ?? []), o]);
  const species = [...bySpecies.keys()].sort();
  const t = tMinOf(w);
  for (const sp of species) {
    for (const group of clusters(bySpecies.get(sp)!)) {
      if (!group.some((o) => o.tick === w.tick)) continue; // only act on fresh sightings
      const s = summarise(w, sp, group);
      if (!s) continue;
      const open = w.anomalies.find((an) => isOpen(an) && an.species === sp && cellDist([an.a.location.row, an.a.location.col], s.location) <= D.merge_cells);
      if (open) {
        const a = open.a;
        a.anomaly_score = +Math.max(a.anomaly_score, s.score).toFixed(2);
        a.detections = s.total;
        a.track = mergeTrack(a.track, s.track);
        a.heading_deg = s.heading;
        a.speed_m_s = s.speed;
        a.location = { row: s.location[0], col: s.location[1] };
        a.last_seen_utc = utcAt(w, t);
        const e1 = a.evidence.find((e) => e.id === 'E1');
        if (e1) { e1.confidence = a.anomaly_score; e1.summary = movementSummary(s); e1.timestamp_utc = a.last_seen_utc; }
        a.baseline_detections_per_day = +s.normalPerDay.toFixed(1);
        continue;
      }
      if (s.score < D.create_score) continue;
      const id = nextId(w, 'W');
      const at = utcAt(w, t);
      const e1: EvidenceItem = {
        id: 'E1', source: 'Movement model', kind: 'movement', provenance: 'simulated', timestamp_utc: at,
        confidence: +s.score.toFixed(2), stance: 'supports', summary: movementSummary(s),
      };
      const log: InvestigationStep[] = STEP_LABELS.map((label, i) => ({ step: i + 1, label, status: 'pending', at_utc: null, actor: null }));
      const a: WildlifeAnomaly = {
        id, title: titleFor(s), state: 'detected', provenance: 'simulated',
        species: sp, species_confidence: +s.speciesConf.toFixed(2), detections: s.total, baseline_detections_per_day: +s.normalPerDay.toFixed(1),
        heading_deg: s.heading, speed_m_s: s.speed, anomaly_score: +s.score.toFixed(2), pattern: s.pattern,
        location: { row: s.location[0], col: s.location[1] }, last_seen_utc: at, track: s.track,
        baseline_range: nearestRange(w, sp, s.location), nearby_device_ids: [], evidence: [e1], log,
      };
      const an: AnomalyRT = { a, species: sp, createdTick: w.tick, createdTrue: s.hasFleeingTruth, contradictedSinceTick: null, alertId: null, evidenceFromTick: w.tick + 1 };
      w.anomalies.push(an);
      created.push(an);
    }
  }
  return created;
}

function mergeTrack(old: [number, number][], fresh: [number, number][]): [number, number][] {
  const out = [...old];
  for (const p of fresh) {
    if (out.some((q) => q[0] === p[0] && q[1] === p[1])) continue;
    out.push(p);
  }
  return out.slice(-12);
}

