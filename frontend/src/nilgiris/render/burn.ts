// The fire over the study area as a picture for the graphics card: how far each spot lies behind the front, how much of its
// fuel is gone, where ground has been cleared and where flames stand. Ground, plants, grass and flames all read this one
// picture, so they always agree on what has burnt. It only smooths the simulation's arrival times; it adds no fire of its own.
import * as THREE from 'three';
import { fillGaps } from '../front';
import type { Frame } from './frame';
import { HEAD } from './glsl';

/** Place and size of the study area: its north-west corner in the region (metres) and its square cells. */
export interface Study { x: number; z: number; rows: number; cols: number; cell: number }
/** Cleared ground between two points in the region, or round one point when both are the same. wide: half its width, metres. */
export interface Strip { ax: number; az: number; bx: number; bz: number; wide: number }

/** Reading the picture. burnAt and dataAt also work in vertex shaders. */
export const BURN = /* glsl */ `
uniform sampler2DArray uBurn;
uniform vec4 uBurnBox;    // west, north, 1/width, 1/depth
const vec4 WHOLE = vec4(-90.0, -1.0, 90.0, 0.0);
// x: metres behind the front (below 0: ahead of it), y: share of the fuel gone (1: burnt out),
// z: metres from the edge of cleared ground (below 0: on it), w: flames
vec4 burnAt(vec2 p) {
  vec2 q = (p - uBurnBox.xy) * uBurnBox.zw, e = abs(q - 0.5);
  return max(e.x, e.y) < 0.5 ? textureLod(uBurn, vec3(q, 0.0), 0.0) : WHOLE;
}
// colour of the data layer times its strength, and the strength
vec4 dataAt(vec2 p) {
  vec2 q = (p - uBurnBox.xy) * uBurnBox.zw, e = abs(q - 0.5);
  return max(e.x, e.y) < 0.5 ? textureLod(uBurn, vec3(q, 1.0), 0.0) : vec4(0.0);
}
// how much light the flames nearby throw on a place
float fireLight(vec2 p) {
  vec2 q = (p - uBurnBox.xy) * uBurnBox.zw, e = abs(q - 0.5);
  return textureLod(uBurn, vec3(q, 0.0), 3.3).w * smoothstep(0.51, 0.5, max(e.x, e.y));
}
uniform vec3 uFireLight;
#define FIRELIGHT uFireLight
`;

const MOST = 48;

const FIRE_FRAG = /* glsl */ `
in vec2 vUv; out vec4 o;
uniform sampler2D uCells;  // minute the fire arrives (guessed where it never does), 1 where it does, minutes a place burns
uniform sampler2D uNoise;
uniform vec4 uGrid;        // columns, rows, metres per cell, minute shown
uniform vec4 uStrip[${MOST}];
uniform float uWide[${MOST}];
uniform int uStrips;
vec4 cell(ivec2 p) { return texelFetch(uCells, clamp(p, ivec2(0), ivec2(uGrid.xy) - 1), 0); }
void main() {
  vec2 at = vUv * uGrid.xy * uGrid.z;   // metres from the north-west corner
  float bare = 90.0;
  for (int i = 0; i < uStrips; i++) {
    vec4 s = uStrip[i]; vec2 d = s.zw - s.xy, p = at - s.xy;
    bare = min(bare, length(p - d * clamp(dot(p, d) / max(dot(d, d), 0.001), 0.0, 1.0)) - uWide[i]);
  }
  // fronts are ragged, not ruled along the cells
  vec2 w = (texture(uNoise, at / 900.0).rg - 0.5) * 62.0 + (texture(uNoise, at / 210.0 + 0.3).gb - 0.5) * 24.0;
  vec2 g = (at + w) / uGrid.z - 0.5, c = floor(g), f = g - c, f2 = f * f, f3 = f2 * f;
  ivec2 k = ivec2(c);
  // smooth curve through the arrival times, with its slope
  vec2 W[4] = vec2[4](-0.5 * f + f2 - 0.5 * f3, 1.0 - 2.5 * f2 + 1.5 * f3, 0.5 * f + 2.0 * f2 - 1.5 * f3, 0.5 * (f3 - f2));
  vec2 D[4] = vec2[4](-0.5 + 2.0 * f - 1.5 * f2, -5.0 * f + 4.5 * f2, 0.5 + 4.0 * f - 4.5 * f2, 1.5 * f2 - f);
  vec3 r = vec3(0.0); float lo = 1e9, hi = -1e9;
  for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) {
    float a = cell(k + ivec2(i - 1, j - 1)).r;
    r += a * vec3(W[i].x * W[j].y, D[i].x * W[j].y, W[i].x * D[j].y);
    if (i > 0 && i < 3 && j > 0 && j < 3) { lo = min(lo, a); hi = max(hi, a); }
  }
  vec4 A = cell(k), B = cell(k + ivec2(1, 0)), C = cell(k + ivec2(0, 1)), E = cell(k + 1);
  vec4 b = vec4((1.0 - f.x) * (1.0 - f.y), f.x * (1.0 - f.y), (1.0 - f.x) * f.y, f.x * f.y), known = vec4(A.g, B.g, C.g, E.g);
  float reach = dot(b, known), stay = dot(b * known, vec4(A.b, B.b, C.b, E.b)) / max(reach, 0.01);
  float age = uGrid.w - clamp(r.x, lo, hi), front = clamp(age / max(length(r.yz) / uGrid.z, 0.045), -90.0, 400.0);
  // the fire stops half way to a cell it never enters
  float edge = (reach - 0.5) * uGrid.z, gone = age / max(stay, 4.0), n = texture(uNoise, at / 96.0).b;
  // a fast front burns high and deep, a slow one creeps; scattered flames behind it until the fuel is used up
  float fierce = smoothstep(0.4, 9.0, uGrid.z / max(length(r.yz), 0.01));
  float lead = smoothstep(-2.0, 2.0, front) * (1.0 - smoothstep(4.0 + 7.0 * fierce, 11.0 + 26.0 * fierce, front)) * mix(0.42, 1.0, fierce) * mix(0.65, 1.0, n);
  float rest = 0.17 * step(0.0, front) * (1.0 - smoothstep(0.1, 1.0, gone)) * smoothstep(0.5, 0.74, n);
  float flames = max(lead, rest) * smoothstep(-1.0, 3.0, edge) * (1.0 - smoothstep(0.85, 1.1, gone)) * smoothstep(-1.0, 3.0, bare);
  o = vec4(clamp(min(front, edge), -90.0, 90.0), clamp(gone, -1.0, 8.0), min(bare, 90.0), flames);
}`;

const DATA_FRAG = /* glsl */ `
in vec2 vUv; out vec4 o;
uniform sampler2D uData; uniform vec4 uGrid;
void main() {
  vec2 g = vUv * uGrid.xy - 0.5, c = floor(g), f = g - c, f2 = f * f, f3 = f2 * f;
  vec2 W[4] = vec2[4]((1.0 - 3.0 * f + 3.0 * f2 - f3) / 6.0, (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0, (1.0 + 3.0 * f + 3.0 * f2 - 3.0 * f3) / 6.0, f3 / 6.0);
  o = vec4(0.0);
  for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) {
    vec4 d = texelFetch(uData, clamp(ivec2(c) + ivec2(i - 1, j - 1), ivec2(0), ivec2(uGrid.xy) - 1), 0);
    o += vec4(d.rgb * d.a, d.a) * W[i].x * W[j].y;
  }
}`;

/** Draws one shader over a whole picture, again and again. */
class Painter {
  readonly mat: THREE.RawShaderMaterial;
  private scene = new THREE.Scene();
  private cam = new THREE.Camera();
  private geo = new THREE.BufferGeometry();
  constructor(frag: string, uniforms: Record<string, THREE.IUniform>) {
    this.geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.mat = new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: `${HEAD}in vec3 position; out vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`, fragmentShader: HEAD + frag, uniforms, depthTest: false, depthWrite: false });
    const m = new THREE.Mesh(this.geo, this.mat);
    m.frustumCulled = false; this.scene.add(m);
  }
  run(r: THREE.WebGLRenderer, to: THREE.WebGLRenderTarget, layer: number) {
    const before = r.getRenderTarget(), auto = r.autoClear;
    r.autoClear = false; r.setRenderTarget(to, layer); r.render(this.scene, this.cam); r.setRenderTarget(before); r.autoClear = auto;
  }
  dispose() { this.geo.dispose(); this.mat.dispose(); }
}

export class Burn {
  readonly study: Study;
  readonly target: THREE.WebGLArrayRenderTarget;
  /** minute of the simulation that is shown */
  now = 0;
  /** counts changes of the arrival times */
  version = 0;
  time: Float32Array;
  known: Uint8Array;
  stay: Float32Array;
  private cells: THREE.DataTexture;
  private data: THREE.DataTexture;
  private fire: Painter;
  private paint: Painter;
  /** light the flames throw on their surroundings */
  readonly light = new THREE.Vector3(2.6, 0.86, 0.2);
  private drawn = NaN; private dirty = true; private dataDirty = true;
  private strips: Strip[] = [];

  constructor(frame: Frame, study: Study, size = 1024) {
    this.study = study;
    const { rows, cols, cell } = study, n = rows * cols, tex = () => { const t = new THREE.DataTexture(new Float32Array(n * 4), cols, rows, THREE.RGBAFormat, THREE.FloatType); t.needsUpdate = true; return t; };
    this.time = new Float32Array(n).fill(1e6); this.known = new Uint8Array(n); this.stay = new Float32Array(n).fill(60);
    this.cells = tex(); this.data = tex();
    this.target = new THREE.WebGLArrayRenderTarget(size, size, 2, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true, depthBuffer: false });
    this.target.texture.anisotropy = 4;
    const grid = { value: new THREE.Vector4(cols, rows, cell, 0) };
    this.fire = new Painter(FIRE_FRAG, { uCells: { value: this.cells }, uNoise: frame.u.uCloudMap, uGrid: grid, uStrip: { value: Array.from({ length: MOST }, () => new THREE.Vector4()) }, uWide: { value: new Array<number>(MOST).fill(0) }, uStrips: { value: 0 } });
    this.paint = new Painter(DATA_FRAG, { uData: { value: this.data }, uGrid: grid });
    frame.u.uBurn = { value: this.target.texture };
    frame.u.uFireLight = { value: this.light };
    frame.u.uBurnBox = { value: new THREE.Vector4(study.x, study.z, 1 / (cols * cell), 1 / (rows * cell)) };
    this.pack();
  }

  private pack() {
    const d = this.cells.image.data as Float32Array;
    for (let k = 0; k < this.time.length; k++) { d[k * 4] = this.time[k]; d[k * 4 + 1] = this.known[k]; d[k * 4 + 2] = this.stay[k]; }
    this.cells.needsUpdate = true; this.dirty = true; this.version++;
  }
  /** arrival: minute the fire reaches each cell, Infinity where it never does; stay: minutes each cell burns. null: no fire. */
  setFire(arrival: ArrayLike<number> | null, stay: ArrayLike<number>) {
    const { rows, cols } = this.study;
    if (!arrival) { if (!this.known.some((v) => v)) return; this.known.fill(0); this.time.fill(1e6); } else {
      const g = fillGaps(arrival, rows, cols);
      let same = true;
      for (let k = 0; k < g.time.length && same; k++) same = g.time[k] === this.time[k] && g.known[k] === this.known[k];
      if (same) return;
      this.time = g.time; this.known = g.known;
    }
    for (let k = 0; k < this.stay.length; k++) this.stay[k] = stay[k];
    this.pack();
  }
  /** Red, green, blue (light values) and strength for every cell, or null for none. */
  setData(rgba: Float32Array | null) {
    const d = this.data.image.data as Float32Array;
    if (rgba) d.set(rgba); else d.fill(0);
    this.data.needsUpdate = true; this.dataDirty = true;
  }
  /** Fire lines and clearings, in region metres. */
  setStrips(list: Strip[]) {
    const same = list.length === this.strips.length && list.every((s, i) => { const o = this.strips[i]; return s.ax === o.ax && s.az === o.az && s.bx === o.bx && s.bz === o.bz && s.wide === o.wide; });
    if (same) return;
    this.strips = list.slice(0, MOST);
    const u = this.fire.mat.uniforms, S = this.study;
    this.strips.forEach((s, i) => { (u.uStrip.value as THREE.Vector4[])[i].set(s.ax - S.x, s.az - S.z, s.bx - S.x, s.bz - S.z); (u.uWide.value as number[])[i] = s.wide; });
    u.uStrips.value = this.strips.length; this.dirty = true;
  }

  /** Minutes since the fire arrived at a place (below 0: not yet), or null where it never comes. */
  age(x: number, z: number): number | null {
    const { rows, cols, cell } = this.study, c = (x - this.study.x) / cell - 0.5, r = (z - this.study.z) / cell - 0.5;
    if (c < -0.5 || r < -0.5 || c > cols - 0.5 || r > rows - 0.5) return null;
    const near = Math.min(rows - 1, Math.max(0, Math.round(r))) * cols + Math.min(cols - 1, Math.max(0, Math.round(c)));
    if (!this.known[near]) return null;
    const c0 = Math.min(cols - 1, Math.max(0, Math.floor(c))), r0 = Math.min(rows - 1, Math.max(0, Math.floor(r))), c1 = Math.min(cols - 1, c0 + 1), r1 = Math.min(rows - 1, r0 + 1), u = Math.min(1, Math.max(0, c - c0)), v = Math.min(1, Math.max(0, r - r0)), T = this.time;
    return this.now - ((T[r0 * cols + c0] * (1 - u) + T[r0 * cols + c1] * u) * (1 - v) + (T[r1 * cols + c0] * (1 - u) + T[r1 * cols + c1] * u) * v);
  }
  /** Cells in which something may burn at the moment, with how fiercely (0 for cells the flames only touch). */
  burning(): { cell: number; heat: number }[] {
    const { rows, cols } = this.study, out: { cell: number; heat: number }[] = [], T = this.time, now = this.now;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const k = r * cols + c, a = now - T[k], own = this.known[k] === 1;
      if (own && a >= 0) { if (a < this.stay[k] * 1.15) out.push({ cell: k, heat: a < 25 ? 1 : 0.4 * (1 - a / (this.stay[k] * 1.15)) + 0.08 }); else if (!this.near(r, c)) continue; else out.push({ cell: k, heat: 0 }); } else if (this.near(r, c)) out.push({ cell: k, heat: 0 });
    }
    return out;
  }
  /** Does a neighbour burn? */
  private near(r: number, c: number) {
    const { rows, cols } = this.study;
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
      const y = r + dr, x = c + dc, k = y * cols + x;
      if (y < 0 || x < 0 || y >= rows || x >= cols || !this.known[k]) continue;
      const a = this.now - this.time[k];
      if (a >= 0 && a < this.stay[k] * 1.15) return true;
    }
    return false;
  }

  /** Redraws the picture if something has changed. */
  update(r: THREE.WebGLRenderer) {
    if (this.dataDirty) { this.dataDirty = false; this.paint.run(r, this.target, 1); }
    if (!this.dirty && Math.abs(this.now - this.drawn) < 0.02) return;
    this.dirty = false; this.drawn = this.now;
    (this.fire.mat.uniforms.uGrid.value as THREE.Vector4).w = this.now;
    this.fire.run(r, this.target, 0);
  }
  dispose() { this.target.dispose(); this.cells.dispose(); this.data.dispose(); this.fire.dispose(); this.paint.dispose(); }
}
