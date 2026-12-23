import type { DeviceStatus, EventState, LandCover, Provenance, RiskClass, UnitStatus } from './types';

// JS copies of the design tokens, for MapLibre paint and charts.
export const C = {
  bg: '#090f14', s1: '#11181e', s2: '#1a2128', line: '#2a3138', ink: '#eef2f6', mute: '#b9c2cb', dim: '#96a0a9',
  veg: '#62d286', mist: '#87c6da', amber: '#fac547', orange: '#fc7f41', red: '#f75265', blue: '#67aaed',
  asset: '#c3d3ea', lichen: '#b9cd98', forest: '#3f8254', olive: '#b5c25e', accent: '#8fc1ff',
};

export const RISK_COLOR: Record<RiskClass, string> = {
  low: '#62c37a', moderate: '#f0c543', high: '#f77e35', critical: '#f44657',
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
  observed: { label: 'Observed', color: C.mist, hint: 'Measured real-world data (survey, satellite or sensor)' },
  historical: { label: 'Historical', color: C.mute, hint: 'Imported past record' },
  modelled: { label: 'Modelled', color: C.lichen, hint: 'Output of a model or rule set' },
  simulated: { label: 'Simulated', color: C.amber, hint: 'Synthetic demonstration data' },
};

export const STATE: Record<EventState, { label: string; color: string }> = {
  detected: { label: 'Detected', color: C.amber },
  investigating: { label: 'Investigating', color: C.mist },
  corroborated: { label: 'Corroborated', color: C.mist },
  dismissed: { label: 'Dismissed', color: C.dim },
  potential_fire: { label: 'Potential fire', color: C.orange },
  verified_incident: { label: 'Verified incident', color: C.red },
};

export const DEVICE_STATUS: Record<DeviceStatus, { label: string; color: string }> = {
  online: { label: 'Online', color: C.mist },
  idle: { label: 'Idle', color: '#a9cbd6' },
  no_response: { label: 'No response', color: C.amber },
  offline: { label: 'Offline', color: C.dim },
};

export const UNIT_STATUS: Record<UnitStatus, { label: string; color: string }> = {
  available: { label: 'Available', color: C.veg },
  assigned: { label: 'Assigned', color: C.mist },
  en_route: { label: 'En route', color: C.mist },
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
