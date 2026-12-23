// The camera's path from orbit to the hillside, as a function of scroll progress 0..1.
import { FIRE, LAT0, LON0 } from './geo';

export interface Pose {
  /** Distance from the camera to the point it looks at, km. */ range: number;
  /** 0 looks straight down, 90 along the ground. */ tilt: number;
  /** Compass direction the camera looks toward. */ heading: number;
  lat: number;
  lon: number;
  /** Where that point sits on the screen, as a share of its size from the middle (right, down). */
  sx: number;
  sy: number;
}
type Key = Pose & { p: number };

const at = { lat: LAT0, lon: LON0 };
const fire = { lat: FIRE.lat - 0.0004, lon: FIRE.lon - 0.0006 };
/** Between the flames and the bend in the smoke. */
const smoke = { lat: FIRE.lat - 0.0026, lon: FIRE.lon - 0.0022 };

/**
 * Beats, shared with the words that go with them (sections/Arrival.tsx). The last one stays until the page moves on.
 * border to leave: when each part of the survey appears over the hills (earth/survey.ts).
 */
export const BEATS = {
  india: [0.12, 0.27], hills: [0.42, 0.565], survey: [0.605, 0.775],
  border: [0.43, 0.5], wind: [0.47, 0.52], scan: [0.555, 0.6], cams: [0.585, 0.63], herd: [0.61, 0.665], leave: [0.78, 0.825],
  smoke: [0.85, 0.945], sweep: [0.935, 0.985], heat: [0.968, 1.2],
} as const;

const WIDE: Key[] = [
  { p: 0, range: 6400, tilt: 49, heading: 0, ...at, sx: 0, sy: 0.31 },
  { p: 0.15, range: 2700, tilt: 22, heading: 0, ...at, sx: 0.08, sy: 0.04 },
  { p: 0.255, range: 1050, tilt: 14, heading: 4, ...at, sx: 0.06, sy: 0 },
  { p: 0.36, range: 130, tilt: 36, heading: 62, ...at, sx: 0, sy: 0.05 },
  { p: 0.455, range: 19, tilt: 74, heading: 128, ...at, sx: 0, sy: 0.17 },
  { p: 0.54, range: 15.8, tilt: 74, heading: 138, ...at, sx: 0, sy: 0.18 },
  { p: 0.625, range: 11.8, tilt: 60, heading: 146, ...at, sx: 0.02, sy: -0.02 },
  { p: 0.77, range: 10.9, tilt: 57, heading: 158, ...at, sx: 0.02, sy: -0.02 },
  { p: 0.87, range: 3.3, tilt: 63, heading: 148, ...smoke, sx: 0.06, sy: 0.03 },
  { p: 0.935, range: 2.7, tilt: 62, heading: 153, ...smoke, sx: 0.06, sy: 0.03 },
  { p: 1, range: 1.5, tilt: 56, heading: 163, ...fire, sx: 0.08, sy: -0.02 },
];

/** Monotone cubic through the keys (Fritsch-Carlson): smooth, and never overshoots a key. */
function track(ks: Key[], get: (k: Key) => number) {
  const n = ks.length, x = ks.map((k) => k.p), y = ks.map(get);
  const d = x.slice(1).map((v, i) => (y[i + 1] - y[i]) / (v - x[i]));
  const m = y.map((_, i) => (i === 0 ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2));
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = m[i + 1] = 0; continue; }
    const a = m[i] / d[i], b = m[i + 1] / d[i], s = a * a + b * b;
    if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
  }
  m[0] = 0; m[n - 1] = 0;
  return (p: number) => {
    let i = 0;
    while (i < n - 2 && p > x[i + 1]) i++;
    const h = x[i + 1] - x[i], t = Math.max(0, Math.min(1, (p - x[i]) / h)), t2 = t * t, t3 = t2 * t;
    return y[i] * (2 * t3 - 3 * t2 + 1) + m[i] * h * (t3 - 2 * t2 + t) + y[i + 1] * (3 * t2 - 2 * t3) + m[i + 1] * h * (t3 - t2);
  };
}

export type Flight = (p: number) => Pose;

/** The path for a screen of this shape: tall screens stand further back so the subject still fits across. */
export function makeFlight(aspect: number): Flight {
  const k = Math.min(1.8, Math.max(1, (1.45 / aspect) ** 0.62));
  const ks = WIDE.map((q) => ({
    ...q,
    range: q.range * (q.p >= 0.85 ? Math.min(k, 1.3) : k),
    // on a phone the globe sits a little lower, under the words, and the survey higher, over its panel
    sy: aspect < 0.8 ? (q.p === 0 ? 0.25 : q.p > 0.6 && q.p < 0.8 ? -0.2 : q.sy) : q.sy,
    sx: aspect < 0.8 ? 0 : q.sx,
    // and it keeps the fire itself in view: there is no room beside it
    ...(aspect < 0.8 && q.p > 0.85 && q.p < 0.99 ? { lat: smoke.lat + (fire.lat - smoke.lat) * 0.62, lon: smoke.lon + (fire.lon - smoke.lon) * 0.62 } : {}),
  }));
  const range = track(ks, (q) => Math.log(q.range));
  const f = {
    tilt: track(ks, (q) => q.tilt), heading: track(ks, (q) => q.heading), lat: track(ks, (q) => q.lat),
    lon: track(ks, (q) => q.lon), sx: track(ks, (q) => q.sx), sy: track(ks, (q) => q.sy),
  };
  return (p) => ({ range: Math.exp(range(p)), tilt: f.tilt(p), heading: f.heading(p), lat: f.lat(p), lon: f.lon(p), sx: f.sx(p), sy: f.sy(p) });
}
