import type { DeviceStatus, EventState, LandCover, Provenance, RiskClass, UnitStatus } from '../types';

// JS copies of the launch page's design tokens (base.css), for canvases, 3D and charts. The command centre's are in src/theme.ts.
export const C = {
  bg: '#0a0a0a', s1: '#131211', s2: '#1c1a18', line: '#2b2825', ink: '#fafafa', mute: '#e5e5e5', dim: '#a8a29e',
  veg: '#4ade80', mist: '#7dd3fc', amber: '#ffb020', orange: '#ff6b1a', red: '#ff3d2e', blue: '#60a5fa',
  asset: '#e7e5e4', lichen: '#c5d99a', forest: '#2f855a', olive: '#c2c05e', accent: '#ff6b1a',
  ember: '#ff6b1a', flame: '#ff3d2e', teal: '#2dd4bf',
};

/** The brand's fire gradient, ash to flame, for scales and glows. */
export const FIRE_STOPS = ['#8c8279', '#ffb020', '#ff6b1a', '#ff3d2e'] as const;
export const FIRE_GRADIENT = 'linear-gradient(90deg, #8c8279 0%, #ffb020 38%, #ff6b1a 70%, #ff3d2e 100%)';

export const RISK_COLOR: Record<RiskClass, string> = {
  low: '#8c8279', moderate: '#ffb020', high: '#ff6b1a', critical: '#ff3d2e',
};
export const RISK_LABEL: Record<RiskClass, string> = {
  low: 'Low risk', moderate: 'Moderate risk', high: 'High risk', critical: 'Critical risk',
};

export const LANDCOVER_COLOR: Record<LandCover, string> = {
  tree: '#2d6340', shrub: '#5f7d3f', grass: '#a89a5c', cropland: '#9a7f55', built: '#8a8580', bare: '#7a6a5a', water: '#3b6f9e',
};
export const LANDCOVER_LABEL: Record<LandCover, string> = {
  tree: 'Tree cover', shrub: 'Shrubland', grass: 'Grassland', cropland: 'Cropland', built: 'Built-up', bare: 'Bare ground', water: 'Water',
};

export const PROVENANCE: Record<Provenance, { label: string; color: string; hint: string }> = {
  observed: { label: 'Observed', color: C.asset, hint: 'Measured real-world data (survey, satellite or sensor)' },
  historical: { label: 'Historical', color: C.dim, hint: 'Imported past record' },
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
  online: { label: 'Online', color: C.teal },
  idle: { label: 'Idle', color: '#8fe3d6' },
  no_response: { label: 'No response', color: C.amber },
  offline: { label: 'Offline', color: C.dim },
};

export const UNIT_STATUS: Record<UnitStatus, { label: string; color: string }> = {
  available: { label: 'Available', color: C.teal },
  assigned: { label: 'Assigned', color: C.amber },
  en_route: { label: 'En route', color: '#ffc94d' },
  cooldown: { label: 'Cooldown', color: C.dim },
  unavailable: { label: 'Unavailable', color: C.red },
};

/** Elevation colour ramp stretched over the study area's own range (real terrain is 760–1,170 m; demo terrain differs). */
export const ELEVATION_STOPS = ['#20402c', '#4f6b3a', '#9a9058', '#c9b48a', '#efe6d2'];
export function elevationRange(cells: { elevation_m: number }[]): [number, number] {
  let lo = Infinity, hi = -Infinity;
  for (const c of cells) { if (c.elevation_m < lo) lo = c.elevation_m; if (c.elevation_m > hi) hi = c.elevation_m; }
  if (!Number.isFinite(lo)) return [0, 1];
  return hi - lo < 1 ? [lo, lo + 1] : [lo, hi];
}
