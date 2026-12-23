// Markers and names over the 3D picture, drawn on a flat canvas: a round picture where a group of animals is, a dot where
// they would crowd each other, and the names of towns, peaks and lakes.
import { SPECIES } from '../species';
import type { Group } from '../wildlife';

/** A group of animals as seen from the camera. */
export interface Spot {
  g: Group;
  /** CSS pixels on the picture; on: in view and not hidden by a hill */
  sx: number; sy: number; on: boolean;
  /** metres from the eye, height of one animal on the picture in pixels */
  d: number; px: number;
  /** has left its usual ground */
  unusual: boolean;
  /** passes the filter */
  shown: boolean;
  /** drawn size (0 dot, 1 picture) and opacity; both follow slowly so that nothing flickers */
  big: number; alpha: number;
}
export interface Mark {
  name: string; note?: string; kind: 'town' | 'village' | 'peak' | 'lake' | 'reserve';
  x: number; y: number; z: number;
  sx: number; sy: number; on: boolean; d: number; alpha: number;
}

const INK = '#eef2f6', DARK = 'rgba(9, 15, 20, .82)', AMBER = '#fac547';
const FONT = '"IBM Plex Sans", system-ui, sans-serif';
const COLS = 10, CELL = 96;
/** metres from the eye up to which a name is worth showing */
const REACH: Record<Mark['kind'], number> = { town: 1e9, village: 26000, peak: 34000, lake: 30000, reserve: 1e9 };
const WEIGHT: Record<Mark['kind'], number> = { town: 3, peak: 2, lake: 1, village: 1, reserve: 0 };
const COLOUR: Record<Mark['kind'], string> = { town: INK, village: '#d5dce3', peak: INK, lake: '#a9d0f5', reserve: '#a5e3b6' };

export class Overlay {
  private c: CanvasRenderingContext2D;
  private faces = new Map<string, HTMLCanvasElement>();
  private atlas: CanvasImageSource | null = null;
  private w = 1; private h = 1; private dpr = 1;
  private accent = '#8fc1ff';
  /** radius of a picture, CSS pixels */
  r = 15;
  private shown: Spot[] = [];

  constructor(private canvas: HTMLCanvasElement) {
    this.c = canvas.getContext('2d')!;
    const a = getComputedStyle(canvas).getPropertyValue('--color-accent').trim();
    if (a) this.accent = a;
  }
  /** pictures of the animals' heads, in the order of the species list */
  setFaces(img: CanvasImageSource) { this.atlas = img; this.faces.clear(); }
  size(w: number, h: number, dpr: number) {
    this.w = w; this.h = h; this.dpr = Math.min(2, dpr); this.faces.clear();
    this.canvas.width = Math.round(w * this.dpr); this.canvas.height = Math.round(h * this.dpr);
  }

  /** One species' round picture with its ring, drawn once and then copied. */
  private face(i: number, ring: string, r: number, thick: number): HTMLCanvasElement {
    const k = `${i}${ring}${r}`;
    let f = this.faces.get(k);
    if (f) return f;
    f = document.createElement('canvas');
    const s = Math.ceil((r + 3) * 2 * this.dpr), c = f.getContext('2d')!;
    f.width = f.height = s;
    c.scale(this.dpr, this.dpr); c.translate(r + 3, r + 3);
    c.beginPath(); c.arc(0, 0, r + 1.4, 0, 7); c.fillStyle = 'rgba(9, 15, 20, .55)'; c.fill();
    c.save(); c.beginPath(); c.arc(0, 0, r - thick * 0.4, 0, 7); c.clip();
    c.fillStyle = '#5b6b58'; c.fillRect(-r, -r, r * 2, r * 2);
    if (this.atlas) { c.imageSmoothingQuality = 'high'; c.drawImage(this.atlas, (i % COLS) * CELL, Math.floor(i / COLS) * CELL, CELL, CELL, -r, -r, r * 2, r * 2); }
    c.restore();
    c.beginPath(); c.arc(0, 0, r - thick / 2, 0, 7); c.lineWidth = thick; c.strokeStyle = ring; c.stroke();
    this.faces.set(k, f);
    return f;
  }

  draw(spots: Spot[], marks: Mark[], o: { chosen: Group | null; hover: Group | null; names: boolean; pins: boolean; dt: number; jump: boolean }) {
    const c = this.c, k = o.jump ? 1 : 1 - Math.exp(-o.dt * 9), R = this.r;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.clearRect(0, 0, this.w, this.h);
    const boxes = [0, this.h - 22, this.w, this.h]; // the line with the credits stays free
    const free = (x0: number, y0: number, x1: number, y1: number) => { for (let i = 0; i < boxes.length; i += 4) if (x0 < boxes[i + 2] && x1 > boxes[i] && y0 < boxes[i + 3] && y1 > boxes[i + 1]) return false; return true; };
    const at = (s: Spot) => s.sy - R - 7;

    // names first, so that pictures of animals make room for the towns
    const texts: [Mark, number, number, number][] = [];
    if (o.names) {
      const list = marks.filter((m) => m.on && m.d < REACH[m.kind] && (m.kind !== 'reserve' || m.d > 9000)).sort((a, b) => WEIGHT[b.kind] - WEIGHT[a.kind] || a.d - b.d);
      for (const m of list) {
        c.font = `${m.kind === 'town' ? 600 : 500} ${m.kind === 'town' ? 13.5 : 12.5}px ${FONT}`;
        const w = c.measureText(m.name).width / 2 + 4, h = m.note ? 14 : 9;
        if (!free(m.sx - w, m.sy - h - 8, m.sx + w, m.sy + 2)) { m.alpha += (0 - m.alpha) * k; if (m.alpha > 0.03) texts.push([m, m.sx, m.sy, w]); continue; }
        boxes.push(m.sx - w, m.sy - h - 8, m.sx + w, m.sy + 2);
        m.alpha += (1 - m.alpha) * k; texts.push([m, m.sx, m.sy, w]);
      }
    }
    for (const m of marks) if (!texts.some((t) => t[0] === m)) m.alpha = 0;

    // which groups get a picture: chosen ones, then rare and near animals, and those that had one before
    const score = (s: Spot) => (s.g === o.chosen ? 1e4 : 0) + (s.g === o.hover ? 5e3 : 0) + (s.unusual ? 400 : 0) + s.g.sp.rank + ((s.g.seed % 997) / 997) * 55 + (s.big > 0.5 ? 30 : 0) - Math.log2(Math.max(1, s.d / 800)) * 7;
    this.shown = [];
    const seen: [Spot, number][] = [];
    for (const s of spots) if (s.on && s.shown && o.pins) seen.push([s, score(s)]); else { s.alpha = o.jump ? 0 : s.alpha * (1 - k); s.big = o.jump ? 0 : s.big; if (s.alpha > 0.04 && s.on) this.shown.push(s); }
    seen.sort((a, b) => b[1] - a[1]);
    const fit = new Set<Spot>(), kinds = new Set<string>(), most = Math.max(24, (this.w * this.h) / 24000);
    const take = (s: Spot, gap: number) => {
      const main = s.g === o.chosen || s.g === o.hover, r = R * 0.86, q = r + gap, y = at(s);
      // close up the animals themselves are to be seen; their markers would only hide them
      if (fit.has(s) || (!main && (s.px > 24 || fit.size >= most || !free(s.sx - q, y - q, s.sx + q, y + q)))) return;
      boxes.push(s.sx - r, y - r, s.sx + r, y + r); fit.add(s); kinds.add(s.g.sp.id);
    };
    // one of each species first, then others with more room around them
    for (const [s] of seen) if (s.g === o.chosen || s.g === o.hover) take(s, 0);
    for (const [s] of seen) if (!kinds.has(s.g.sp.id)) take(s, 7);
    for (const [s] of seen) take(s, 22);
    for (const [s] of seen) {
      const near = s.px > 24 && s.g !== o.chosen && s.g !== o.hover, fits = fit.has(s);
      s.big += ((fits ? 1 : 0) - s.big) * k;
      s.alpha += ((near || (s.g === o.chosen && s.px > 24) ? 0 : 1) - s.alpha) * k;
      if (s.alpha > 0.03) this.shown.push(s);
    }
    this.shown.sort((a, b) => a.big - b.big || b.d - a.d);

    for (const s of this.shown) {
      const main = s.g === o.chosen, ring = main ? this.accent : s.unusual ? AMBER : INK;
      if (s.big < 0.5) {
        const r = 2.4 + s.big * 3;
        c.globalAlpha = s.alpha * 0.85;
        c.beginPath(); c.arc(s.sx, s.sy, r + 1.1, 0, 7); c.fillStyle = DARK; c.fill();
        c.beginPath(); c.arc(s.sx, s.sy, r, 0, 7); c.fillStyle = ring; c.fill();
        continue;
      }
      const e = (s.big - 0.5) * 2, r = main ? R + 5 : R, y = s.sy - 7 - r, f = this.face(SPECIES.indexOf(s.g.sp), ring, r, main ? 2.6 : s.unusual ? 2.4 : 1.6), q = (r + 3) * (0.55 + 0.45 * e);
      c.globalAlpha = s.alpha * Math.min(1, e * 1.6);
      c.beginPath(); c.moveTo(s.sx - 4.2, y + r - 1.5); c.lineTo(s.sx, s.sy); c.lineTo(s.sx + 4.2, y + r - 1.5); c.fillStyle = ring; c.fill();
      c.drawImage(f, s.sx - q, y - q, q * 2, q * 2);
    }

    c.textAlign = 'center'; c.lineJoin = 'round';
    for (const [m, x, y] of texts) {
      const big = m.kind === 'town';
      c.globalAlpha = m.alpha; c.strokeStyle = 'rgba(9, 15, 20, .72)'; c.lineWidth = 3.4;
      let by = y - 6;
      if (m.note) { c.font = `400 11.5px ${FONT}`; c.fillStyle = COLOUR[m.kind]; c.strokeText(m.note, x, by); c.fillText(m.note, x, by); by -= 14; }
      c.font = `${big ? 600 : 500} ${big ? 13.5 : 12.5}px ${FONT}`; c.fillStyle = COLOUR[m.kind];
      c.strokeText(m.name, x, by); c.fillText(m.name, x, by);
      if (m.kind !== 'reserve') { c.beginPath(); c.arc(x, y, 2, 0, 7); c.fillStyle = DARK; c.lineWidth = 2; c.stroke(); c.fillStyle = COLOUR[m.kind]; c.fill(); }
    }
    c.globalAlpha = 1;
  }

  /** A label for the animal or marker under the pointer. y: its upper edge. */
  tag(x: number, y: number, title: string, line: string, chosen: boolean) {
    const c = this.c;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0); c.globalAlpha = 1;
    c.font = `600 13px ${FONT}`;
    const a = c.measureText(title).width;
    c.font = `400 12px ${FONT}`;
    const w = Math.max(a, c.measureText(line).width) + 22, h = 42, X = Math.min(this.w - w - 8, Math.max(8, x - w / 2)), Y = Math.max(8, y - h - 6);
    c.beginPath(); c.roundRect(X, Y, w, h, 11); c.fillStyle = 'rgba(17, 24, 30, .94)'; c.fill(); c.lineWidth = 1; c.strokeStyle = chosen ? this.accent : 'rgba(238, 242, 246, .14)'; c.stroke();
    c.textAlign = 'left'; c.fillStyle = INK; c.font = `600 13px ${FONT}`; c.fillText(title, X + 11, Y + 18);
    c.fillStyle = '#b9c2cb'; c.font = `400 12px ${FONT}`; c.fillText(line, X + 11, Y + 33);
  }

  /** The marker at a point of the picture. */
  hit(x: number, y: number, slack = 3): Spot | null {
    let best: Spot | null = null, bd = 1e9;
    for (const s of this.shown) {
      if (s.alpha < 0.3 || !s.on || !s.shown) continue;
      const big = s.big > 0.5, d = Math.hypot(x - s.sx, y - (big ? s.sy - 7 - this.r : s.sy)), lim = (big ? this.r : 5) + slack;
      if (d < lim && d - (big ? 8 : 0) < bd) { bd = d - (big ? 8 : 0); best = s; }
    }
    return best;
  }
}
