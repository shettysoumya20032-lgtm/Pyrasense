// Engine constants, demo herds and scenario presets.
// NONE of these numbers are calibrated. They are illustrative settings chosen
// so the simulated world behaves plausibly. Results are "in this simulation".
import type { LandCover } from '../types';
import type { HerdDef, Policy, SimConfig } from './types';

export interface SpeciesParams { normal_m_s: number; flee_m_s: number; trigger_m: number; lambda: number; }

export const PARAMS = {
  tick_min: 10,
  fire: {
    /** How long a cell keeps burning after the fire arrives (minutes). */
    burn_min: { grass: 20, shrub: 60, tree: 180, cropland: 30, bare: 10, built: 120, water: 0 } as Record<LandCover, number>,
    area_milestone_ha: 25,
  },
  herds: {
    species: {
      'Chital (spotted deer)': { normal_m_s: 0.15, flee_m_s: 0.6, trigger_m: 800, lambda: 1.5 },
      'Gaur (Indian bison)': { normal_m_s: 0.1, flee_m_s: 0.4, trigger_m: 600, lambda: 1.0 },
      'Asian elephant': { normal_m_s: 0.2, flee_m_s: 0.5, trigger_m: 1000, lambda: 1.0 },
      'Wild boar': { normal_m_s: 0.12, flee_m_s: 0.5, trigger_m: 700, lambda: 1.2 },
    } as Record<string, SpeciesParams>,
    /** How many animals a camera tends to see, by herd state. */
    activity: { normal: 1, fleeing: 2.5, displaced: 1.3, disturbed: 1.8, aggregated: 3 },
    smoke_cue_factor: 2, // smoke upwind is noticed out to 2 x the trigger radius
    smoke_cue_angle_deg: 45,
    flee_jitter_deg: 20,
    walk_jitter_deg: 40,
    homing: 0.6,
    clear_ticks_to_displaced: 3,
    /** A herd pushed by people or a predator keeps reacting this long after it leaves the area (10-min steps). */
    disturbed_hold_ticks: 6,
    displaced_ticks: 18,
    disturbance_margin_m: 300,
  },
  cameras: {
    trap: {
      range_m: 250, p_normal: 0.55, p_elevated: 0.85,
      smoke_range_m: 600, smoke_k: 0.1, smoke_pmax: 0.6, smoke_elevated_mult: 1.6,
      fog_rh: 90, fog_p: 0.01, people_p: 0.6, vehicle_share: 0.3, mislabel_p: 0.05,
    },
    thermal: { range_m: 1500, scan_every: 3, p: 0.9, false_p: 0.002 },
    elevated_ticks: 18,
    timeout_ticks: 2,
  },
  satellite: {
    // Approximate daily overpass times (UTC) for this longitude. Illustrative, not orbital predictions.
    passes: [
      { satellite: 'Terra' as const, utc_min: 5 * 60 + 24 },
      { satellite: 'Aqua' as const, utc_min: 8 * 60 + 24 },
      { satellite: 'Terra' as const, utc_min: 17 * 60 + 24 },
      { satellite: 'Aqua' as const, utc_min: 20 * 60 + 24 },
    ],
    cloud_p: 0.2,
    block: 10, // 10 x 10 cells = about one 1 km pixel
    min_burning: 3,
  },
  detector: {
    window_ticks: 18, // 3 hours
    recent_ticks: 6, // 1 hour, for the anomaly location
    min_animals: 4,
    /** A camera "knows" a species if the warm-up saw at least this many per day there. */
    familiar_per_day: 0.25,
    /** Expected animals in a window never counts as fewer than this. */
    expected_floor: 1,
    warmup_days: 28,
    create_score: 0.5,
    cluster_cells: 15, // detections within 1.5 km belong to one group
    merge_cells: 15,
  },
  investigation: { nearby_cells: 15, satellite_near_cells: 10 },
  alerts: { camera_conf: 0.6, merge_cells: 10 }, // signals within 1 km of a known fire point join that alert
  /** Policy: dismiss when people explain it (strong contradicting evidence, no support for 1 h), or when 3 h of closer looks find no fire sign. */
  operator: { dismiss_conf: 0.7, dismiss_after_ticks: 6, unsupported_after_ticks: 18 },
  /** Camera traps only see smoke in daylight: 06:00 to 18:30 IST. */
  daylight_utc_min: [30, 13 * 60] as [number, number],
  /** Adaptive replanning (policy.replan = 'adaptive'), sim/replan.ts. Same values as the backend's sim/params.py. */
  replan: {
    horizon_min: 180, // forecast window a plan is scored on
    wind_shift_deg: 45, // a wind change this large since the last plan triggers a replan (at >= 2 m/s)
    wind_speed_rel: 0.3, // ... or a relative speed change this large
    asset_penalty_ha: 50, // cost of letting the forecast reach a protected place, in hectare-equivalents
    min_gain_ha: 1, // an assignment must cut the forecast cost by at least this much
    reassign_extra_ha: 2, // ... and moving a unit that already has a task must gain this much more
    keep_margin_ha: 1, // a committed unit is released only if its line saves less than this
    redeploy_min: 10, // breaking off a line and leaving (crew, hose, equipment)
    max_rounds: 8,
    front_link_cells: 15, // a burning area within 1.5 km of a known alert is a known front
  },
};

export const HERDS: HerdDef[] = [
  { id: 'H-1', species: 'Chital (spotted deer)', group_size: 24, home: [12.5, 48.5], range: [[9, 44], [9, 52], [16, 54], [19, 49], [15, 43]] },
  { id: 'H-2', species: 'Gaur (Indian bison)', group_size: 9, home: [34.5, 18.5], range: [[30, 14], [29, 22], [36, 25], [40, 18], [37, 12]] },
  { id: 'H-3', species: 'Asian elephant', group_size: 7, home: [45, 39], range: [[40, 32], [41, 42], [48, 44], [50, 36]] },
  { id: 'H-4', species: 'Wild boar', group_size: 12, home: [40, 9.5], range: [[36, 5], [36, 14], [44, 14], [44, 5]] },
  { id: 'H-5', species: 'Chital (spotted deer)', group_size: 18, home: [26, 30.5], range: [[22, 26], [22, 35], [30, 35], [30, 26]] },
];

export const DEFAULT_POLICY: Policy = {
  signals: ['satellite', 'camera', 'wildlife'],
  auto_request_monitoring: true,
  operator: { auto: true, verify_delay_min: 10, dismiss_contradicted: true },
  dispatch_on: 'verified_incident',
  strategy: 'optimised',
  replan: 'none',
};

const base = (o: Partial<SimConfig> & Pick<SimConfig, 'id' | 'name' | 'description' | 'tests'>): SimConfig => ({
  start_utc: '2021-03-14T04:30:00Z', // 10:00 IST
  duration_min: 480,
  ignitions: [],
  disturbances: [],
  weather: null,
  unit_overrides: {},
  camera_overrides: {},
  policy: DEFAULT_POLICY,
  seed: 42,
  ...o,
});

export const SCENARIOS: SimConfig[] = [
  base({
    id: 'camera-gap',
    name: 'Fire in a camera gap',
    description: 'A fire starts at 11:00 IST in the west, more than 600 m from any working camera trap. The nearest thermal camera, TH-02, is idle. Gaur and chital herds graze nearby.',
    tests: 'Can the wildlife signal find a fire that no camera can see at first?',
    ignitions: [{ row: 29, col: 14, at_min: 60 }],
    // Seed chosen to show a run where the wildlife signal finds the fire. Across
    // seeds it is first in about 8 of 20 runs; the comparison shows the spread.
    seed: 1,
  }),
  base({
    id: 'ridge',
    name: 'Ridge fire beside the thermal cameras',
    description: 'A fire starts at 11:00 IST on the north-east ridge, a few hundred metres from two thermal cameras.',
    tests: 'When cameras are close, how much does the wildlife signal still add?',
    ignitions: [{ row: 16, col: 45, at_min: 60 }],
  }),
  base({
    id: 'night',
    name: 'Night fire in the west valley',
    description: 'A fire starts at 21:00 IST in the west valley. Camera traps cannot see smoke in the dark and the nearest cameras are idle or silent.',
    tests: 'Does the system still find a fire at night, and how long does it take?',
    start_utc: '2021-03-13T14:30:00Z', // 20:00 IST
    ignitions: [{ row: 38, col: 15, at_min: 60 }],
  }),
  base({
    id: 'false-alarm',
    name: 'No fire: people disturb the elephants',
    description: 'There is no fire. Villagers and a vehicle move through the elephant range for two hours and push the herd past a camera.',
    tests: 'Does the system raise a false fire alert, and does it dismiss the wildlife anomaly?',
    disturbances: [{ kind: 'human', row: 42, col: 37, radius_m: 900, at_min: 60, duration_min: 120 }],
    seed: 4, // a run where the pushed herd trips the detector; many seeds raise no anomaly at all
  }),
  base({
    id: 'two-fires',
    name: 'Two fires, not enough units',
    description: 'Two fires start 90 minutes apart, one in the centre and one near the settlement. Only four units can respond.',
    tests: 'What happens when the second fire finds most units already committed?',
    ignitions: [{ row: 24, col: 33, at_min: 60 }, { row: 47, col: 40, at_min: 150 }],
    // The middle run of 40 on the real land (first alert after 170 min, 73 ha burnt). With the usual 42 nobody notices either
    // fire, which happens in 1 run of 40, so the story could not show its point.
    seed: 39,
  }),
  base({
    id: 'wind-shift',
    name: 'Wind Shift: reversal, unit failure, second fire',
    description: 'The NE ridge fire starts at 11:00 IST. At 14:00 IST the wind reverses and rises to 8 m/s, Engine 1 fails and a second fire starts south-west of the settlement. Units are re-planned across both fires.',
    tests: 'Can the response adapt mid-run without a restart, and how much does adapting save over keeping the first plan?',
    duration_min: 720,
    ignitions: [{ row: 16, col: 47, at_min: 60 }],
    disruptions: [{
      at_min: 240, wind: { shift_deg: 180, wind_speed_m_s: 8 }, unit_failures: ['E-1'], ignitions: [{ row: 57, col: 43 }],
      note: 'Atmospheric disturbance: wind reversal and gusts; Engine 1 pump failure; new ignition near the settlement.',
    }],
    policy: { ...DEFAULT_POLICY, replan: 'adaptive' },
  }),
];

/** Wind Shift comparison: the same run with the first plan kept, and with adaptive replanning. */
export const REPLAN_VARIANTS: { name: string; short: string; replan: 'none' | 'adaptive' }[] = [
  { name: 'Original strategy: the first plan stands, only idle units go to new fires', short: 'Original', replan: 'none' },
  { name: 'Adaptive: units re-planned across all fronts after each disruption or new fire', short: 'Adaptive', replan: 'adaptive' },
];

/** The four policies compared on identical conditions (Part D.6). */
export const COMPARISON_VARIANTS: { name: string; short: string; policy: Policy }[] = [
  { name: 'Satellite only, baseline response', short: 'Satellite only', policy: { ...DEFAULT_POLICY, signals: ['satellite'], strategy: 'baseline' } },
  { name: 'Satellite + cameras, baseline response', short: '+ Cameras', policy: { ...DEFAULT_POLICY, signals: ['satellite', 'camera'], strategy: 'baseline' } },
  { name: 'PYRASENSE (+ wildlife), baseline response', short: '+ Wildlife', policy: { ...DEFAULT_POLICY, signals: ['satellite', 'camera', 'wildlife'], strategy: 'baseline' } },
  { name: 'PYRASENSE, optimised response', short: '+ Optimised', policy: { ...DEFAULT_POLICY, signals: ['satellite', 'camera', 'wildlife'], strategy: 'optimised' } },
];
