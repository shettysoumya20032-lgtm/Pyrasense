// ForestStage: a canvas renderer for the study grid (size from config.GRID).
// Every visual in the story is a mix of these layers, driven by a Scene object.
// It redraws only when the scene changes, and loops only while something is
// animating (pulses, wind) and the canvas is on screen.
import { GRID } from '../config';
import type { Dispatch } from '../utils/spread';
import { C, DEVICE_STATUS, elevationRange, LANDCOVER_COLOR, UNIT_STATUS } from '../theme';
import type { StoryData } from './data';

const NR = GRID.rows, NC = GRID.cols;
const NMAX = Math.max(NR, NC);

export interface Scene {
  shade: number; sat: number; veg: number; moist: number; terrain: number;
  risk: number; riskReveal: number; conf: number;
  ranges: number; tracks: number; anomaly: number;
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
  ranges: 0, tracks: 0, anomaly: 0, devices: 0, coverage: 0, pulse: 0, wind: 0,
  zones: 0, uncovered: 0, assets: 0, units: 0, routes: 0,
  spread: null, dispatch: null, ignition: null, probe: null, cam: { x: NC / 2, y: NR / 2, z: 1 }, labels: 1,
};

type RGB = [number, number, number];
const hex = (h: string): RGB => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const mixc = (a: RGB, b: RGB, t: number): RGB => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

function ramp(stops: [number, string][], v: number): RGB {
  const s = stops.map(([k, c]) => [k, hex(c)] as const);
  if (v <= s[0][0]) return s[0][1];
  for (let i = 1; i < s.length; i++) if (v <= s[i][0]) return mixc(s[i - 1][1], s[i][1], (v - s[i - 1][0]) / (s[i][0] - s[i - 1][0]));
  return s[s.length - 1][1];
}
const RISK_RAMP: [number, string][] = [[0.25, '#3f5a3d'], [0.46, '#6a8a62'], [0.58, '#cdb458'], [0.7, '#e27840'], [0.82, '#d9493a']];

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

export class StageRenderer {
  private ctx: CanvasRenderingContext2D;
  private layers: Record<'shade' | 'sat' | 'veg' | 'moist' | 'terrain', HTMLCanvasElement>;
  private dyn = document.createElement('canvas');
  private dynKey = '';
  private spreadCv = document.createElement('canvas');
  private spreadKey = '';
  private hatch: CanvasPattern | null = null;
  scene: Scene = { ...EMPTY };
  private cam = { ...EMPTY.cam };
  private w = 0; private h = 0; private dpr = 1;
  private raf = 0;
  private visible = true;
  private reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  private time = 0;
  private particles: { x: number; y: number; life: number }[] = [];
  private ro: ResizeObserver;
  private io: IntersectionObserver;

  constructor(private canvas: HTMLCanvasElement, private d: StoryData) {
    this.ctx = canvas.getContext('2d')!;
    const t = d.terrain, sh = d.shade;
    const [eLo, eHi] = elevationRange(t); // colour ramp follows this study area's own height range
    const shadeOf = (i: number) => 0.45 + 0.75 * sh[i];
    this.layers = {
      shade: makeLayer((i) => { const v = 14 + 34 * sh[i]; return [v * 0.92, v, v * 0.9, 255]; }),
      // A pseudo true-colour composite: land cover tinted by hillshade, desaturated.
      sat: makeLayer((i) => {
        const base = mixc(hex(LANDCOVER_COLOR[t[i].land_cover]), [52, 60, 48], 0.35);
        const s = shadeOf(i);
        return [base[0] * s, base[1] * s, base[2] * s, 255];
      }),
      veg: makeLayer((i) => {
        const c = t[i];
        const tint = c.land_cover === 'tree' || c.land_cover === 'shrub' || c.land_cover === 'grass'
          ? mixc(mixc(hex('#2c4a31'), hex('#62804f'), c.shrub_fraction + c.grass_fraction * 0.4), hex('#b4a96a'), c.grass_fraction * 0.85)
          : c.land_cover === 'water' ? hex('#24384a') : hex('#3a3b36');
        const s = 0.78 + 0.3 * sh[i];
        return [tint[0] * s, tint[1] * s, tint[2] * s, 255];
      }),
      moist: makeLayer((i) => {
        const c = t[i];
        if (c.land_cover === 'water') return [61, 111, 158, 255];
        const m = c.soil_moisture; // dry < .12 < damp < .2 < wet
        const col = ramp([[0.08, '#a3875a'], [0.12, '#8c7f5e'], [0.16, '#5a7377'], [0.22, '#3f6f9a'], [0.28, '#5b93d8']], m);
        const s = 0.85 + 0.2 * sh[i];
        return [col[0] * s, col[1] * s, col[2] * s, 255];
      }),
      terrain: makeLayer((i) => {
        const e = (t[i].elevation_m - eLo) / (eHi - eLo);
        const col = ramp([[0, '#1c2a22'], [0.35, '#3a4b3b'], [0.7, '#77775c'], [1, '#c6bfa6']], e);
        const s = 0.35 + 0.95 * sh[i];
        return [col[0] * s, col[1] * s, col[2] * s, 255];
      }),
    };
    this.dyn.width = NC; this.dyn.height = NR;
    this.spreadCv.width = NC; this.spreadCv.height = NR;
    const hp = document.createElement('canvas');
    hp.width = hp.height = 7;
    const hc = hp.getContext('2d')!;
    hc.strokeStyle = 'rgba(236,232,223,.42)'; hc.lineWidth = 1;
    hc.beginPath(); hc.moveTo(0, 7); hc.lineTo(7, 0); hc.stroke();
    this.hatch = this.ctx.createPattern(hp, 'repeat');
    for (let i = 0; i < 140; i++) this.particles.push({ x: Math.random() * NC, y: Math.random() * NR, life: Math.random() });

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas);
    this.io = new IntersectionObserver(([e]) => { this.visible = e.isIntersecting; if (this.visible) this.request(); });
    this.io.observe(canvas);
    this.resize();
  }

  destroy() { cancelAnimationFrame(this.raf); this.ro.disconnect(); this.io.disconnect(); }

  set(s: Partial<Scene>) { this.scene = { ...this.scene, ...s }; this.request(); }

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

  private request() { if (!this.raf) this.raf = requestAnimationFrame((t) => this.frame(t)); }

  private animating() {
    const s = this.scene;
    const camMoving = Math.abs(this.cam.x - s.cam.x) + Math.abs(this.cam.y - s.cam.y) + Math.abs(this.cam.z - s.cam.z) > 0.01;
    if (camMoving) return true;
    return !this.reduced && this.visible && (s.pulse > 0.01 || s.anomaly > 0.01 || s.wind > 0.01 || s.uncovered > 0.01);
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

  private cellSize() { return (Math.max(this.w, this.h) / NMAX) * 1.04 * this.cam.z; }
  private P(r: number, c: number): [number, number] {
    const cs = this.cellSize();
    return [this.w / 2 + (c + 0.5 - this.cam.x) * cs, this.h / 2 + (r + 0.5 - this.cam.y) * cs];
  }

  private draw(dt: number) {
    const { ctx, scene: s, d } = this;
    const cs = this.cellSize();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = '#070807';
    ctx.fillRect(0, 0, this.w, this.h);

    // Raster layers, in grid space.
    ctx.save();
    ctx.translate(this.w / 2 - this.cam.x * cs, this.h / 2 - this.cam.y * cs);
    ctx.scale(cs, cs);
    const raster = (cv: CanvasImageSource, a: number, smooth: boolean) => {
      if (a <= 0.003) return;
      ctx.globalAlpha = a; ctx.imageSmoothingEnabled = smooth; ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(cv, 0, 0, NC, NR);
    };
    raster(this.layers.shade, s.shade, true);
    raster(this.layers.sat, s.sat, true);
    raster(this.layers.terrain, s.terrain, true);
    raster(this.layers.veg, s.veg, false);
    raster(this.layers.moist, s.moist, true);
    if (s.risk > 0.003) raster(this.riskLayer(s.riskReveal), s.risk, false);
    if (s.conf > 0.003 && this.hatch) {
      ctx.globalAlpha = s.conf;
      this.hatch.setTransform(new DOMMatrix().scale(1 / cs));
      ctx.fillStyle = this.hatch;
      for (const r of d.risks) if (r.confidence !== 'high') ctx.fillRect(r.col, r.row, 1, 1);
      ctx.globalAlpha = s.conf * 0.5;
      for (const r of d.risks) if (r.confidence === 'low') ctx.fillRect(r.col, r.row, 1, 1);
    }
    if (s.spread) raster(this.spreadLayer(s.spread.arrival, s.spread.t), 1, false);
    ctx.restore();
    ctx.globalAlpha = 1;

    const mono = (size = 10.5, weight = 500) => `${weight} ${size}px "Geist Mono Variable", ui-monospace, monospace`;
    const label = (text: string, x: number, y: number, color: string = C.ink, align: CanvasTextAlign = 'left', alpha = 1) => {
      if (s.labels < 0.05 || alpha <= 0.02) return;
      ctx.globalAlpha = alpha * s.labels;
      ctx.font = mono();
      const w = ctx.measureText(text).width;
      const bx = align === 'left' ? x : align === 'center' ? x - w / 2 : x - w;
      ctx.fillStyle = 'rgba(8,9,8,.78)';
      ctx.beginPath(); ctx.roundRect(bx - 5, y - 9, w + 10, 17, 4); ctx.fill();
      ctx.fillStyle = color; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillText(text, bx, y);
      ctx.globalAlpha = 1;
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
        ctx.setLineDash([4, 4]); ctx.lineWidth = 1;
        ctx.strokeStyle = 'rgba(236,232,223,.55)';
        ctx.strokeRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
        ctx.setLineDash([]);
        if (unc && s.uncovered > 0.01) {
          const p = this.reduced ? 0.5 : pulse(2.2);
          ctx.globalAlpha = s.uncovered * (0.35 + 0.5 * (1 - p));
          ctx.fillStyle = 'rgba(217,73,58,.16)';
          ctx.fillRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
          ctx.globalAlpha = s.uncovered;
          ctx.strokeStyle = C.red; ctx.lineWidth = 1.5; ctx.setLineDash([6, 4]);
          ctx.strokeRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
          ctx.setLineDash([]);
        }
        label(unc && s.uncovered > 0.3 ? `${z.name} · NO UNIT ≤ 30 MIN` : z.name, b.x0, b.y0 - 12, unc && s.uncovered > 0.3 ? '#f08a7c' : C.mute, 'left', s.zones);
      }
      ctx.globalAlpha = 1;
    }

    // Assets
    if (s.assets > 0.01) {
      for (const a of d.assets) {
        const b = bbox(a.cells);
        const lost = s.dispatch?.arrival ? a.cells.some(([r, c]) => s.dispatch!.arrival![r * NC + c] <= s.dispatch!.t) : false;
        ctx.globalAlpha = s.assets;
        ctx.strokeStyle = lost ? C.red : C.asset; ctx.lineWidth = 1.25;
        ctx.strokeRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
        label(lost ? `${a.name} · reached` : a.name, (b.x0 + b.x1) / 2, b.y1 + 12, lost ? '#f08a7c' : C.asset, 'center', s.assets);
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
        ctx.fillStyle = lead ? 'rgba(228,168,74,.07)' : 'rgba(236,232,223,.04)'; ctx.fill();
        ctx.setLineDash([3, 4]); ctx.lineWidth = 1; ctx.strokeStyle = lead ? 'rgba(228,168,74,.8)' : 'rgba(236,232,223,.4)'; ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.globalAlpha = 1;
    }

    // Movement tracks, drawn progressively
    if (s.tracks > 0.01) {
      for (const an of d.anomalies) {
        const lead = an.id === d.lead.id;
        const hi = lead && s.anomaly > 0.05;
        const pts = an.track.map(([r, c]) => this.P(r, c));
        const n = (pts.length - 1) * clamp01(s.tracks);
        ctx.globalAlpha = hi ? 1 : 0.75;
        ctx.strokeStyle = hi ? C.amber : 'rgba(236,232,223,.7)';
        ctx.lineWidth = hi ? 2.25 : 1.25; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
        let head = pts[0];
        for (let i = 1; i <= Math.ceil(n); i++) {
          const f = Math.min(1, n - (i - 1));
          head = [lerp(pts[i - 1][0], pts[i][0], f), lerp(pts[i - 1][1], pts[i][1], f)];
          ctx.lineTo(head[0], head[1]);
        }
        ctx.stroke();
        ctx.fillStyle = hi ? C.amber : C.ink;
        ctx.beginPath(); ctx.arc(head[0], head[1], hi ? 4 : 2.5, 0, Math.PI * 2); ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    // Anomaly highlight
    if (s.anomaly > 0.01) {
      const [x, y] = this.P(d.lead.location.row, d.lead.location.col);
      const base = cs * 3.2;
      for (let i = 0; i < 2; i++) {
        const p = this.reduced ? 0.4 : pulse(2.6, i * 1.3);
        ctx.globalAlpha = s.anomaly * (1 - p) * 0.8;
        ctx.strokeStyle = C.amber; ctx.lineWidth = 1.25;
        ctx.beginPath(); ctx.arc(x, y, base * (0.6 + p * 1.1), 0, Math.PI * 2); ctx.stroke();
      }
      ctx.globalAlpha = 1;
      label(`${d.lead.id} · MOVEMENT ANOMALY ${d.lead.anomaly_score.toFixed(2)}`, x + base * 0.75, y - base * 0.75, C.amber, 'left', s.anomaly);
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
          ctx.fillStyle = 'rgba(98,198,211,.07)'; ctx.strokeStyle = 'rgba(98,198,211,.4)'; ctx.lineWidth = 1;
          ctx.beginPath(); ctx.arc(x, y, cs * 3, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        }
        if (s.pulse > 0.01 && isNear && dv.status !== 'offline') {
          const p = this.reduced ? 0.5 : pulse(1.8, (dv.row + dv.col) * 0.07);
          ctx.globalAlpha = s.pulse * (1 - p);
          ctx.strokeStyle = C.cyan; ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.arc(x, y, 6 + p * cs * 2.6, 0, Math.PI * 2); ctx.stroke();
        }
        ctx.globalAlpha = a;
        ctx.fillStyle = '#070807'; ctx.strokeStyle = col; ctx.lineWidth = 1.5;
        ctx.beginPath();
        if (dv.kind === 'camera_trap' || dv.kind === 'thermal_camera') ctx.rect(x - 4, y - 4, 8, 8);
        else ctx.arc(x, y, 4, 0, Math.PI * 2);
        ctx.fill(); ctx.stroke();
        if (isNear && s.pulse > 0.3) label(`${dv.id} · REQUESTED (SIM)`, x + 9, y, C.cyan, 'left', s.pulse);
        else if (isNear && s.coverage > 0.3) label(dv.id, x + 9, y, C.cyan, 'left', s.coverage);
      }
      ctx.globalAlpha = 1;
    }

    // Wind field: short streaks advected along the wind direction
    if (s.wind > 0.01) {
      const to = ((d.params.wind_from_deg + 180) * Math.PI) / 180;
      const vx = Math.sin(to), vy = -Math.cos(to);
      const speed = this.reduced ? 0 : (dt / 1000) * (0.9 + d.now.wind_speed_m_s * 0.5);
      ctx.strokeStyle = 'rgba(236,232,223,.55)'; ctx.lineWidth = 1; ctx.lineCap = 'round';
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
          const u = d.units.find((x) => x.id === as.unit_id), z = d.zones.find((x) => x.id === as.zone_id);
          if (!u || !z) return;
          const [x0, y0] = this.P(u.row, u.col), [x1, y1] = this.P(z.center[0], z.center[1]);
          const mx = (x0 + x1) / 2 - (y1 - y0) * 0.18, my = (y0 + y1) / 2 + (x1 - x0) * 0.18;
          const f = clamp01(s.routes * 1.6 - i * 0.18);
          if (f <= 0) return;
          const late = as.eta_min > 30;
          ctx.globalAlpha = s.units;
          ctx.strokeStyle = late ? C.red : C.cyan; ctx.lineWidth = 1.75; ctx.setLineDash(late ? [5, 4] : []);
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
          if (f >= 1) label(`${u.id} → ETA ${as.eta_min} min`, x1, y1 + 14, late ? '#f08a7c' : C.cyan, 'center', s.units);
        });
      }
      for (const u of d.units) {
        const [x, y] = this.P(u.row, u.col);
        const col = UNIT_STATUS[u.status].color;
        ctx.globalAlpha = s.units;
        ctx.beginPath(); ctx.moveTo(x, y - 6); ctx.lineTo(x + 6, y + 5); ctx.lineTo(x - 6, y + 5); ctx.closePath();
        ctx.fillStyle = u.status === 'unavailable' ? '#070807' : col; ctx.strokeStyle = col; ctx.lineWidth = 1.5;
        ctx.fill(); ctx.stroke();
        if (s.routes < 0.05) label(`${u.id} · ${UNIT_STATUS[u.status].label}`, x + 10, y, col, 'left', s.units * 0.9);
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
        ctx.strokeStyle = C.cyan; ctx.lineWidth = 3; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
        const [tx, ty] = this.P(dp.target[0], dp.target[1]);
        label(dp.unit_id, tx + 8, ty - 10, C.cyan);
      }
    }

    if (s.probe) {
      const [x, y] = this.P(s.probe[0], s.probe[1]);
      ctx.strokeStyle = C.ink; ctx.lineWidth = 1.5;
      ctx.strokeRect(x - cs / 2 - 2, y - cs / 2 - 2, cs + 4, cs + 4);
      ctx.beginPath(); ctx.moveTo(x + cs / 2 + 2, y - cs / 2 - 2); ctx.lineTo(x + cs * 2.2, y - cs * 2.2); ctx.stroke();
      label(`CELL ${s.probe[0]}, ${s.probe[1]}`, x + cs * 2.2 + 4, y - cs * 2.2, C.ink);
    }
    if (s.ignition) {
      const [x, y] = this.P(s.ignition[0], s.ignition[1]);
      ctx.strokeStyle = C.ink; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(x, y, 7, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x - 12, y); ctx.lineTo(x - 4, y); ctx.moveTo(x + 4, y); ctx.lineTo(x + 12, y);
      ctx.moveTo(x, y - 12); ctx.lineTo(x, y - 4); ctx.moveTo(x, y + 4); ctx.lineTo(x, y + 12); ctx.stroke();
      label('IGNITION', x + 14, y - 12, C.ink);
    }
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
      img.data.set([c[0], c[1], c[2], 235 * vis], i * 4);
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
    const front = hex('#f6c36a'), burning = hex('#e27840'), burnt = hex('#4a1d14');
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
