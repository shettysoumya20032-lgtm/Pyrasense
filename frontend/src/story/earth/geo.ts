// Geography of the opening flight.
// Scene units are kilometres. The origin is sea level under the middle of the study area;
// x points east, y up and z south. Positions near the origin stay small, so they stay exact.

/** Centre of the study area, which every picture in public/earth is centred on. */
export const LAT0 = 11.50027;
export const LON0 = 76.45966;
export const EARTH_KM = 6371;

/** How much taller the hills are drawn than they are. */
export const RELIEF = 1.35;

/** Corners of the 6.4 km study square (EPSG:32643 → lon/lat): NW, NE, SE, SW. */
export const STUDY: [number, number][] = [[76.43047, 11.52935], [76.48915, 11.52905], [76.48884, 11.47119], [76.43018, 11.47149]];

/** Where the flames are in the Sentinel-2 pass of 7 March 2021 (centre of the 29 flame pixels), and the close-up picture's box. */
export const FIRE = { lat: 11.50044, lon: 76.45214 };
export const SPOT = { lat: 11.4994, lon: 76.4520, half: 0.032 };

/** Sun over the study area when that picture was taken (05:35 UTC), from the scene's metadata. */
export const SUN = { azimuth: 125.29, elevation: 62.31 };

/** Metres of the app's grid (EPSG:32643) to latitude and longitude; good to a metre inside the study area. */
export function fromGrid(e: number, n: number): [number, number] {
  const u = (e - 656000) / 6400, v = (1274900 - n) / 6400, [nw, ne, se, sw] = STUDY;
  const f = (k: 0 | 1) => (nw[k] * (1 - u) + ne[k] * u) * (1 - v) + (sw[k] * (1 - u) + se[k] * u) * v;
  return [f(1), f(0)];
}

const D = Math.PI / 180;
const s0 = Math.sin(LAT0 * D), c0 = Math.cos(LAT0 * D);
const sl = Math.sin(LON0 * D), cl = Math.cos(LON0 * D);

/** Latitude, longitude and height (km) to scene coordinates. */
export function toScene(lat: number, lon: number, h = 0, out: [number, number, number] = [0, 0, 0]): [number, number, number] {
  const la = lat * D, lo = lon * D, r = EARTH_KM + h, c = Math.cos(la);
  const X = r * c * Math.cos(lo) - EARTH_KM * c0 * cl;
  const Y = r * c * Math.sin(lo) - EARTH_KM * c0 * sl;
  const Z = r * Math.sin(la) - EARTH_KM * s0;
  out[0] = -sl * X + cl * Y;
  out[1] = c0 * cl * X + c0 * sl * Y + s0 * Z;
  out[2] = s0 * cl * X + s0 * sl * Y - c0 * Z;
  return out;
}

/** The other way: scene coordinates to latitude, longitude and height above sea level (km). */
export function fromScene(x: number, y: number, z: number): [number, number, number] {
  const X = -sl * x + c0 * cl * y + s0 * cl * z + EARTH_KM * c0 * cl;
  const Y = cl * x + c0 * sl * y + s0 * sl * z + EARTH_KM * c0 * sl;
  const Z = s0 * y - c0 * z + EARTH_KM * s0;
  const r = Math.hypot(X, Y, Z);
  return [Math.asin(Z / r) / D, Math.atan2(Y, X) / D, r - EARTH_KM];
}

/** Direction toward the sun for an azimuth (from north) and elevation, both in degrees, at the origin. */
export function sunVector(az: number, el: number): [number, number, number] {
  const c = Math.cos(el * D);
  return [Math.sin(az * D) * c, Math.sin(el * D), -Math.cos(az * D) * c];
}

/* The height grid is fine near the study area and coarse 100 km out: node i of n sits at
   s = 2i/(n-1) - 1, offset H * (A s + (1 - A) s^5) degrees from its centre (see scripts/earth). */
const H = 0.88, A = 0.12;
export const GRID_CENTRE = { lat: LAT0 - 0.028, lon: LON0 + 0.028 };
export const nodeOffset = (s: number) => H * (A * s + (1 - A) * s ** 5);

function nodeAt(offset: number) {
  const x = Math.max(-1, Math.min(1, offset / H));
  let s = Math.sign(x) * Math.min(Math.abs(x) / A, Math.abs(x) ** 0.2);
  // Newton's method. A handful of rounds is enough, and it is asked half a million times while the trees are planted.
  for (let i = 0; i < 24; i++) {
    const q = s * s * s * s, d = (A * s + (1 - A) * q * s - x) / (A + 5 * (1 - A) * q);
    s -= d;
    if (Math.abs(d) < 1e-13) break;
  }
  return Math.max(-1, Math.min(1, s));
}

/** Real ground heights (km, not exaggerated) on the warped grid. */
export class Heights {
  readonly n: number;
  constructor(private readonly dm: Int16Array) { this.n = Math.round(Math.sqrt(dm.length)); }
  node(row: number, col: number) { return this.dm[row * this.n + col] / 10_000; }
  at(lat: number, lon: number) {
    const n = this.n;
    const y = (nodeAt(GRID_CENTRE.lat - lat) + 1) / 2 * (n - 1), x = (nodeAt(lon - GRID_CENTRE.lon) + 1) / 2 * (n - 1);
    const r = Math.min(n - 2, Math.floor(y)), c = Math.min(n - 2, Math.floor(x)), fy = y - r, fx = x - c;
    return (this.node(r, c) * (1 - fx) + this.node(r, c + 1) * fx) * (1 - fy)
      + (this.node(r + 1, c) * (1 - fx) + this.node(r + 1, c + 1) * fx) * fy;
  }
}
