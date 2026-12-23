// Markers and labels over the 3D fire view, drawn on a flat canvas: units, cameras, herds, alerts, places. What matters more
// or is closer goes first; markers that would cover another one shrink to a dot. A label looks for a free place round its
// marker and waits when there is none; one that must be read then goes over less important badges, as on the 2D map.
const FONT = '"IBM Plex Sans", system-ui, sans-serif', INK = '#eef2f6', PILL = 'rgba(17, 24, 30, .92)';

// Lucide icons (ISC licence), 24 x 24, stroked. The 2D map's markers use them too (components/maps/pinHtml.ts).
export const ICONS = {
  engine: ['M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2', 'M15 18H9', 'M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-3.48-4.35A1 1 0 0 0 17.52 8H14', 'M19 18a2 2 0 1 1-4 0 2 2 0 0 1 4 0', 'M9 18a2 2 0 1 1-4 0 2 2 0 0 1 4 0'],
  tanker: ['M7 16.3c2.2 0 4-1.83 4-4.05 0-1.16-.57-2.26-1.71-3.19S7.29 6.75 7 5.3c-.29 1.45-1.14 2.84-2.29 3.76S3 11.1 3 12.25c0 2.22 1.8 4.05 4 4.05', 'M12.56 6.6A11 11 0 0 0 14 3.02c.5 2.5 2 4.9 4 6.5s3 3.5 3 5.5a6.98 6.98 0 0 1-11.91 4.97'],
  dozer: ['m10 11 11 .9a1 1 0 0 1 .8 1.1l-.665 4.158a1 1 0 0 1-.988.842H20', 'M16 18h-5', 'M18 5a1 1 0 0 0-1 1v5.573', 'M3 4h8.129a1 1 0 0 1 .99.863L13 11.246', 'M4 11V4', 'M8 10.1V4', 'M20 18a2 2 0 1 1-4 0 2 2 0 0 1 4 0', 'M12 15a5 5 0 1 1-10 0 5 5 0 0 1 10 0'],
  crew: ['M21.56 4.56a1.5 1.5 0 0 1 0 2.122l-.47.47a3 3 0 0 1-4.212-.03 3 3 0 0 1 0-4.243l.44-.44a1.5 1.5 0 0 1 2.121 0z', 'M3 22a1 1 0 0 1-1-1v-3.586a1 1 0 0 1 .293-.707l3.355-3.355a1.205 1.205 0 0 1 1.704 0l3.296 3.296a1.205 1.205 0 0 1 0 1.704l-3.355 3.355a1 1 0 0 1-.707.293z', 'm9 15 7.879-7.878'],
  people: ['M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2', 'M16 3.128a4 4 0 0 1 0 7.744', 'M22 21v-2a4 4 0 0 0-3-3.87', 'M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0'],
  camera: ['M13.997 4a2 2 0 0 1 1.76 1.05l.486.9A2 2 0 0 0 18.003 7H20a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h1.997a2 2 0 0 0 1.759-1.048l.489-.904A2 2 0 0 1 10.004 4z', 'M15 13a3 3 0 1 1-6 0 3 3 0 0 1 6 0'],
  thermal: ['M14 4v10.54a4 4 0 1 1-4 0V4a2 2 0 0 1 4 0'],
  fire: ['M12 3q1 4 4 6.5t3 5.5a1 1 0 0 1-14 0 5 5 0 0 1 1-3 1 1 0 0 0 5 0c0-2-1.5-3-1.5-5q0-2 2.5-4'],
  satellite: ['m13.5 6.5-3.148-3.148a1.205 1.205 0 0 0-1.704 0L6.352 5.648a1.205 1.205 0 0 0 0 1.704L9.5 10.5', 'M16.5 7.5 19 5', 'm17.5 10.5 3.148 3.148a1.205 1.205 0 0 1 0 1.704l-2.296 2.296a1.205 1.205 0 0 1-1.704 0L13.5 14.5', 'M9 21a6 6 0 0 0-6-6', 'M9.352 10.648a1.205 1.205 0 0 0 0 1.704l2.296 2.296a1.205 1.205 0 0 0 1.704 0l4.296-4.296a1.205 1.205 0 0 0 0-1.704l-2.296-2.296a1.205 1.205 0 0 0-1.704 0z'],
  paw: ['M13 4a2 2 0 1 1-4 0 2 2 0 0 1 4 0', 'M20 8a2 2 0 1 1-4 0 2 2 0 0 1 4 0', 'M22 16a2 2 0 1 1-4 0 2 2 0 0 1 4 0', 'M9 10a5 5 0 0 1 5 5v3.5a3.5 3.5 0 0 1-6.84 1.045q-.64-2.065-2.7-2.705A3.5 3.5 0 0 1 5.5 10Z'],
} as const;
export type Icon = keyof typeof ICONS;

export interface Pin {
  key: string;
  /** region metres; y: height above the sea of the point it stands on */
  x: number; y: number; z: number;
  text: string;
  /** colour of ring, dot and small mark before the text */
  colour: string;
  icon?: Icon;
  /** number of an animal's head on the sheet of faces */
  face?: number;
  /** what wins when it gets crowded */
  rank: number;
  /** without icon and face: a name on the map, or a ring round a place */
  ring?: boolean;
  /** closer than this many metres the thing itself is seen, and only its label stays */
  near?: number;
  /** label also when no place for it is free */
  loud?: boolean;
  /** metres the camera stops away from it after a click */
  stop?: number;
}
interface Shown { sx: number; sy: number; on: boolean; d: number; big: number; alpha: number; text: number; /** which of its places the name has (see spots) */ side: number }

const COLS = 10, CELL = 96, R = 13; // R: radius of a badge
/** Size of the part a box shares with the one that starts at i in a list of boxes. */
const shared = (list: number[], i: number, b: [number, number, number, number]) => Math.max(0, Math.min(list[i + 2], b[2]) - Math.max(list[i], b[0])) * Math.max(0, Math.min(list[i + 3], b[3]) - Math.max(list[i + 1], b[1]));

export class Pins {
  labels = true;
  /** The part of the picture that no panel covers (left, top, right, bottom), and boxes that stand in it, four numbers each. Names keep to it. */
  keep: [number, number, number, number] = [0, 0, Infinity, Infinity]; solid: number[] = [];
  private c: CanvasRenderingContext2D;
  private w = 1; private h = 1; private dpr = 1;
  private faces: CanvasImageSource | null = null;
  private at = new Map<string, Shown>();
  private order: { p: Pin; s: Shown }[] = [];
  private badges = new Map<string, HTMLCanvasElement>();
  private widths = new Map<string, number>();
  private paths = Object.fromEntries(Object.entries(ICONS).map(([k, v]) => [k, v.map((d) => new Path2D(d))])) as Record<Icon, Path2D[]>;
  private turn = 0;
  constructor(private canvas: HTMLCanvasElement) { this.c = canvas.getContext('2d')!; }
  setFaces(img: CanvasImageSource) { this.faces = img; this.badges.clear(); }
  size(w: number, h: number, dpr: number) { this.w = w; this.h = h; this.dpr = Math.min(2, dpr); this.canvas.width = Math.round(w * this.dpr); this.canvas.height = Math.round(h * this.dpr); this.badges.clear(); }

  private badge(p: Pin, r: number): HTMLCanvasElement {
    const key = `${p.icon ?? `f${p.face}`}${p.colour}${r}`;
    let b = this.badges.get(key);
    if (b) return b;
    b = document.createElement('canvas');
    const s = Math.ceil((r + 3) * 2 * this.dpr), g = b.getContext('2d')!;
    b.width = b.height = s; g.scale(this.dpr, this.dpr); g.translate(r + 3, r + 3);
    g.beginPath(); g.arc(0, 0, r + 1.4, 0, 7); g.fillStyle = 'rgba(9, 15, 20, .55)'; g.fill();
    g.beginPath(); g.arc(0, 0, r, 0, 7); g.fillStyle = p.icon ? 'rgb(17, 24, 30)' : '#5b6b58'; g.fill();
    if (p.icon) { const k = (r * 1.24) / 24; g.save(); g.scale(k, k); g.translate(-12, -12); g.strokeStyle = INK; g.lineWidth = 2.1; g.lineCap = g.lineJoin = 'round'; for (const q of this.paths[p.icon]) g.stroke(q); g.restore(); } else if (this.faces && p.face !== undefined) { g.save(); g.beginPath(); g.arc(0, 0, r - 0.6, 0, 7); g.clip(); g.imageSmoothingQuality = 'high'; g.drawImage(this.faces, (p.face % COLS) * CELL, Math.floor(p.face / COLS) * CELL, CELL, CELL, -r, -r, r * 2, r * 2); g.restore(); }
    g.beginPath(); g.arc(0, 0, r - 1, 0, 7); g.lineWidth = 2; g.strokeStyle = p.colour; g.stroke();
    this.badges.set(key, b);
    return b;
  }
  /** Left edge of a name: under its marker, or moved in from the edge of the free part. */
  private edge(sx: number, wd: number) { return Math.max(Math.max(0, this.keep[0]) + 4, Math.min(Math.min(this.w, this.keep[2]) - wd - 4, sx - wd / 2)); }
  /** Left top corners where a name can stand, the best first: under its badge, right or left of it, above it. A name without a badge stands above its place; that of a ring, and one that must be read, also below or beside it. */
  private spots(p: Pin, s: Shown, bare: boolean, wd: number): [number, number][] {
    const x = this.edge(s.sx, wd), y = s.sy - 7 - R;
    if (!bare) return [[x, s.sy + 3], [s.sx + R + 8, y - 10], [s.sx - R - 8 - wd, y - 10], [x, y - R - 23]];
    if (!p.loud && !p.ring) return [[x, s.sy - 30]];
    const off = p.ring ? 22 : 12;
    return [[x, s.sy - 30], [x, s.sy + 11], ...(p.loud ? [[x, s.sy - 54] as [number, number]] : []), [s.sx + off, s.sy - 10], [s.sx - off - wd, s.sy - 10]];
  }
  private width(t: string) { let w = this.widths.get(t); if (w === undefined) { if (this.widths.size > 900) this.widths.clear(); this.c.font = `500 12px ${FONT}`; w = this.c.measureText(t).width; this.widths.set(t, w); } return w; }

  /**
   * place: projects region metres to the picture; returns false when behind the camera.
   * hidden: is there a hill in between? Asked for a few markers per frame only.
   */
  draw(pins: Pin[], place: (p: Pin, out: Shown) => boolean, hidden: (p: Pin) => boolean, dt: number, jump: boolean) {
    const g = this.c, k = jump ? 1 : 1 - Math.exp(-dt * 9), list: { p: Pin; s: Shown }[] = [], alive = new Set<string>();
    this.turn = (this.turn + 1) % 6;
    pins.forEach((p, i) => {
      let s = this.at.get(p.key);
      const fresh = !s;
      if (!s) { s = { sx: 0, sy: 0, on: true, d: 0, big: 0, alpha: 0, text: 0, side: 0 }; this.at.set(p.key, s); }
      alive.add(p.key);
      const seen = place(p, s) && s.sx > -60 && s.sx < this.w + 60 && s.sy > -30 && s.sy < this.h + 60;
      if (!seen) { s.alpha = 0; s.on = false; return; }
      if (fresh || jump || !s.on || i % 6 === this.turn) s.on = !hidden(p);
      list.push({ p, s });
    });
    for (const q of this.at.keys()) if (!alive.has(q)) this.at.delete(q);

    // who gets room: important ones first, then near ones; those that had room keep it a little longer
    const score = (o: { p: Pin; s: Shown }) => o.p.rank * 10 - Math.log2(Math.max(1, o.s.d / 200)) * 6 + (o.s.big > 0.5 ? 12 : 0);
    list.sort((a, b) => score(b) - score(a));
    const boxes: number[] = [], own: ({ p: Pin; s: Shown } | null)[] = [], clear = (list: number[], a: number, b: number, c: number, d: number) => { for (let i = 0; i < list.length; i += 4) if (a < list[i + 2] && c > list[i] && b < list[i + 3] && d > list[i + 1]) return false; return true; }, free = (a: number, b: number, c: number, d: number) => clear(boxes, a, b, c, d), [kl, kt, kr, kb] = this.keep;
    const wants = new Map<Shown, { badge: boolean; text: boolean }>();
    for (const o of list) {
      const { p, s } = o, mark = !!p.icon || p.face !== undefined, bare = !mark || (p.near !== undefined && s.d < p.near), top = bare ? s.sy : s.sy - 7 - R;
      let badge = false;
      if (s.on && !bare) { badge = free(s.sx - R - 1, top - R - 1, s.sx + R + 1, top + R + 1); if (badge) { boxes.push(s.sx - R - 1, top - R - 1, s.sx + R + 1, top + R + 1); own.push(o); } }
      wants.set(s, { badge, text: false });
    }
    // names that must be read find their place first and are drawn on top
    list.sort((a, b) => Number(!!b.p.loud) - Number(!!a.p.loud));
    if (this.labels) for (const { p, s } of list) {
      const w = wants.get(s)!, mark = !!p.icon || p.face !== undefined, bare = !mark || (p.near !== undefined && s.d < p.near);
      if (!s.on || !p.text || (!bare && !w.badge)) continue;
      if (s.sx < kl || s.sx > kr) continue; // under a panel
      const wd = this.width(p.text) + (mark ? 16 : 26), all = this.spots(p, s, bare, wd), order = all.map((_, i) => i);
      if (s.text > 0.3 && s.side < all.length) order.sort((a, b) => Number(b === s.side) - Number(a === s.side)); // a name stays where it is while it can
      const inside = ([x, y]: [number, number]) => x >= kl + 2 && x + wd <= kr - 2 && y >= kt - 4 && y + 20 <= kb + 4, put = ([x, y]: [number, number]): [number, number, number, number] => [x - 6, y - 1, x + wd + 6, y + 21];
      let side = order.find((i) => inside(all[i]) && free(...put(all[i])) && clear(this.solid, ...put(all[i])));
      if (side === undefined && p.loud) {
        const less = (o: { p: Pin } | null) => !!o && !o.p.loud && o.p.rank < p.rank;
        // a badge that shrinks costs little, that of an open event more; most is what would hide the text or another name
        const cover = (i: number) => {
          const b = put(all[i]); let c = i === s.side && s.text > 0.3 ? -0.5 : 0;
          for (let j = 0; j < own.length; j++) { const a = shared(boxes, j * 4, b); if (a > 0) c += less(own[j]) ? (own[j]!.p.rank < 7 ? 1 : 50) : 20 + a; }
          for (let j = 0; j < this.solid.length; j += 4) { const a = shared(this.solid, j, b); if (a > 0) c += 20 + a * 3; }
          return c;
        };
        side = order.filter((i) => inside(all[i])).map((i) => ({ i, c: cover(i) })).sort((a, b) => a.c - b.c)[0]?.i;
        if (side !== undefined) for (let j = 0; j < own.length; j++) if (less(own[j]) && shared(boxes, j * 4, put(all[side])) > 0) { wants.get(own[j]!.s)!.badge = false; boxes[j * 4] = Infinity; }
      }
      if (side === undefined) continue;
      if (side !== s.side) { s.side = side; s.text = 0; }
      w.text = true; boxes.push(...put(all[side])); own.push(null);
    }
    this.order = list;

    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0); g.clearRect(0, 0, this.w, this.h);
    for (let i = list.length - 1; i >= 0; i--) {
      const { p, s } = list[i], w = wants.get(s)!, mark = !!p.icon || p.face !== undefined, bare = !mark || (p.near !== undefined && s.d < p.near);
      s.alpha += ((s.on ? 1 : 0) - s.alpha) * k; s.big += ((w.badge ? 1 : 0) - s.big) * k; s.text += ((w.text ? 1 : 0) - s.text) * k;
      if (s.alpha < 0.03) continue;
      if (p.ring) { g.globalAlpha = s.alpha; g.beginPath(); g.ellipse(s.sx, s.sy, 15, 7, 0, 0, 7); g.lineWidth = 2; g.strokeStyle = p.colour; g.stroke(); }
      if (mark && !bare) {
        if (s.big < 0.5) { g.globalAlpha = s.alpha * 0.9; g.beginPath(); g.arc(s.sx, s.sy, 4.2, 0, 7); g.fillStyle = 'rgba(9, 15, 20, .8)'; g.fill(); g.beginPath(); g.arc(s.sx, s.sy, 3, 0, 7); g.fillStyle = p.colour; g.fill(); } else {
          const e = (s.big - 0.5) * 2, y = s.sy - 7 - R, q = (R + 3) * (0.55 + 0.45 * e);
          g.globalAlpha = s.alpha * Math.min(1, e * 1.6);
          g.beginPath(); g.moveTo(s.sx - 4, y + R - 1.5); g.lineTo(s.sx, s.sy); g.lineTo(s.sx + 4, y + R - 1.5); g.fillStyle = p.colour; g.fill();
          g.drawImage(this.badge(p, R), s.sx - q, y - q, q * 2, q * 2);
        }
      }
      if (s.text > 0.03 && p.text) {
        const wd = this.width(p.text) + (mark ? 16 : 26), all = this.spots(p, s, bare, wd), at = Math.min(s.side, all.length - 1), [x, y] = all[at];
        g.globalAlpha = s.alpha * s.text;
        g.beginPath(); g.roundRect(x, y, wd, 20, 10); g.fillStyle = PILL; g.fill(); g.lineWidth = 1; g.strokeStyle = 'rgba(238, 242, 246, .12)'; g.stroke();
        if (!mark) { g.beginPath(); g.arc(x + 10, y + 10, 3, 0, 7); g.fillStyle = p.colour; g.fill(); if (y < s.sy) { g.beginPath(); g.moveTo(Math.max(x, Math.min(x + wd, s.sx)), Math.min(y + 20, s.sy)); g.lineTo(s.sx, s.sy); g.strokeStyle = 'rgba(238, 242, 246, .5)'; g.stroke(); } }
        g.font = `500 12px ${FONT}`; g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillStyle = INK; g.fillText(p.text, x + (mark ? 8 : 18), y + 10.5);
      }
    }
    g.globalAlpha = 1;
  }
  /** The marker under a point of the picture. */
  hit(x: number, y: number, slack = 4): Pin | null {
    for (const { p, s } of this.order) {
      if (s.alpha < 0.4 || !s.on) continue;
      const mark = !!p.icon || p.face !== undefined, big = s.big > 0.5;
      if (mark && Math.hypot(x - s.sx, y - (big ? s.sy - 20 : s.sy)) < (big ? 14 : 6) + slack) return p;
      if (s.text > 0.5 && p.text) { const wd = this.width(p.text) + (mark ? 16 : 26), all = this.spots(p, s, !mark || !big, wd), [l, top] = all[Math.min(s.side, all.length - 1)]; if (x > l && x < l + wd && y > top && y < top + 20) return p; }
    }
    return null;
  }
}
