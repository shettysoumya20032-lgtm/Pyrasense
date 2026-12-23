// ForestStage: a canvas renderer for the study grid (size from config.GRID).
// Every visual in the story is a mix of these layers, driven by a Scene object.
// It redraws only when the scene changes, and loops only while something is
// animating (pulses, wind) and the canvas is on screen.
import { atOnce, later } from './lazy';
import { GRID } from '../config';
import type { Dispatch } from '../utils/spread';
import { C, DEVICE_STATUS, elevationRange, LANDCOVER_COLOR, UNIT_STATUS } from './theme';
import type { StoryData } from './data';
import { reliefOverlay } from '../viz/relief';
import { ground, readyGround } from '../viz/ground';
import { onLanguage, tr } from '../i18n';
import { onStudyPhoto, studyPhotoPending } from '../viz/photo';

const NR = GRID.rows, NC = GRID.cols;
const NMAX = Math.max(NR, NC);

export interface Scene {
  shade: number; sat: number; veg: number; moist: number; terrain: number;
  risk: number; riskReveal: number; conf: number;
  ranges: number; tracks: number; anomaly: number;
  /** Glow where the simulated evidence reports heat, at the place the lead group left. */
  heat: number;
  devices: number; coverage: number; pulse: number;
  wind: number;
  zones: number; uncovered: number; assets: number;
  units: number; routes: number;
  spread: { arrival: Float64Array; t: number } | null;
  dispatch: { list: Dispatch[]; t: number; arrival?: Float64Array } | null;
  ignition: [number, number] | null;
  probe: [number, number] | null;
  cam: { x: number; y: number; z: number };
  labels: number;
}

export const EMPTY: Scene = {
  shade: 1, sat: 0, veg: 0, moist: 0, terrain: 0, risk: 0, riskReveal: 1, conf: 0,
  ranges: 0, tracks: 0, anomaly: 0, heat: 0, devices: 0, coverage: 0, pulse: 0, wind: 0,
  zones: 0, uncovered: 0, assets: 0, units: 0, routes: 0,
  spread: null, dispatch: null, ignition: null, probe: null, cam: { x: NC / 2, y: NR / 2, z: 1 }, labels: 1,
};

type RGB = [number, number, number];
const read = new Map<string, RGB>();
const hex = (h: string): RGB => {
  let c = read.get(h);
  if (!c) read.set(h, c = [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]);
  return c;
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const mixc = (a: RGB, b: RGB, t: number): RGB => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

function ramp(stops: [number, string][], v: number): RGB {
  if (v <= stops[0][0]) return hex(stops[0][1]);
  for (let i = 1; i < stops.length; i++) if (v <= stops[i][0]) return mixc(hex(stops[i - 1][1]), hex(stops[i][1]), (v - stops[i - 1][0]) / (stops[i][0] - stops[i - 1][0]));
  return hex(stops[stops.length - 1][1]);
}
const RISK_RAMP: [number, string][] = [[0.25, '#2b2520'], [0.46, '#8c8279'], [0.58, '#ffb020'], [0.7, '#ff6b1a'], [0.82, '#ff3d2e']];

function makeLayer(fn: (i: number) => [number, number, number, number]) {
  const cv = document.createElement('canvas');
  cv.width = NC; cv.height = NR;
  const ctx = cv.getContext('2d')!;
  const img = ctx.createImageData(NC, NR);
  for (let i = 0; i < NR * NC; i++) {
    const [r, g, b, a] = fn(i);
    img.data.set([r, g, b, a], i * 4);
  }
  ctx.putImageData(img, 0, 0);
  return cv;
}

/** A label the texture painter wants drawn in HTML (texture pixels; the 3D stage projects it). */
export interface PaintLabel { x: number; y: number; text: string; color: string; align: CanvasTextAlign; alpha: number }

/** Texture mode: paint the whole grid at `ppc` pixels per cell for the 3D stage, sizes scaled by `unit`. */
export interface TextureMode {
  ppc: number; unit: number;
  /** Size of the sheet with the marks, as a share of the ground's. It is sent to the graphics card many times a second. */
  over?: number;
}

/** How long trails, pulses and the slow camera drift keep going after the last change. */
export const PLAY_MS = 7000;

let calm: HTMLCanvasElement | null = null;
/** The satellite photo with less contrast, for flat maps that carry markers and labels. */
export function calmer(src: HTMLCanvasElement): HTMLCanvasElement {
  if (calm) return calm;
  const c = document.createElement('canvas');
  c.width = src.width; c.height = src.height;
  const g = c.getContext('2d')!;
  g.filter = 'contrast(0.93) saturate(1.12) brightness(0.97)'; // browsers without canvas filters keep the photo as it is
  g.drawImage(src, 0, 0);
  return (calm = c);
}

type Layers = Record<'shade' | 'sat' | 'veg' | 'moist' | 'terrain', HTMLCanvasElement>;
/** Colour layers and tinted grounds, the same for every map of the page: made once. */
const LAYERS = new Map<string, Layers>();
const TINTED = new WeakMap<HTMLCanvasElement, HTMLCanvasElement>();

/**
 * One small picture per colour layer, one to a step. They carry colour only: the 3D stage lights the relief itself, and
 * the flat map blends the photo or a high-resolution relief over them (see draw).
 */
function* makeLayers(t: StoryData['terrain'], block: boolean): Generator<void, Layers> {
  const key = block ? 'block' : 'flat', kept = LAYERS.get(key);
  if (kept) return kept;
  const made = {} as Layers;
  const sh = t.map(() => 0.55);
  const [eLo, eHi] = elevationRange(t); // colour ramp follows this study area's own height range
  const shadeOf = (i: number) => 0.45 + 0.75 * sh[i];
  made.shade = block ? makeLayer(() => [92, 98, 86, 255]) : makeLayer((i) => { const v = 20 + 40 * sh[i]; return [v * 0.92, v, v * 0.9, 255]; });
  yield;
  // (sat: a pseudo true-colour composite, land cover tinted by hillshade, desaturated)
  made.sat = makeLayer((i) => {
    const base = mixc(hex(LANDCOVER_COLOR[t[i].land_cover]), [52, 60, 48], 0.35);
    const s = shadeOf(i);
    return [base[0] * s, base[1] * s, base[2] * s, 255];
  });
  yield;
  made.veg = makeLayer((i) => {
    const c = t[i];
    const tint = c.land_cover === 'tree' || c.land_cover === 'shrub' || c.land_cover === 'grass'
      ? mixc(mixc(hex('#1c7a48'), hex('#9ac24a'), c.shrub_fraction + c.grass_fraction * 0.4), hex('#f0c646'), c.grass_fraction * 0.9)
      : c.land_cover === 'water' ? hex('#24384a') : hex('#3a3b36');
    const s = 0.78 + 0.3 * sh[i];
    return [tint[0] * s, tint[1] * s, tint[2] * s, 255];
  });
  yield;
  made.moist = makeLayer((i) => {
    const c = t[i];
    if (c.land_cover === 'water') return [61, 111, 158, 255];
    const m = c.soil_moisture; // dry < .12 < damp < .2 < wet
    const col = ramp([[0.08, '#e0a04a'], [0.12, '#d8bd72'], [0.16, '#7cc4b8'], [0.22, '#3f9fd8'], [0.30, '#2b6fe0']], m);
    const s = 0.85 + 0.2 * sh[i];
    return [col[0] * s, col[1] * s, col[2] * s, 255];
  });
  yield;
  made.terrain = makeLayer((i) => {
    const e = (t[i].elevation_m - eLo) / (eHi - eLo);
    const col = ramp([[0, '#0f5c57'], [0.22, '#1f8f68'], [0.45, '#8fc455'], [0.68, '#f2d163'], [1, '#fff4d8']], e);
    const s = 0.35 + 0.95 * sh[i];
    return [col[0] * s, col[1] * s, col[2] * s, 255];
  });
  yield;
  LAYERS.set(key, made);
  return made;
}

/** A layer of one pixel to a cell, smoothly enlarged. In ordinary memory, because it only goes on to the 3D stage. */
const ENLARGED = new WeakMap<HTMLCanvasElement, HTMLCanvasElement>();
function enlarge(layer: HTMLCanvasElement, again = false): HTMLCanvasElement {
  const kept = ENLARGED.get(layer);
  if (kept && !again) return kept;
  const cv = kept ?? Object.assign(document.createElement('canvas'), { width: 512, height: 512 }), c = cv.getContext('2d', { willReadFrequently: true })!;
  c.clearRect(0, 0, 512, 512);
  c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'high';
  c.drawImage(layer, 0, 0, 512, 512);
  ENLARGED.set(layer, cv);
  return cv;
}

/** The ground a painter stands on and its neutral base: the same ground, dimmed and greyed so other layers stay readable. */
function groundFor(g: ReturnType<typeof ground>, block: boolean) {
  const sat = g.photo && !block ? calmer(g.color) : g.color;
  let shade = TINTED.get(sat);
  if (!shade) {
    const [fill, a] = g.photo ? ['#1d2426', 0.3] as const : block ? ['#5c6256', 0.12] as const : ['#0b0d0f', 0.28] as const;
    shade = document.createElement('canvas');
    shade.width = g.color.width; shade.height = g.color.height;
    const c = shade.getContext('2d')!;
    c.drawImage(sat, 0, 0);
    c.globalAlpha = a; c.fillStyle = fill; c.fillRect(0, 0, shade.width, shade.height);
    TINTED.set(sat, shade);
  }
  return { sat, shade };
}

/** Have everything ready that the painters of the page share, a few milliseconds to a step. */
export function* readyPainter(d: StoryData, block: boolean): Generator<void, void> {
  if (!studyPhotoPending()) {
    try {
      yield* readyGround();
      yield;
      groundFor(ground(d.terrain), block);
      yield;
    } catch { /* the painter tries again, and goes without a ground if it must */ }
  }
  const made = yield* makeLayers(d.terrain, block);
  if (block) for (const k of ['terrain', 'veg', 'moist'] as const) { yield; enlarge(made[k]); }
}

export class StageRenderer {
  private ctx: CanvasRenderingContext2D;
  private tex: TextureMode | null;
  /** Size multiplier for strokes and markers (1 on the 2D canvas). */
  private u = 1;
  /** Labels from the last paint (texture mode only). */
  labelsOut: PaintLabel[] = [];
  /** Something changed since the last paint (texture mode only). */
  dirty = true;
  /** Texture mode: markers, lines and fire, painted apart from the ground so the 3D stage can leave them unlit. */
  readonly overlay: HTMLCanvasElement | null = null;
  private octx: CanvasRenderingContext2D | null = null;
  private over = 1;
  private offPhoto: () => void = () => {};
  private touched = performance.now();
  private offLanguage = () => {};
  /** Widths of the labels, measured once (again when the web font has arrived). */
  private widths = new Map<string, number>();
  /** The ground is the satellite photo, not the painted stand-in. */
  private photo = false;
  private groundKey = '-';
  /** Texture mode: the last paint changed the ground, not only the marks on it. */
  groundFresh = true;
  private layers: Record<'shade' | 'sat' | 'veg' | 'moist' | 'terrain', HTMLCanvasElement>;
  private dyn = document.createElement('canvas');
  private dynKey = '';
  private spreadCv = document.createElement('canvas');
  private spreadKey = '';
  private hatch: CanvasPattern | null = null;
  /** Flat mode without the photo: high-resolution relief blended over the colour layers. Made when first needed. */
  private relief: HTMLCanvasElement | null | undefined;
  /** Detailed ground (viz/ground.ts): natural colour, and a grey grain for any colour layer. */
  private groundSat: HTMLCanvasElement | null = null;
  private groundShade: HTMLCanvasElement | null = null;
  private grain: HTMLCanvasElement | null = null;
  scene: Scene = { ...EMPTY };
  private cam = { ...EMPTY.cam };
  private w = 0; private h = 0; private dpr = 1;
  private raf = 0;
  private visible = true;
  private reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  private time = 0;
  private particles: { x: number; y: number; life: number }[] = [];
  private ro: ResizeObserver | null = null;
  private io: IntersectionObserver | null = null;

  /** Ground colour and texture: the satellite photo when it is there, the painted ground otherwise. */
  private useGround() {
    if (studyPhotoPending()) return; // plain colours for the moment it takes; onStudyPhoto calls this again
    try {
      const g = ground(this.d.terrain);
      this.photo = !!g.photo;
      this.grain = g.grain;
      const { sat, shade } = groundFor(g, !!this.tex);
      this.groundSat = sat;
      this.groundShade = shade;
    } catch { this.grain = this.groundSat = this.groundShade = null; }
  }

  /** The photo came after the painter was made. */
  private *photoArrived(): Generator<void, void> {
    yield* readyPainter(this.d, !!this.tex);
    this.useGround();
    this.set({});
  }

  constructor(private canvas: HTMLCanvasElement, private d: StoryData, opts: { texture?: TextureMode } = {}) {
    this.ctx = canvas.getContext('2d')!;
    document.fonts?.ready.then(() => { this.widths.clear(); this.request(); }).catch(() => {});
    this.offLanguage = onLanguage(() => { this.groundFresh = true; this.set({}); });
    this.tex = opts.texture ?? null;
    this.useGround();
    this.offPhoto = onStudyPhoto(() => { this.offPhoto = later(() => this.photoArrived()); });
    this.layers = atOnce(makeLayers(d.terrain, !!this.tex));
    this.dyn.width = NC; this.dyn.height = NR;
    this.spreadCv.width = NC; this.spreadCv.height = NR;
    const hp = document.createElement('canvas');
    hp.width = hp.height = 7;
    const hc = hp.getContext('2d')!;
    hc.strokeStyle = 'rgba(236,233,225,.42)'; hc.lineWidth = 1;
    hc.beginPath(); hc.moveTo(0, 7); hc.lineTo(7, 0); hc.stroke();
    this.hatch = this.ctx.createPattern(hp, 'repeat');
    for (let i = 0; i < 140; i++) this.particles.push({ x: Math.random() * NC, y: Math.random() * NR, life: Math.random() });

    if (this.tex) {
      this.u = this.tex.unit;
      this.w = canvas.width = NC * this.tex.ppc;
      this.h = canvas.height = NR * this.tex.ppc;
      this.overlay = document.createElement('canvas');
      this.over = this.tex.over ?? 1;
      this.overlay.width = Math.round(this.w * this.over); this.overlay.height = Math.round(this.h * this.over);
      // in ordinary memory: painting it there and sending it over is quicker than making two graphics contexts wait for each other
      this.octx = this.overlay.getContext('2d', { willReadFrequently: true })!;
      this.dpr = 1;
      this.cam = { x: NC / 2, y: NR / 2, z: 1 };
      return;
    }
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas);
    this.io = new IntersectionObserver(([e]) => { this.visible = e.isIntersecting; if (this.visible) { this.touched = performance.now(); this.request(); } });
    this.io.observe(canvas);
    this.resize();
  }

  destroy() { this.offLanguage(); this.offPhoto(); cancelAnimationFrame(this.raf); this.ro?.disconnect(); this.io?.disconnect(); }

  set(s: Partial<Scene>) { this.scene = { ...this.scene, ...s }; this.touched = performance.now(); this.request(); }

  /** Texture mode: true while pulses, wind or other motion need repainting. */
  get moving() { return this.animating(); }

  /** Texture mode: paint now (the 3D stage calls this from its own loop). */
  paint(t: number) {
    const dt = Math.min(64, t - (this.time || t));
    this.time = t;
    this.labelsOut = [];
    this.draw(dt);
    this.dirty = false;
  }

  /** Grid cell under a canvas-relative point, or null. */
  cellAt(px: number, py: number): [number, number] | null {
    const cs = this.cellSize();
    const c = Math.floor((px - this.w / 2) / cs + this.cam.x);
    const r = Math.floor((py - this.h / 2) / cs + this.cam.y);
    return r >= 0 && c >= 0 && r < NR && c < NC ? [r, c] : null;
  }

  private resize() {
    const r = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.w = r.width; this.h = r.height;
    this.canvas.width = Math.max(1, Math.round(r.width * this.dpr));
    this.canvas.height = Math.max(1, Math.round(r.height * this.dpr));
    this.request();
  }

  private request() {
    if (this.tex) { this.dirty = true; return; }
    if (!this.raf) this.raf = requestAnimationFrame((t) => this.frame(t));
  }

  private animating() {
    const s = this.scene;
    // trails, pulses and wind play when the scene changes, then rest: nothing on the page moves for ever
    const awake = !this.reduced && performance.now() - this.touched < PLAY_MS;
    if (this.tex) return awake && (s.pulse > 0.01 || s.anomaly > 0.01 || s.wind > 0.01 || s.uncovered > 0.01 || s.tracks > 0.5 || s.heat > 0.01);
    const camMoving = Math.abs(this.cam.x - s.cam.x) + Math.abs(this.cam.y - s.cam.y) + Math.abs(this.cam.z - s.cam.z) > 0.01;
    if (camMoving) return true;
    return awake && this.visible && (s.pulse > 0.01 || s.anomaly > 0.01 || s.wind > 0.01 || s.uncovered > 0.01 || s.tracks > 0.5 || s.heat > 0.01);
  }

  private frame(t: number) {
    this.raf = 0;
    const dt = Math.min(64, t - (this.time || t));
    this.time = t;
    const k = this.reduced ? 1 : 1 - Math.pow(0.0015, dt / 1000);
    this.cam.x = lerp(this.cam.x, this.scene.cam.x, k);
    this.cam.y = lerp(this.cam.y, this.scene.cam.y, k);
    this.cam.z = lerp(this.cam.z, this.scene.cam.z, k);
    this.draw(dt);
    if (this.animating()) this.request();
  }

  private cellSize() { return this.tex ? this.tex.ppc : (Math.max(this.w, this.h) / NMAX) * 1.04 * this.cam.z; }
  private P(r: number, c: number): [number, number] {
    const cs = this.cellSize();
    return [this.w / 2 + (c + 0.5 - this.cam.x) * cs, this.h / 2 + (r + 0.5 - this.cam.y) * cs];
  }

  private draw(dt: number) {
    const { scene: s, d } = this;
    let ctx = this.ctx;
    const cs = this.cellSize();
    const u = this.u;
    // Texture mode: the ground is painted once, as it is. The layers over it are mixed by the 3D stage (see parts).
    const key = this.tex ? `${this.photo}${!!this.grain}` : '';
    this.groundFresh = !this.tex || key !== this.groundKey;
    this.groundKey = key;
    const raster = (cv: CanvasImageSource, a: number, smooth: boolean) => {
      if (a <= 0.003) return;
      ctx.globalAlpha = a; ctx.imageSmoothingEnabled = smooth; ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(cv, 0, 0, NC, NR);
    };
    if (this.groundFresh) {
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = this.tex ? '#5c6256' : '#0a0c0b';
    ctx.fillRect(0, 0, this.w, this.h);

    // Raster layers, in grid space.
    ctx.save();
    ctx.translate(this.w / 2 - this.cam.x * cs, this.h / 2 - this.cam.y * cs);
    ctx.scale(cs, cs);
    if (this.tex) raster(this.groundSat ?? this.layers.sat, 1, true);
    else {
    raster(this.groundShade ?? this.layers.shade, s.shade, true);
    raster(this.groundSat ?? this.layers.sat, s.sat, true);
    raster(this.layers.terrain, s.terrain, true);
    raster(this.layers.veg, s.veg, true);
    raster(this.layers.moist, s.moist, true);
    if (s.risk > 0.003) raster(this.riskLayer(s.riskReveal), s.risk, true);
    // Surface texture (canopy, grass, rock, fine relief) over whatever colour layers are showing.
    // The photo has its own texture, so there the grain only goes over the data colours.
    const groundAmt = Math.min(1, (this.photo ? 0 : s.shade + s.sat) + s.veg + s.moist + s.terrain + s.risk);
    if (this.grain && groundAmt > 0.003) {
      ctx.globalCompositeOperation = 'overlay';
      ctx.globalAlpha = 0.75 * groundAmt;
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(this.grain, 0, 0, NC, NR);
      ctx.globalCompositeOperation = 'source-over';
    }
    if (s.conf > 0.003 && this.hatch) {
      ctx.globalAlpha = s.conf;
      this.hatch.setTransform(new DOMMatrix().scale(u / cs));
      ctx.fillStyle = this.hatch;
      for (const r of d.risks) if (r.confidence !== 'high') ctx.fillRect(r.col, r.row, 1, 1);
      ctx.globalAlpha = s.conf * 0.5;
      for (const r of d.risks) if (r.confidence === 'low') ctx.fillRect(r.col, r.row, 1, 1);
    }
    if (s.spread) raster(this.spreadLayer(s.spread.arrival, s.spread.t), 1, true);
    // Flat map: the shape of the land, blended over whatever colour layers are showing.
    const ground = Math.min(1, s.shade + s.sat + s.veg + s.moist + s.terrain + s.risk);
    // (the photo has the light of the hills in it already)
    if (!this.photo && ground > 0.003 && this.hillLight()) {
      ctx.globalCompositeOperation = 'overlay';
      ctx.globalAlpha = 0.62 * ground;
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(this.relief!, 0, 0, NC, NR);
      ctx.globalCompositeOperation = 'source-over';
    }
    }
    ctx.restore();
    ctx.globalAlpha = 1;
    }
    // Texture mode: everything from here on goes to the unlit overlay.
    if (this.octx) {
      ctx = this.octx;
      ctx.setTransform(this.over, 0, 0, this.over, 0, 0);
      ctx.clearRect(0, 0, this.w, this.h);
      if (s.spread) {
        ctx.save();
        ctx.scale(cs, cs);
        raster(this.spreadLayer(s.spread.arrival, s.spread.t), 1, false);
        ctx.restore();
        ctx.globalAlpha = 1;
      }
    }

    const mono = (size = 11.5, weight = 500) => `${weight} ${size}px "Inter Variable", "Inter", system-ui, sans-serif`;
    // Flat labels are queued and placed at the end of the frame (see placeLabels) so they never overlap.
    const queued: PaintLabel[] = [];
    const label = (text: string, x: number, y: number, color: string = C.ink, align: CanvasTextAlign = 'left', alpha = 1) => {
      if (s.labels < 0.05 || alpha <= 0.02) return;
      // labels painted here are translated here; those on the 3D block are page text
      if (this.tex) this.labelsOut.push({ x, y, text, color, align, alpha: alpha * s.labels });
      else queued.push({ x, y, text: tr(text), color, align, alpha: alpha * s.labels });
    };
    const bbox = (cells: [number, number][]) => {
      let r0 = NR, r1 = 0, c0 = NC, c1 = 0;
      for (const [r, c] of cells) { r0 = Math.min(r0, r); r1 = Math.max(r1, r); c0 = Math.min(c0, c); c1 = Math.max(c1, c); }
      const [x0, y0] = this.P(r0 - 0.5, c0 - 0.5), [x1, y1] = this.P(r1 + 0.5, c1 + 0.5);
      return { x0, y0, x1, y1 };
    };
    const pulse = (period: number, offset = 0) => (((this.time / 1000 + offset) % period) / period);

    // Zones and coverage gaps
    if (s.zones > 0.01) {
      for (const z of d.zones) {
        const unc = d.plan.uncovered_zone_ids.includes(z.id);
        const b = bbox(z.cells);
        ctx.globalAlpha = s.zones;
        ctx.setLineDash([4 * u, 4 * u]); ctx.lineWidth = 1 * u;
        ctx.strokeStyle = 'rgba(236,233,225,.6)';
        ctx.strokeRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
        ctx.setLineDash([]);
        if (unc && s.uncovered > 0.01) {
          const p = this.reduced ? 0.5 : pulse(2.2);
          ctx.globalAlpha = s.uncovered * (0.35 + 0.5 * (1 - p));
          ctx.fillStyle = 'rgba(217,73,58,.16)';
          ctx.fillRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
          ctx.globalAlpha = s.uncovered;
          ctx.strokeStyle = C.red; ctx.lineWidth = 1.5 * u; ctx.setLineDash([6 * u, 4 * u]);
          ctx.strokeRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
          ctx.setLineDash([]);
        }
        label(unc && s.uncovered > 0.3 ? `${z.name}: no unit within 30 min` : z.name, b.x0, b.y0 - 12 * u, unc && s.uncovered > 0.3 ? '#ff8f85' : C.mute, 'left', s.zones);
      }
      ctx.globalAlpha = 1;
    }

    // Assets
    if (s.assets > 0.01) {
      for (const a of d.assets) {
        const b = bbox(a.cells);
        const lost = s.dispatch?.arrival ? a.cells.some(([r, c]) => s.dispatch!.arrival![r * NC + c] <= s.dispatch!.t) : false;
        ctx.globalAlpha = s.assets;
        ctx.strokeStyle = lost ? C.red : C.asset; ctx.lineWidth = 1.25 * u;
        ctx.strokeRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
        label(lost ? `${a.name} reached` : a.name, (b.x0 + b.x1) / 2, b.y1 + 12 * u, lost ? '#ff8f85' : C.asset, 'center', s.assets);
      }
      ctx.globalAlpha = 1;
    }

    // Usual ranges
    if (s.ranges > 0.01) {
      for (const an of d.anomalies) {
        const lead = an.id === d.lead.id;
        ctx.globalAlpha = s.ranges * (lead ? 1 : 0.6);
        ctx.beginPath();
        an.baseline_range.forEach(([r, c], i) => { const [x, y] = this.P(r, c); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
        ctx.closePath();
        ctx.fillStyle = lead ? 'rgba(255,176,32,.07)' : 'rgba(231,229,228,.04)'; ctx.fill();
        ctx.setLineDash([3 * u, 4 * u]); ctx.lineWidth = 1 * u; ctx.strokeStyle = lead ? 'rgba(255,176,32,.8)' : 'rgba(231,229,228,.4)'; ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.globalAlpha = 1;
    }

    // Heat reported by the simulated evidence, at the place the lead group left
    if (s.heat > 0.01 && d.lead.track.length) {
      const [r0, c0] = d.lead.track[0];
      const [x, y] = this.P(r0, c0);
      const R = cs * 5.2;
      const br = this.reduced ? 1 : 0.86 + 0.14 * Math.sin(pulse(3.4) * Math.PI * 2);
      const g = ctx.createRadialGradient(x, y, 0, x, y, R);
      g.addColorStop(0, 'rgba(255,226,184,.95)'); g.addColorStop(0.16, 'rgba(255,138,61,.7)');
      g.addColorStop(0.5, 'rgba(255,61,46,.24)'); g.addColorStop(1, 'rgba(255,61,46,0)');
      ctx.save();
      ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = s.heat * br; ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(x, y, R, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
      label('Heat reported here (simulated evidence)', x + R * 0.5, y - R * 0.62, '#ff9a5c', 'left', s.heat);
    }

    // Movement tracks, drawn progressively
    if (s.tracks > 0.01) {
      for (const an of d.anomalies) {
        const lead = an.id === d.lead.id;
        const hi = lead && s.anomaly > 0.05;
        const pts = an.track.map(([r, c]) => this.P(r, c));
        const n = (pts.length - 1) * clamp01(s.tracks);
        ctx.globalAlpha = hi ? 1 : 0.75;
        ctx.strokeStyle = hi ? C.amber : 'rgba(231,229,228,.6)';
        ctx.lineWidth = (hi ? 2.25 : 1.25) * u; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
        let head = pts[0];
        for (let i = 1; i <= Math.ceil(n); i++) {
          const f = Math.min(1, n - (i - 1));
          head = [lerp(pts[i - 1][0], pts[i][0], f), lerp(pts[i - 1][1], pts[i][1], f)];
          ctx.lineTo(head[0], head[1]);
        }
        ctx.stroke();
        ctx.fillStyle = hi ? C.amber : C.ink;
        ctx.beginPath(); ctx.arc(head[0], head[1], (hi ? 4 : 2.5) * u, 0, Math.PI * 2); ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    // Moving groups: once a track is drawn, glowing dots run along it from where the group was to
    // where it is now, so the direction of movement reads at a glance.
    if (s.tracks > 0.9 && !this.reduced) {
      const k = clamp01((s.tracks - 0.9) * 10);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (const an of d.anomalies) {
        const lead = an.id === d.lead.id;
        const pts = an.track.map(([r, c]) => this.P(r, c));
        if (pts.length < 2) continue;
        const acc = [0];
        for (let i = 1; i < pts.length; i++) acc.push(acc[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
        const L = acc[acc.length - 1];
        if (L < 2) continue;
        const at = (dist: number): [number, number] => {
          const v = Math.max(0, Math.min(L, dist));
          let i = 1;
          while (i < acc.length - 1 && acc[i] < v) i++;
          const f = (v - acc[i - 1]) / (acc[i] - acc[i - 1] || 1);
          return [lerp(pts[i - 1][0], pts[i][0], f), lerp(pts[i - 1][1], pts[i][1], f)];
        };
        const count = lead ? 3 : 2, period = lead ? 3.4 : 4.6;
        const tailLen = (lead ? 0.32 : 0.24) * L;
        const rgb = lead ? '255,176,32' : '231,229,228';
        for (let j = 0; j < count; j++) {
          const ph = pulse(period, (j * period) / count + an.track[0][1] * 0.11);
          const edge = Math.min(1, ph / 0.12, (1 - ph) / 0.12);
          const head = ph * L;
          for (let q = 12; q >= 1; q--) {
            const f = 1 - q / 12;
            const [x, y] = at(head - tailLen * (q / 12));
            ctx.globalAlpha = k * edge * f * f * (lead ? 0.75 : 0.45);
            ctx.fillStyle = `rgb(${rgb})`;
            ctx.beginPath(); ctx.arc(x, y, (lead ? 2.4 : 1.6) * u * (0.35 + 0.65 * f), 0, Math.PI * 2); ctx.fill();
          }
          const [hx, hy] = at(head);
          const R = (lead ? 13 : 8) * u;
          const g = ctx.createRadialGradient(hx, hy, 0, hx, hy, R);
          g.addColorStop(0, lead ? 'rgba(255,236,200,1)' : 'rgba(250,250,250,.9)');
          g.addColorStop(0.3, `rgba(${rgb},${lead ? 0.5 : 0.25})`);
          g.addColorStop(1, `rgba(${rgb},0)`);
          ctx.globalAlpha = k * edge;
          ctx.fillStyle = g;
          ctx.beginPath(); ctx.arc(hx, hy, R, 0, Math.PI * 2); ctx.fill();
        }
      }
      ctx.restore();
    }

    // Anomaly highlight
    if (s.anomaly > 0.01) {
      const [x, y] = this.P(d.lead.location.row, d.lead.location.col);
      const base = cs * 3.2;
      for (let i = 0; i < 2; i++) {
        const p = this.reduced ? 0.4 : pulse(2.6, i * 1.3);
        ctx.globalAlpha = s.anomaly * (1 - p) * 0.8;
        ctx.strokeStyle = C.amber; ctx.lineWidth = 1.25 * u;
        ctx.beginPath(); ctx.arc(x, y, base * (0.6 + p * 1.1), 0, Math.PI * 2); ctx.stroke();
      }
      ctx.globalAlpha = 1;
      label(`${d.lead.id} movement anomaly, score ${d.lead.anomaly_score.toFixed(2)}`, x + base * 0.75, y - base * 0.75, C.amber, 'left', s.anomaly);
    }

    // Devices, coverage and simulated monitoring requests
    if (s.devices > 0.01) {
      const near = new Set(d.lead.nearby_device_ids);
      for (const dv of d.devices) {
        const [x, y] = this.P(dv.row, dv.col);
        const isNear = near.has(dv.id);
        const col = DEVICE_STATUS[dv.status].color;
        const a = s.devices * (s.coverage > 0.05 && !isNear ? 0.45 : 1);
        if (s.coverage > 0.01 && isNear) {
          ctx.globalAlpha = s.coverage * 0.9;
          ctx.fillStyle = 'rgba(134,192,214,.08)'; ctx.strokeStyle = 'rgba(134,192,214,.45)'; ctx.lineWidth = 1 * u;
          ctx.beginPath(); ctx.arc(x, y, cs * 3, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        }
        if (s.pulse > 0.01 && isNear && dv.status !== 'offline') {
          const p = this.reduced ? 0.5 : pulse(1.8, (dv.row + dv.col) * 0.07);
          ctx.globalAlpha = s.pulse * (1 - p);
          ctx.strokeStyle = C.mist; ctx.lineWidth = 1.5 * u;
          ctx.beginPath(); ctx.arc(x, y, 6 * u + p * cs * 2.6, 0, Math.PI * 2); ctx.stroke();
        }
        ctx.globalAlpha = a;
        ctx.fillStyle = '#0a0c0b'; ctx.strokeStyle = col; ctx.lineWidth = 1.5 * u;
        ctx.beginPath();
        if (dv.kind === 'camera_trap' || dv.kind === 'thermal_camera') ctx.rect(x - 4 * u, y - 4 * u, 8 * u, 8 * u);
        else ctx.arc(x, y, 4 * u, 0, Math.PI * 2);
        ctx.fill(); ctx.stroke();
        if (isNear && s.pulse > 0.3) label(`${dv.id} closer look requested (simulated)`, x + 9 * u, y, C.mist, 'left', s.pulse);
        else if (isNear && s.coverage > 0.3) label(dv.id, x + 9 * u, y, C.mist, 'left', s.coverage);
      }
      ctx.globalAlpha = 1;
    }

    // Wind field: short streaks advected along the wind direction
    if (s.wind > 0.01) {
      const to = ((d.params.wind_from_deg + 180) * Math.PI) / 180;
      const vx = Math.sin(to), vy = -Math.cos(to);
      const speed = this.reduced ? 0 : (dt / 1000) * (0.9 + d.now.wind_speed_m_s * 0.5);
      ctx.strokeStyle = 'rgba(236,233,225,.6)'; ctx.lineWidth = 1 * u; ctx.lineCap = 'round';
      for (const p of this.particles) {
        p.x += vx * speed; p.y += vy * speed; p.life += dt / 4200;
        if (p.life > 1 || p.x < 0 || p.y < 0 || p.x > NC || p.y > NR) { p.x = Math.random() * NC; p.y = Math.random() * NR; p.life = 0; }
        const [x, y] = this.P(p.y, p.x);
        const len = cs * 1.6;
        ctx.globalAlpha = s.wind * Math.sin(p.life * Math.PI) * 0.8;
        ctx.beginPath(); ctx.moveTo(x - vx * len, y - vy * len); ctx.lineTo(x, y); ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }

    // Routes and units
    if (s.units > 0.01) {
      if (s.routes > 0.01) {
        d.plan.assignments.forEach((as, i) => {
          const un = d.units.find((x) => x.id === as.unit_id), z = d.zones.find((x) => x.id === as.zone_id);
          if (!un || !z) return;
          const [x0, y0] = this.P(un.row, un.col), [x1, y1] = this.P(z.center[0], z.center[1]);
          const mx = (x0 + x1) / 2 - (y1 - y0) * 0.18, my = (y0 + y1) / 2 + (x1 - x0) * 0.18;
          const f = clamp01(s.routes * 1.6 - i * 0.18);
          if (f <= 0) return;
          const late = as.eta_min > 30;
          ctx.globalAlpha = s.units;
          ctx.strokeStyle = late ? C.red : C.mist; ctx.lineWidth = 1.75 * u; ctx.setLineDash(late ? [5 * u, 4 * u] : []);
          ctx.beginPath(); ctx.moveTo(x0, y0);
          const steps = 40;
          let ex = x0, ey = y0;
          for (let k = 1; k <= steps * f; k++) {
            const tt = k / steps;
            ex = (1 - tt) ** 2 * x0 + 2 * (1 - tt) * tt * mx + tt * tt * x1;
            ey = (1 - tt) ** 2 * y0 + 2 * (1 - tt) * tt * my + tt * tt * y1;
            ctx.lineTo(ex, ey);
          }
          ctx.stroke(); ctx.setLineDash([]);
          if (f >= 1) label(`${un.id} arrives in ${as.eta_min} min`, x1, y1 + 14 * u, late ? '#ff8f85' : C.mist, 'center', s.units);
        });
      }
      for (const un of d.units) {
        const [x, y] = this.P(un.row, un.col);
        const col = UNIT_STATUS[un.status].color;
        ctx.globalAlpha = s.units;
        ctx.beginPath(); ctx.moveTo(x, y - 6 * u); ctx.lineTo(x + 6 * u, y + 5 * u); ctx.lineTo(x - 6 * u, y + 5 * u); ctx.closePath();
        ctx.fillStyle = un.status === 'unavailable' ? '#0a0c0b' : col; ctx.strokeStyle = col; ctx.lineWidth = 1.5 * u;
        ctx.fill(); ctx.stroke();
        if (s.routes < 0.05) label(`${un.id} ${UNIT_STATUS[un.status].label.toLowerCase()}`, x + 10 * u, y, col, 'left', s.units * 0.9);
      }
      ctx.globalAlpha = 1;
    }

    // Fire lines under construction
    if (s.dispatch) {
      for (const dp of s.dispatch.list) {
        if (s.dispatch.t < dp.arrival_min) continue;
        const built = Math.min(dp.half_len, (s.dispatch.t - dp.arrival_min) / dp.build_min_per_cell);
        const a = (dp.axis_deg * Math.PI) / 180, ur = -Math.cos(a), uc = Math.sin(a);
        const [x0, y0] = this.P(dp.target[0] - ur * built, dp.target[1] - uc * built);
        const [x1, y1] = this.P(dp.target[0] + ur * built, dp.target[1] + uc * built);
        ctx.strokeStyle = C.mist; ctx.lineWidth = 3 * u; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
        const [tx, ty] = this.P(dp.target[0], dp.target[1]);
        label(dp.unit_id, tx + 8 * u, ty - 10 * u, C.mist);
      }
    }

    if (s.probe) {
      const [x, y] = this.P(s.probe[0], s.probe[1]);
      ctx.strokeStyle = C.ink; ctx.lineWidth = 1.5 * u;
      ctx.strokeRect(x - cs / 2 - 2, y - cs / 2 - 2, cs + 4, cs + 4);
      ctx.beginPath(); ctx.moveTo(x + cs / 2 + 2, y - cs / 2 - 2); ctx.lineTo(x + cs * 2.2, y - cs * 2.2); ctx.stroke();
      label(`Cell ${s.probe[0]}, ${s.probe[1]}`, x + cs * 2.2 + 4, y - cs * 2.2, C.ink);
    }
    if (s.ignition) {
      const [x, y] = this.P(s.ignition[0], s.ignition[1]);
      ctx.strokeStyle = C.ink; ctx.lineWidth = 1.5 * u;
      ctx.beginPath(); ctx.arc(x, y, 7 * u, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x - 12 * u, y); ctx.lineTo(x - 4 * u, y); ctx.moveTo(x + 4 * u, y); ctx.lineTo(x + 12 * u, y);
      ctx.moveTo(x, y - 12 * u); ctx.lineTo(x, y - 4 * u); ctx.moveTo(x, y + 4 * u); ctx.lineTo(x, y + 12 * u); ctx.stroke();
      label('Ignition', x + 14 * u, y - 12 * u, C.ink);
    }
    if (queued.length) this.placeLabels(ctx, queued, mono(12, 600));
  }

  /** Draw flat labels without overlaps. Later labels (ignition, cell probe, crews) matter more, so they
   *  are placed first; a label that would collide moves a line up or down, or is left out. */
  private placeLabels(ctx: CanvasRenderingContext2D, labels: PaintLabel[], font: string) {
    ctx.font = font; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    const placed: [number, number, number, number][] = [];
    const free = (b: [number, number, number, number]) => !placed.some((p) => b[0] < p[2] + 3 && b[2] + 3 > p[0] && b[1] < p[3] + 1 && b[3] + 1 > p[1]);
    for (let i = labels.length - 1; i >= 0; i--) {
      const q = labels[i];
      let w = this.widths.get(q.text);
      if (w === undefined) this.widths.set(q.text, (w = ctx.measureText(q.text).width));
      let bx = q.align === 'left' ? q.x : q.align === 'center' ? q.x - w / 2 : q.x - w;
      // Things off the map have no label. At its edges a label turns to the other side of its marker and stays whole.
      if (q.x < -4 || q.x > this.w + 4 || q.y < -4 || q.y > this.h + 16) continue;
      if (q.align === 'left' && bx + w + 12 > this.w) bx = q.x - 20 - w;
      bx = Math.max(12, Math.min(this.w - w - 12, bx));
      const qy = Math.max(15, Math.min(this.h - 15, q.y));
      let y: number | null = null;
      for (const dy of [0, -24, 24]) {
        const v = qy + dy;
        if (v > 11 && v < this.h - 11 && free([bx - 8, v - 11, bx + w + 8, v + 11])) { y = v; break; }
      }
      if (y === null) continue;
      placed.push([bx - 8, y - 11, bx + w + 8, y + 11]);
      ctx.globalAlpha = Math.min(1, q.alpha * 1.8); // a label is either there or not: half-clear ones are hard to read on a photo
      ctx.fillStyle = 'rgba(12,14,15,.9)';
      ctx.beginPath(); ctx.roundRect(bx - 8, y - 11, w + 16, 22, 8); ctx.fill();
      ctx.fillStyle = q.color;
      ctx.fillText(q.text, bx, y + 0.5);
    }
    ctx.globalAlpha = 1;
  }

  /** The relief takes a third of a second to make, and the photo has the light in it already: only build it when it is drawn. */
  private hillLight() {
    if (this.relief === undefined) {
      try { this.relief = reliefOverlay(this.d.terrain); } catch { this.relief = null; }
    }
    return this.relief;
  }

  /**
   * What the 3D stage lays over the ground, and how strongly right now. Fading one layer into the next there costs the
   * graphics card next to nothing; painting the whole ground again for every bit of it took 19 ms, thirty times a second.
   */
  parts() {
    const g = this.photo ? ['#1d2426', 0.3] as const : ['#5c6256', this.groundSat ? 0.12 : 1] as const;
    const { terrain, veg, moist } = this.layers;
    return { terrain: enlarge(terrain), veg: enlarge(veg), moist: enlarge(moist), grain: this.grain, tint: g[0], tintAmt: g[1] };
  }
  /** The risk layer as far as it has been revealed, or null if that has not changed since the last time. */
  riskPart(): HTMLCanvasElement | null {
    const before = this.dynKey, cv = this.riskLayer(this.scene.riskReveal);
    return this.dynKey === before ? null : enlarge(cv, true);
  }
  /** The grain goes over the data colours only: the photo has its own. */
  get grainAmt() {
    const s = this.scene;
    return this.grain ? 0.75 * Math.min(1, (this.photo ? 0 : s.shade + s.sat) + s.veg + s.moist + s.terrain + s.risk) : 0;
  }

  private riskLayer(reveal: number) {
    const key = reveal.toFixed(3);
    if (key === this.dynKey) return this.dyn;
    this.dynKey = key;
    const ctx = this.dyn.getContext('2d')!;
    const img = ctx.createImageData(NC, NR);
    const { risks, riskRank } = this.d;
    for (let i = 0; i < NR * NC; i++) {
      const vis = clamp01((reveal - riskRank[i]) * 12);
      if (vis <= 0) continue;
      const c = ramp(RISK_RAMP, risks[i].score);
      const a = Math.max(0.10, clamp01((risks[i].score - 0.36) / 0.12));
      img.data.set([c[0], c[1], c[2], 245 * vis * a], i * 4);
    }
    ctx.putImageData(img, 0, 0);
    return this.dyn;
  }

  private spreadLayer(arrival: Float64Array, t: number) {
    const key = `${t.toFixed(1)}|${arrival.length}|${arrival[0]}|${arrival[2080]}`;
    if (key === this.spreadKey && (this.spreadCv as HTMLCanvasElement & { src?: Float64Array }).src === arrival) return this.spreadCv;
    this.spreadKey = key;
    (this.spreadCv as HTMLCanvasElement & { src?: Float64Array }).src = arrival;
    const ctx = this.spreadCv.getContext('2d')!;
    const img = ctx.createImageData(NC, NR);
    const front = hex('#f6c36a'), burning = hex('#ff6b1a'), burnt = hex('#4a1d14');
    for (let i = 0; i < NR * NC; i++) {
      const a = arrival[i];
      if (!(a <= t)) continue;
      const age = t - a;
      const c = age < 18 ? front : age < 70 ? mixc(front, burning, (age - 18) / 52) : mixc(burning, burnt, clamp01((age - 70) / 140));
      img.data.set([c[0], c[1], c[2], age < 18 ? 250 : 225], i * 4);
    }
    ctx.putImageData(img, 0, 0);
    return this.spreadCv;
  }
}
