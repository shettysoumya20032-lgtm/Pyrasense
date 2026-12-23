// Measured outcomes of one run (Part S.9). Times are minutes after the first
// ignition; null means it never happened in the run. Some metrics use the
// simulation truth (which herd was really fleeing) and exist only for evaluation.
import { GRID } from '../config';
import { N } from '../utils/spread';
import type { Metrics, RunSummary } from './types';
import { tMinOf, type World } from './world';

export function computeMetrics(w: World): RunSummary {
  const end = tMinOf(w);
  const ign = w.firstIgnitionMin;
  const rel = (t: number | null | undefined) => (ign === null || t === null || t === undefined || !isFinite(t) ? null : Math.max(0, t - ign));
  const min = (xs: number[]) => (xs.length ? Math.min(...xs) : null);
  const afterIgn = (t: number) => ign !== null && t >= ign;

  const anomalyTimes = w.anomalies.map((a) => a.createdTick * 10);
  const trueTimes = w.anomalies.filter((a) => a.createdTrue).map((a) => a.createdTick * 10);
  const camFire = w.captures.filter((c) => c.label_kind === 'fire_sign' && c.confidence >= 0.5 && afterIgn(c.t_min)).map((c) => c.t_min);
  const thermal = w.captures.filter((c) => c.label_kind === 'hot_spot' && c.confidence >= 0.5 && afterIgn(c.t_min)).map((c) => c.t_min);
  const satT = w.sat.map((d) => d.t_min);
  const firstAlert = [...w.alerts].sort((a, b) => a.raised_min - b.raised_min)[0] ?? null;
  const verified = min(w.incidents.map((i) => i.verified_min));
  const arrivals = w.dispatches.map((d) => d.arrival_min).filter((t) => t <= end);

  const arr = w.fire.arrival;
  let finalArea = 0;
  for (let k = 0; k < N; k++) if (arr[k] < end) finalArea++;
  // Contained = every separate fire is sealed; the time is when the last one was.
  const fires = w.containment;
  const contained = fires.length && fires.every((f) => f.contained_min !== null) ? Math.max(...fires.map((f) => f.contained_min!)) : null;
  let highRisk = 0;
  for (let k = 0; k < N; k++) if (arr[k] < end && (w.risks[k].risk === 'high' || w.risks[k].risk === 'critical')) highRisk++;

  const falseAnoms = w.anomalies.filter((a) => !a.createdTrue);
  const falseAlerts = w.alerts.filter((al) => {
    for (let r = Math.max(0, al.row - 10); r <= Math.min(GRID.rows - 1, al.row + 10); r++)
      for (let c = Math.max(0, al.col - 10); c <= Math.min(GRID.cols - 1, al.col + 10); c++)
        if (Math.hypot(r - al.row, c - al.col) <= 10 && arr[r * GRID.cols + c] <= al.raised_min) return false;
    return true;
  }).length;

  const fa = rel(firstAlert?.raised_min ?? null);
  const fs = rel(min(satT));
  const metrics: Metrics = {
    first_wildlife_anomaly_min: rel(min(anomalyTimes.filter(afterIgn))),
    first_true_anomaly_min: rel(min(trueTimes)),
    first_camera_fire_sign_min: rel(min(camFire)),
    first_thermal_hot_spot_min: rel(min(thermal)),
    first_satellite_detection_min: fs,
    first_alert_min: fa,
    verified_min: rel(verified),
    detection_lead_vs_satellite_min: fa !== null && fs !== null ? fs - fa : null,
    first_unit_arrival_min: rel(min(arrivals)),
    containment_min: rel(contained),
    final_area_ha: finalArea,
    peak_burning_ha: w.peakBurning,
    assets_reached: w.assetsReached.length,
    high_risk_burned: highRisk,
    false_anomalies: falseAnoms.length,
    false_anomalies_dismissed: falseAnoms.filter((a) => a.a.state === 'dismissed').length,
    false_alerts: falseAlerts,
    monitoring_requests: w.requests.length,
    unreachable_requests: w.requests.filter((r) => r.status === 'unreachable' || r.status === 'timed_out').length,
    ...windShiftMetrics(w, end, finalArea, rel),
  };
  return {
    config_id: w.cfg.id, seed: w.seed, policy: w.policy, metrics,
    first_alert_source: firstAlert?.source_kind ?? null,
    assets_reached_names: [...w.assetsReached],
  };
}

/** Wind Shift outcomes: all null when the run had no disruption. */
function windShiftMetrics(w: World, end: number, finalArea: number, rel: (t: number | null) => number | null) {
  const td = w.firstDisruptionMin;
  if (td === null) {
    return {
      first_disruption_min: null, area_at_disruption_ha: null, area_added_after_disruption_ha: null, assets_reached_after_disruption: null,
      units_failed: null, replans: null, units_reassigned: null, replan_evaluations: null, unit_busy_after_disruption_pct: null, fronts_planned_max: null,
    };
  }
  const usable = w.units.filter((u) => !u.failed && u.deployable);
  const busy = usable.reduce((s, u) => s + u.activeAfterMin, 0);
  return {
    first_disruption_min: rel(td),
    area_at_disruption_ha: w.areaAtDisruption,
    area_added_after_disruption_ha: w.areaAtDisruption === null ? null : finalArea - w.areaAtDisruption,
    assets_reached_after_disruption: w.assetsReached.length - w.assetsAtDisruption,
    units_failed: w.units.filter((u) => u.failed).length,
    replans: w.replans.length,
    units_reassigned: w.unitsReassigned,
    replan_evaluations: w.evaluations,
    unit_busy_after_disruption_pct: usable.length && end > td ? Math.round((1000 * busy) / (usable.length * (end - td))) / 10 : null,
    fronts_planned_max: w.replans.reduce((m, r) => Math.max(m, r.fronts.length), 0),
  };
}

export const METRIC_META: Record<keyof Metrics, { label: string; unit: 'min' | 'ha' | 'count' | '%'; better: 'lower' | 'higher' | null; truth?: boolean; windShift?: boolean }> = {
  first_wildlife_anomaly_min: { label: 'First wildlife anomaly', unit: 'min', better: 'lower' },
  first_true_anomaly_min: { label: 'First anomaly caused by fleeing animals', unit: 'min', better: 'lower', truth: true },
  first_camera_fire_sign_min: { label: 'First camera smoke sighting', unit: 'min', better: 'lower' },
  first_thermal_hot_spot_min: { label: 'First thermal hot spot', unit: 'min', better: 'lower' },
  first_satellite_detection_min: { label: 'First satellite detection', unit: 'min', better: 'lower' },
  first_alert_min: { label: 'First fire alert', unit: 'min', better: 'lower' },
  verified_min: { label: 'Fire verified', unit: 'min', better: 'lower' },
  detection_lead_vs_satellite_min: { label: 'Alert lead over satellite', unit: 'min', better: 'higher' },
  first_unit_arrival_min: { label: 'First unit on scene', unit: 'min', better: 'lower' },
  containment_min: { label: 'Contained', unit: 'min', better: 'lower' },
  final_area_ha: { label: 'Burned area at end', unit: 'ha', better: 'lower' },
  peak_burning_ha: { label: 'Peak area burning at once', unit: 'ha', better: 'lower' },
  assets_reached: { label: 'Protected places reached by fire', unit: 'count', better: 'lower' },
  high_risk_burned: { label: 'High-risk cells burned', unit: 'count', better: 'lower' },
  false_anomalies: { label: 'Anomalies not caused by fire', unit: 'count', better: 'lower', truth: true },
  false_anomalies_dismissed: { label: 'Of those, dismissed', unit: 'count', better: 'higher', truth: true },
  false_alerts: { label: 'Fire alerts with no fire within 1 km', unit: 'count', better: 'lower', truth: true },
  monitoring_requests: { label: 'Camera requests sent', unit: 'count', better: null },
  unreachable_requests: { label: 'Requests not answered', unit: 'count', better: null },
  first_disruption_min: { label: 'Disruption hits', unit: 'min', better: null, windShift: true },
  area_at_disruption_ha: { label: 'Burned when the disruption hit', unit: 'ha', better: null, windShift: true },
  area_added_after_disruption_ha: { label: 'Burned after the disruption', unit: 'ha', better: 'lower', windShift: true },
  assets_reached_after_disruption: { label: 'Places reached after the disruption', unit: 'count', better: 'lower', windShift: true },
  units_failed: { label: 'Units lost', unit: 'count', better: null, windShift: true },
  replans: { label: 'Replans', unit: 'count', better: null, windShift: true },
  units_reassigned: { label: 'Units moved by a replan', unit: 'count', better: null, windShift: true },
  replan_evaluations: { label: 'Forecasts run by the planner', unit: 'count', better: null, windShift: true },
  unit_busy_after_disruption_pct: { label: 'Unit time working after the disruption', unit: '%', better: null, windShift: true },
  fronts_planned_max: { label: 'Most fronts planned at once', unit: 'count', better: null, windShift: true },
};
