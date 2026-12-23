// What PYRASENSE lays over the hills, drawn in the flight's own scene: the border of the study area, the scan
// that reads it square by square, the wind, the cameras and the herd's trail.
// Real: the ground, the border, the wind (ERA5, 7 March 2021, 05:00 UTC). Simulated: cameras, herd, risk classes
// (rule-based model on real land cover and heights). The words beside them say so.
import * as THREE from 'three';
import { GRID } from '../../config';
import { RISK_COLOR } from '../theme';
import { cellCenter } from '../../utils/geo';
import type { StoryData } from '../data';
import { BEATS } from './flight';
import { LAT0, LON0, RELIEF, STUDY, toScene, type Heights } from './geo';

type P3 = [number, number, number];
type Span = readonly [number, number];

/* One shader for every line of light: a ribbon that always faces the camera and keeps its width on screen. */
const LINE_VERT = /* glsl */ `
attribute vec3 along;   // direction of the line here
attribute float side;
attribute vec2 at;      // x: distance along this line 0..1, y: a number of its own
uniform vec2 uView;     // screen height in pixels, tan(half field of view)
uniform float uWidth;   // pixels, core and glow together
uniform vec3 uMove;
varying vec2 vAt;
varying float vSide;
varying float vFar;
void main() {
  vAt = at; vSide = side;
  vec3 here = position + uMove;
  vec3 toCam = cameraPosition - here;
  float d = length(toCam);
  vec3 across = normalize(cross(along, toCam));
  vFar = d;
  vec3 p = here + across * side * uWidth * 0.5 * d * uView.y * 2.0 / uView.x;
  gl_Position = projectionMatrix * viewMatrix * vec4(p + toCam / d * 0.03, 1.0);
}`;
const LINE_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uTime, uShow, uKind;
varying vec2 vAt;
varying float vSide, vFar;
void main() {
  float v = abs(vSide);
  float core = 1.0 - smoothstep(0.10, 0.26, v), glow = exp(-v * v * 7.0) - 0.0009;
  float a = 1.0, hot = 0.0;
  if (uKind < 0.5) {            // border: draws itself round, then a light runs along it
    a = smoothstep(0.0, 0.004, uShow * 1.01 - vAt.x);
    float run = fract(vAt.x - uTime * 0.055);
    hot = pow(run, 26.0) + pow(fract(run + 0.5), 26.0);
  } else if (uKind < 1.5) {     // wind: a streak slides down each line
    float h = fract(uTime * (0.045 + 0.03 * vAt.y) + vAt.y * 7.13), s = h * 1.35 - vAt.x;
    a = smoothstep(0.0, 0.012, s) * (1.0 - smoothstep(0.02, 0.24, s)) * smoothstep(0.0, 0.12, vAt.x) * smoothstep(1.0, 0.85, vAt.x) * uShow;
    core *= 0.42; glow *= 0.22;
  } else if (uKind < 2.5) {     // trail: drawn toward where the herd went, with lights walking along it
    a = smoothstep(0.0, 0.02, uShow * 1.02 - vAt.x) * (0.35 + 0.65 * vAt.x);
    float w = fract(vAt.x * 2.0 - uTime * 0.22);
    hot = pow(w, 14.0);
  } else {                      // beam: bright at the ground, gone at the top
    a = pow(1.0 - vAt.x, 1.6) * uShow * (0.82 + 0.18 * sin(uTime * 1.7 + vAt.y * 40.0));
  }
  vec3 c = mix(uColor, vec3(1.0, 0.97, 0.9), clamp(core * 0.25 + hot * 0.9, 0.0, 1.0));
  float k = (core * (0.92 + hot) + glow * (0.42 + hot * 0.9)) * a;
  gl_FragColor = vec4(c * k, clamp(core * a * 0.95 + glow * a * 0.22, 0.0, 1.0));
  #include <colorspace_fragment>
}`;

const WALL_VERT = /* glsl */ `
attribute vec2 at;
varying vec2 vAt;
void main() { vAt = at; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`;
const WALL_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uTime, uShow;
varying vec2 vAt;
void main() {
  float rise = smoothstep(0.0, 0.03, uShow * 1.03 - vAt.x);
  float a = pow(1.0 - vAt.y, 2.6) * 0.17;
  a += pow(1.0 - vAt.y, 7.0) * 0.10;
  a *= 0.88 + 0.12 * sin(vAt.x * 420.0) * (1.0 - vAt.y);
  float band = fract(vAt.y * 1.0 + uTime * -0.16);
  a += smoothstep(0.93, 1.0, band) * 0.07 * (1.0 - vAt.y);
  a *= rise;
  gl_FragColor = vec4(uColor * a, a * 0.35);
  #include <colorspace_fragment>
}`;

function ribbon(lines: { pts: P3[]; id: number }[]) {
  let n = 0, m = 0;
  for (const l of lines) { n += l.pts.length * 2; m += (l.pts.length - 1) * 6; }
  const pos = new Float32Array(n * 3), dir = new Float32Array(n * 3), side = new Float32Array(n), at = new Float32Array(n * 2), idx = new Uint32Array(m);
  let v = 0, q = 0;
  for (const { pts, id } of lines) {
    let len = 0;
    const cum = pts.map((p, i) => (i ? (len += Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1], p[2] - pts[i - 1][2])) : 0));
    pts.forEach((p, i) => {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
      const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l = Math.hypot(...(d as P3)) || 1;
      for (const s of [-1, 1]) {
        pos.set(p, v * 3); dir.set([d[0] / l, d[1] / l, d[2] / l], v * 3); side[v] = s; at.set([cum[i] / (len || 1), id], v * 2); v++;
      }
      if (i < pts.length - 1) { const o = v - 2; idx.set([o, o + 1, o + 2, o + 2, o + 1, o + 3], q); q += 6; }
    });
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('along', new THREE.BufferAttribute(dir, 3));
  g.setAttribute('side', new THREE.BufferAttribute(side, 1));
  g.setAttribute('at', new THREE.BufferAttribute(at, 2));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  return g;
}

const blend = { transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor } as const;

/** Wind over the hills when the photo of the fire was taken: 1.35 m/s from 42 degrees (ERA5, one value for the area). */
export const WIND_FROM = 42;

/** The 64 x 64 squares as a picture for the ground shader: colour of the risk class, and how strongly to show it. */
export function cellPicture(d: StoryData): THREE.DataTexture {
  const { rows, cols } = GRID, px = new Uint8Array(rows * cols * 4), show = { low: 26, moderate: 150, high: 215, critical: 255 };
  const ink = Object.fromEntries(Object.entries(show).map(([risk, a]) => {
    const c = new THREE.Color(RISK_COLOR[risk as keyof typeof show]).convertLinearToSRGB();
    return [risk, risk === 'low' ? [196, 232, 205, a] : [c.r * 255, c.g * 255, c.b * 255, a]];
  }));
  d.risks.forEach((r) => px.set(ink[r.risk], (r.row * cols + r.col) * 4));
  const t = new THREE.DataTexture(px, cols, rows, THREE.RGBAFormat);
  t.colorSpace = THREE.SRGBColorSpace;
  t.minFilter = t.magFilter = THREE.NearestFilter;
  t.needsUpdate = true;
  return t;
}

export class Survey {
  readonly group = new THREE.Group();
  private mats: { m: THREE.ShaderMaterial; from: number; to: number }[] = [];
  private view = { value: new THREE.Vector2(900, 0.3) };
  private time = { value: 0 };

  constructor(d: StoryData, h: Heights) {
    const up = (lat: number, lon: number, lift: number): P3 => toScene(lat, lon, h.at(lat, lon) * RELIEF + lift);

    // the border, and a wall of light standing on it
    const edge: P3[] = [], top: P3[] = [], N = 72;
    for (let s = 0; s < 4; s++) for (let i = 0; i < N; i++) {
      const [a, b] = [STUDY[s], STUDY[(s + 1) % 4]], t = i / N, lon = a[0] + (b[0] - a[0]) * t, lat = a[1] + (b[1] - a[1]) * t;
      edge.push(up(lat, lon, 0.02)); top.push(up(lat, lon, 0.36));
    }
    edge.push(edge[0]); top.push(top[0]);
    this.line([{ pts: edge, id: 0 }], '#ffc24d', 11, 0, BEATS.border);
    const n = edge.length, pos = new Float32Array(n * 6), at = new Float32Array(n * 4), idx: number[] = [];
    edge.forEach((p, i) => {
      pos.set([...p, ...top[i]], i * 6); at.set([i / (n - 1), 0, i / (n - 1), 1], i * 4);
      if (i < n - 1) { const o = i * 2; idx.push(o, o + 1, o + 2, o + 2, o + 1, o + 3); }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('at', new THREE.BufferAttribute(at, 2));
    g.setIndex(idx);
    const wall = new THREE.ShaderMaterial({ vertexShader: WALL_VERT, fragmentShader: WALL_FRAG, uniforms: { uColor: { value: new THREE.Color('#ffb43a') }, uTime: this.time, uShow: { value: 0 } }, side: THREE.DoubleSide, ...blend });
    this.add(g, wall, [BEATS.border[0] + 0.015, BEATS.border[1] + 0.02], 6);

    // wind, over the whole view and not only the square
    let seed = 4207;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    const to = ((WIND_FROM + 180) * Math.PI) / 180, E = Math.sin(to), Nn = Math.cos(to), kx = 1 / (111.32 * Math.cos((LAT0 * Math.PI) / 180)), ky = 1 / 110.57;
    const wind: { pts: P3[]; id: number }[] = [];
    for (let i = 0; i < 190; i++) {
      const r = 13 * Math.sqrt(rnd()), a = rnd() * 6.283, x0 = Math.cos(a) * r + 2.2, y0 = Math.sin(a) * r - 2.2, len = 3.6 + rnd() * 3.4, lift = 0.10 + rnd() * 0.24, bend = (rnd() - 0.5) * 0.5;
      const pts: P3[] = [];
      let y = -1;
      for (let k = 0; k <= 26; k++) {
        const s = (k / 26 - 0.5) * len, w = Math.sin((k / 26) * Math.PI) * bend;
        const p = up(LAT0 + (y0 + Nn * s + E * w) * ky, LON0 + (x0 + E * s - Nn * w) * kx, lift);
        y = y < -0.5 ? p[1] : y + (p[1] - y) * 0.4; // the air glides over small bumps
        pts.push([p[0], Math.max(y, p[1] - lift * 0.4), p[2]]);
      }
      wind.push({ pts, id: rnd() });
    }
    this.line(wind, '#eaf6ff', 5, 1, BEATS.wind);

    // the herd's trail out of its usual ground
    const tr = d.lead.track ?? [];
    if (tr.length > 1) {
      const pts: P3[] = [];
      for (let i = 0; i < tr.length - 1; i++) for (let k = 0; k < 8; k++) {
        const t = k / 8, r = tr[i][0] + (tr[i + 1][0] - tr[i][0]) * t, c = tr[i][1] + (tr[i + 1][1] - tr[i][1]) * t, [lon, lat] = cellCenter(r, c);
        pts.push(up(lat, lon, 0.035));
      }
      const [lon, lat] = cellCenter(...(tr[tr.length - 1] as [number, number]));
      pts.push(up(lat, lon, 0.035));
      this.line([{ pts, id: 0 }], '#ffd98a', 14, 2, BEATS.herd);
    }

    // cameras: a beam and a ring on the ground for each; teal when online
    const on: { pts: P3[]; id: number }[] = [], off: typeof on = [], ringOn: typeof on = [], ringOff: typeof on = [];
    d.devices.forEach((dv, i) => {
      const [lon, lat] = cellCenter(dv.row, dv.col), live = dv.status === 'online' || dv.status === 'idle';
      const pts: P3[] = [], ring: P3[] = [], R = dv.kind === 'thermal_camera' ? 0.24 : 0.14;
      for (let k = 0; k <= 10; k++) pts.push(up(lat, lon, 0.02 + (k / 10) * (dv.kind === 'thermal_camera' ? 0.95 : 0.6)));
      for (let k = 0; k <= 32; k++) { const a = (k / 32) * 6.2832; ring.push(up(lat + Math.sin(a) * R * ky, lon + Math.cos(a) * R * kx, 0.03)); }
      (live ? on : off).push({ pts, id: i / 13 });
      (live ? ringOn : ringOff).push({ pts: ring, id: i / 13 });
    });
    this.line(on, '#5eead4', 10, 3, BEATS.cams);
    this.line(off, '#c9ccd2', 9, 3, BEATS.cams);
    this.line(ringOn, '#5eead4', 6, 0, BEATS.cams);
    this.line(ringOff, '#c9ccd2', 5, 0, BEATS.cams);
    // the square being read: a white beam and two rings, moved about by mark()
    const post: P3[] = [], r1: P3[] = [], r2: P3[] = [];
    for (let k = 0; k <= 10; k++) post.push([0, 0.02 + k * 0.075, 0]);
    for (let k = 0; k <= 40; k++) { const a = (k / 40) * 6.2832; r1.push([Math.cos(a) * 0.09, 0.05, Math.sin(a) * 0.09]); r2.push([Math.cos(a) * 0.2, 0.06, Math.sin(a) * 0.2]); }
    this.post = [this.line([{ pts: post, id: 0.4 }], '#fff6df', 12, 3, BEATS.cams), this.line([{ pts: r1, id: 0 }, { pts: r2, id: 0.5 }], '#fff6df', 5, 0, BEATS.cams)];
    this.group.visible = false;
  }
  private post: THREE.ShaderMaterial[] = [];

  /** Put the marker on a square (row, column). */
  mark(row: number, col: number, h: Heights) {
    const [lon, lat] = cellCenter(row, col), p = toScene(lat, lon, h.at(lat, lon) * RELIEF);
    for (const m of this.post) (m.uniforms.uMove.value as THREE.Vector3).set(...p);
  }

  private add(g: THREE.BufferGeometry, m: THREE.ShaderMaterial, [from, to]: Span, order: number) {
    const o = new THREE.Mesh(g, m);
    o.frustumCulled = false;
    o.renderOrder = order;
    this.group.add(o);
    this.mats.push({ m, from, to });
  }
  private line(lines: { pts: P3[]; id: number }[], color: string, width: number, kind: number, when: Span) {
    this.add(ribbon(lines), new THREE.ShaderMaterial({
      vertexShader: LINE_VERT, fragmentShader: LINE_FRAG, side: THREE.DoubleSide, ...blend,
      uniforms: { uColor: { value: new THREE.Color(color) }, uTime: this.time, uShow: { value: 0 }, uKind: { value: kind }, uWidth: { value: width }, uView: this.view, uMove: { value: new THREE.Vector3() } },
    }), when, 7);
    return this.mats[this.mats.length - 1].m;
  }

  /** p: progress of the flight. Things appear one after another as it reaches them, and leave before the dive to the fire. */
  update(p: number, seconds: number, screen: number, tanHalf: number, still: boolean) {
    const out = 1 - Math.max(0, Math.min(1, (p - BEATS.leave[0]) / (BEATS.leave[1] - BEATS.leave[0])));
    this.group.visible = p > BEATS.border[0] && out > 0;
    if (!this.group.visible) return;
    this.time.value = still ? 11.3 : seconds;
    this.view.value.set(screen, tanHalf);
    for (const { m, from, to } of this.mats) {
      const t = Math.max(0, Math.min(1, (p - from) / (to - from)));
      m.uniforms.uShow.value = t * t * (3 - 2 * t) * (m.uniforms.uKind?.value === 0 || !m.uniforms.uKind ? (out < 1 ? out * 0.999 : 1) : out);
    }
  }

  dispose() {
    this.group.children.forEach((o) => (o as THREE.Mesh).geometry.dispose());
    this.mats.forEach(({ m }) => m.dispose());
  }
}
