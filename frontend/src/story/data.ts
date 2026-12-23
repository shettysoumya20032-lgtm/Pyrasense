// Everything the story site shows comes from the same generators and models
// the command centre uses, so the story never shows anything the product can't do.
import * as mock from '../data/mock';
import { computeRisk, summarize, withPeakRisk } from '../utils/risk';
import { buildPlans } from '../utils/allocation';
import { runScenario, type SimParams } from '../utils/spread';
import { DEFAULT_IGNITION, NOW_INDEX } from '../config';
import { sanitizeData } from '../utils/sanitize';
import { source } from '../services/source';

export { DEFAULT_IGNITION } from '../config';

function build() {
  // Same source (database or demo data) and data check as the command centre (services/api.ts).
  const { raw } = source();
  const { data } = sanitizeData({
    terrain: raw.terrain, weather: raw.weather, anomalies: raw.anomalies, devices: raw.devices,
    units: raw.units, zones: raw.zones, assets: raw.assets, detections: raw.detections,
  });
  const { terrain, weather, anomalies, devices, units, assets, detections } = data;
  const shade = raw.shade && raw.shade.length === terrain.length ? raw.shade : mock.hillshade(terrain);
  const now = weather[Math.min(NOW_INDEX, weather.length - 1)];
  const risks = computeRisk(terrain, now);
  const summary = summarize(risks);
  // Database zones carry no stored peak risk; take it from the risk model for this hour.
  const zones = withPeakRisk(data.zones, risks);
  const plans = buildPlans(zones, units, terrain, risks);
  const plan = plans.find((p) => p.id === 'B') ?? plans[0];
  const params: SimParams = {
    ignition: DEFAULT_IGNITION,
    wind_speed_m_s: now.wind_speed_m_s,
    wind_from_deg: now.wind_from_deg,
    rh_pct: now.relative_humidity_pct,
    horizon_min: 360,
  };
  const scenario = runScenario(terrain, risks, units, assets, params);
  // Order cells by score so the heatmap can "develop" from the highest risk down.
  const order = risks.map((r, i) => [r.score, i] as const).sort((a, b) => b[0] - a[0]);
  const riskRank = new Float32Array(risks.length);
  order.forEach(([, i], k) => { riskRank[i] = k / (order.length - 1); });
  const lead = anomalies.find((a) => a.id === 'W-01') ?? anomalies[0];
  // The cell the story explains: the highest ignition-risk score (real weather can leave every cell low).
  const top = risks[order[0]?.[1] ?? 0];
  return { terrain, shade, weather, now, risks, summary, anomalies, lead, top, devices, units, zones, assets, detections, plans, plan, params, scenario, riskRank };
}

export type StoryData = ReturnType<typeof build>;
let cache: StoryData | null = null;
export const storyData = () => (cache ??= build());

/** Weather of a what-if dry afternoon: the hour's wind direction, but 6 m/s and 25% humidity. */
export const DRY = { wind_speed_m_s: 6, rh_pct: 25 } as const;
let dry: ReturnType<typeof runScenario> | null = null;
/** The demo fire on that afternoon, with and without a planned response. Worked out once. */
export function dryScenario() {
  const d = storyData();
  return (dry ??= runScenario(d.terrain, d.risks, d.units, d.assets, { ...d.params, ...DRY }));
}
