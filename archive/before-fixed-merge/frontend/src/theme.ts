import type { DeviceStatus, EventState, LandCover, Provenance, RiskClass, UnitStatus } from './types';

// JS copies of the design tokens, for MapLibre paint and charts.
export const C = {
  bg: '#0a0b0a', s1: '#111311', s2: '#171a17', line: '#252924', ink: '#ece8df', mute: '#a4a297', dim: '#6f6f66',
  veg: '#6a8a62', cyan: '#62c6d3', amber: '#e4a84a', orange: '#e27840', red: '#d9493a', blue: '#5b93d8',
  asset: '#a9bfd8', model: '#b8a6e6', forest: '#3d5a40', olive: '#8c8d55',
};

export const RISK_COLOR: Record<RiskClass, string> = {
  low: '#6a8a62', moderate: '#cdb458', high: '#e27840', critical: '#d9493a',
};
export const RISK_LABEL: Record<RiskClass, string> = {
  low: 'Low risk', moderate: 'Moderate risk', high: 'High risk', critical: 'Critical risk',
};

export const LANDCOVER_COLOR: Record<LandCover, string> = {
  tree: '#2e4a33', shrub: '#5d7247', grass: '#a49d63', cropland: '#94805c', built: '#85857e', bare: '#73665a', water: '#3d6f9e',
};
export const LANDCOVER_LABEL: Record<LandCover, string> = {
  tree: 'Tree cover', shrub: 'Shrubland', grass: 'Grassland', cropland: 'Cropland', built: 'Built-up', bare: 'Bare ground', water: 'Water',
};

export const PROVENANCE: Record<Provenance, { label: string; color: string; hint: string }> = {
  observed: { label: 'OBSERVED', color: C.cyan, hint: 'Measured real-world data (survey, satellite or sensor)' },
  historical: { label: 'HISTORICAL', color: C.mute, hint: 'Imported past record' },
  modelled: { label: 'MODELLED', color: C.model, hint: 'Output of a model or rule set' },
  simulated: { label: 'SIMULATED', color: C.amber, hint: 'Synthetic demonstration data' },
};

export const STATE: Record<EventState, { label: string; color: string }> = {
  detected: { label: 'Detected', color: C.amber },
  investigating: { label: 'Investigating', color: C.cyan },
  corroborated: { label: 'Corroborated', color: C.cyan },
  dismissed: { label: 'Dismissed', color: C.dim },
  potential_fire: { label: 'Potential fire', color: C.orange },
  verified_incident: { label: 'Verified incident', color: C.red },
};

export const DEVICE_STATUS: Record<DeviceStatus, { label: string; color: string }> = {
  online: { label: 'Online', color: C.cyan },
  idle: { label: 'Idle', color: '#86aeb4' },
  no_response: { label: 'No response', color: C.amber },
  offline: { label: 'Offline', color: C.dim },
};

export const UNIT_STATUS: Record<UnitStatus, { label: string; color: string }> = {
  available: { label: 'Available', color: C.veg },
  assigned: { label: 'Assigned', color: C.cyan },
  en_route: { label: 'En route', color: C.cyan },
  cooldown: { label: 'Cooldown', color: C.amber },
  unavailable: { label: 'Unavailable', color: C.dim },
};

/** Elevation colour ramp stretched over the study area's own range (real terrain is 760–1,170 m; demo terrain differs). */
export const ELEVATION_STOPS = ['#20402c', '#4f6b3a', '#9a9058', '#c9b48a', '#efe6d2'];
export function elevationRange(cells: { elevation_m: number }[]): [number, number] {
  let lo = Infinity, hi = -Infinity;
  for (const c of cells) { if (c.elevation_m < lo) lo = c.elevation_m; if (c.elevation_m > hi) hi = c.elevation_m; }
  if (!Number.isFinite(lo)) return [0, 1];
  return hi - lo < 1 ? [lo, lo + 1] : [lo, hi];
}
