// 65,536 grains of light, sixteen for every hectare of the study area (four on phones). They begin as the Earth, stream
// into the real hills (25 m heights, colours of the satellite photo), sort themselves by what grows there and by fire
// risk, and fly back to the hills, where the spread model burns them hectare by hectare. All movement happens on the
// graphics chip. The pointer lifts the ground under it and names the hectare; a click sends a wave through it.
import { shadersReady } from './gpu';
import type { Steps } from './lazy';
import * as THREE from 'three';
import { GRID } from '../config';
import { LANDCOVER_LABEL, RISK_COLOR, RISK_LABEL } from './theme';
import { studyHeights, studyPhoto } from '../viz/photo';
import { DEFAULT_IGNITION, dryScenario, type StoryData } from './data';

export interface Pile { key: string; label: string; n: number; color: string; /** Middle and radius on screen, CSS pixels. */ x: number; y: number; r: number }

const TURN = /* glsl */ `
uniform float uStage, uTime, uDpr, uYaw, uFit, uZoom, uBurn;
uniform vec3 uFocus;
float ease(float t) { return t * t * t * (t * (t * 6.0 - 15.0) + 10.0); }
/** From the map to the view: turned, tipped toward the viewer, and closer in for the fire. */
vec3 hills(vec3 m, float fire) {
  float cy = cos(uYaw), sy = sin(uYaw), tip = mix(0.92, 0.70, fire), ct = cos(tip), st = sin(tip);
  m -= uFocus * fire;
  vec3 q = vec3(m.x * cy - m.z * sy, m.y, m.x * sy + m.z * cy);
  return vec3(q.x, q.y * ct - q.z * st, q.y * st + q.z * ct) * uFit * mix(1.0, uZoom, fire);
}`;
const VERT = /* glsl */ `
attribute vec3 aMap, aGlobe, cMap, cGlobe, cCover, cRisk;
attribute vec2 aCover, aRisk;
attribute vec4 aSeed;
attribute float aFire; // hours until the fire is here
uniform float uGrain, uDot, uBall, uSpin, uPush, uRing;
uniform vec2 uMouse, uAspect, uRingAt;
varying vec3 vC;
${TURN}
float part(float from) { float d = aSeed.x * 0.42; return ease(clamp((uStage - from - d) / 0.58, 0.0, 1.0)); }
void main() {
  float a = part(0.0), b = part(1.0), c = part(2.0), e = part(3.0), land = a * (1.0 - b) + e; // how much it belongs to the hills now
  // the Earth, India in front
  float cs = cos(uSpin), sn = sin(uSpin);
  vec3 g = vec3(aGlobe.x * cs + aGlobe.z * sn, aGlobe.y, aGlobe.z * cs - aGlobe.x * sn);
  g = vec3(g.x, g.y * 0.966 - g.z * 0.259, g.y * 0.259 + g.z * 0.966);
  float front = smoothstep(-0.05, 0.35, g.z);
  vec3 p = mix(g * uBall, hills(aMap, e), a);
  vec3 bob = vec3(sin(uTime * 0.8 + aSeed.y * 40.0), cos(uTime * 0.7 + aSeed.z * 40.0), 0.0) * 0.05;
  p = mix(p, vec3(aCover, 0.0) + bob, b);
  p = mix(p, vec3(aRisk, 0.0) + bob, c);
  p = mix(p, hills(aMap, e), e);
  // on the way they swing out in streams
  float way = max(max(a * (1.0 - a), b * (1.0 - b)), max(c * (1.0 - c), e * (1.0 - e))) * 4.0, ang = aSeed.y * 6.2832 + way * 2.6;
  p += vec3(cos(ang) * 7.0, sin(ang) * 5.0, 10.0 + 16.0 * aSeed.z) * way * (0.35 + aSeed.w);
  // colour
  float age = uBurn - aFire, hot = e * smoothstep(0.0, 0.10, age) * (1.0 - smoothstep(0.35, 1.25, age)), ash = e * smoothstep(0.30, 1.2, age);
  vec3 dusk = cMap * mix(1.0, 0.50, e);
  vC = mix(cGlobe * front, cMap, a);
  vC = mix(vC, cCover * (0.82 + 0.36 * aSeed.w), b);
  vC = mix(vC, cRisk * (0.82 + 0.36 * aSeed.w), c);
  vC = mix(vC, dusk, e);
  vC = mix(vC, vec3(0.060, 0.045, 0.042) + aSeed.w * 0.05, ash);
  float lick = 0.72 + 0.28 * sin(uTime * (5.0 + aSeed.y * 6.0) + aSeed.z * 40.0);
  vC = mix(vC, mix(vec3(1.0, 0.27, 0.03), vec3(1.0, 0.83, 0.42), aSeed.w * lick) * (0.85 + 0.35 * lick), hot);
  p.y += hot * (0.10 + 0.55 * aSeed.w * lick) * uFit * uZoom * 0.55;
  // the pointer lifts the hills under it, and pushes the piles aside
  vec4 v = projectionMatrix * viewMatrix * vec4(p, 1.0);
  vec2 off = (v.xy / v.w - uMouse) * uAspect;
  float near = exp(-dot(off, off) * 34.0) * uPush;
  float r = length((v.xy / v.w - uRingAt) * uAspect), wave = exp(-pow((r - uRing * 1.15) / 0.07, 2.0)) * exp(-uRing * 1.5) * step(0.001, uRing);
  p.y += (near * 2.3 + wave * 4.2) * land;
  v = projectionMatrix * viewMatrix * vec4(p, 1.0);
  vec2 s = v.xy / v.w;
  s += normalize(off + 1e-4) / uAspect * (near * 0.080 * (1.0 - land) + wave * 0.05 * (1.0 - land)) * step(0.02, uStage);
  v.xy = s * v.w;
  gl_Position = v;
  float size = mix(uBall * 0.0135 * (0.75 + 0.5 * front), uGrain * uFit * mix(1.0, uZoom, e), a);
  size = mix(size, uDot, max(b, c) * (1.0 - e));
  gl_PointSize = max(1.4, size * (1.0 + near * 0.35 + hot * 0.12) * uDpr / v.w);
  vC *= 1.0 + near * 0.75 + wave * 1.6;
  if (a < 0.02 && g.z < -0.02) gl_Position = vec4(9.0, 9.0, 9.0, 1.0); // behind the Earth
}`;
const FRAG = /* glsl */ `
varying vec3 vC;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0, a = 1.0 - smoothstep(0.70, 1.0, d);
  if (a < 0.05) discard;
  gl_FragColor = vec4(vC * a * (1.08 - 0.22 * d), a);
}`;
/** Over the burning hectares: a glow, sparks that fly off, and smoke. */
const FIRE_VERT = /* glsl */ `
attribute vec3 aMap;
attribute vec4 aSeed;
attribute float aFire;
attribute float aKind; // 0 glow, 1 spark, 2 smoke, 3 flame
uniform vec2 uWind;
varying vec3 vC;
varying float vA, vSoft;
${TURN}
void main() {
  float e = smoothstep(3.62, 3.98, uStage), age = uBurn - aFire;
  float hot = smoothstep(0.0, 0.10, age) * (1.0 - smoothstep(0.35, 1.3, age));
  vec3 m = aMap;
  float size, t = fract(uTime * (0.16 + aSeed.x * 0.22) + aSeed.y);
  vSoft = 1.0;
  if (aKind < 0.5) {
    size = 3.1; vC = vec3(1.0, 0.34, 0.06); vA = hot * 0.24 * (0.85 + 0.15 * sin(uTime * 4.0 + aSeed.z * 30.0)); m.y += 0.4;
  } else if (aKind < 1.5) {
    m.y += t * (2.2 + aSeed.z * 5.5);
    m.xz += uWind * t * t * (2.0 + 4.0 * aSeed.w) + vec2(sin(uTime * 2.0 + aSeed.x * 40.0), cos(uTime * 1.7 + aSeed.w * 40.0)) * 0.35 * t;
    size = 0.13 + 0.12 * aSeed.w; vC = mix(vec3(1.0, 0.80, 0.42), vec3(1.0, 0.33, 0.06), t); vA = hot * (1.0 - t) * smoothstep(0.0, 0.06, t) * 1.5; vSoft = 0.0;
  } else if (aKind > 2.5) {
    // a tongue: quick, wide at its foot, gone at its tip
    t = fract(uTime * (0.75 + aSeed.x * 0.7) + aSeed.y);
    m.y += 0.05 + t * (0.9 + 1.9 * aSeed.z * aSeed.z);
    m.xz += uWind * t * t * 0.7 + (aSeed.xw - 0.5) * 0.3 * (1.0 - t);
    size = mix(0.95, 0.20, t) * (0.7 + 0.6 * aSeed.w);
    vC = mix(vec3(1.0, 0.86, 0.46), vec3(1.0, 0.26, 0.03), smoothstep(0.0, 0.75, t + aSeed.x * 0.2)); vA = hot * (1.0 - t * t) * smoothstep(0.0, 0.08, t) * 0.52;
  } else {
    float smoking = smoothstep(0.02, 0.2, age) * (1.0 - smoothstep(0.9, 2.4, age));
    m.y += 0.4 + t * (5.0 + 4.0 * aSeed.z);
    m.xz += uWind * (t * 3.0 + t * t * 5.0) + (aSeed.xw - 0.5) * (0.8 + t * 2.0);
    size = 1.2 + t * 4.6; vC = mix(vec3(0.46, 0.33, 0.27), vec3(0.62, 0.64, 0.66), t); vA = smoking * smoothstep(0.0, 0.12, t) * (1.0 - t) * 0.11;
  }
  vA *= e;
  vec4 v = projectionMatrix * viewMatrix * vec4(hills(m, 1.0), 1.0);
  gl_Position = vA < 0.002 ? vec4(9.0, 9.0, 9.0, 1.0) : v;
  gl_PointSize = max(1.6, size * uFit * uZoom * uDpr / v.w);
}`;
const FIRE_FRAG = /* glsl */ `
varying vec3 vC;
varying float vA, vSoft;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0, a = (vSoft > 0.5 ? pow(max(1.0 - d, 0.0), 1.7) : 1.0 - smoothstep(0.3, 1.0, d)) * vA;
  if (a < 0.003) discard;
  bool smoke = vC.b > 0.25 && vC.r < 0.7;
  gl_FragColor = vec4(vC * a, smoke ? a : a * 0.15);
}`;

const clamp255 = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v);
/** Sunflower spiral: n points fill a disc evenly, whatever n is. */
const spiral = (i: number, r: number): [number, number] => { const a = i * 2.399963, q = r * Math.sqrt(i + 0.5); return [Math.cos(a) * q, Math.sin(a) * q]; };
const COVER: Record<string, [string, string]> = { tree: ['trees', '#3fae6d'], grass: ['grass', '#f2c84b'], built: ['buildings', '#e9e4da'], cropland: ['crops', '#e88f5a'], shrub: ['shrub', '#9ccc65'], water: ['water', '#62b0f0'], bare: ['bare ground', '#c9a27a'] };
const RISK: Record<string, [string, string]> = { low: ['low risk', '#5f8f7a'], moderate: ['moderate risk', RISK_COLOR.moderate], high: ['high risk', RISK_COLOR.critical], critical: ['critical risk', RISK_COLOR.critical] };

/** Colours averaged from the satellite photo, `per` along each side of a hectare. */
function photoCells(per = 1) {
  const p = studyPhoto();
  if (!p) return null;
  const c = document.createElement('canvas'), w = GRID.cols * per, h = GRID.rows * per;
  c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(p, 0, 0, w, h);
  return g.getImageData(0, 0, w, h).data;
}

/** Without WebGL: the same hills, drawn once as a still picture. Returns a function that removes it. */
export function drawSquares(host: HTMLElement, d: StoryData): () => void {
  const cv = document.createElement('canvas'), px = photoCells(), { rows, cols } = GRID;
  Object.assign(cv.style, { display: 'block', width: '100%', height: '100%' });
  host.prepend(cv);
  let lo = Infinity;
  for (const t of d.terrain) lo = Math.min(lo, t.elevation_m);
  // seen as in the 3D scene: turned a little and tipped toward the viewer
  const cy = Math.cos(0.5), sy = Math.sin(0.5), ct = Math.cos(0.92), st = Math.sin(0.92);
  const pts = d.terrain.map((t, i) => {
    const x = t.col + 0.5 - cols / 2, z = t.row + 0.5 - rows / 2, y = ((t.elevation_m - lo) / GRID.cellMeters) * 2.4 - 3, q = x * sy + z * cy;
    return { x: x * cy - z * sy, y: y * ct - q * st, z: y * st + q * ct, i };
  }).sort((a, b) => a.z - b.z); // far ones first
  const draw = () => {
    const w = host.clientWidth, h = host.clientHeight, r = Math.min(2, window.devicePixelRatio || 1);
    if (!w || !h) return;
    cv.width = w * r; cv.height = h * r;
    const g = cv.getContext('2d')!, wide = w > 820, k = Math.min((w * (wide ? 0.57 : 0.94)) / 90, h / 74);
    g.setTransform(r, 0, 0, r, w * r * (wide ? 0.685 : 0.5), h * r * 0.52);
    for (const p of pts) {
      const j = (d.terrain[p.i].row * cols + d.terrain[p.i].col) * 4;
      g.fillStyle = px ? `rgb(${Math.min(255, px[j] * 1.35)},${Math.min(255, px[j + 1] * 1.35)},${Math.min(255, px[j + 2] * 1.35)})` : COVER[d.terrain[p.i].land_cover]?.[1] ?? '#888';
      g.beginPath(); g.arc(p.x * k, -p.y * k, k * 0.42, 0, 6.2832); g.fill();
    }
  };
  const ro = new ResizeObserver(draw);
  ro.observe(host);
  draw();
  return () => { ro.disconnect(); cv.remove(); };
}

export class Squares {
  readonly canvas: HTMLCanvasElement;
  private r: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private cam = new THREE.PerspectiveCamera(30, 1, 1, 400);
  private mat!: THREE.ShaderMaterial;
  private geo = new THREE.BufferGeometry();
  private blaze!: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private ro!: ResizeObserver;
  private io!: IntersectionObserver;
  private raf = 0;
  private last = 0;
  private clock = 0;
  private visible = false;
  private touched = 0;
  private stage = 0;
  private to = 0;
  private push = 0;
  private wantPush = 0;
  private yaw = 0;
  private spin = 0;
  private drag: { x: number; moved: boolean } | null = null;
  private pointer: { x: number; y: number } | null = null;
  private dead = false;
  private ready = false;
  /** Grains along one side of a hectare. */
  private readonly per: number;
  private readonly hectares: Float32Array;
  private group!: Record<'cover' | 'risk', { keys: string[]; of: string[] }>;
  /** Called after a resize with where the piles are. */
  onLayout: ((p: { cover: Pile[]; risk: Pile[] }) => void) | null = null;
  /** The hectare under the pointer, and where that is on screen; null when there is none. */
  onPoint: ((p: { text: string; x: number; y: number } | null) => void) | null = null;

  /** Opens the canvas; build() makes the 65,536 points, in steps (lazy.ts decides when). */
  constructor(private host: HTMLElement, private d: StoryData, private calm: boolean) {
    this.per = Math.min(window.innerWidth, window.innerHeight) < 700 ? 2 : 4;
    this.r = new THREE.WebGLRenderer({ antialias: false, alpha: true, powerPreference: 'high-performance' });
    this.r.debug.checkShaderErrors = false; // (asking for errors makes the page wait; turn it on while changing a shader)
    this.r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.r.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.r.setClearColor(0, 0);
    this.canvas = this.r.domElement;
    Object.assign(this.canvas.style, { display: 'block', width: '100%', height: '100%' });
    host.prepend(this.canvas);
    this.hectares = new Float32Array(d.terrain.length * 3);
    this.cam.position.set(0, 0, 100);
  }

  *build(): Steps {
    const { host, d, per } = this, small = per === 2;
    const count = (of: string[], order: string[]) => order.filter((k) => of.includes(k));
    const cover = d.terrain.map((t) => t.land_cover as string), risk = d.risks.map((x) => x.risk as string);
    this.group = { cover: { of: cover, keys: count(cover, Object.keys(COVER)) }, risk: { of: risk, keys: count(risk, Object.keys(RISK)) } };

    // ── the hills ──
    const { rows, cols } = GRID, H = d.terrain.length, n = H * per * per, lift = (m: number) => (m / GRID.cellMeters) * 2.4;
    let lo = Infinity;
    for (const t of d.terrain) lo = Math.min(lo, t.elevation_m);
    const fine = rows === 64 && cols === 64 ? studyHeights() : null;
    /** Metres above the sea at a place given in cells. */
    const height = (y: number, x: number) => {
      if (fine) {
        const q = Math.min(255.99, Math.max(0, y * 4)), k = Math.min(255.99, Math.max(0, x * 4)), r = q | 0, c = k | 0, v = q - r, u = k - c, i = r * 257 + c;
        return ((fine[i] * (1 - u) + fine[i + 1] * u) * (1 - v) + (fine[i + 257] * (1 - u) + fine[i + 258] * u) * v) / 10;
      }
      const q = Math.min(rows - 1.001, Math.max(0, y - 0.5)), k = Math.min(cols - 1.001, Math.max(0, x - 0.5)), r = q | 0, c = k | 0, v = q - r, u = k - c, z = (a: number, b: number) => d.terrain[a * cols + b].elevation_m;
      return (z(r, c) * (1 - u) + z(r, c + 1) * u) * (1 - v) + (z(r + 1, c) * (1 - u) + z(r + 1, c + 1) * u) * v;
    };
    const map = new Float32Array(n * 3), globe = new Float32Array(n * 3), fire = new Float32Array(n), seed = new Uint16Array(n * 4);
    const cM = new Uint8Array(n * 4), cC = new Uint8Array(n * 4), cR = new Uint8Array(n * 4), cG = new Uint8Array(n * 4);
    let s = 9241;
    const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
    const px = photoCells(per), col = new THREE.Color(), rgb = (hex: string) => { col.set(hex).convertLinearToSRGB(); return [col.r * 255, col.g * 255, col.b * 255]; };
    const arrival = dryScenario().freeArrival, burnt: number[] = [];
    yield;
    for (let i = 0; i < H; i++) {
      const t = d.terrain[i];
      if (i && i % 512 === 0) yield;
      const c1 = rgb(COVER[t.land_cover]?.[1] ?? '#888888'), c2 = rgb(RISK[d.risks[i].risk][1]);
      const when = arrival[i] / 60;
      this.hectares.set([t.col + 0.5 - cols / 2, lift(height(t.row + 0.5, t.col + 0.5) - lo) - 3, t.row + 0.5 - rows / 2], i * 3);
      if (Number.isFinite(when)) burnt.push(i);
      for (let k = 0; k < per * per; k++) {
        const j = i * per * per + k, j3 = j * 3, j4 = j * 4, r = t.row + (Math.floor(k / per) + 0.5) / per, c = t.col + ((k % per) + 0.5) / per;
        const z = height(r, c), slope = (height(r, c + 0.3) - z) * 0.82 + (height(r + 0.3, c) - z) * 0.57;
        const light = Math.min(1.45, Math.max(0.55, 1 - (slope / (0.3 * GRID.cellMeters)) * 1.5)); // sun in the south-east
        const a = rnd(), b = rnd(), e = rnd(), f = rnd();
        let R = c1[0], G = c1[1], B = c1[2];
        if (px) { const o = (Math.floor(r * per) * cols * per + Math.floor(c * per)) * 4; R = px[o]; G = px[o + 1]; B = px[o + 2]; }
        const tall = G > R && R + G + B < 250 ? 0.30 * f : 0; // canopy stands above the ground
        map[j3] = c - cols / 2 + (a - 0.5) * 0.17; map[j3 + 1] = lift(z - lo) - 3 + tall; map[j3 + 2] = r - rows / 2 + (b - 0.5) * 0.17;
        const g = light * (px ? 1.06 : 0.9), grey = R * 0.3 + G * 0.59 + B * 0.11, more = px ? 1.18 : 1;
        cM[j4] = clamp255((grey + (R - grey) * more) * g); cM[j4 + 1] = clamp255((grey + (G - grey) * more) * g); cM[j4 + 2] = clamp255((grey + (B - grey) * more) * g); cM[j4 + 3] = 255;
        cC[j4] = c1[0]; cC[j4 + 1] = c1[1]; cC[j4 + 2] = c1[2]; cC[j4 + 3] = 255;
        cR[j4] = c2[0]; cR[j4 + 1] = c2[1]; cR[j4 + 2] = c2[2]; cR[j4 + 3] = 255;
        seed[j4] = a * 65535; seed[j4 + 1] = b * 65535; seed[j4 + 2] = e * 65535; seed[j4 + 3] = f * 65535;
        fire[j] = Number.isFinite(when) ? when + (e - 0.5) * 0.12 : 1e4;
      }
    }
    yield;
    // ── the Earth: points spread evenly over a ball, given to the grains in a shuffled order ──
    for (let j = 0; j < n; j++) {
      if (j && j % 16384 === 0) yield;
      const i = (j * 40503 + 7) % n, y = 1 - (2 * (i + 0.5)) / n, r = Math.sqrt(1 - y * y), a = i * 2.399963;
      globe[j * 3] = Math.cos(a) * r; globe[j * 3 + 1] = y; globe[j * 3 + 2] = Math.sin(a) * r;
      cG[j * 4] = 40; cG[j * 4 + 1] = 90; cG[j * 4 + 2] = 110; cG[j * 4 + 3] = 255;
    }
    yield;
    const at = (k: string, a: THREE.TypedArray, size: number, unit = false) => { const q = new THREE.BufferAttribute(a, size, unit); this.geo.setAttribute(k, q); return q; };
    at('position', map, 3); at('aMap', map, 3); at('aGlobe', globe, 3); at('aFire', fire, 1); at('aSeed', seed, 4, true);
    at('cMap', cM, 4, true); at('cCover', cC, 4, true); at('cRisk', cR, 4, true); at('cGlobe', cG, 4, true);
    at('aCover', new Float32Array(n * 2), 2); at('aRisk', new Float32Array(n * 2), 2);
    void this.paintEarth(small, globe, cG);
    yield;

    // where to look when it burns: the middle of what the fire reaches
    const focus = new THREE.Vector3();
    for (const i of burnt) focus.add(new THREE.Vector3().fromArray(this.hectares, i * 3));
    if (burnt.length) focus.divideScalar(burnt.length); else focus.set(DEFAULT_IGNITION[1] - cols / 2, 0, DEFAULT_IGNITION[0] - rows / 2);
    const to = ((d.params.wind_from_deg + 180) * Math.PI) / 180;
    const shared = { uStage: { value: 0 }, uTime: { value: 0 }, uDpr: { value: 1 }, uYaw: { value: 0.5 }, uFit: { value: 1 }, uZoom: { value: small ? 3.0 : 3.6 }, uBurn: { value: 0 }, uFocus: { value: focus } };
    const glow = { transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor } as const;
    yield;
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, depthWrite: true, ...glow,
      uniforms: {
        ...shared, uGrain: { value: 1.34 / per }, uDot: { value: 0.8 }, uBall: { value: 20 }, uSpin: { value: 0 },
        uMouse: { value: new THREE.Vector2(9, 9) }, uAspect: { value: new THREE.Vector2(1, 1) }, uPush: { value: 0 }, uRing: { value: 0 }, uRingAt: { value: new THREE.Vector2(9, 9) },
      },
    });
    const pts = new THREE.Points(this.geo, this.mat);
    pts.frustumCulled = false;
    yield;

    // ── glow, sparks and smoke over the hectares that burn ──
    const fm: number[] = [], fs: number[] = [], ff: number[] = [], fk: number[] = [], many = small ? [1, 14, 7, 12] : [2, 40, 16, 34];
    for (const i of burnt) many.forEach((m, kind) => {
      for (let k = 0; k < m; k++) {
        const ox = rnd() - 0.5, oz = rnd() - 0.5, x = this.hectares[i * 3] + ox, z = this.hectares[i * 3 + 2] + oz;
        fm.push(x, lift(height(z + rows / 2, x + cols / 2) - lo) - 3, z); fs.push(rnd(), rnd(), rnd(), rnd()); ff.push(arrival[i] / 60 + (rnd() - 0.5) * 0.1); fk.push(kind);
      }
    });
    const fg = new THREE.BufferGeometry();
    fg.setAttribute('position', new THREE.Float32BufferAttribute(fm, 3));
    fg.setAttribute('aMap', new THREE.Float32BufferAttribute(fm, 3));
    fg.setAttribute('aSeed', new THREE.Float32BufferAttribute(fs, 4));
    fg.setAttribute('aFire', new THREE.Float32BufferAttribute(ff, 1));
    fg.setAttribute('aKind', new THREE.Float32BufferAttribute(fk, 1));
    this.blaze = new THREE.Points(fg, new THREE.ShaderMaterial({ vertexShader: FIRE_VERT, fragmentShader: FIRE_FRAG, depthWrite: false, ...glow, uniforms: { ...shared, uWind: { value: new THREE.Vector2(Math.sin(to), -Math.cos(to)) } } }));
    this.blaze.frustumCulled = false;
    this.blaze.renderOrder = 2;
    this.scene.add(pts, this.blaze);
    yield;

    this.ro = new ResizeObserver(() => this.layout());
    this.ro.observe(host);
    this.io = new IntersectionObserver(([e]) => { this.visible = e.isIntersecting; this.wake(); });
    this.io.observe(host);
    host.addEventListener('pointermove', this.onMove, { passive: true });
    host.addEventListener('pointerdown', this.onDown);
    window.addEventListener('pointerup', this.onUp);
    host.addEventListener('pointercancel', this.onUp);
    host.addEventListener('pointerleave', this.onLeave);
    this.layout();
    // The graphics driver gets the shaders ready in the background. Then one picture nobody sees yet sends the points over.
    yield* shadersReady(this.r, this.scene, this.cam);
    this.r.render(this.scene, this.cam);
    yield;
    this.ready = true;
    this.wake();
  }

  /** The colours of the Earth from the picture the opening uses. */
  private async paintEarth(small: boolean, globe: Float32Array, out: Uint8Array) {
    try {
      const r = await fetch(`${import.meta.env.BASE_URL}earth/${small ? 'm/' : ''}globe.webp`);
      if (!r.ok) return;
      const W = 720, H = 360, bmp = await createImageBitmap(await r.blob(), { resizeWidth: W, resizeHeight: H, resizeQuality: 'medium' }), cv = document.createElement('canvas');
      cv.width = W; cv.height = H;
      const g = cv.getContext('2d', { willReadFrequently: true })!;
      g.drawImage(bmp, 0, 0);
      bmp.close();
      if (this.dead) return;
      const px = g.getImageData(0, 0, W, H).data;
      for (let j = 0; j < globe.length / 3; j++) {
        // x of the ball points to 78 degrees east plus 90, z to 78 east: India looks at the viewer
        const lat = Math.asin(globe[j * 3 + 1]), lon = Math.atan2(globe[j * 3], globe[j * 3 + 2]) + (78 * Math.PI) / 180;
        const x = Math.floor((((lon / (2 * Math.PI) + 1.5) % 1) + 1) % 1 * W) % W, y = Math.min(H - 1, Math.floor((0.5 - lat / Math.PI) * H)), o = (y * W + x) * 4;
        const [R, G, B] = [px[o], px[o + 1], px[o + 2]], sea = B > R * 1.25 && B > G * 1.02;
        out.set(sea ? [18 + R * 0.35, 58 + G * 0.55, 78 + B * 0.62, 255] : [Math.min(255, R * 1.45 + 26), Math.min(255, G * 1.5 + 30), Math.min(255, B * 1.25 + 14), 255], j * 4);
      }
      this.geo.getAttribute('cGlobe').needsUpdate = true;
      this.wake();
    } catch { /* it keeps its plain colour */ }
  }

  private onHills() { return Math.abs(this.stage - 1) < 0.12 || this.stage > 3.9; }
  private onMove = (e: PointerEvent) => {
    const r = this.host.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    if (this.drag) {
      const dx = x - this.drag.x;
      if (Math.abs(dx) > 3 || this.drag.moved) { this.drag.moved = true; this.drag.x = x; this.spin = -dx * 0.0065; this.yaw += this.spin; }
    }
    (this.mat.uniforms.uMouse.value as THREE.Vector2).set((x / r.width) * 2 - 1, 1 - (y / r.height) * 2);
    this.pointer = { x, y };
    this.wantPush = this.calm || this.drag?.moved ? 0 : 1;
    this.wake();
  };
  private onDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    this.onMove(e);
    this.drag = { x: this.pointer!.x, moved: false };
  };
  private onUp = (e: PointerEvent) => {
    const d = this.drag;
    this.drag = null;
    if (!d || d.moved || this.calm || e.type === 'pointercancel') return;
    // a click: a wave runs out from here
    (this.mat.uniforms.uRingAt.value as THREE.Vector2).copy(this.mat.uniforms.uMouse.value as THREE.Vector2);
    this.mat.uniforms.uRing.value = 0.002;
    this.wake();
  };
  private onLeave = () => { this.wantPush = 0; this.pointer = null; this.onPoint?.(null); this.wake(); };

  /** 0 the Earth, 1 the hills, 2 by cover, 3 by risk, 4 the hills with the fire; anything between is on the way. `burn` in hours. */
  set(stage: number, burn = 0, now = false) {
    this.to = stage;
    this.mat.uniforms.uBurn.value = burn;
    if (now || this.calm) this.stage = stage;
    this.wake();
  }
  private wake() { this.touched = performance.now(); if (!this.raf && this.visible && this.ready) this.raf = requestAnimationFrame((t) => this.frame(t)); }

  /** For timing in development. */
  draw() { this.r.render(this.scene, this.cam); return this.r.getContext(); }

  /** Put the piles where this shape of screen has room, and say where that is. */
  layout() {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    if (!w || !h) return;
    this.r.setSize(w, h, false);
    this.cam.aspect = w / h;
    this.cam.updateProjectionMatrix();
    const H = 2 * 100 * Math.tan((15 * Math.PI) / 180), W = H * (w / h), wide = w > 820, u = this.mat.uniforms;
    // on a wide screen the words are on the left, so everything sits right of the middle
    const cx = wide ? W * 0.185 : 0, cy = wide ? 0 : -H * 0.13, room = wide ? Math.min(W * 0.57, H * 1.2) : W * 0.94;
    u.uFit.value = room / (wide ? 90 : 80);
    u.uBall.value = wide ? Math.min(H * 0.40, W * 0.24) : W * 0.40;
    this.scene.position.set(0, 0, 0);
    this.cam.setViewOffset(w, h, -(cx / W) * w, (cy / H) * h, w, h);
    u.uDpr.value = (h * this.r.getPixelRatio()) / (2 * Math.tan((15 * Math.PI) / 180));
    (u.uAspect.value as THREE.Vector2).set(w / h, 1);
    const n = this.d.terrain.length, step = wide ? (room * 0.5) / (Math.sqrt(n * 0.92) * 1.5) : Math.min(W * 0.34, H * 0.165) / Math.sqrt(n * 0.92), out: { cover: Pile[]; risk: Pile[] } = { cover: [], risk: [] };
    // a hectare is a small disc of its own grains
    const per = this.per, grains = per * per, place = Array.from({ length: grains }, (_, k) => spiral(k, (step * 0.70) / Math.sqrt(grains)));
    u.uDot.value = (step * 1.95) / per;
    for (const which of ['cover', 'risk'] as const) {
      const g = this.group[which], names = which === 'cover' ? COVER : RISK, a = this.geo.getAttribute(which === 'cover' ? 'aCover' : 'aRisk') as THREE.BufferAttribute, arr = a.array as Float32Array;
      const size = g.keys.map((k) => g.of.reduce((c, v) => c + (v === k ? 1 : 0), 0)), R = size.map((c) => step * Math.sqrt(c));
      // the big one on the left, the others beside it in a column
      const big = size.indexOf(Math.max(...size)), rest = g.keys.map((_, i) => i).filter((i) => i !== big), side = Math.max(...rest.map((i) => R[i]), 1);
      const gap = room * (wide ? 0.09 : 0.06), total = R[big] * 2 + gap + side * 2, x0 = -total / 2, mid: [number, number][] = [];
      mid[big] = [x0 + R[big], 0];
      // the column shares out the height left over once every pile and its two lines of text have their room
      const text = 60 * (H / h), free = R[big] * 2 + text - rest.reduce((a, i) => a + R[i] * 2 + text, 0), air = Math.max(0, free) / Math.max(1, rest.length + 1);
      let y = R[big] - (rest.length < 3 ? air : 0);
      const between = rest.length < 3 ? air : Math.max(0, free) / Math.max(1, rest.length - 1);
      for (const i of rest) { mid[i] = [x0 + R[big] * 2 + gap + side, y - R[i]]; y -= R[i] * 2 + text + between; }
      if (!wide) {
        // on a phone: the big one on top, the others in a row under it, with room for the numbers between
        const top = R[big] * 0.55, row = top - R[big] - 66 * (H / h) - side;
        mid[big] = [0, top];
        rest.forEach((i, k) => { mid[i] = [((k + 0.5) / rest.length - 0.5) * W * 0.86, row]; });
      }
      const used = g.keys.map(() => 0);
      g.of.forEach((v, i) => {
        const k = g.keys.indexOf(v), [x, y] = spiral(used[k]++, step);
        for (let q = 0; q < grains; q++) { const o = (i * grains + q) * 2; arr[o] = mid[k][0] + x + place[q][0]; arr[o + 1] = mid[k][1] + y + place[q][1]; }
      });
      a.needsUpdate = true;
      out[which] = g.keys.map((k, i) => ({ key: k, label: names[k][0], n: size[i], color: names[k][1], x: ((mid[i][0] + cx) / W + 0.5) * w, y: (0.5 - (mid[i][1] + cy) / H) * h, r: (R[i] / H) * h }));
    }
    this.onLayout?.(out);
    this.wake();
  }

  /** Which hectare is under the pointer? The hills are worked out here as in the shader. */
  private name() {
    const p = this.pointer;
    if (!this.onPoint) return;
    if (!p || !this.onHills() || this.drag?.moved) { this.onPoint(null); return; }
    const u = this.mat.uniforms, w = this.host.clientWidth, h = this.host.clientHeight, fire = this.stage > 3 ? 1 : 0, yaw = u.uYaw.value as number, tip = fire ? 0.70 : 0.92;
    const cy = Math.cos(yaw), sy = Math.sin(yaw), ct = Math.cos(tip), st = Math.sin(tip), k = u.uFit.value * (fire ? u.uZoom.value : 1), f = u.uFocus.value as THREE.Vector3, e = this.cam.projectionMatrix.elements;
    let best = 26 * 26, hit = -1, hx = 0, hy = 0;
    for (let i = 0; i < this.hectares.length / 3; i++) {
      const mx = this.hectares[i * 3] - f.x * fire, my = this.hectares[i * 3 + 1] - f.y * fire, mz = this.hectares[i * 3 + 2] - f.z * fire;
      const qx = mx * cy - mz * sy, qz = mx * sy + mz * cy, X = qx * k, Y = (my * ct - qz * st) * k, Z = (my * st + qz * ct) * k - 100;
      const x = ((e[0] * X + e[8] * Z) / -Z * 0.5 + 0.5) * w, y = (0.5 - (e[5] * Y + e[9] * Z) / -Z * 0.5) * h, d = (x - p.x) ** 2 + (y - p.y) ** 2;
      if (d < best) { best = d; hit = i; hx = x; hy = y; }
    }
    if (hit < 0) { this.onPoint(null); return; }
    const t = this.d.terrain[hit], r = this.d.risks[hit];
    this.onPoint({ text: `${LANDCOVER_LABEL[t.land_cover]}, ${Math.round(t.elevation_m).toLocaleString('en-IN')} m, ${RISK_LABEL[r.risk].toLowerCase()}`, x: hx, y: hy });
  }

  private frame(t: number) {
    this.raf = 0;
    if (!this.visible) { this.last = 0; return; }
    const dt = this.last ? Math.min(0.05, (t - this.last) / 1000) : 1 / 60, u = this.mat.uniforms;
    this.last = t;
    if (!this.calm) this.clock += dt;
    this.stage += (this.to - this.stage) * (1 - Math.exp(-dt * 7));
    if (Math.abs(this.to - this.stage) < 0.0005) this.stage = this.to;
    this.push += (this.wantPush - this.push) * (1 - Math.exp(-dt * 8));
    if (!this.drag) { this.yaw += this.spin; this.spin *= Math.exp(-dt * 3.2); }
    if (u.uRing.value > 0) u.uRing.value = u.uRing.value > 3 ? 0 : u.uRing.value + dt;
    u.uStage.value = this.stage; u.uTime.value = this.clock; u.uPush.value = this.push;
    u.uYaw.value = 0.5 + Math.sin(this.clock * 0.11) * 0.28 + this.yaw;
    u.uSpin.value = Math.sin(this.clock * 0.13) * 0.55;
    this.blaze.visible = this.stage > 3.6;
    this.r.render(this.scene, this.cam);
    this.name();
    // it settles some seconds after the last scroll or touch
    if (!this.calm && (t - this.touched < 14_000 || Math.abs(this.to - this.stage) > 0.002)) this.raf = requestAnimationFrame((n) => this.frame(n)); else this.last = 0;
  }

  destroy() {
    this.dead = true;
    cancelAnimationFrame(this.raf);
    this.visible = false;
    this.ro?.disconnect(); this.io?.disconnect();
    this.host.removeEventListener('pointermove', this.onMove);
    this.host.removeEventListener('pointerdown', this.onDown);
    window.removeEventListener('pointerup', this.onUp);
    this.host.removeEventListener('pointercancel', this.onUp);
    this.host.removeEventListener('pointerleave', this.onLeave);
    this.geo.dispose(); this.mat?.dispose(); this.blaze?.geometry.dispose(); this.blaze?.material.dispose();
    this.r.dispose(); this.r.forceContextLoss();
    this.canvas.remove();
  }
}
