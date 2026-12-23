import { cellIndex } from '../config';
import type { CellRisk, Confidence, LandCover, RiskClass, RiskFactor, TerrainCell, WeatherHour, Zone } from '../types';

// Transparent rules baseline used for the UI demo. The ML model replaces this
// behind services/api.ts; the panel just renders whatever factors it returns.
export const FUEL: Record<LandCover, number> = {
  grass: 0.92, shrub: 0.78, tree: 0.55, cropland: 0.38, bare: 0.08, built: 0.12, water: 0,
};

export const RISK_ORDER: RiskClass[] = ['low', 'moderate', 'high', 'critical'];

/** Score from which each class counts. */
export const RISK_FROM = { moderate: 0.46, high: 0.64, critical: 0.76 } as const;

export function classify(score: number): RiskClass {
  if (score >= RISK_FROM.critical) return 'critical';
  if (score >= RISK_FROM.high) return 'high';
  if (score >= RISK_FROM.moderate) return 'moderate';
  return 'low';
}

export function weatherDryness(w: WeatherHour): number {
  const heat = Math.min(1, Math.max(0, (w.temperature_c - 14) / 22));
  const dry = 1 - w.relative_humidity_pct / 100;
  const wind = Math.min(1, w.wind_speed_m_s / 9);
  return 0.35 * heat + 0.4 * dry + 0.25 * wind;
}

export function computeRisk(cells: TerrainCell[], w: WeatherHour): CellRisk[] {
  const wx = weatherDryness(w);
  return cells.map((c) => {
    const fuel = FUEL[c.land_cover];
    const slope = Math.min(1, c.slope_deg / 32);
    // South- and west-facing slopes dry faster in this region.
    const aspectDry = 0.5 + 0.5 * Math.cos(((c.aspect_deg - 225) * Math.PI) / 180);
    const moisture = Math.min(1, Math.max(0, 1 - (c.soil_moisture - 0.07) / 0.26)) * (0.75 + 0.25 * aspectDry);
    const parts: Record<RiskFactor, number> = {
      fuel: 0.36 * fuel,
      slope: 0.16 * slope,
      moisture: 0.2 * moisture,
      weather: 0.28 * wx,
    };
    const raw = fuel === 0 ? 0 : parts.fuel + parts.slope + parts.moisture + parts.weather;
    const score = Math.min(1, raw * (0.55 + 0.6 * fuel));
    const total = parts.fuel + parts.slope + parts.moisture + parts.weather || 1;
    const factors = {
      fuel: parts.fuel / total,
      slope: parts.slope / total,
      moisture: parts.moisture / total,
      weather: parts.weather / total,
    };
    return {
      row: c.row,
      col: c.col,
      score,
      risk: classify(score),
      confidence: confidenceFor(c),
      factors,
      provenance: 'simulated' as const,
    };
  });
}

// Confidence from how mixed the cell's land cover is. Weather is one area-wide
// ERA5 series, so distance to a station no longer applies.
function confidenceFor(c: TerrainCell): Confidence {
  const purity = Math.max(c.tree_fraction, c.shrub_fraction, c.grass_fraction);
  if (purity < 0.45) return 'low';
  if (purity < 0.6) return 'medium';
  return 'high';
}

export function summarize(risks: CellRisk[]) {
  const counts: Record<RiskClass, number> = { low: 0, moderate: 0, high: 0, critical: 0 };
  let sum = 0;
  for (const r of risks) {
    counts[r.risk]++;
    sum += r.score;
  }
  const n = risks.length || 1;
  const mean = sum / n;
  // Landscape class is driven by the share of dangerous cells, not the mean.
  const crit = counts.critical / n, hi = (counts.high + counts.critical) / n;
  const overall: RiskClass = crit > 0.08 ? 'critical' : hi > 0.2 ? 'high' : hi > 0.06 ? 'moderate' : 'low';
  return { counts, mean, overall };
}

/** Fills in each zone's peak risk (highest class among its cells) where the data has none. */
export function withPeakRisk(zones: Zone[], risks: CellRisk[]): Zone[] {
  return zones.map((z) => {
    if (z.peak_risk) return z;
    let peak: RiskClass = 'low';
    for (const [r, c] of z.cells) {
      const k = risks[cellIndex(r, c)]?.risk;
      if (k && RISK_ORDER.indexOf(k) > RISK_ORDER.indexOf(peak)) peak = k;
    }
    return { ...z, peak_risk: peak };
  });
}
