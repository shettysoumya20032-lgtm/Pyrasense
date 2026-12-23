// TopoStage: the story's 3D topographic stage.
// The real elevation grid is drawn as a lit relief with contour lines and a 1 km grid, fading into the
// page at its edges. The same StageRenderer that drew the flat story maps paints every layer (land cover,
// risk, tracks, cameras, crews, fire) into a texture that is draped over the relief, so each chapter step
// keeps its meaning and only the presentation changes. Heights are exaggerated (see EXAGGERATION).
import * as THREE from 'three';
import { GRID } from '../config';
import { onLanguage, tr } from '../i18n';
import { Dem } from '../viz/dem';
import { onStudyPhoto, studyHeights, studyPhoto } from '../viz/photo';
import { inStrips, shadersReady } from './gpu';
import { later, type Steps } from './lazy';
import { EMPTY, PLAY_MS, readyPainter, StageRenderer, type PaintLabel, type Scene } from './stage';
import type { StoryData } from './data';

/** What an effect drawn inside the relief gets to work with. */
export interface FxContext {
  /** World height (scene units, 1 = one cell) at a fractional cell position. */
  heightAt: (row: number, col: number) => number;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  reduced: boolean;
}
export interface StageFx {
  object: THREE.Object3D;
  update(time: number, dt: number): void;
  dispose(): void;
}

/** Vertical exaggeration of the relief on the story pages. */
export const EXAGGERATION = 2.2;

export type TopoLook = 'chapter' | 'hero' | 'finale';

/** Camera framing on top of the scene's own centre and zoom. Angles in degrees. */
export interface TopoView { pitch: number; yaw: number; drift: number; zoom: number; lift: number }

const LOOKS: Record<TopoLook, {
  view: TopoView; light: [number, number, number]; lightCol: string; ambCol: string; amb: number; dif: number;
  contour: number; contourCol: string; grid: number; fog: [number, number]; fogCol: string; edge: number; sky: number;
  /** base colour: desaturation 0..1 and brightness gain */ desat: number; gain: number;
  /** light caught by slopes facing away from the camera (silhouettes) */ rim: number; rimCol: string;
  /** contour strength when the terrain layer is off, as a share of `contour` */ contourFloor: number;
  /** backdrops fill a tall screen instead of fitting inside it */ fill?: boolean;
  /** strength of the visual surface roughness in the lighting */ bump: number;
  /** aerial haze colour and strength */ hazeCol: string; haze: number;
}> = {
  // Cartographic: light from the north-west, as on a printed relief map.
  chapter: {
    view: { pitch: 50, yaw: -18, drift: 4, zoom: 1, lift: 0 }, light: [-0.55, 0.72, -0.42], lightCol: '#fff6e8', ambCol: '#8d9aa6',
    amb: 0.34, dif: 1.0, contour: 0.46, contourCol: '#ece9e1', grid: 0.06, fog: [170, 330], fogCol: '#121518', edge: 0.004, sky: 0.12,
    desat: 0, gain: 1, rim: 0.1, rimCol: '#cfd8dc', contourFloor: 0.3, bump: 0.18, hazeCol: '#6f8290', haze: 0.12,
  },
  // Dusk: low sun in the west, cool shadows, contours glowing faintly.
  // Night over a burning valley: low warm key light, ember rim on the ridges, smoke-brown haze.
  hero: {
    view: { pitch: 23, yaw: -24, drift: 7, zoom: 1.32, lift: 0 }, light: [-0.86, 0.36, -0.18], lightCol: '#ffbf8a', ambCol: '#57483f',
    amb: 0.4, dif: 1.25, contour: 0.2, contourCol: '#ffc49a', grid: 0.03, fog: [55, 170], fogCol: '#0a0a0a', edge: 0.16, sky: 0.12,
    desat: 0.16, gain: 1.28, rim: 0.62, rimCol: '#ff8a4d', contourFloor: 1, fill: true, bump: 0.14, hazeCol: '#3d2a20', haze: 0.42,
  },
  // Dawn: soft light from the east.
  finale: {
    view: { pitch: 34, yaw: 32, drift: 6, zoom: 1.18, lift: 0 }, light: [0.8, 0.42, -0.3], lightCol: '#ffd9a8', ambCol: '#6d7a6c',
    amb: 0.45, dif: 1.05, contour: 0.22, contourCol: '#f1e7d2', grid: 0.04, fog: [50, 170], fogCol: '#120f0c', edge: 0.16, sky: 0.14,
    desat: 0.05, gain: 1.3, rim: 0.35, rimCol: '#ffd2a0', contourFloor: 1, fill: true, bump: 0.2, hazeCol: '#7a7466', haze: 0.35,
  },
};

const VERT = /* glsl */ `
attribute float elev;
attribute float cav;
varying float vCav;
varying vec2 vUv;
varying vec3 vN;
varying float vElev;
varying vec3 vView;
varying vec3 vNV;
uniform float rise; // 0: flat photo, 1: the hills stand up
void main() {
  vec3 nn = normalize(vec3(normal.x * rise, normal.y, normal.z * rise));
  vNV = normalize(normalMatrix * nn);
  vUv = uv;
  vElev = elev;
  vCav = cav;
  vN = nn;
  vec4 mv = modelViewMatrix * vec4(position.x, position.y * rise, position.z, 1.0);
  vView = mv.xyz;
  gl_Position = projectionMatrix * mv;
}`;

const FRAG = /* glsl */ `
uniform sampler2D map;
uniform sampler2D overlay;
uniform vec3 lightDir;
uniform vec3 lightCol;
uniform vec3 ambCol;
uniform float amb;
uniform float dif;
uniform float sky;
uniform float contourStep;
uniform float contourAmt;
uniform vec3 contourCol;
uniform float gridAmt;
uniform vec2 gridCells;
uniform float gridEvery;
uniform vec3 fogCol;
uniform vec2 fogRange;
uniform float edge;
uniform float square; // 1: a block with straight sides
uniform float cavK;
uniform float desat;
uniform float gain;
uniform float rimAmt;
uniform vec3 rimCol;
uniform float bumpAmt;
uniform vec3 hazeCol;
uniform float hazeAmt;
uniform float glow;    // light the marks throw on the ground around them
uniform float shade;   // drifting cloud shadows
uniform float time;
uniform vec3 pick;     // the square being read: column, row, strength
uniform sampler2D lTerrain, lVeg, lMoist, lRisk, lGrain, lCells; // what lies over the ground (stage.ts paints each of them once)
uniform vec4 onA; // how strongly each shows: neutral base, ground, heights, plants
uniform vec4 onB; // moisture, risk, doubt, grain
uniform vec4 tint; // the neutral base: the ground with some of this colour in it
uniform sampler2D fine; // the sharp photo: what is finer than the painted layers (trees, roofs) is laid over them
uniform float fineAmt;
varying vec3 vNV;
varying float vCav;
varying vec2 vUv;
varying vec3 vN;
varying float vElev;
varying vec3 vView;
float hash2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash2(i), hash2(i + vec2(1.0, 0.0)), u.x), mix(hash2(i + vec2(0.0, 1.0)), hash2(i + vec2(1.0, 1.0)), u.x), u.y);
}
// small, purely visual surface roughness (spurs and gullies), in cell units
float rough(vec2 p) {
  float r = 1.0 - abs(vnoise(p * 2.2) * 2.0 - 1.0);
  return r * r * 0.7 + vnoise(p * 5.0) * 0.12;
}
vec3 layers(vec2 cp) {
  vec3 g = texture2D(map, vUv).rgb, c = vec3(0.361, 0.384, 0.337);
  c = mix(c, mix(g, tint.rgb, tint.a), onA.x);
  c = mix(c, g, onA.y);
  if (onA.z > 0.003) c = mix(c, texture2D(lTerrain, vUv).rgb, onA.z);
  if (onA.w > 0.003) c = mix(c, texture2D(lVeg, vUv).rgb, onA.w);
  if (onB.x > 0.003) c = mix(c, texture2D(lMoist, vUv).rgb, onB.x);
  if (onB.y > 0.003) { vec4 r = texture2D(lRisk, vUv); c = mix(c, r.rgb, r.a * onB.y); }
  // canopy, grass and rock, laid over the colours ("overlay")
  if (onB.w > 0.003) { float s = texture2D(lGrain, vUv).r; c = mix(c, mix(2.0 * c * s, 1.0 - 2.0 * (1.0 - c) * (1.0 - s), step(0.5, c)), onB.w); }
  // slanted lines where the model is less sure, twice as strong where it is least sure
  if (onB.z > 0.003) {
    float doubt = texture2D(lCells, (floor(cp) + 0.5) / gridCells).r, h = (cp.x + cp.y) * 11.0, m = mod(h, 7.0);
    float a = clamp((0.5 - min(m, 7.0 - m) * 0.7071) / max(fwidth(h) * 0.7071, 1e-4) + 0.5, 0.0, 1.0) * 0.42 * onB.z;
    c = mix(c, vec3(0.925, 0.914, 0.882), a * step(0.25, doubt));
    c = mix(c, vec3(0.925, 0.914, 0.882), a * 0.5 * step(0.75, doubt));
  }
  return c;
}
void main() {
  vec3 n = normalize(vN);
  vec2 cp = vUv * gridCells;
  if (bumpAmt > 0.0) {
  float be = 0.04;
  float h0 = rough(cp);
  vec2 gr = vec2(rough(cp + vec2(be, 0.0)) - h0, rough(cp + vec2(0.0, be)) - h0) / be;
  n = normalize(n + vec3(-gr.x, 0.0, -gr.y) * bumpAmt);
  }
  vec3 base = layers(cp);
  if (fineAmt > 0.0) base *= mix(vec3(1.0), clamp((texture2D(fine, vUv).rgb + 0.03) / (textureLod(fine, vUv, 2.1).rgb + 0.03), 0.35, 2.2), fineAmt);
  base = mix(base, vec3(dot(base, vec3(0.299, 0.587, 0.114))), desat) * gain;
  float ndl = max(dot(n, normalize(lightDir)), 0.0);
  vec3 col = base * (ambCol * amb + lightCol * dif * ndl) + base * sky * n.y;
  // valleys a little darker, ridges a little lighter (curvature shading)
  col *= clamp(1.0 - cavK * vCav, 0.72, 1.22);
  // rim: ridges seen edge-on catch the low light
  float rim = pow(1.0 - abs(dot(normalize(vNV), normalize(-vView))), 3.0);
  col += rimCol * rim * rimAmt * (0.35 + 0.65 * ndl);
  if (shade > 0.0) {
    vec2 cs = cp * 0.06 + time * vec2(-0.022, 0.024);
    float cl = vnoise(cs) * 0.62 + vnoise(cs * 2.3 + 9.0) * 0.38, sh = shade * smoothstep(0.50, 0.70, cl);
    col *= mix(vec3(1.0), vec3(0.62, 0.72, 0.84), sh);
  }

  // contour lines every contourStep metres, a heavier index line every fifth
  float f = vElev / contourStep;
  float fw = max(fwidth(f), 1e-4);
  float d = abs(fract(f + 0.5) - 0.5);
  float k = floor(f + 0.5);
  float major = step(mod(k, 5.0), 0.5);
  float w = mix(0.55, 1.05, major);
  float line = 1.0 - smoothstep(fw * (w - 0.5), fw * (w + 0.5), d);
  col = mix(col, contourCol, line * contourAmt * mix(0.5, 1.0, major));

  // 1 km grid
  vec2 g = vUv * gridCells / gridEvery;
  vec2 gw = max(fwidth(g), vec2(1e-4));
  vec2 gd = abs(fract(g + 0.5) - 0.5) / gw;
  float gl = 1.0 - min(min(gd.x, gd.y), 1.0);
  col = mix(col, contourCol, gl * gridAmt);

  // markers, tracks and fire are not lit: they read the same on every slope
  vec4 o = texture2D(overlay, vUv); // premultiplied
  if (glow > 0.0) col += (texture2D(overlay, vUv, 3.0).rgb * 0.55 + texture2D(overlay, vUv, 5.0).rgb * 0.75) * glow * (1.0 - o.a);
  col = col * (1.0 - o.a) + o.rgb;
  if (pick.z > 0.0) {
    vec2 a = abs(cp - pick.xy), aw = max(fwidth(cp), vec2(1e-4));
    vec2 hair = (1.0 - smoothstep(vec2(0.35), vec2(1.35), a / aw)) * exp(-a.yx * 0.11);
    float box = max(a.x, a.y), px = max(aw.x, aw.y), ring = 1.0 - smoothstep(px * 0.6, px * 1.8, abs(box - 0.5));
    col += max(hair.x, hair.y) * 0.5 * pick.z;
    col = mix(col, vec3(1.0, 0.98, 0.93), max(ring, (1.0 - step(0.5, box)) * 0.22) * pick.z);
  }

  // distance haze, then fade the square's edges into the page
  // aerial perspective: far ridges turn blue-grey before they fade out
  float dist = length(vView);
  col = mix(col, hazeCol, smoothstep(fogRange.x * 0.35, fogRange.y, dist) * hazeAmt);
  float fog = smoothstep(fogRange.x, fogRange.y, dist);
  col = mix(col, fogCol, fog);
  vec2 e = abs(vUv - 0.5) * 2.0;
  float m = mix(pow(pow(e.x, 6.0) + pow(e.y, 6.0), 1.0 / 6.0), max(e.x, e.y), square);
  float a = 1.0 - smoothstep(1.0 - edge, 1.0, m);
  gl_FragColor = vec4(col, a);
}`;

const SEG = 4; // mesh vertices per cell side

const WALL_VERT = /* glsl */ `
attribute float ground; // height of the ground above this place
attribute float lit;
uniform float rise;
varying float vDepth, vLit;
varying vec2 vRun;
void main() {
  float top = ground * rise;
  vec3 p = vec3(position.x, position.y > 0.5 ? top : FLOOR, position.z);
  vDepth = top - p.y; vLit = lit; vRun = vec2(position.x + position.z, p.y);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`;
const WALL_FRAG = /* glsl */ `
varying float vDepth, vLit;
varying vec2 vRun;
float h1(float x) { return fract(sin(x * 91.7) * 43758.5); }
float n1(float x) { float i = floor(x), f = fract(x); return mix(h1(i), h1(i + 1.0), f * f * (3.0 - 2.0 * f)); }
void main() {
  float wob = n1(vRun.x * 0.35) * 0.5 + n1(vRun.x * 1.7) * 0.14;
  float d = vDepth + (wob - 0.3) * 0.5;
  vec3 c = mix(vec3(0.40, 0.29, 0.20), vec3(0.27, 0.21, 0.17), smoothstep(0.3, 1.1, d));
  c = mix(c, vec3(0.17, 0.165, 0.17), smoothstep(1.0, 2.6, d));
  c *= 0.90 + 0.16 * n1(d * 7.0 + wob * 3.0) + 0.05 * n1(vRun.x * 9.0 + vRun.y * 5.0);
  c = mix(vec3(0.24, 0.31, 0.15), c, smoothstep(0.05, 0.16, vDepth)); // turf
  c *= vLit * mix(1.0, 0.45, smoothstep(0.5, 4.5, vDepth));
  gl_FragColor = vec4(c, 1.0);
}`;
/** The table the block stands on: a contact shadow, a little light, a faint 1 km grid, and then nothing. */
const FLOOR_FRAG = /* glsl */ `
varying vec2 vXZ;
void main() {
  float d = length(max(abs(vXZ) - HALF, 0.0));
  vec3 c = vec3(0.050, 0.060, 0.066) + vec3(0.055, 0.085, 0.082) * exp(-d * 0.05);
  c *= 1.0 - 0.8 * exp(-d * 0.28);
  vec2 g = vXZ / 10.0 + 0.2, e = abs(fract(g - 0.5) - 0.5) / fwidth(g);
  c += vec3(0.55, 0.75, 0.72) * (1.0 - min(min(e.x, e.y), 1.0)) * 0.07 * exp(-d * 0.035);
  c += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 200.0; // no bands
  gl_FragColor = vec4(c, 1.0 - smoothstep(HALF * 1.1, HALF * 2.9, length(vXZ)));
}`;
const RISE_MS = 1700;
/** Milliseconds between two paintings of the layers: a painting goes to the graphics card, which costs far more than a camera move. */
const PAINT_MS = 33;
const HILLS = new Map<string, { index: Uint32Array; parts: [string, Float32Array, number][] }>();

export class TopoStage {
  private renderer: THREE.WebGLRenderer;
  private scene3 = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private mesh!: THREE.Mesh;
  private walls: THREE.Mesh | null = null;
  private floor: THREE.Mesh | null = null;
  private rise = { value: 1 };
  private riseAt = 0;
  private seen: IntersectionObserver | null = null;
  /** 25 m heights of the study area, when the photo is in use. */
  private fine: Int16Array | null = null;
  private low = 0;
  /** Turned by hand, degrees. */
  private spin = { yaw: 0, pitch: 0, held: null as null | { x: number; y: number } };
  private over: { x: number; y: number } | null = null;
  private picked = { r: -1, c: -1, on: 0, text: '', w: 0, el: document.createElement('div') };
  /** Two short lines about a square, for the label that follows the pointer. */
  read: ((row: number, col: number) => [string, string]) | null = null;
  private offPhoto: () => void = () => {};
  private mat!: THREE.ShaderMaterial;
  private tex!: THREE.CanvasTexture;
  /** The satellite photo at its full size, on computers. */
  private sharp: THREE.Texture | null = null;
  private otex!: THREE.CanvasTexture;
  private painter!: StageRenderer;
  private dem!: Dem;
  private ppc: number;
  private labelHost: HTMLDivElement;
  private labelPool: HTMLDivElement[] = [];
  /** label sizes by text, measured once (cleared when the web fonts finish loading) */
  private labelSize = new Map<string, [number, number]>();
  /** Size of the stage, and the info panels on it (left, top, right, bottom). Kept, because asking the page in every
   *  frame makes the browser lay it all out again. */
  private size = { w: 1, h: 1 };
  private panels: [number, number, number, number][] = [];
  private panelsAt = 0;
  private labels: PaintLabel[] = [];
  private raf = 0;
  private ready = false;
  private offLanguage = () => {};
  private visible = false;
  private io!: IntersectionObserver;
  private ro!: ResizeObserver;
  private reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  private look: (typeof LOOKS)[TopoLook];
  private view: TopoView;
  private pointer = { x: 0, y: 0, tx: 0, ty: 0 };
  private pose = { x: 0, z: 0, dist: 100, pitch: 50, yaw: 0 };
  private poseInit = false;
  private lastPaint = 0;
  /** Seconds of motion so far; it stands still while the stage rests. */
  private clock = 0;
  private touched = performance.now();
  private fx: StageFx[] = [];
  private lastT = 0;
  private onPointer = (e: PointerEvent) => {
    if (!this.visible && !this.spin.held) return;
    const r = this.host.getBoundingClientRect();
    this.pointer.tx = ((e.clientX - r.left) / r.width - 0.5) * 2;
    this.pointer.ty = ((e.clientY - r.top) / r.height - 0.5) * 2;
    const h = this.spin.held;
    if (h) {
      this.spin.yaw = Math.max(-80, Math.min(80, this.spin.yaw - (e.clientX - h.x) * 0.28));
      if (e.pointerType === 'mouse') this.spin.pitch = Math.max(-26, Math.min(30, this.spin.pitch + (e.clientY - h.y) * 0.18));
      this.spin.held = { x: e.clientX, y: e.clientY };
      this.over = null;
      this.wake();
      return;
    }
    const on = e.target === this.renderer.domElement;
    this.over = on && e.pointerType === 'mouse' ? { x: e.clientX - r.left, y: e.clientY - r.top } : null;
    if (on || this.picked.on > 0) this.wake();
  };
  private onDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    this.spin.held = { x: e.clientX, y: e.clientY };
    this.renderer.domElement.setPointerCapture(e.pointerId);
    this.renderer.domElement.style.cursor = 'grabbing';
    if (e.pointerType !== 'mouse') { const r = this.host.getBoundingClientRect(); this.over = { x: e.clientX - r.left, y: e.clientY - r.top }; this.wake(); }
  };
  private onUp = () => { this.spin.held = null; this.renderer.domElement.style.cursor = 'grab'; };
  /** Exaggeration used, for captions. */
  readonly exaggeration = EXAGGERATION;

  /** Opens the canvas. The heavy part is build(), in steps. */
  constructor(private host: HTMLElement, private data: StoryData, private kind: TopoLook = 'chapter') {
    this.look = LOOKS[kind];
    this.view = { ...this.look.view };
    this.ppc = Math.max(12, Math.min(24, Math.floor(1536 / Math.max(GRID.rows, GRID.cols))));

    // WebGL first: if it fails, the caller falls back to the flat map before anything else is built.
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.debug.checkShaderErrors = false; // (asking for errors makes the page wait; turn it on while changing a shader)
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.capabilities.getMaxAnisotropy(); // the answer is kept. Asked later, it has to wait until the graphics card has done everything else
    const cv = this.renderer.domElement;
    cv.style.display = 'block';
    cv.style.width = '100%';
    cv.style.height = '100%';
    host.appendChild(cv);
    if (kind === 'chapter') {
      cv.style.cursor = 'grab';
      cv.style.touchAction = 'pan-y';
      cv.addEventListener('pointerdown', this.onDown);
      cv.addEventListener('pointerup', this.onUp);
      cv.addEventListener('pointercancel', this.onUp);
    }

    this.labelHost = document.createElement('div');
    this.labelHost.className = 'topo-labels';
    host.appendChild(this.labelHost);
    this.picked.el.className = 'topo-read';
    host.appendChild(this.picked.el);
    document.fonts?.ready.then(() => this.labelSize.clear()).catch(() => {});
    this.offLanguage = onLanguage(() => { this.labelSize.clear(); this.wake(); });
    this.camera = new THREE.PerspectiveCamera(32, 1, 0.5, 2000);
  }

  /** Everything that takes time, a few milliseconds to a step (lazy.ts decides when). `first` is the scene it opens on. */
  *build(first: Partial<Scene>): Steps {
    const { host, data: d, kind: look } = this, NR = GRID.rows, NC = GRID.cols;
    yield* readyPainter(d, true);
    const paintCanvas = document.createElement('canvas');
    this.painter = new StageRenderer(paintCanvas, d, { texture: { ppc: this.ppc, unit: this.ppc / 11, over: Math.min(1, 1024 / (this.ppc * Math.max(NR, NC))) } });
    this.painter.set({ ...EMPTY, ...first });
    yield;
    const mkTex = (c: HTMLCanvasElement) => {
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.NoColorSpace;
      t.flipY = false;
      t.anisotropy = Math.min(16, this.renderer.capabilities.getMaxAnisotropy());
      t.minFilter = THREE.LinearMipmapLinearFilter;
      return t;
    };
    this.tex = mkTex(paintCanvas);
    this.otex = mkTex(this.painter.overlay!);
    this.otex.premultiplyAlpha = true; // clean edges when the overlay is filtered

    this.dem = new Dem(d.terrain);
    this.useHeights();
    yield;
    const geo = yield* this.hills();
    yield;
    // how sure the model is of each cell: 0 sure, a half less so, 1 least
    const sure = new Uint8Array(NR * NC);
    for (const r of d.risks) sure[r.row * NC + r.col] = r.confidence === 'high' ? 0 : r.confidence === 'low' ? 255 : 128;
    const cells = new THREE.DataTexture(sure, NC, NR, THREE.RedFormat);
    cells.unpackAlignment = 1;
    cells.needsUpdate = true;
    const L = this.look;
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      uniforms: {
        map: { value: this.tex },
        lTerrain: { value: null }, lVeg: { value: null }, lMoist: { value: null }, lRisk: { value: null }, lGrain: { value: null }, lCells: { value: cells },
        onA: { value: new THREE.Vector4(0, 1, 0, 0) }, onB: { value: new THREE.Vector4() }, tint: { value: new THREE.Vector4() },
        fine: { value: null }, fineAmt: { value: 0 },
        overlay: { value: this.otex },
        lightDir: { value: new THREE.Vector3(...L.light).normalize() },
        lightCol: { value: new THREE.Color(L.lightCol) },
        ambCol: { value: new THREE.Color(L.ambCol) },
        amb: { value: L.amb },
        dif: { value: L.dif },
        sky: { value: L.sky },
        contourStep: { value: 40 },
        contourAmt: { value: L.contour },
        contourCol: { value: new THREE.Color(L.contourCol) },
        gridAmt: { value: L.grid },
        gridCells: { value: new THREE.Vector2(NC, NR) },
        gridEvery: { value: 1000 / GRID.cellMeters },
        fogCol: { value: new THREE.Color(L.fogCol) },
        fogRange: { value: new THREE.Vector2(...L.fog) },
        edge: { value: L.edge },
        square: { value: look === 'chapter' ? 1 : 0 },
        cavK: { value: 2.2 },
        desat: { value: L.desat },
        gain: { value: L.gain },
        rimAmt: { value: L.rim },
        rimCol: { value: new THREE.Color(L.rimCol) },
        bumpAmt: { value: L.bump },
        hazeCol: { value: new THREE.Color(L.hazeCol) },
        hazeAmt: { value: L.haze },
        rise: this.rise, glow: { value: look === 'chapter' ? 0.9 : 0 }, shade: { value: 0 }, time: { value: 0 }, pick: { value: new THREE.Vector3() },
      },
    });
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.frustumCulled = false; // it fills the picture: no need to measure 66,000 points to find out
    this.scene3.add(this.mesh);
    if (look === 'chapter') {
      this.walls = this.buildWalls();
      this.floor = this.buildFloor();
      this.scene3.add(this.floor, this.walls);
      // the first time it is really in view, the hills stand up out of the photo
      if (!this.reduced) {
        this.rise.value = 0.02;
        this.seen = new IntersectionObserver(([e]) => {
          if (!e.isIntersecting) return;
          this.seen?.disconnect();
          this.riseAt = performance.now();
          this.wake();
        }, { threshold: 0.35 });
        this.seen.observe(host);
      }
    }
    yield;
    if (studyPhoto()) yield* this.photoLook();
    else this.offPhoto = onStudyPhoto(() => { this.offPhoto = later(() => this.photoLate()); });
    yield;

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.io = new IntersectionObserver(([e]) => {
      this.visible = e.isIntersecting;
      if (this.visible) this.wake();
    }, { rootMargin: '120px' });
    this.io.observe(host);
    window.addEventListener('pointermove', this.onPointer, { passive: true });
    this.resize();
    // The graphics driver gets the shaders ready in the background; meanwhile the pictures go to it one by one.
    const shaders = shadersReady(this.renderer, this.scene3, this.camera);
    shaders.next();
    yield;
    this.painter.paint(performance.now());
    this.labels = this.painter.labelsOut;
    yield;
    for (const t of [this.tex, this.otex]) { t.needsUpdate = true; this.renderer.initTexture(t); yield; }
    yield* this.takeParts();
    this.mixLayers();
    yield* shaders;
    // one picture nobody sees yet, so that the first visible one costs no more than the rest
    this.renderer.render(this.scene3, this.camera);
    yield;
    this.ready = true;
    this.wake();
  }

  /** The pictures of the layers go to the graphics card once (again if the photo comes late). */
  private *takeParts(): Steps {
    const p = this.painter.parts(), u = this.mat.uniforms;
    for (const [name, cv] of [['lTerrain', p.terrain], ['lVeg', p.veg], ['lMoist', p.moist], ['lGrain', p.grain]] as const) {
      const old = u[name].value as THREE.Texture | null;
      if (!cv || old?.image === cv) continue;
      old?.dispose();
      const t = u[name].value = this.layer(cv, name === 'lGrain');
      this.renderer.initTexture(t);
      yield;
    }
    const c = new THREE.Color().setStyle(p.tint, THREE.LinearSRGBColorSpace);
    (u.tint.value as THREE.Vector4).set(c.r, c.g, c.b, p.tintAmt);
  }
  private layer(cv: HTMLCanvasElement, detailed = false) {
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.NoColorSpace;
    t.flipY = false;
    t.generateMipmaps = detailed;
    t.minFilter = detailed ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
    if (detailed) t.anisotropy = 8;
    return t;
  }
  /** How strongly each layer shows. */
  private mixLayers() {
    const s = this.painter.scene, u = this.mat.uniforms;
    (u.onA.value as THREE.Vector4).set(s.shade, s.sat, s.terrain, s.veg);
    (u.onB.value as THREE.Vector4).set(s.moist, s.risk, s.conf, this.painter.grainAmt);
    if (s.risk <= 0.003) return;
    const cv = this.painter.riskPart();
    if (cv) { u.lRisk.value ??= this.layer(cv); (u.lRisk.value as THREE.Texture).needsUpdate = true; }
  }

  /** The photo shows every fold of the ground, lit from the south-east: the same light here, softer, and no invented
   *  roughness on top of it. */
  private *photoLook(): Steps {
    const u = this.mat.uniforms;
    if (studyHeights() && !this.fine) {
      this.useHeights();
      const geo = yield* this.hills();
      this.mesh.geometry.dispose();
      this.mesh.geometry = geo;
      if (this.walls) { this.walls.geometry.dispose(); this.walls.geometry = this.wallGeometry(); }
    }
    u.bumpAmt.value = 0;
    (u.lightDir.value as THREE.Vector3).set(0.60, 0.68, 0.42).normalize();
    (u.lightCol.value as THREE.Color).set('#fff3dc'); (u.ambCol.value as THREE.Color).set('#dfe8ee');
    u.amb.value = 0.58; u.dif.value = 0.66; u.sky.value = 0.14; u.cavK.value = 1.2;
    u.shade.value = this.kind === 'chapter' && !this.reduced ? 0.5 : 0;
    this.wake();
  }

  /** The photo came after the map was built. */
  private *photoLate(): Steps {
    if (!studyPhoto()) return;
    yield* this.photoLook();
    yield* this.takeParts();
    yield* this.sharpen();
  }

  /**
   * The photo at its full size, for what is finer than the painted layers. The map can already be seen without it, so it
   * comes last, and fades in.
   */
  *sharpen(): Steps {
    const p = studyPhoto();
    if (!p || p.width <= 2000 || this.sharp) return;
    const t = this.sharp = new THREE.Texture(p);
    t.colorSpace = this.tex.colorSpace;
    t.flipY = false;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.anisotropy = 8;
    yield* inStrips(this.renderer, t, p);
    yield;
    this.mat.uniforms.fine.value = t;
    this.sharpAt = performance.now();
    this.wake();
  }
  private sharpAt = 0;

  private useHeights() {
    const h = this.fine = studyPhoto() ? studyHeights() : null;
    this.low = this.dem.min;
    if (h) { let m = Infinity; for (const v of h) if (v < m) m = v; this.low = m / 10; }
  }
  /** Metres above sea level at a fractional cell position. */
  private elevation(row: number, col: number) {
    if (!this.fine) return this.dem.at(row, col);
    const y = Math.max(0, Math.min(255.999, (row + 0.5) * 4)), x = Math.max(0, Math.min(255.999, (col + 0.5) * 4)), r = y | 0, c = x | 0, fy = y - r, fx = x - c, h = this.fine, i = r * 257 + c;
    return ((h[i] * (1 - fx) + h[i + 1] * fx) * (1 - fy) + (h[i + 257] * (1 - fx) + h[i + 258] * fx) * fy) / 10;
  }
  /** World height (scene units, 1 = one cell) at a fractional cell position. */
  private heightAt(row: number, col: number) {
    return ((this.elevation(row, col) - this.low) / GRID.cellMeters) * EXAGGERATION * this.rise.value;
  }

  /** The hills as triangles. Every map of the page shows the same hills, so they are worked out once. */
  private *hills(): Generator<void, THREE.BufferGeometry> {
    const kept = HILLS.get(this.fine ? 'fine' : 'coarse');
    if (kept) {
      const g = new THREE.BufferGeometry();
      for (const [name, array, size] of kept.parts) g.setAttribute(name, new THREE.BufferAttribute(array, size));
      g.setIndex(new THREE.BufferAttribute(kept.index, 1));
      return g;
    }
    const NR = GRID.rows, NC = GRID.cols;
    const vx = NC * SEG + 1, vz = NR * SEG + 1;
    const pos = new Float32Array(vx * vz * 3);
    const uv = new Float32Array(vx * vz * 2);
    const elev = new Float32Array(vx * vz);
    for (let j = 0; j < vz; j++) {
      if (j && j % 64 === 0) yield;
      for (let i = 0; i < vx; i++) {
        const k = j * vx + i;
        const x = i / SEG, z = j / SEG; // cell-edge coordinates
        const row = z - 0.5, col = x - 0.5;
        const e = this.elevation(row, col);
        pos[k * 3] = x - NC / 2;
        pos[k * 3 + 1] = ((e - this.low) / GRID.cellMeters) * EXAGGERATION;
        pos[k * 3 + 2] = z - NR / 2;
        uv[k * 2] = x / NC;
        uv[k * 2 + 1] = z / NR;
        elev[k] = e;
      }
    }
    yield;
    const idx = new Uint32Array((vx - 1) * (vz - 1) * 6);
    let p = 0;
    for (let j = 0; j < vz - 1; j++) {
      for (let i = 0; i < vx - 1; i++) {
        const a = j * vx + i, b = a + 1, c = a + vx, d2 = c + 1;
        idx[p++] = a; idx[p++] = c; idx[p++] = b;
        idx[p++] = b; idx[p++] = c; idx[p++] = d2;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setAttribute('elev', new THREE.BufferAttribute(elev, 1));
    yield;
    // curvature: mean height one cell around minus the height here (positive in hollows)
    const cav = new Float32Array(vx * vz);
    const hy = (i: number, j: number) => pos[(Math.min(vz - 1, Math.max(0, j)) * vx + Math.min(vx - 1, Math.max(0, i))) * 3 + 1];
    for (let j = 0; j < vz; j++) {
      if (j && j % 64 === 0) yield;
      for (let i = 0; i < vx; i++) {
        const ring = (hy(i - SEG, j) + hy(i + SEG, j) + hy(i, j - SEG) + hy(i, j + SEG)) * 0.25;
        cav[j * vx + i] = ring - hy(i, j);
      }
    }
    geo.setAttribute('cav', new THREE.BufferAttribute(cav, 1));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    // Which way each point faces: the sum over the triangles around it. (geo.computeVertexNormals() gives the same, but
    // needs 20 ms in one go; on a square grid the cross products come down to differences of height.)
    const nor = new Float32Array(vx * vz * 3), s = 1 / SEG;
    for (let j = 0; j < vz - 1; j++) {
      if (j % 64 === 0) yield;
      for (let i = 0; i < vx - 1; i++) {
        const a = (j * vx + i) * 3, b = a + 3, c = a + vx * 3, d = c + 3;
        const ha = pos[a + 1], hb = pos[b + 1], hc = pos[c + 1], hd = pos[d + 1];
        const x1 = s * (ha - hb), z1 = s * (ha - hc), x2 = s * (hc - hd), z2 = s * (hb - hd), up = s * s;
        nor[a] += x1; nor[a + 1] += up; nor[a + 2] += z1;
        nor[b] += x1 + x2; nor[b + 1] += up * 2; nor[b + 2] += z1 + z2;
        nor[c] += x1 + x2; nor[c + 1] += up * 2; nor[c + 2] += z1 + z2;
        nor[d] += x2; nor[d + 1] += up; nor[d + 2] += z2;
      }
    }
    for (let k = 0; k < nor.length; k += 3) {
      const l = Math.sqrt(nor[k] * nor[k] + nor[k + 1] * nor[k + 1] + nor[k + 2] * nor[k + 2]) || 1;
      nor[k] /= l; nor[k + 1] /= l; nor[k + 2] /= l;
    }
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    HILLS.set(this.fine ? 'fine' : 'coarse', { index: idx, parts: [['position', pos, 3], ['uv', uv, 2], ['elev', elev, 1], ['cav', cav, 1], ['normal', nor, 3]] });
    return geo;
  }

  /** The cut sides of the block: turf, soil, rock. */
  private buildWalls() {
    return new THREE.Mesh(this.wallGeometry(), new THREE.ShaderMaterial({ vertexShader: WALL_VERT, fragmentShader: WALL_FRAG, defines: { FLOOR: this.depth.toFixed(3) }, uniforms: { rise: this.rise }, side: THREE.DoubleSide }));
  }
  /** Bottom of the block, scene units. */
  private get depth() { return -Math.max(GRID.rows, GRID.cols) * 0.055; }
  private wallGeometry() {
    const NR = GRID.rows, NC = GRID.cols, full = this.rise.value;
    this.rise.value = 1; // heights as built; the shader lets them rise
    const edge: [number, number][] = [];
    for (let i = 0; i <= NC * SEG; i++) edge.push([i / SEG, 0]);
    for (let j = 1; j <= NR * SEG; j++) edge.push([NC, j / SEG]);
    for (let i = NC * SEG - 1; i >= 0; i--) edge.push([i / SEG, NR]);
    for (let j = NR * SEG - 1; j >= 0; j--) edge.push([0, j / SEG]);
    const n = edge.length, pos = new Float32Array(n * 6), ground = new Float32Array(n * 2), lit = new Float32Array(n * 2), idx: number[] = [];
    edge.forEach(([x, z], k) => {
      const y = this.heightAt(z - 0.5, x - 0.5), f = z === NR ? 1.12 : x === NC ? 1 : 0.6; // the sides toward the light
      pos.set([x - NC / 2, 1, z - NR / 2, x - NC / 2, 0, z - NR / 2], k * 6);
      ground.set([y, y], k * 2); lit.set([f, f], k * 2);
      if (k < n - 1) { const a = k * 2; idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); }
    });
    this.rise.value = full;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('ground', new THREE.BufferAttribute(ground, 1));
    g.setAttribute('lit', new THREE.BufferAttribute(lit, 1));
    g.setIndex(idx);
    return g;
  }
  private buildFloor() {
    const half = Math.max(GRID.rows, GRID.cols) / 2, g = new THREE.PlaneGeometry(half * 8, half * 8).rotateX(-Math.PI / 2).translate(0, this.depth - 0.02, 0);
    return new THREE.Mesh(g, new THREE.ShaderMaterial({
      vertexShader: 'varying vec2 vXZ; void main() { vXZ = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: FLOOR_FRAG, defines: { HALF: half.toFixed(1) }, transparent: true, depthWrite: false,
    }));
  }

  /** Update the layers (same Scene as the flat story maps). */
  set(s: Partial<Scene>) {
    this.painter.set(s);
    // the story moves on: let go of a view turned by hand, bit by bit
    if (!this.spin.held) { this.spin.yaw *= 0.93; this.spin.pitch *= 0.93; }
    this.wake();
  }

  /** Add an effect layer (hotspots, embers, wind) drawn in the scene and updated every frame. */
  addFx(make: (ctx: FxContext) => StageFx) {
    const fx = make({ heightAt: (r, c) => this.heightAt(r, c), camera: this.camera, renderer: this.renderer, reduced: this.reduced });
    this.scene3.add(fx.object);
    this.fx.push(fx);
    this.kick();
    return fx;
  }

  /** Adjust the framing (pitch, yaw, drift, zoom, lift). */
  setView(v: Partial<TopoView>) {
    Object.assign(this.view, v);
    this.wake();
  }

  /** Grid cell under a point in the stage, or null. */
  cellAt(px: number, py: number): [number, number] | null {
    const NR = GRID.rows, NC = GRID.cols, o = this.camera.position;
    const d = new THREE.Vector3((px / this.size.w) * 2 - 1, 1 - (py / this.size.h) * 2, 0.5).unproject(this.camera).sub(o).normalize();
    // walk along the line of sight; the first step from above the ground to below it is the place
    const gap = (t: number) => {
      const x = o.x + d.x * t + NC / 2, z = o.z + d.z * t + NR / 2;
      return x < 0 || z < 0 || x >= NC || z >= NR ? null : o.y + d.y * t - this.heightAt(z - 0.5, x - 0.5);
    };
    let was: number | null = null;
    for (let t = 1; t < this.camera.far; t += 0.45) {
      const g = gap(t);
      if (g !== null && g < 0) {
        if (was === null) return null; // came in through a cut side
        let a = t - 0.45, b = t;
        for (let i = 0; i < 8; i++) { const m = (a + b) / 2; if ((gap(m) ?? 1) < 0) b = m; else a = m; }
        return [Math.floor(o.z + d.z * b + NR / 2), Math.floor(o.x + d.x * b + NC / 2)];
      }
      was = g;
    }
    return null;
  }

  /** The square under the pointer: cross hairs on the ground and a small label beside it. */
  private point(dt: number) {
    const p = this.picked, at = this.over && !this.spin.held && this.read ? this.cellAt(this.over.x, this.over.y) : null;
    if (at) {
      [p.r, p.c] = at;
      const [a, b] = this.read!(p.r, p.c); // asked every time: the story step may have changed under a resting pointer
      if (a + b !== p.text) {
        const s = document.createElement('strong'), t = document.createElement('span');
        s.textContent = a; t.textContent = b;
        p.el.replaceChildren(s, t);
        p.text = a + b;
        p.w = 0;
      }
    }
    p.on = Math.max(0, Math.min(1, p.on + (at ? dt : -dt) / 0.16));
    (this.mat.uniforms.pick.value as THREE.Vector3).set(p.c + 0.5, p.r + 0.5, p.on);
    p.el.style.opacity = p.on.toFixed(2);
    if (p.on <= 0) return;
    const { w, h } = this.size, v = new THREE.Vector3(p.c + 0.5 - GRID.cols / 2, this.heightAt(p.r, p.c), p.r + 0.5 - GRID.rows / 2).project(this.camera);
    const x = (v.x * 0.5 + 0.5) * w, y = (0.5 - v.y * 0.5) * h, half = (p.w ||= p.el.offsetWidth) / 2 + 8;
    p.el.style.transform = `translate3d(${Math.max(half, Math.min(w - half, x)).toFixed(1)}px, ${(y < 90 ? y + 22 : y - 18).toFixed(1)}px, 0) translate(-50%, ${y < 90 ? '0' : '-100%'})`;
  }

  destroy() {
    this.offLanguage();
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.io?.disconnect();
    this.ro?.disconnect();
    window.removeEventListener('pointermove', this.onPointer);
    this.fx.forEach((f) => f.dispose());
    this.fx = [];
    this.offPhoto();
    this.seen?.disconnect();
    this.painter?.destroy();
    for (const m of [this.walls, this.floor]) if (m) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); }
    this.mesh?.geometry.dispose();
    this.mat?.dispose();
    this.tex?.dispose();
    if (this.mat) for (const k of ['lTerrain', 'lVeg', 'lMoist', 'lRisk', 'lGrain', 'lCells']) (this.mat.uniforms[k].value as THREE.Texture | null)?.dispose();
    this.sharp?.dispose();
    this.otex?.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss(); // dispose() alone keeps the graphics memory until the browser tidies up; the command centre needs it now
    this.renderer.domElement.remove();
    this.labelHost.remove();
    this.picked.el.remove();
  }

  private resize() {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    if (!w || !h) return;
    this.size = { w, h };
    this.panelsAt = 0;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.kick();
  }

  /** Something changed or someone is pointing at it: move for a while. */
  private wake() { this.touched = performance.now(); this.kick(); }

  private kick() {
    if (!this.raf && this.visible && this.ready) this.raf = requestAnimationFrame((t) => this.frame(t));
  }

  /** Camera distance that frames the whole area at zoom 1 for this aspect ratio. */
  private fitDistance(pitchDeg: number) {
    const NMAX = Math.max(GRID.rows, GRID.cols);
    const vf = (this.camera.fov * Math.PI) / 360;
    const hf = Math.atan(Math.tan(vf) * this.camera.aspect);
    const width = NMAX * 1.22; // a turned square is wider than its side
    const depth = NMAX * (0.25 + 0.75 * Math.sin((pitchDeg * Math.PI) / 180));
    const wFit = width / 2 / Math.tan(hf), dFit = depth / 2 / Math.tan(vf);
    // a backdrop on a tall (phone) screen fills the height and lets the sides run off the edges
    if (this.look.fill && this.camera.aspect < 1) return Math.min(wFit, dFit * 1.5);
    return Math.max(wFit, dFit) * 1.02;
  }

  private frame(t: number) {
    this.raf = 0;
    if (!this.visible) return;
    const s = this.painter.scene;

    const dt = this.lastT ? Math.min(0.1, (t - this.lastT) / 1000) : 0;
    this.lastT = t;
    const time = (this.clock += dt);

    // layers: repaint when the scene changed or while something pulses, at most 30 times a second. The camera moves on every frame.
    if ((this.painter.dirty || this.painter.moving) && t - this.lastPaint > PAINT_MS) {
      this.painter.paint(t);
      this.lastPaint = t;
      if (this.painter.groundFresh) this.tex.needsUpdate = true;
      this.mixLayers();
      this.otex.needsUpdate = true;
      this.labels = this.painter.labelsOut;
    }

    // contours come forward on the terrain layer and stay faint otherwise
    const fl = this.look.contourFloor;
    if (this.riseAt) {
      const q = Math.min(1, (t - this.riseAt) / RISE_MS);
      this.rise.value = 0.02 + 0.98 * (1 - 2 ** (-10 * q)) / (1 - 2 ** -10);
      if (q >= 1) this.riseAt = 0;
    }
    // (they shine for a moment while the hills stand up)
    this.mat.uniforms.contourAmt.value = this.look.contour * (fl + (1 - fl) * Math.min(1, Math.max(0, s.terrain))) + (1 - this.rise.value) * 0.55;
    this.mat.uniforms.time.value = time;
    if (this.sharpAt) {
      const q = Math.min(1, (t - this.sharpAt) / 500);
      this.mat.uniforms.fineAmt.value = 0.85 * q;
      if (q >= 1) this.sharpAt = 0;
    }

    // camera: ease toward the scene's centre and zoom, with a slow drift and a little pointer parallax
    const v = this.view;
    const calm = this.reduced;
    this.pointer.x += (this.pointer.tx - this.pointer.x) * 0.04;
    this.pointer.y += (this.pointer.ty - this.pointer.y) * 0.04;
    const drift = calm ? 0 : Math.sin(time * 0.09) * v.drift + this.pointer.x * 2.2;
    const pitch = Math.max(16, Math.min(84, v.pitch + this.spin.pitch + (calm ? 0 : -this.pointer.y * 1.6)));
    const target = {
      x: s.cam.x - GRID.cols / 2,
      z: s.cam.y - GRID.rows / 2,
      dist: this.fitDistance(v.pitch) / Math.max(0.2, s.cam.z * v.zoom),
      pitch,
      yaw: v.yaw + drift + this.spin.yaw,
    };
    const k = calm || !this.poseInit ? 1 : 1 - Math.exp(-(this.spin.held ? 14 : 3.2) * Math.max(0.008, dt));
    const P = this.pose;
    P.x += (target.x - P.x) * k;
    P.z += (target.z - P.z) * k;
    P.dist += (target.dist - P.dist) * k;
    P.pitch += (target.pitch - P.pitch) * k;
    P.yaw += (target.yaw - P.yaw) * k;
    this.poseInit = true;
    const ground = this.heightAt(P.z + GRID.rows / 2 - 0.5, P.x + GRID.cols / 2 - 0.5) * 0.6 + v.lift;
    const pr = (P.pitch * Math.PI) / 180, yr = (P.yaw * Math.PI) / 180;
    this.camera.position.set(
      P.x + Math.sin(yr) * Math.cos(pr) * P.dist,
      ground + Math.sin(pr) * P.dist,
      P.z + Math.cos(yr) * Math.cos(pr) * P.dist,
    );
    this.camera.lookAt(P.x, ground, P.z);
    this.camera.far = P.dist * 4 + 200;
    this.camera.updateProjectionMatrix();

    for (const f of this.fx) f.update(time, dt);
    this.point(dt || 0.016);
    this.renderer.render(this.scene3, this.camera);
    this.placeLabels();

    // keep going for a while after the last change: the camera drifts, pulses pulse, and eases settle; then rest
    if (t - this.touched < PLAY_MS) this.kick(); else this.lastT = 0;
  }

  private placeLabels() {
    const list = this.labels;
    while (this.labelPool.length < list.length) {
      const el = document.createElement('div');
      el.className = 'topo-label';
      this.labelHost.appendChild(el);
      this.labelPool.push(el);
    }
    const { w, h } = this.size, now = performance.now();
    // the info panels move seldom: look a few times a second, before anything is written
    if (list.length && now - this.panelsAt > 350) {
      this.panelsAt = now;
      const o = this.host.getBoundingClientRect();
      this.panels = [...((this.host.closest('.stage-frame') ?? this.host.parentElement)?.querySelectorAll('.hud-box') ?? [])].map((hud) => hud.getBoundingClientRect()).filter((r) => r.width).map((r) => [r.left - o.left, r.top - o.top, r.right - o.left, r.bottom - o.top]);
    }
    const v = new THREE.Vector3();
    const shown: { el: HTMLDivElement; l: PaintLabel; x: number; y: number }[] = [];
    this.labelPool.forEach((el, i) => {
      const l = list[i];
      if (!l) { if (el.style.display !== 'none') el.style.display = 'none'; return; }
      const col = l.x / this.ppc - 0.5, row = l.y / this.ppc - 0.5;
      v.set(col + 0.5 - GRID.cols / 2, this.heightAt(row, col) + 0.35, row + 0.5 - GRID.rows / 2).project(this.camera);
      if (v.z > 1 || v.x < -1.2 || v.x > 1.2 || v.y < -1.2 || v.y > 1.2) { el.style.display = 'none'; return; }
      if (el.dataset.text !== l.text) el.textContent = el.dataset.text = l.text; // (what is shown may be a translation)
      if (el.dataset.c !== l.color) { el.dataset.c = l.color; el.style.color = l.color; }
      shown.push({ el, l, x: (v.x * 0.5 + 0.5) * w, y: (-v.y * 0.5 + 0.5) * h });
    });
    for (const p of shown) {
      if (!this.labelSize.has(p.l.text)) this.labelSize.set(p.l.text, [textWidth(tr(p.l.text)) + 20, 24]);
    }
    // Same rule as the flat painter: later labels matter more and are placed first; one that would
    // overlap moves a line up or down, or is left out.
    // the stage's info panels count as taken, so no label slides underneath one
    const placed = [...this.panels];
    for (let k = shown.length - 1; k >= 0; k--) {
      const { el, l, x, y } = shown[k];
      const [lw, lh] = this.labelSize.get(l.text) ?? [0, 0];
      // keep the whole label inside the stage, sliding it along the edge if needed
      const x0 = Math.max(4, Math.min(w - lw - 4, l.align === 'center' ? x - lw / 2 : l.align === 'right' ? x - lw : x));
      let dy: number | null = null;
      for (const d of [0, -(lh + 2), lh + 2]) {
        const b: [number, number, number, number] = [x0, y + d - lh / 2, x0 + lw, y + d + lh / 2];
        if (!placed.some((q) => b[0] < q[2] + 3 && b[2] + 3 > q[0] && b[1] < q[3] + 1 && b[3] + 1 > q[1])) { dy = d; placed.push(b); break; }
      }
      if (dy === null) { el.style.display = 'none'; continue; }
      el.style.display = '';
      el.style.opacity = String(l.alpha);
      el.style.transform = `translate3d(${x0.toFixed(1)}px, ${(y + dy).toFixed(1)}px, 0) translate(0, -50%)`;
    }
  }
}

let ruler: CanvasRenderingContext2D | null = null;
/** Width of a label's text in its own font (.topo-label in index.css), without touching the page. */
function textWidth(text: string) {
  ruler ??= document.createElement('canvas').getContext('2d')!;
  ruler.font = '550 11.5px "Inter Variable", Inter, system-ui, sans-serif';
  return Math.ceil(ruler.measureText(text).width);
}

/** True when this browser can draw WebGL (the story falls back to flat maps otherwise). */
let webglOk: boolean | null = null;
/** True when WebGL works here. Tested once, and the test context is released straight away:
 *  each story stage used to open its own (twice under StrictMode), which pushed Chrome past its
 *  limit of 16 live contexts and made it drop real ones. */
export function webglAvailable(): boolean {
  if (webglOk !== null) return webglOk;
  try {
    const c = document.createElement('canvas');
    const gl = (c.getContext('webgl2') || c.getContext('webgl')) as WebGLRenderingContext | null;
    webglOk = !!gl;
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {
    webglOk = false;
  }
  return webglOk;
}
