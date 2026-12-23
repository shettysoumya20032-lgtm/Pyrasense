// The opening flight: one real Earth, from orbit to the hillside that was burning on 7 March 2021.
// Pictures: NASA Blue Marble, NASA GIBS / Suomi NPP VIIRS (that day's clouds), Copernicus Sentinel-2
// (7 March 2021, with 14 March filling the strip east of the swath). Heights: Copernicus DEM.
// It draws only when something changed, so a resting page costs nothing.
import { inStrips, shadersReady } from '../gpu';
import { byFrames, type Steps } from '../lazy';
import * as THREE from 'three';
import type { StoryData } from '../data';
import { EARTH_KM, fromScene, GRID_CENTRE, Heights, LAT0, LON0, nodeOffset, RELIEF, SPOT, STUDY, SUN, sunVector, toScene } from './geo';
import { BEATS, makeFlight, type Flight, type Pose } from './flight';
import { cellPicture, Survey } from './survey';
import { FireScene, foam } from './fire';
import { GROUND_FRAG, GROUND_VERT, SKY_FRAG, SKY_VERT, STAR_FRAG, STAR_VERT } from './shaders';

export interface Place {
  text: string;
  lat: number;
  lon: number;
  /** Shown while the camera is between these distances (km) from what it looks at. */
  near: number;
  far: number;
  kind?: 'pin' | 'town' | 'area' | 'note';
  /** Shown between these points of the flight instead, for labels that belong to one beat. */
  beat?: readonly [number, number];
  /** Height above the ground, km. */
  lift?: number;
}

export interface FrameInfo { p: number; altKm: number; lat: number; lon: number; heading: number; mPerPx: number; range: number; /** Where the scan is: 0 to 1 across the square, then a pause up to 1.6. */ scan: number }

const PICS = ['globe', 'hemi', 'clouds', 'clouds_globe', 'lights', 'r15', 'r4', 'wide', 'mid', 'near', 'spot', 'spot_ir'] as const;
type Pic = (typeof PICS)[number];
const UNIFORM: Record<Pic, string> = {
  globe: 'tGlobe', hemi: 'tHemi', clouds: 'tClouds', clouds_globe: 'tCloudsG', lights: 'tLights', r15: 'tR15', r4: 'tR4',
  wide: 'tWide', mid: 'tMid', near: 'tNear', spot: 'tSpot', spot_ir: 'tIr',
};
/** What the first view needs, then the rest in the order the flight meets them. */
const FIRST: Pic[] = ['globe', 'clouds_globe', 'hemi', 'clouds', 'r15'];
const LATER: Pic[] = ['r4', 'wide', 'mid', 'near', 'spot', 'spot_ir', 'lights'];

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const ramp = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const D = Math.PI / 180;
/** Without a touch or a scroll for this long, the wind and the scan come to rest. */
const REST_MS = 40_000;
const SCAN_LOOP = 1.6;

export class EarthStage {
  readonly canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private cam = new THREE.PerspectiveCamera(35, 1, 1, 60000);
  private ground: THREE.ShaderMaterial;
  private hills: THREE.ShaderMaterial;
  private sky: THREE.ShaderMaterial;
  private stars: THREE.ShaderMaterial;
  /** The hills four times over, from fine to coarse triangles; one of them is drawn. */
  private terrain: THREE.Group | null = null;
  private heights: Heights | null = null;
  private flight: Flight = makeFlight(1.6);
  private host: HTMLElement | null = null;
  /** Where it lives when nobody has borrowed it. */
  private base: HTMLElement | null = null;
  private labelBox = document.createElement('div');
  private labels: { el: HTMLDivElement; place: Place; pos: THREE.Vector3; w: number; seen?: string }[] = [];
  private ro = new ResizeObserver(() => this.resize());
  private io = new IntersectionObserver(([e]) => { this.visible = e.isIntersecting; this.invalidate(); });
  private visible = false;
  private raf = 0;
  private last = 0;
  /** Full pixel ratio, the one in use, and a running average of frame times while moving (ms). */
  private fullRatio = 1;
  private ratio = 1;
  private pace = 12;
  private target = 0;
  private cur = 0;
  private snap = true;
  private intro = 1;
  private on: Partial<Record<Pic, number>> = {};
  private want: Partial<Record<Pic, number>> = {};
  private override: (Partial<Pose> & { sun?: [number, number]; night?: number }) | null = null;
  private drag = { lon: 0, lat: 0, vLon: 0, vLat: 0, held: false };
  private dead = false;
  /** The survey over the hills, once its data and the heights are both here. */
  private data: StoryData | null = null;
  private survey: Survey | null = null;
  /** Trees, smoke and flames of the last view. */
  private fire: FireScene | null = null;
  private closeUp: HTMLCanvasElement | null = null;
  /** Seconds the survey has been running. */
  private clock = 0;
  private paused = false;
  private touched = performance.now();
  private moving = false;
  private picked = { row: -1, col: -1, on: 0, want: 0 };
  /** Called after each drawn frame. */
  onFrame: ((f: FrameInfo) => void) | null = null;

  constructor(private readonly opts: { small: boolean; reduced: boolean; base?: string }) {
    const r = this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
    this.fullRatio = this.ratio = Math.min(window.devicePixelRatio || 1, opts.small ? 1.75 : 1.5);
    r.debug.checkShaderErrors = false; // (asking for errors makes the page wait; turn it on while changing a shader)
    r.setPixelRatio(this.ratio);
    r.setClearColor(0x000000, 1);
    this.canvas = r.domElement;
    Object.assign(this.canvas.style, { display: 'block', width: '100%', height: '100%' });
    this.labelBox.className = 'earth-labels';
    if (opts.reduced) this.intro = 0;

    const blank = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
    blank.needsUpdate = true;
    const air = {
      uSun: { value: new THREE.Vector3(...sunVector(SUN.azimuth, SUN.elevation)) },
      uBR: { value: new THREE.Vector3(0.0058, 0.01356, 0.0331) },
      uBM: { value: 0.004 }, uHR: { value: 8 }, uHM: { value: 1.6 }, uSunI: { value: 15 }, uNear: { value: 0 },
    };
    const pics = Object.fromEntries(PICS.map((k) => [UNIFORM[k], { value: blank }]));
    // corners of the study square to a unit square: g = c + M^-1 q
    const [nw, ne, se, sw] = STUDY.map(([lo, la]) => [lo - LON0, la - LAT0]);
    const cx = (nw[0] + ne[0] + se[0] + sw[0]) / 4, cy = (nw[1] + ne[1] + se[1] + sw[1]) / 4;
    const ex = [(ne[0] - nw[0]) / 2, (ne[1] - nw[1]) / 2], ny = [(nw[0] - sw[0]) / 2, (nw[1] - sw[1]) / 2];
    const det = ex[0] * ny[1] - ny[0] * ex[1];
    const M = new THREE.Matrix2().set(ny[1] / det, -ny[0] / det, -ex[1] / det, ex[0] / det);
    const steps = opts.small ? 8 : 12;
    this.ground = new THREE.ShaderMaterial({
      vertexShader: GROUND_VERT, fragmentShader: GROUND_FRAG, defines: { STEPS: 8 },
      uniforms: {
        ...air, ...pics,
        uOnA: { value: new THREE.Vector4() }, uOnB: { value: new THREE.Vector4() }, uIrOn: { value: 0 },
        uOrigin: { value: new THREE.Vector2(LON0, LAT0) },
        uSpot: { value: new THREE.Vector4(SPOT.lon - LON0, SPOT.lat - LAT0, SPOT.half, 0) },
        uAoiM: { value: M }, uAoiC: { value: new THREE.Vector2(cx, cy) }, uAoi: { value: 0 }, uAoiDim: { value: 0 },
        uAoiCol: { value: new THREE.Color('#ffc24d') }, uSweep: { value: -2 }, tCells: { value: blank }, uScan: { value: 0 }, uScanOn: { value: 0 }, uPick: { value: new THREE.Vector3() }, uShade: { value: 0 }, uTime: { value: 0 }, uHigh: { value: 1 },
        tFire: { value: blank }, uMapM: { value: new THREE.Matrix2() }, uMapC: { value: new THREE.Vector2(1e4, 1e4) }, uClose: { value: 0 }, uSmoke: { value: 0 },
        uCloudAmt: { value: 1 }, uRelief: { value: 0 }, uExposure: { value: 1.2 }, uSat: { value: 1.18 }, uVeil: { value: 0.4 }, uNight: { value: 1 }, uMist: { value: 0 }, uPx: { value: 1.6 },
      },
    });
    this.hills = new THREE.ShaderMaterial({ vertexShader: GROUND_VERT, fragmentShader: GROUND_FRAG, defines: { STEPS: 8, HILLS: 1 }, uniforms: this.ground.uniforms });
    this.sky = new THREE.ShaderMaterial({ vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, defines: { STEPS: steps }, uniforms: { ...air }, side: THREE.BackSide, depthWrite: false });
    this.stars = new THREE.ShaderMaterial({ vertexShader: STAR_VERT, fragmentShader: STAR_FRAG, uniforms: { uDpr: { value: r.getPixelRatio() }, uAlpha: { value: 1 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });

    const sky = new THREE.Mesh(new THREE.SphereGeometry(6455, 128, 96), this.sky);
    sky.position.set(0, 0, 0);
    sky.geometry.translate(0, -EARTH_KM, 0);
    sky.renderOrder = 2; sky.frustumCulled = false; // last: only where nothing covers it
    const globe = new THREE.Mesh(this.globeGeometry(), this.ground);
    globe.frustumCulled = false;
    globe.renderOrder = 1; // after the hills, which hide most of it from close by
    this.scene.add(sky, this.starField(), globe);

    this.canvas.addEventListener('webglcontextlost', this.onLost);
    this.canvas.addEventListener('webglcontextrestored', this.onRestored);
  }

  private onLost = (e: Event) => { e.preventDefault(); cancelAnimationFrame(this.raf); this.raf = 0; };
  private onRestored = () => { this.invalidate(); };

  private loading: Promise<void> | null = null;
  /** Load the pictures, once. Resolves when the first view can be shown; the rest follow in the background. */
  load() { return (this.loading ??= this.fetchAll()); }
  private async fetchAll() {
    const base = (this.opts.base ?? `${import.meta.env.BASE_URL}earth/`) + (this.opts.small ? 'm/' : '');
    const heights = fetch(`${base}heights.bin`).then((r) => { if (!r.ok) throw new Error(`heights ${r.status}`); return r.arrayBuffer(); });
    await Promise.all(FIRST.map((k) => this.picture(base, k)));
    this.invalidate();
    void (async () => {
      try {
        this.heights = new Heights(new Int16Array(await heights));
        // From here on a few milliseconds of work to a frame, because somebody may be flying already.
        await this.bit(this.buildHills(this.heights));
        await this.bit(this.buildSurvey());
        for (const k of LATER) {
          if (this.dead) return;
          await this.picture(base, k);
          if (k === 'spot_ir') await this.buildFire();
          this.invalidate();
        }
        if (this.fire && this.closeUp) await this.bit(this.plantTrees(this.fire, this.closeUp));
      } catch (e) { console.warn('[earth] some close-up pictures did not load', e); }
    })();
  }

  private async picture(base: string, k: Pic) {
    const blob = await fetch(`${base}${k}.webp`).then((r) => { if (!r.ok) throw new Error(`${k} ${r.status}`); return r.blob(); });
    const bmp = await createImageBitmap(blob, { imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    if (this.dead) { bmp.close(); return; }
    if (k === 'spot') {
      // a copy, north up, to find out where the trees stand
      const cv = this.closeUp = document.createElement('canvas'), n = cv.width = cv.height = 1024, g = cv.getContext('2d')!;
      g.setTransform(1, 0, 0, -1, 0, n);
      g.drawImage(bmp, 0, 0, n, n);
    }
    const t = new THREE.Texture(bmp);
    const mask = k === 'clouds' || k === 'clouds_globe' || k === 'lights';
    t.flipY = false;
    t.colorSpace = mask ? THREE.NoColorSpace : THREE.SRGBColorSpace;
    t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.anisotropy = Math.min(this.opts.small ? 4 : 12, this.renderer.capabilities.getMaxAnisotropy());
    if (k === 'globe' || k === 'clouds_globe') t.wrapS = THREE.RepeatWrapping;
    if (FIRST.includes(k)) { t.needsUpdate = true; this.renderer.initTexture(t); } // nothing moves yet
    else await this.bit(inStrips(this.renderer, t, bmp));
    bmp.close();
    if (this.dead) return;
    this.ground.uniforms[UNIFORM[k]].value = t;
    this.on[k] = this.opts.reduced || k === 'globe' ? 1 : 0;
    this.want[k] = 1;
  }

  /** A sphere whose vertices crowd toward the study area. It dips under the hills so the two never fight. */
  private globeGeometry() {
    const NX = 200, NY = 140, w = (s: number) => 0.05 * s + 0.95 * s ** 3;
    const pos = new Float32Array((NX + 1) * (NY + 1) * 3), geo = new Float32Array((NX + 1) * (NY + 1) * 2), nor = new Float32Array(pos.length);
    const v: [number, number, number] = [0, 0, 0];
    for (let j = 0, k = 0; j <= NY; j++) for (let i = 0; i <= NX; i++, k++) {
      const s = (2 * j) / NY - 1, lat = LAT0 - w(s) * (s < 0 ? 90 - LAT0 : 90 + LAT0), dlon = 180 * w((2 * i) / NX - 1);
      const far = Math.max(Math.abs(lat - GRID_CENTRE.lat), Math.abs(dlon + LON0 - GRID_CENTRE.lon));
      toScene(lat, LON0 + dlon, -1.6 * (1 - ramp(0.86, 1.25, far)), v);
      pos.set(v, k * 3);
      geo.set([dlon, lat - LAT0], k * 2);
      const l = Math.hypot(v[0], v[1] + EARTH_KM, v[2]);
      nor.set([v[0] / l, (v[1] + EARTH_KM) / l, v[2] / l], k * 3);
    }
    return this.mesh(pos, geo, nor, NX + 1, NY + 1);
  }

  private bit(steps: Steps) { return byFrames(steps, () => this.dead); }

  /**
   * Draw everything once, unseen (the next frame covers it), with something new in it. The graphics card gets its shapes
   * and shaders now instead of when it first comes into view, in the middle of the flight.
   */
  private rehearse(show: () => void) {
    if (!this.host || !this.visible) return;
    show();
    this.draw();
    this.invalidate();
  }

  private *buildHills(h: Heights): Steps {
    const t = new THREE.Group(), all = yield* this.hillGeometry(h);
    for (let step = 1; step <= 8; step *= 2) {
      yield;
      const m = new THREE.Mesh(step === 1 ? all : this.every(all, h.n, h.n, step), this.hills);
      m.frustumCulled = false;
      t.add(m);
    }
    yield* shadersReady(this.renderer, t, this.cam);
    this.terrain = t;
    this.scene.add(t);
    this.placeLabelsOnGround();
    for (const m of t.children) { yield; this.rehearse(() => { t.visible = true; for (const o of t.children) o.visible = o === m; }); }
  }

  /**
   * Which triangles the hills are drawn with: the finest ones measure 46 m by the study area, which is less than a pixel
   * from high up. Then the card shades every pixel several times over, for nothing. So each is 10 to 20 pixels wide, which
   * cannot be told from the finest ones and takes half the time.
   */
  private hillDetail(range: number, px: number) {
    const t = this.terrain!, m = (range * 2000 * Math.tan((this.cam.fov * D) / 2)) / px, want = Math.min(t.children.length - 1, Math.max(0, Math.floor(Math.log2((10 * m) / 46) + 1)));
    t.children.forEach((o, i) => { o.visible = i === want; });
  }

  private *hillGeometry(h: Heights): Generator<void, THREE.BufferGeometry> {
    const n = h.n, pos = new Float32Array(n * n * 3), geo = new Float32Array(n * n * 2), nor = new Float32Array(n * n * 3);
    const off = Float64Array.from({ length: n }, (_, i) => nodeOffset((2 * i) / (n - 1) - 1));
    // toScene() for a quarter of a million points, with each row's and column's sines worked out once
    const lon = off.map((o) => (GRID_CENTRE.lon + o) * D), cosLon = lon.map(Math.cos), sinLon = lon.map(Math.sin);
    const s0 = Math.sin(LAT0 * D), c0 = Math.cos(LAT0 * D), sl = Math.sin(LON0 * D), cl = Math.cos(LON0 * D);
    for (let r = 0, k = 0; r < n; r++) {
      if (r && r % 64 === 0) yield;
      const la = (GRID_CENTRE.lat - off[r]) * D, sla = Math.sin(la), cla = Math.cos(la), dlat = GRID_CENTRE.lat - off[r] - LAT0;
      for (let c = 0; c < n; c++, k++) {
        const R = EARTH_KM + h.node(r, c) * RELIEF;
        const X = R * cla * cosLon[c] - EARTH_KM * c0 * cl, Y = R * cla * sinLon[c] - EARTH_KM * c0 * sl, Z = R * sla - EARTH_KM * s0;
        pos[k * 3] = -sl * X + cl * Y;
        pos[k * 3 + 1] = c0 * cl * X + c0 * sl * Y + s0 * Z;
        pos[k * 3 + 2] = s0 * cl * X + s0 * sl * Y - c0 * Z;
        geo[k * 2] = GRID_CENTRE.lon + off[c] - LON0;
        geo[k * 2 + 1] = dlat;
      }
    }
    for (let r = 0, k = 0; r < n; r++) for (let c = 0; c < n; c++, k++) {
      if (c === 0 && r % 64 === 0) yield;
      const a = r * n + Math.max(0, c - 1), b = r * n + Math.min(n - 1, c + 1), d = Math.max(0, r - 1) * n + c, e = Math.min(n - 1, r + 1) * n + c;
      const ux = pos[b * 3] - pos[a * 3], uy = pos[b * 3 + 1] - pos[a * 3 + 1], uz = pos[b * 3 + 2] - pos[a * 3 + 2];
      const wx = pos[d * 3] - pos[e * 3], wy = pos[d * 3 + 1] - pos[e * 3 + 1], wz = pos[d * 3 + 2] - pos[e * 3 + 2];
      const x = uy * wz - uz * wy, y = uz * wx - ux * wz, z = ux * wy - uy * wx, l = Math.hypot(x, y, z) || 1;
      nor[k * 3] = x / l; nor[k * 3 + 1] = y / l; nor[k * 3 + 2] = z / l;
    }
    yield;
    return this.mesh(pos, geo, nor, n, n);
  }

  /** Grid of rows north to south, columns west to east, seen from outside. */
  private mesh(pos: Float32Array, geo: Float32Array, nor: Float32Array, nx: number, ny: number) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute('geo', new THREE.BufferAttribute(geo, 2));
    return this.every(g, nx, ny, 1);
  }

  /** Triangles between every `step`th point of a grid, to its very edge. The points themselves are shared, not copied. */
  private every(from: THREE.BufferGeometry, nx: number, ny: number, step: number) {
    const w = Math.ceil((nx - 1) / step), h = Math.ceil((ny - 1) / step), idx = new Uint32Array(w * h * 6);
    for (let j = 0, p = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const r = j * step * nx, s = Math.min(ny - 1, (j + 1) * step) * nx, x = i * step, y = Math.min(nx - 1, x + step);
      const a = r + x, b = r + y, c = s + x, d = s + y;
      idx[p++] = a; idx[p++] = c; idx[p++] = b; idx[p++] = b; idx[p++] = c; idx[p++] = d;
    }
    const g = step === 1 ? from : new THREE.BufferGeometry();
    if (g !== from) for (const [name, at] of Object.entries(from.attributes)) g.setAttribute(name, at);
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    return g;
  }

  /** Illustrative stars (not a sky chart). */
  private starField() {
    let s = 20210307;
    const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
    const N = this.opts.small ? 900 : 1700, pos = new Float32Array(N * 3), mag = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const z = rnd() * 2 - 1, a = rnd() * 6.283, r = Math.sqrt(1 - z * z);
      pos.set([Math.cos(a) * r * 45000, z * 45000, Math.sin(a) * r * 45000], i * 3);
      mag[i] = rnd() ** 4.5;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('mag', new THREE.BufferAttribute(mag, 1));
    const p = new THREE.Points(g, this.stars);
    p.frustumCulled = false;
    return p;
  }

  /* ── Placement on the page ── */
  attach(host: HTMLElement) {
    if (this.host === host) return;
    this.detach();
    this.host = host;
    host.append(this.canvas, this.labelBox);
    this.ro.observe(host);
    this.io.observe(host);
    this.resize();
  }

  /** The section it belongs to; other sections borrow it with attach() and give it back with home(). */
  settle(host: HTMLElement) { this.base = host; this.attach(host); }
  home() { if (this.base) this.attach(this.base); }

  detach() {
    if (!this.host) return;
    this.ro.disconnect();
    this.io.disconnect();
    this.canvas.remove();
    this.labelBox.remove();
    this.host = null;
    this.visible = false;
  }

  setPlaces(list: Place[]) {
    this.labelBox.textContent = '';
    this.labels = list.map((place) => {
      const el = document.createElement('div');
      el.className = `earth-label is-${place.kind ?? 'town'}`;
      const t = document.createElement('span');
      t.textContent = place.text;
      el.append(document.createElement('i'), t);
      el.style.opacity = '0';
      this.labelBox.append(el);
      return { el, place, pos: new THREE.Vector3(...toScene(place.lat, place.lon, 0)), w: 0 };
    });
    this.placeLabelsOnGround();
  }

  private placeLabelsOnGround() {
    if (!this.heights) return;
    for (const l of this.labels) l.pos.set(...toScene(l.place.lat, l.place.lon, this.heights.at(l.place.lat, l.place.lon) * RELIEF + (l.place.lift ?? 0.02)));
  }

  /** What to lay over the hills: cameras, a herd's trail, risk per square, wind. */
  setSurvey(d: StoryData) { this.data = d; void this.bit(this.buildSurvey()); }
  private surveying = false;
  private *buildSurvey(): Steps {
    if (!this.data || !this.heights || this.surveying) return;
    this.surveying = true;
    const s = new Survey(this.data, this.heights);
    yield;
    this.ground.uniforms.tCells.value = cellPicture(this.data);
    yield* shadersReady(this.renderer, s.group, this.cam);
    this.survey = s;
    this.scene.add(s.group);
    if (this.picked.row >= 0) s.mark(this.picked.row, this.picked.col, this.heights);
    this.rehearse(() => { s.group.visible = true; });
  }

  private async buildFire() {
    if (this.fire || !this.heights) return;
    const r = await fetch(`${this.opts.base ?? `${import.meta.env.BASE_URL}earth/`}fire-map.bin`);
    if (!r.ok) throw new Error(`fire-map ${r.status}`);
    const bytes = new Uint8Array(await r.arrayBuffer());
    if (this.dead) return;
    await this.bit(this.lightFire(bytes, this.heights));
  }

  private *lightFire(bytes: Uint8Array, heights: Heights): Steps {
    const u = this.ground.uniforms, f = new FireScene(bytes, heights, this.opts.small, u, yield* foam(this.opts.small ? 32 : 48));
    yield;
    yield* f.shaders(this.renderer, this.cam);
    if (this.dead) { f.dispose(); return; }
    this.fire = f;
    u.tFire.value = f.map; u.uMapM.value = f.mapM; u.uMapC.value = f.mapC;
    this.scene.add(f.group);
    this.rehearse(() => f.rehearse());
  }

  private *plantTrees(f: FireScene, photo: HTMLCanvasElement): Steps {
    this.closeUp = null;
    yield* f.plant(photo);
    yield* shadersReady(this.renderer, f.group, this.cam);
    f.grow();
    this.rehearse(() => f.rehearse());
  }

  /* ── Control ── */
  /** Hold the wind, the scan and the cloud shadows still, or let them go on. */
  pause(on: boolean) { this.paused = on; this.touched = performance.now(); this.invalidate(); }
  /** Someone is here: keep the survey moving. */
  wake() { this.touched = performance.now(); this.invalidate(); }

  /** The square of the study area under a point of the canvas (CSS pixels), or null. */
  squareAt(x: number, y: number): { row: number; col: number } | null {
    const h = this.host;
    if (!h || !this.heights || this.info.range > 60) return null;
    const o = this.cam.position, d = new THREE.Vector3((x / h.clientWidth) * 2 - 1, 1 - (y / h.clientHeight) * 2, 0.5).unproject(this.cam).sub(o).normalize();
    // walk along the line of sight until it goes under the ground, then close in
    const over = (t: number) => { const [la, lo, hh] = fromScene(o.x + d.x * t, o.y + d.y * t, o.z + d.z * t); return hh - this.heights!.at(la, lo) * RELIEF; };
    let a = 0, b = 0;
    for (let t = 0.5; t < 60; t += 0.12) { if (over(t) < 0) { b = t; break; } a = t; }
    if (!b) return null;
    for (let i = 0; i < 9; i++) { const m = (a + b) / 2; if (over(m) < 0) b = m; else a = m; }
    const [la, lo] = fromScene(o.x + d.x * b, o.y + d.y * b, o.z + d.z * b);
    const c = this.ground.uniforms.uAoiC.value as THREE.Vector2, [m11, m21, m12, m22] = (this.ground.uniforms.uAoiM.value as THREE.Matrix2).elements;
    const gx = lo - LON0 - c.x, gy = la - LAT0 - c.y, qx = m11 * gx + m12 * gy, qy = m21 * gx + m22 * gy;
    const col = Math.floor((qx * 0.5 + 0.5) * 64), row = Math.floor((0.5 - qy * 0.5) * 64);
    return row >= 0 && col >= 0 && row < 64 && col < 64 ? { row, col } : null;
  }
  /** Mark a square with cross hairs, or none. */
  mark(at: { row: number; col: number } | null) {
    if (at) {
      this.picked.row = at.row; this.picked.col = at.col;
      if (this.heights) this.survey?.mark(at.row, at.col, this.heights);
    }
    this.picked.want = at ? 1 : 0;
    this.wake();
  }

  /** Progress of the flight, 0 to 1. `now` skips the easing. */
  setProgress(p: number, now = false) {
    this.target = Math.max(0, Math.min(1, p));
    this.touched = performance.now();
    if (now || this.opts.reduced) this.cur = this.target;
    this.invalidate();
  }

  /** Hold a fixed view instead of the flight (the closing section). */
  setView(v: (Partial<Pose> & { sun?: [number, number]; night?: number }) | null) {
    this.override = v;
    const s = v?.sun ?? [SUN.azimuth, SUN.elevation];
    (this.ground.uniforms.uSun.value as THREE.Vector3).set(...sunVector(s[0], s[1]));
    this.ground.uniforms.uNight.value = v?.night ?? 1;
    this.snap = true;
    this.invalidate();
  }

  /** Turn the globe by hand (degrees). It eases back to the flight when let go. */
  turn(dLon: number, dLat: number) {
    this.drag.lon = Math.max(-75, Math.min(75, this.drag.lon + dLon));
    this.drag.lat = Math.max(-38, Math.min(38, this.drag.lat + dLat));
    this.invalidate();
  }
  hold(held: boolean) { this.drag.held = held; this.invalidate(); }

  invalidate() {
    if (!this.raf && this.visible && !this.dead) this.raf = requestAnimationFrame((t) => this.frame(t));
  }

  private resize() {
    const h = this.host;
    if (!h || !h.clientWidth || !h.clientHeight) return;
    this.size = { w: h.clientWidth, h: h.clientHeight };
    this.renderer.setSize(this.size.w, this.size.h, false);
    this.cam.aspect = this.size.w / this.size.h;
    this.flight = makeFlight(this.cam.aspect);
    this.labels.forEach((l) => { l.w = 0; });
    this.invalidate();
  }

  /** Size of the picture. Kept, because asking the page in every frame makes the browser lay it all out again. */
  private size = { w: 1, h: 1 };

  private frame(t: number) {
    this.raf = 0;
    if (!this.visible || this.dead || !this.host) { this.last = 0; return; }
    const gap = this.last ? t - this.last : 0, dt = gap ? Math.min(0.05, gap / 1000) : 1 / 60;
    // over the hills the wind, the scan and the light keep moving by themselves for a while
    const alive = !!this.survey && !this.override && !this.paused && !this.opts.reduced && ((this.cur > BEATS.border[0] && this.cur < BEATS.leave[1]) || this.cur > BEATS.smoke[0] - 0.05) && t - this.touched < REST_MS;
    // thirty pictures a second are plenty for that; the camera's own moves get all of them
    if (alive && !this.moving && this.target === this.cur && gap && gap < 27) { this.raf = requestAnimationFrame((n) => this.frame(n)); return; }
    this.last = t;
    if (alive) this.clock += dt;
    // a browser that draws in the background once a second is not a slow computer: ignore long gaps
    // (nor is one that is still unpacking pictures: only the flight itself counts)
    if (gap && gap < 120 && Math.abs(this.target - this.cur) > 1e-4) this.pace += (gap - this.pace) * 0.08;
    let busy = false;
    const ease = (from: number, to: number, rate: number, eps: number) => {
      const v = from + (to - from) * (1 - Math.exp(-dt * rate));
      if (Math.abs(to - v) < eps) return to;
      busy = true;
      return v;
    };
    this.cur = this.snap ? this.target : ease(this.cur, this.target, 11, 2e-5);
    this.snap = false;
    for (const k of Object.keys(this.want) as Pic[]) {
      const v = this.on[k] ?? 0;
      if (v < 1) { this.on[k] = Math.min(1, v + dt / 0.6); busy = true; }
    }
    if (this.on.hemi && this.intro > 0) { this.intro = ease(this.intro, 0, 1.5, 1e-3); }
    if (!this.drag.held) { this.drag.lon = ease(this.drag.lon, 0, 1.6, 0.01); this.drag.lat = ease(this.drag.lat, 0, 1.6, 0.01); }
    if (this.picked.on !== this.picked.want) this.picked.on = ease(this.picked.on, this.picked.want, 9, 0.01);
    this.moving = busy;
    this.sharpen(busy);
    this.pose();
    this.draw();
    this.drawLabels();
    if (busy || alive) this.invalidate(); else this.last = 0;
  }

  private draw() {
    this.fire?.prepare(this.renderer, this.cam);
    this.renderer.render(this.scene, this.cam);
  }

  /** Slow computer: draw fewer pixels while the camera moves, all of them once it rests. */
  private sharpen(moving: boolean) {
    const want = moving && this.pace > 21 ? Math.max(0.7, this.fullRatio * 0.7) : moving && this.ratio < this.fullRatio && this.pace > 15 ? this.ratio : this.fullRatio;
    if (want === this.ratio) return;
    this.ratio = want;
    this.renderer.setPixelRatio(want);
  }

  private pose() {
    const p = this.cur, o = this.override;
    const q: Pose = { ...this.flight(p), ...(o ?? {}) };
    const free = o ? 0 : 1 - ramp(0.02, 0.14, p);
    // the globe comes to rest from a little further round and further out
    const range = q.range * (1 + 0.10 * this.intro * free);
    const lat = q.lat + this.drag.lat * free, lon = q.lon + (this.drag.lon - 16 * this.intro) * free;
    const g = this.heights && range < 400 ? this.heights.at(q.lat, q.lon) * RELIEF * (1 - ramp(120, 400, range)) : 0;
    const G = new THREE.Vector3(...toScene(lat, lon, g));
    // local directions at the point looked at
    const up = new THREE.Vector3(G.x, G.y + EARTH_KM, G.z).normalize();
    const east = new THREE.Vector3(0, 0, 0);
    const pole = new THREE.Vector3(0, Math.sin(LAT0 * D), -Math.cos(LAT0 * D));
    east.crossVectors(pole, up).normalize();
    const north = new THREE.Vector3().crossVectors(up, east).normalize();
    const hd = q.heading * D, th = q.tilt * D;
    const dir = east.multiplyScalar(Math.sin(hd)).add(north.multiplyScalar(Math.cos(hd)));
    const cam = this.cam;
    cam.position.copy(G).addScaledVector(up, Math.cos(th) * range).addScaledVector(dir, -Math.sin(th) * range);
    cam.up.copy(dir).multiplyScalar(Math.cos(th)).addScaledVector(up, Math.sin(th));
    cam.lookAt(G);
    const alt = Math.hypot(cam.position.x, cam.position.y + EARTH_KM, cam.position.z) - EARTH_KM;
    cam.near = Math.max(0.05, Math.min(1500, (alt - g) * 0.22));
    cam.far = 60000;
    const { w, h } = this.size;
    cam.setViewOffset(w, h, -q.sx * w, -q.sy * h, w, h);
    cam.updateMatrixWorld();

    const u = this.ground.uniforms, on = (k: Pic) => { const x = this.on[k] ?? 0; return x * x * (3 - 2 * x); };
    // (r15 stands in for the globe pictures once they are out of sight)
    const high = !(this.want.r15 && (this.on.r15 ?? 0) >= 1) || alt > 420;
    u.uHigh.value = high ? 1 : 0;
    (u.uOnA.value as THREE.Vector4).set(on('hemi'), on('r15') * (1 - ramp(4200, 7000, alt)), on('r4') * (1 - ramp(1100, 2400, alt)), on('wide') * (1 - ramp(260, 620, alt)));
    (u.uOnB.value as THREE.Vector4).set(on('mid') * (1 - ramp(90, 200, alt)), on('near') * (1 - ramp(50, 110, alt)), on('spot') * (1 - ramp(14, 34, range)), on('clouds'));
    u.uIrOn.value = on('spot_ir');
    u.uCloudAmt.value = ramp(320, 1500, alt);
    u.uRelief.value = 0.22 * (1 - ramp(40, 260, alt)); // the pictures carry the light of the hills themselves
    const low = 1 - ramp(12, 140, alt);
    u.uBM.value = lerp(0.0035, 0.0085, low);
    u.uNear.value = 1 - ramp(60, 90, alt);
    u.uMist.value = 0.26 * (1 - ramp(9, 34, alt)) * ramp(5.5, 14, range);
    u.uVeil.value = lerp(0.22, lerp(0.14, 0.34, ramp(1200, 3600, alt)), ramp(16, 180, alt));
    u.uAoi.value = (1 - ramp(34, 95, range)) * (this.survey ? 1 - ramp(BEATS.border[0] + 0.02, BEATS.border[1], p) : 1);
    // the survey
    const time = this.opts.reduced ? 5.4 : this.clock, over = o ? 0 : ramp(BEATS.border[0], BEATS.border[1], p) * (1 - ramp(BEATS.leave[0], BEATS.leave[1], p));
    const scan = (time * 0.145) % SCAN_LOOP;
    u.uTime.value = time;
    u.uShade.value = 0.42 * over;
    u.uScan.value = scan;
    u.uScanOn.value = this.survey ? ramp(BEATS.scan[0], BEATS.scan[1], p) * over : 0;
    (u.uPick.value as THREE.Vector3).set(this.picked.col + 0.5, this.picked.row + 0.5, this.picked.on * over * ramp(BEATS.cams[0], BEATS.cams[1], p));
    this.survey?.update(o ? 0 : p, time, h, Math.tan((cam.fov * D) / 2), this.opts.reduced);
    u.uAoiDim.value = 1 - ramp(16, 30, range);
    u.uPx.value = 1.7 * this.ratio;
    // slowly over what is in view, then quickly over the rest
    const sw = Math.min(1, Math.max(0, (p - BEATS.sweep[0]) / (BEATS.sweep[1] - BEATS.sweep[0])));
    u.uSweep.value = o || sw <= 0 ? -2 : sw < 0.8 ? lerp(-0.62, 0.46, sw / 0.8) : lerp(0.46, 1.4, (sw - 0.8) / 0.2);
    const close = o || !this.fire ? 0 : 1 - ramp(4.2, 8.2, range), smoke = close * ramp(BEATS.smoke[0] - 0.05, BEATS.smoke[0], p);
    u.uClose.value = close;
    u.uSmoke.value = smoke * (1 - ramp(BEATS.sweep[0], BEATS.sweep[1], p));
    this.fire?.update(close, smoke, time, (h * this.ratio) / (2 * Math.tan((cam.fov * D) / 2)));
    if (this.terrain) { this.terrain.visible = alt < 1500; this.hillDetail(range, h * this.ratio); }
    this.stars.uniforms.uAlpha.value = ramp(120, 900, alt);

    this.onFrame?.({ p, altKm: alt, lat: q.lat, lon: q.lon, heading: q.heading, range, scan, mPerPx: (range * 2000 * Math.tan((cam.fov * D) / 2)) / h });
    this.info = { p, range };
  }
  private info = { p: 0, range: 1 };

  private drawLabels() {
    if (!this.labels.length) return;
    const { w, h } = this.size, v = new THREE.Vector3(), up = new THREE.Vector3(), { p, range } = this.info, taken: [number, number, number][] = [];
    for (const l of this.labels) {
      const { place: q, el } = l;
      let a = this.override ? 0 : q.beat ? Math.min(ramp(q.beat[0], q.beat[0] + 0.02, p), 1 - ramp(q.beat[1] - 0.02, q.beat[1], p)) : Math.min(ramp(q.near, q.near * 1.35, range), 1 - ramp(q.far * 0.72, q.far, range));
      if (a > 0.01) {
        // hidden behind the planet?
        up.set(l.pos.x, l.pos.y + EARTH_KM, l.pos.z).normalize();
        v.copy(this.cam.position).sub(l.pos).normalize();
        if (up.dot(v) < 0.04) a = 0;
      }
      if (a > 0.01) {
        v.copy(l.pos).project(this.cam);
        if (v.z > 1 || Math.abs(v.x) > 1.05 || Math.abs(v.y) > 1.05) a = 0;
        else {
          const x = (v.x * 0.5 + 0.5) * w, y = (0.5 - v.y * 0.5) * h;
          if (!l.w) l.w = ((el.lastElementChild as HTMLElement).offsetWidth || 0) + 18;
          el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
          const side = x + l.w > w - 16 ? 'left' : 'right';
          if (el.dataset.side !== side) el.dataset.side = side;
          if (q.kind === 'note') {
            // its box stays on the screen, and gives way to one that is already there
            const half = l.w / 2 + 6, cx = Math.max(half + 8, Math.min(w - half - 8, x));
            el.style.setProperty('--dx', `${(cx - x).toFixed(1)}px`);
            if (taken.some(([tx, ty, th]) => Math.abs(tx - cx) < th + half + 6 && Math.abs(ty - y) < 40)) a = 0; else taken.push([cx, y, half]);
          }
        }
      }
      const seen = a.toFixed(3);
      if (l.seen !== seen) { l.seen = seen; el.style.opacity = seen; }
    }
  }

  /** The current picture as a JPEG data URL (used to make the still versions). */
  still(type = 'image/webp', q = 0.86) {
    this.pose();
    this.draw();
    return this.canvas.toDataURL(type, q);
  }

  destroy() {
    this.dead = true;
    cancelAnimationFrame(this.raf);
    this.detach();
    this.canvas.removeEventListener('webglcontextlost', this.onLost);
    this.canvas.removeEventListener('webglcontextrestored', this.onRestored);
    this.survey?.dispose();
    this.fire?.dispose();
    (this.ground.uniforms.tCells.value as THREE.Texture).dispose();
    this.scene.traverse((o) => { if (o instanceof THREE.Mesh || o instanceof THREE.Points) o.geometry.dispose(); });
    for (const k of PICS) (this.ground.uniforms[UNIFORM[k]].value as THREE.Texture).dispose();
    this.ground.dispose(); this.hills.dispose(); this.sky.dispose(); this.stars.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
