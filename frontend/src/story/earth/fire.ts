// The fire of 7 March 2021 from close by. The photo has one pixel for every 10 m, so from here on things are drawn, each
// where the satellite measured it: trees where the photo is dark green, smoke along the measured trail, and flames on the
// 29 pixels that were hot, taller where they read hotter. fire-map.bin (scripts/earth/fire_scene.py) holds those layers.
import { shadersReady } from '../gpu';
import type { Steps } from '../lazy';
import * as THREE from 'three';
import { FLAME } from '../../viz/flame';
import { fromGrid, RELIEF, SPOT, LAT0, LON0, toScene, type Heights } from './geo';

/** The square of fire-map.bin: 160 x 160 pixels of 20 m, north to south (EPSG:32643). */
const MAP = { e: 656100, n: 1272500, size: 3200, px: 160 };
const TRAIL_KM = 2.4;
/** Where the smoke drifts: away from the measured wind, toward the south-west (scene x east, z south). */
const DRIFT = new THREE.Vector2(-0.669, 0.743);

/** Shared by the ground, the trees, the smoke and the flames: where the infrared line has already passed. */
export const SWEEP = /* glsl */ `
uniform float uSweep;
/** Degrees north and east of the middle of the close-up, from scene kilometres. */
vec2 spotAt(vec2 xz) { return vec2(xz.x / 109.09 - ${(SPOT.lon - LON0).toFixed(5)}, -xz.y / 110.61 - ${(SPOT.lat - LAT0).toFixed(5)}); }
float lineAt(vec2 xz) { return dot(spotAt(xz), vec2(-0.21, -0.978)) / ${SPOT.half.toFixed(4)}; }
`;

const TREE_VERT = /* glsl */ `
attribute vec4 aAt; // foot of the tree, radius of its crown (km)
attribute float aSeed;
uniform sampler2D tSpot, tIr, tFire;
uniform mat2 uMapM;
uniform vec2 uMapC;
uniform float uGrow, uPx;
varying vec3 vN, vCol, vIr, vLocal;
varying float vSeen, vHalo, vAway, vSeed, vLeaf;
${SWEEP}
void main() {
  vec2 s = spotAt(aAt.xz) / ${(SPOT.half * 2).toFixed(4)} + 0.5;
  float a = fract(aSeed * 13.7), b = fract(aSeed * 57.3);
  // the photo's colour at this place, a little greener or drier from tree to tree
  vec3 c = textureLod(tSpot, s, 1.5).rgb;
  c = max(c, vec3(0.030, 0.042, 0.016)) * mix(vec3(1.25, 1.62, 0.95), vec3(2.05, 1.80, 1.00), a * a) * (0.80 + 0.55 * b);
  vCol = c;
  vIr = max(textureLod(tIr, s, 3.0).rgb, vec3(0.022, 0.032, 0.048)) * (0.62 + 0.62 * b);
  vHalo = texture2D(tFire, uMapM * (aAt.xz - uMapC) + 0.5).b;
  // no two crowns alike: turned, stretched, with lumps
  float turn = aSeed * 6.2832, cs = cos(turn), sn = sin(turn);
  vec3 p = position;
  float lump = sin(dot(p, vec3(5.3, 3.1, 4.1)) + aSeed * 40.0) * 0.6 + sin(dot(p, vec3(-3.7, 6.3, 2.9)) + aSeed * 71.0) * 0.4;
  vN = normalize(normal + vec3(cos(p.y * 5.0 + aSeed * 30.0), 0.3, cos(p.x * 5.0 + aSeed * 50.0)) * 0.35);
  p *= 1.0 + 0.20 * lump;
  p = vec3((p.x * cs - p.z * sn) * (0.85 + 0.45 * a), p.y * (0.78 + 0.75 * b) + 0.62, (p.x * sn + p.z * cs) * (0.85 + 0.45 * b));
  vN = vec3(vN.x * cs - vN.z * sn, vN.y, vN.x * sn + vN.z * cs);
  vLocal = position; vSeed = aSeed;
  vec3 w = aAt.xyz + p * aAt.w * uGrow;
  vSeen = 1.0 - smoothstep(-0.004, 0.004, lineAt(aAt.xz) - uSweep);
  vAway = distance(w, cameraPosition);
  vLeaf = smoothstep(2.0, 6.0, uPx * aAt.w / vAway);
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
}`;
const TREE_FRAG = /* glsl */ `
uniform vec3 uSun;
uniform float uFlicker;
varying vec3 vN, vCol, vIr, vLocal;
varying float vSeen, vHalo, vAway, vSeed, vLeaf;
float h3(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float n3(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  vec4 a = vec4(h3(i), h3(i + vec3(1, 0, 0)), h3(i + vec3(0, 1, 0)), h3(i + vec3(1, 1, 0))), b = vec4(h3(i + vec3(0, 0, 1)), h3(i + vec3(1, 0, 1)), h3(i + vec3(0, 1, 1)), h3(i + vec3(1, 1, 1)));
  vec4 c = mix(a, b, f.z);
  return mix(mix(c.x, c.y, f.x), mix(c.z, c.w, f.x), f.y);
}
void main() {
  // clumps of leaves
  float k = mix(0.5, n3(vLocal * 2.7 + vSeed * 40.0) * 0.62 + n3(vLocal * 6.1 + vSeed * 90.0) * 0.38, vLeaf);
  vec3 n = normalize(vN + (vec3(k, 0.5, 1.0 - k) - 0.5) * 1.1);
  float sun = max(dot(n, uSun), 0.0), sky = 0.55 + 0.45 * n.y, deep = mix(0.42, 1.0, smoothstep(-0.8, 0.5, vLocal.y)) * (0.55 + 0.90 * k);
  vec3 day = vCol * (vec3(1.55, 1.46, 1.22) * sun + vec3(0.50, 0.56, 0.60) * sky) * deep;
  vec3 night = vIr * (1.35 * sun * sun + 0.62 * sky) * deep * (0.75 + 0.5 * k) + vec3(1.0, 0.33, 0.06) * vHalo * (0.34 + vHalo) * uFlicker * deep;
  vec3 col = mix(day, night, vSeen);
  float far = 1.0 - exp(-vAway * 0.020);
  col = mix(col, mix(vec3(0.44, 0.52, 0.56), vec3(0.05, 0.07, 0.10), vSeen), far);
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`;

const SMOKE_VERT = /* glsl */ `
varying vec3 vPos;
void main() { vPos = position; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`;
/** A small cloud, walked through step by step. Its outline comes from the measured trail, its puffs from the foam. */
const SMOKE_FRAG = /* glsl */ `
precision highp sampler3D;
uniform sampler2D tFire, tLand;
uniform sampler3D tFoam;
uniform mat2 uMapM;
uniform vec2 uMapC, uDrift;
uniform vec3 uLo, uHi, uSun;
uniform float uT, uShow;
varying vec3 vPos;
${SWEEP}
float grain(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
float ground;
/** Could there be smoke here? A cheap look before the foam is worked out. */
bool maybe(vec3 p) {
  vec2 uv = uMapM * (p.xz - uMapC) + 0.5;
  vec4 m = texture2D(tFire, uv);
  ground = texture2D(tLand, uv).r;
  float s = m.g * ${TRAIL_KM.toFixed(1)}, h = p.y - ground, wide = smoothstep(0.02, 0.9, s);
  float mid = 0.040 + 0.34 * (1.0 - exp(-s / 0.70)), tall = 0.045 + 0.165 * (1.0 - exp(-s / 0.9));
  float near = max(m.r, max(texture2D(tFire, uv + vec2(0.03, 0.0) * wide).r, max(texture2D(tFire, uv - vec2(0.03, 0.0) * wide).r, max(texture2D(tFire, uv + vec2(0.0, 0.03) * wide).r, texture2D(tFire, uv - vec2(0.0, 0.03) * wide).r))));
  return near > 0.015 && abs(h - mid) < tall * 1.9 + 0.12 * wide;
}
/** detail 0 leaves out the smallest puffs: enough to know how much light gets through. */
float smoke(vec3 p, float detail) {
  vec2 uv = uMapM * (p.xz - uMapC) + 0.5;
  vec4 m = texture2D(tFire, uv);
  ground = texture2D(tLand, uv).r;
  if (m.r < 0.012) return 0.0;
  float s = m.g * ${TRAIL_KM.toFixed(1)}, h = p.y - ground;
  float mid = 0.040 + 0.34 * (1.0 - exp(-s / 0.70)), tall = 0.045 + 0.165 * (1.0 - exp(-s / 0.9));
  if (h > mid + tall * 2.6 || h < -0.01) return 0.0;
  vec3 q = p;
  q.xz -= uDrift * uT * 0.016;
  q.y -= uT * 0.0055 * exp(-s * 1.4);
  // large billows push the trail up, down and aside, so that it is not a tube
  float wide = smoothstep(0.02, 0.9, s), big = texture(tFoam, q * 1.05 + 0.13).r, big2 = texture(tFoam, q * 1.45 + 0.61).r;
  float edge = texture2D(tFire, uv + (vec2(big, big2) - 0.62) * 0.075 * wide).r;
  float v = (h - mid - (big2 - 0.62) * 0.30 * wide) / tall, body = sqrt(edge) * exp(-v * v * 1.15);
  if (body < 0.05) return 0.0;
  float mids = texture(tFoam, q * 3.4).r;
  float n = big * 0.22 + mids * 0.44 + (detail > 0.5 ? texture(tFoam, q * 9.1 + 0.37).r : mids) * 0.34;
  float d = body * 1.50 - (1.0 - n) * mix(1.15, 1.75, wide);
  if (d <= 0.0) return 0.0;
  return d * mix(2.3, 0.95, smoothstep(0.0, 1.5, s)) * smoothstep(0.0, 0.02, h);
}
void main() {
  vec3 o = cameraPosition, r = normalize(vPos - o), inv = 1.0 / r, a = (uLo - o) * inv, b = (uHi - o) * inv, lo = min(a, b), hi = max(a, b);
  float t0 = max(max(lo.x, max(lo.y, lo.z)), 0.0), t1 = min(hi.x, min(hi.y, hi.z));
  if (t1 <= t0) discard;
  float jit = grain(gl_FragCoord.xy), t = t0 + FAR * jit, left = 1.0;
  float mu = dot(r, uSun), glare = 0.62 + 0.9 * pow(max(mu, 0.0), 3.0); // brighter toward the sun
  vec3 sum = vec3(0.0);
  bool inside = false;
  for (int i = 0; i < STEPS; i++) {
    if (t > t1) break;
    vec3 p = o + r * t;
    bool here = maybe(p);
    if (p.y < ground) break; // into the hillside
    if (!here) { t += FAR; inside = false; continue; }
    if (!inside) { inside = true; t = max(t - FAR * 0.8, t0) + FINE * jit; p = o + r * t; }
    float d = smoke(p, 1.0);
    t += FINE;
    if (d < 0.004) continue;
    // infrared looks through smoke: it goes as the line passes
    d *= smoothstep(-0.03, 0.05, lineAt(p.xz) - uSweep) * 0.985 + 0.015;
    float young = exp(-texture2D(tFire, uMapM * (p.xz - uMapC) + 0.5).g * 13.0);
    float shade = exp(-smoke(p + uSun * 0.070, 0.0) * 1.75);
    vec3 light = vec3(1.0, 0.965, 0.90) * shade * glare + vec3(0.30, 0.36, 0.43);
    vec3 body = mix(vec3(0.86, 0.88, 0.90), vec3(0.62, 0.56, 0.52), young * 0.8);
    float k = 1.0 - exp(-d * 17.0 * FINE);
    sum += left * k * light * body;
    left *= 1.0 - k;
    if (left < 0.03) break;
  }
  float al = (1.0 - left) * uShow;
  if (al < 0.003) discard;
  gl_FragColor = vec4(sRGBTransferOETF(vec4(sum / max(1.0 - left, 1e-4), 1.0)).rgb * al, al);
}`;
/** The finished smoke picture, laid over the view. */
const VEIL_VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const VEIL_FRAG = /* glsl */ `
uniform sampler2D tVeil;
varying vec2 vUv;
void main() { gl_FragColor = texture2D(tVeil, vUv); if (gl_FragColor.a < 0.003) discard; }`;

const FLAME_VERT = /* glsl */ `
attribute vec4 aAt; // foot, height (km)
attribute float aSeed;
uniform vec2 uDrift;
varying vec2 vUv;
varying float vSeed, vOn;
${SWEEP}
void main() {
  vUv = uv; vSeed = aSeed;
  // each flame leaps up as the line passes it
  float past = (uSweep - lineAt(aAt.xz)) * 30.0;
  vOn = smoothstep(0.0, 1.0, past);
  float tall = aAt.w * vOn * (1.0 + 0.35 * sin(min(past, 3.1416)));
  vec3 to = cameraPosition - aAt.xyz, right = normalize(vec3(to.z, 0.0, -to.x) + 1e-6);
  vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 up = normalize(mix(vec3(0.0, 1.0, 0.0), camUp, 0.55));
  vec3 p = aAt.xyz + right * (uv.x - 0.5) * tall * 0.80 + up * (uv.y - 0.05) * tall;
  p.xz += uDrift * uv.y * uv.y * tall * 0.28;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;
const FLAME_FRAG = /* glsl */ `
uniform float uT;
varying vec2 vUv;
varying float vSeed, vOn;
${FLAME}
void main() {
  if (vOn < 0.01) discard;
  gl_FragColor = flame(vUv, vSeed, uT * 1.15) * vOn * smoothstep(0.02, 0.24, vUv.y);
  gl_FragColor.a *= 0.42;
  if (gl_FragColor.a < 0.004) discard;
}`;
/** Light around the flames, and sparks above them. */
const GLOW_VERT = /* glsl */ `
attribute vec4 aAt; // place, size (km); sparks have a negative size
attribute float aSeed;
uniform float uT, uPx;
uniform vec2 uDrift;
varying float vA, vSpark;
${SWEEP}
void main() {
  float on = smoothstep(0.0, 0.03, uSweep - lineAt(aAt.xz));
  vec3 p = aAt.xyz;
  float size = abs(aAt.w);
  vSpark = step(aAt.w, 0.0);
  if (vSpark > 0.5) {
    float t = fract(uT * (0.13 + aSeed * 0.12) + aSeed * 7.0);
    p.y += 0.008 + t * (0.05 + 0.10 * fract(aSeed * 31.0));
    p.xz += uDrift * t * t * 0.07 + vec2(sin(uT * 2.1 + aSeed * 40.0), cos(uT * 1.7 + aSeed * 50.0)) * 0.006 * t;
    vA = on * (1.0 - t) * smoothstep(0.0, 0.1, t);
  } else {
    p.y += size * 0.12;
    vA = on * (0.88 + 0.12 * sin(uT * (3.0 + aSeed * 4.0) + aSeed * 30.0));
  }
  vec4 v = viewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * v;
  gl_PointSize = vSpark > 0.5 ? clamp(size * uPx / -v.z, 1.6, 7.0) : min(size * uPx / -v.z, 700.0);
}`;
const GLOW_FRAG = /* glsl */ `
varying float vA, vSpark;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  if (d > 1.0 || vA < 0.01) discard;
  float q = 1.0 - d;
  vec3 c = vSpark > 0.5 ? vec3(1.0, 0.66, 0.26) * smoothstep(0.0, 0.7, q) * 1.3 : vec3(1.0, 0.30, 0.05) * q * q * 0.15;
  gl_FragColor = vec4(c * vA, 0.0);
}`;

/** Billowing noise that repeats, 0 to 1: small round lumps on larger ones. A hundred thousand points, so in steps. */
export function* foam(n: number): Generator<void, THREE.Data3DTexture> {
  const data = new Uint8Array(n * n * n);
  let s = 71993;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const layer = (cells: number) => {
    const pts = Float32Array.from({ length: cells ** 3 * 3 }, rnd), f = cells / n;
    return (x: number, y: number, z: number) => {
      const X = x * f, Y = y * f, Z = z * f, i = X | 0, j = Y | 0, k = Z | 0;
      let best = 9;
      for (let c = -1; c <= 1; c++) for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
        const q = (((k + c + cells) % cells) * cells + ((j + b + cells) % cells)) * cells + ((i + a + cells) % cells);
        const dx = i + a + pts[q * 3] - X, dy = j + b + pts[q * 3 + 1] - Y, dz = k + c + pts[q * 3 + 2] - Z, d = dx * dx + dy * dy + dz * dz;
        if (d < best) best = d;
      }
      return 1 - Math.min(1, Math.sqrt(best));
    };
  };
  const big = layer(4), small = layer(9);
  for (let z = 0, o = 0; z < n; z++) {
    if (z && z % 3 === 0) yield;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++, o++) data[o] = Math.min(255, (big(x, y, z) * 0.62 + small(x, y, z) * 0.38) * 330);
  }
  const t = new THREE.Data3DTexture(data, n, n, n);
  t.format = THREE.RedFormat;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}

/** A crown of one or more clumps, each a ball with shared corners, so the light runs smoothly over it. */
function crown(clumps: [number, number, number, number][]) {
  const pos = new THREE.IcosahedronGeometry(1, 0).getAttribute('position') as THREE.BufferAttribute, geo = new THREE.InstancedBufferGeometry();
  const v: number[] = [], n: number[] = [], idx: number[] = [];
  for (const [x, y, z, r] of clumps) {
    const seen = new Map<string, number>();
    for (let i = 0; i < pos.count; i++) {
      const c = [pos.getX(i), pos.getY(i), pos.getZ(i)], key = c.map((q) => q.toFixed(4)).join();
      let q = seen.get(key);
      if (q === undefined) { q = v.length / 3; seen.set(key, q); v.push(x + c[0] * r, y + c[1] * r, z + c[2] * r); n.push(...c); }
      idx.push(q);
    }
  }
  geo.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
  geo.setIndex(idx);
  return geo;
}
const ONE: [number, number, number, number][] = [[0, 0, 0, 1]];
const MANY: [number, number, number, number][] = [[0, 0.22, 0, 0.66], [0.56, -0.10, 0.16, 0.50], [-0.42, -0.04, 0.42, 0.52], [-0.24, 0.02, -0.54, 0.50], [0.30, 0.10, -0.38, 0.46]];

const PREMULTIPLIED = { transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor } as const;

export class FireScene {
  readonly group = new THREE.Group();
  /** The measured layers, for the ground's shader too: smoke, distance along it, light of the flames, burnt. */
  readonly map: THREE.DataTexture;
  readonly mapM = new THREE.Matrix2();
  readonly mapC = new THREE.Vector2();
  private own: Record<string, THREE.IUniform>;
  private trash: { dispose(): void }[] = [];
  private trees: THREE.Mesh[] = [];
  /** Smoke is soft, so it is worked out at half size on its own and then laid over the view. */
  private air = new THREE.Scene();
  private veil: THREE.Mesh;
  private half = new THREE.WebGLRenderTarget(4, 4, { depthBuffer: false });

  /** `shared` are the ground's uniforms (sun, sweep and the two pictures), `tFoam` comes from foam(). */
  constructor(bytes: Uint8Array, private heights: Heights, private small: boolean, private shared: Record<string, THREE.IUniform>, tFoam: THREE.Data3DTexture) {
    const n = MAP.px, cell = MAP.size / n, px = new Uint8Array(bytes);
    const place = (e: number, nn: number, lift = 0): [number, number, number] => { const [la, lo] = fromGrid(e, nn); return toScene(la, lo, heights.at(la, lo) * RELIEF + lift); };
    // map coordinates from scene kilometres
    const nw = place(MAP.e, MAP.n), ne = place(MAP.e + MAP.size, MAP.n), sw = place(MAP.e, MAP.n - MAP.size), se = place(MAP.e + MAP.size, MAP.n - MAP.size);
    this.mapC.set((nw[0] + ne[0] + sw[0] + se[0]) / 4, (nw[2] + ne[2] + sw[2] + se[2]) / 4);
    const ux = (ne[0] - nw[0] + se[0] - sw[0]) / 2, uz = (ne[2] - nw[2] + se[2] - sw[2]) / 2, vx = (sw[0] - nw[0] + se[0] - ne[0]) / 2, vz = (sw[2] - nw[2] + se[2] - ne[2]) / 2, det = ux * vz - vx * uz;
    this.mapM.set(vz / det, -vx / det, -uz / det, ux / det);

    // the hot pixels, then their light spread over the ground around them
    const hot: { e: number; n: number; heat: number }[] = [], heat = new Float32Array(n * n);
    let e0 = Infinity, e1 = -Infinity, n0 = Infinity, n1 = -Infinity;
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
      const i = r * n + c, e = MAP.e + (c + 0.5) * cell, nn = MAP.n - (r + 0.5) * cell;
      if (px[i * 4 + 2]) { heat[i] = px[i * 4 + 2] / 255; hot.push({ e, n: nn, heat: heat[i] }); }
      if (px[i * 4] > 6) { e0 = Math.min(e0, e); e1 = Math.max(e1, e); n0 = Math.min(n0, nn); n1 = Math.max(n1, nn); }
    }
    const R = 12, light = new Float64Array(n * n);
    for (const h of hot) {
      const cx = (h.e - MAP.e) / cell - 0.5, cy = (MAP.n - h.n) / cell - 0.5;
      for (let r = Math.max(0, Math.ceil(cy - R)); r <= Math.min(n - 1, cy + R); r++) for (let c = Math.max(0, Math.ceil(cx - R)); c <= Math.min(n - 1, cx + R); c++) {
        const d = (c - cx) ** 2 + (r - cy) ** 2;
        if (d < R * R) light[r * n + c] += h.heat * (Math.exp(-d / 1.1) * 0.75 + Math.exp(-d / 9) * 0.060 + Math.exp(-d / 42) * 0.016);
      }
    }
    for (let i = 0; i < n * n; i++) px[i * 4 + 2] = Math.min(255, light[i] * 255);
    this.map = new THREE.DataTexture(px, n, n, THREE.RGBAFormat);
    this.map.minFilter = this.map.magFilter = THREE.LinearFilter;
    this.map.needsUpdate = true;

    // heights of the ground under the smoke
    const L = 96, land = new Uint16Array(L * L);
    let low = Infinity, high = -Infinity;
    for (let r = 0; r < L; r++) for (let c = 0; c < L; c++) {
      const y = place(MAP.e + ((c + 0.5) / L) * MAP.size, MAP.n - ((r + 0.5) / L) * MAP.size)[1];
      land[r * L + c] = THREE.DataUtils.toHalfFloat(y);
      low = Math.min(low, y); high = Math.max(high, y);
    }
    const tLand = new THREE.DataTexture(land, L, L, THREE.RedFormat, THREE.HalfFloatType);
    tLand.minFilter = tLand.magFilter = THREE.LinearFilter;
    tLand.needsUpdate = true;
    this.trash.push(this.map, tLand, tFoam);
    this.own = {
      ...Object.fromEntries(['uSun', 'uSweep', 'tSpot', 'tIr'].map((k) => [k, shared[k]])),
      tFire: { value: this.map }, tLand: { value: tLand }, tFoam: { value: tFoam }, uMapM: { value: this.mapM }, uMapC: { value: this.mapC },
      uT: { value: 0 }, uShow: { value: 0 }, uGrow: { value: 0 }, uFlicker: { value: 1 }, uPx: { value: 1000 }, uDrift: { value: DRIFT }, uLo: { value: new THREE.Vector3() }, uHi: { value: new THREE.Vector3() },
    };

    // the box the smoke is walked through
    const a = place(e0 - 60, n1 + 60), b = place(e1 + 60, n0 - 60);
    const lo = this.own.uLo.value as THREE.Vector3, hi = this.own.uHi.value as THREE.Vector3;
    lo.set(Math.min(a[0], b[0]), low, Math.min(a[2], b[2]));
    hi.set(Math.max(a[0], b[0]), high + 0.50, Math.max(a[2], b[2]));
    const box = new THREE.BoxGeometry(hi.x - lo.x, hi.y - lo.y, hi.z - lo.z).translate((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, (lo.z + hi.z) / 2);
    const cloud = new THREE.ShaderMaterial({ vertexShader: SMOKE_VERT, fragmentShader: SMOKE_FRAG, defines: small ? { STEPS: 46, FAR: '0.060', FINE: '0.026' } : { STEPS: 92, FAR: '0.050', FINE: '0.0125' }, uniforms: this.own, side: THREE.BackSide, depthTest: false, ...PREMULTIPLIED });
    const m = new THREE.Mesh(box, cloud);
    m.frustumCulled = false;
    this.air.add(m);
    const sheet = new THREE.BufferGeometry();
    sheet.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.veil = this.add(new THREE.Mesh(sheet, new THREE.ShaderMaterial({ vertexShader: VEIL_VERT, fragmentShader: VEIL_FRAG, uniforms: { tVeil: { value: this.half.texture } }, depthTest: false, ...PREMULTIPLIED })), 12);
    this.trash.push(box, cloud, this.half);

    // flames: several on every hot pixel, taller where it read hotter
    let s = 4711;
    const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
    const per = small ? 3 : 4, at: number[] = [], seed: number[] = [], glow: number[] = [], glowSeed: number[] = [];
    for (const h of hot) {
      for (let k = 0; k < per; k++) {
        const e = h.e + (rnd() - 0.5) * 22, nn = h.n + (rnd() - 0.5) * 22;
        at.push(...place(e, nn, -0.001), 0.018 + 0.088 * h.heat * (0.20 + rnd() ** 2.0));
        seed.push(rnd());
      }
      glow.push(...place(h.e, h.n), 0.09 + 0.16 * h.heat); glowSeed.push(rnd());
      for (let k = 0; k < (small ? 3 : 6); k++) { glow.push(...place(h.e + (rnd() - 0.5) * 24, h.n + (rnd() - 0.5) * 24), -0.0032); glowSeed.push(rnd()); }
    }
    const card = new THREE.PlaneGeometry(1, 1), fg = new THREE.InstancedBufferGeometry();
    fg.setIndex(card.getIndex());
    fg.setAttribute('position', card.getAttribute('position'));
    fg.setAttribute('uv', card.getAttribute('uv'));
    fg.setAttribute('aAt', new THREE.InstancedBufferAttribute(new Float32Array(at), 4));
    fg.setAttribute('aSeed', new THREE.InstancedBufferAttribute(new Float32Array(seed), 1));
    this.add(new THREE.Mesh(fg, new THREE.ShaderMaterial({ vertexShader: FLAME_VERT, fragmentShader: FLAME_FRAG, uniforms: this.own, side: THREE.DoubleSide, ...PREMULTIPLIED })), 14);
    const gg = new THREE.BufferGeometry();
    gg.setAttribute('position', new THREE.BufferAttribute(new Float32Array((glow.length / 4) * 3), 3));
    gg.setAttribute('aAt', new THREE.BufferAttribute(new Float32Array(glow), 4));
    gg.setAttribute('aSeed', new THREE.BufferAttribute(new Float32Array(glowSeed), 1));
    this.add(new THREE.Points(gg, new THREE.ShaderMaterial({ vertexShader: GLOW_VERT, fragmentShader: GLOW_FRAG, uniforms: this.own, ...PREMULTIPLIED, depthTest: false })), 13);
    this.group.visible = false;
  }

  private add<T extends THREE.Mesh | THREE.Points>(m: T, order: number): T {
    m.frustumCulled = false;
    m.renderOrder = order;
    this.group.add(m);
    this.trash.push(m.geometry, m.material as THREE.Material);
    return m;
  }

  /** Trees around the fire, one wherever the close-up photo is dark green. `photo` is that picture, north up. In steps. */
  *plant(photo: CanvasImageSource): Steps {
    if (this.trees.length) return;
    const N = 1024, cv = document.createElement('canvas');
    cv.width = cv.height = N;
    const g = cv.getContext('2d', { willReadFrequently: true })!;
    g.drawImage(photo, 0, 0, N, N);
    yield;
    const px = g.getImageData(0, 0, N, N).data;
    yield;
    let s = 90210, row = 0;
    const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
    // around the fire, and further out on the side the camera looks to
    const near = { at: [] as number[], seed: [] as number[] }, wide = { at: [] as number[], seed: [] as number[] };
    const step = this.small ? 15 : 9.5, C = { e: 658620, n: 1271020 }, reach = this.small ? 1300 : 2100, fire = { e: 658380, n: 1271600 };
    for (let y = -reach; y < reach; y += step) {
      if (++row % 12 === 0) yield;
      for (let x = -reach; x < reach; x += step) {
        const e = C.e + x + rnd() * step, n = C.n + y + rnd() * step, big = rnd(), far = Math.hypot(e - C.e, n - C.n) / reach, keep = rnd();
        if (far > 1 || (far > 0.55 && keep < (far - 0.55) * 1.9)) continue;
        const [la, lo] = fromGrid(e, n), i = Math.floor(((lo - SPOT.lon) / (2 * SPOT.half) + 0.5) * N), j = Math.floor((0.5 - (la - SPOT.lat) / (2 * SPOT.half)) * N);
        if (i < 0 || j < 0 || i >= N || j >= N) continue;
        const k = (j * N + i) * 4, r = px[k], gr = px[k + 1], b = px[k + 2], l = r * 0.3 + gr * 0.59 + b * 0.11;
        // dark and green, or very dark: canopy, or a single tree in the grass
        if (!((gr > r * 1.03 && l < 98) || (l < 52 && gr > r * 0.92))) continue;
        const p = toScene(la, lo, this.heights.at(la, lo) * RELIEF), set = Math.hypot(e - fire.e, n - fire.n) < 850 ? near : wide;
        set.at.push(p[0], p[1] - 0.001, p[2], (0.0036 + 0.0056 * big ** 1.6) * (l < 60 ? 1.12 : 0.92) * (this.small ? 1.35 : 1) * (1 + 0.35 * far));
        set.seed.push(rnd());
      }
    }
    yield;
    const mat = new THREE.ShaderMaterial({ vertexShader: TREE_VERT, fragmentShader: TREE_FRAG, uniforms: this.own });
    // (they stay hidden until their shaders are ready: grow() shows them)
    const stand = (shape: typeof ONE, set: typeof near) => {
      const geo = crown(shape);
      geo.setAttribute('aAt', new THREE.InstancedBufferAttribute(new Float32Array(set.at), 4));
      geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(new Float32Array(set.seed), 1));
      this.count += set.seed.length;
      const m = this.add(new THREE.Mesh(geo, mat), 1);
      m.visible = false;
      this.trees.push(m);
    };
    stand(ONE, wide);
    yield;
    stand(this.small ? ONE : MANY, near);
  }
  /** Let the trees be seen. */
  grow() { for (const t of this.trees) t.visible = true; }
  count = 0;

  /** near: 0 far away, 1 close by. smoke: how much of it shows. time in seconds, px: pixels per unit of angle. */
  update(near: number, smoke: number, time: number, px: number) {
    this.group.visible = near > 0.001;
    if (!this.group.visible) return;
    const u = this.own;
    u.uT.value = time; u.uShow.value = smoke; u.uGrow.value = near; u.uPx.value = px;
    u.uFlicker.value = 0.86 + 0.14 * Math.sin(time * 7.3) * Math.sin(time * 4.1 + 1);
    this.veil.visible = smoke > 0.002 && (this.shared.uSweep.value as number) < 1.0;
  }

  /** Work out the smoke for this view. Call after update() and before the scene is drawn. */
  prepare(r: THREE.WebGLRenderer, cam: THREE.Camera) {
    if (!this.group.visible || !this.veil.visible) return;
    const size = r.getDrawingBufferSize(new THREE.Vector2()), w = Math.ceil(size.x / 2), h = Math.ceil(size.y / 2);
    if (this.half.width !== w || this.half.height !== h) this.half.setSize(w, h);
    const alpha = r.getClearAlpha();
    r.setClearAlpha(0);
    r.setRenderTarget(this.half);
    r.render(this.air, cam);
    r.setRenderTarget(null);
    r.setClearAlpha(alpha);
  }

  /** Get the shaders ready: `seen` is what stands in the landscape, the smoke is drawn on its own (see prepare). */
  *shaders(r: THREE.WebGLRenderer, cam: THREE.Camera): Steps {
    yield* shadersReady(r, this.air, cam, this.half);
    yield* shadersReady(r, this.group, cam);
  }

  /** Show all of it at strength nought, for one drawing nobody sees. update() puts it right again. */
  rehearse() {
    this.group.visible = this.veil.visible = true;
    this.own.uShow.value = this.own.uGrow.value = 0;
  }

  dispose() { this.trash.forEach((t) => t.dispose()); }
}
