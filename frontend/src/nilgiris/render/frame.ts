// Everything that is the same for the whole picture in one frame: the eye, the sun, the sky light, haze and shadows.
import * as THREE from 'three';
import { HEAD } from './glsl';
import { noiseMap } from './maps';

export interface SkyInfo {
  az: number; el: number; lo: number; hi: number;
  sh: number[][]; ring: number[][]; source: string;
}
export interface SkyFile { ground: number[]; skies: Record<string, SkyInfo> }

const RAD = Math.PI / 180;
/** thickness of the haze at sea level, per metre */
const AIR = 1.7e-4;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Where the sun stands over the Nilgiris (11.42 N, 76.65 E). hour is local time (UTC + 5:30). */
export function sunAt(day: number, hour: number, lat = 11.42, lon = 76.65) {
  const g = (TAU / 365) * (day - 1 + (hour - 12) / 24);
  const decl = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g);
  const eq = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  const solar = hour * 60 + eq + 4 * (lon - 82.5), ha = (solar / 4 - 180) * RAD, la = lat * RAD;
  const s = Math.sin(la) * Math.sin(decl) + Math.cos(la) * Math.cos(decl) * Math.cos(ha), el = Math.asin(s);
  // clockwise from north
  const az = Math.atan2(-Math.sin(ha) * Math.cos(decl), Math.sin(decl) * Math.cos(la) - Math.cos(decl) * Math.sin(la) * Math.cos(ha));
  return { el: el / RAD, az: ((az / RAD) + 360) % 360 };
}
const TAU = Math.PI * 2;
export const toVec = (az: number, el: number, out = new THREE.Vector3()) => out.set(Math.sin(az * RAD) * Math.cos(el * RAD), Math.sin(el * RAD), -Math.cos(az * RAD) * Math.cos(el * RAD));

//  sun height: sun strength and colour, sky strength, picture
const LIGHT: [number, number, [number, number, number], number, string][] = [
  [-90, 0.075, [0.62, 0.78, 1.0], 0.030, 'night'],
  [-9, 0.060, [0.62, 0.78, 1.0], 0.034, 'night'],
  [-5, 0.0, [1, 0.6, 0.5], 0.10, 'dusk'],
  [-1.5, 0.0, [1, 0.45, 0.25], 0.26, 'dusk'],
  [1, 0.55, [1, 0.45, 0.2], 0.40, 'sunset'],
  [5, 1.45, [1, 0.62, 0.36], 0.46, 'gold'],
  [13, 2.25, [1, 0.8, 0.6], 0.52, 'low'],
  [30, 2.85, [1, 0.91, 0.78], 0.60, 'cumulus'],
  [48, 3.1, [1, 0.95, 0.86], 0.64, 'noon'],
  [90, 3.2, [1, 0.96, 0.89], 0.66, 'noon'],
];

const MORNING: Record<string, string> = { dusk: 'dawn', sunset: 'dawn', gold: 'low2' };

export class Frame {
  /** eye position in the region, metres, kept in double precision */
  readonly eye = new THREE.Vector3();
  day = 80;
  hour = 9;
  sunEl = 40;
  sunAz = 100;
  night = 0;
  /** how much more of the haze goes when seen from high up, 0 to 1: the command centre looks from 10 km away and has to read the land */
  clear = 0;
  readonly u: Record<string, THREE.IUniform>;
  private file: SkyFile | null = null;
  private pics = new Map<string, THREE.Texture>();
  private wanted = new Set<string>();
  private ring = new THREE.DataTexture(new Float32Array(128 * 4), 128, 1, THREE.RGBAFormat, THREE.FloatType);
  private base: string;
  private queue: (() => void)[] = [];
  /** set by the scene: called when a sky picture has arrived */
  onChange: () => void = () => {};

  constructor(base: string) {
    this.base = base;
    this.ring.wrapS = THREE.RepeatWrapping;
    this.ring.magFilter = this.ring.minFilter = THREE.LinearFilter;
    const white = flat([255, 255, 255, 255]), black = flat([0, 0, 0, 255]);
    const depth = new THREE.DepthTexture(1, 1);
    depth.compareFunction = THREE.LessEqualCompare;
    depth.needsUpdate = true; // must exist even while shadows are off, or nothing that could read it is drawn
    this.u = {
      uEye: { value: new THREE.Vector3() }, uSun: { value: new THREE.Vector3(0, 1, 0) }, uSunCol: { value: new THREE.Vector3(2, 2, 2) },
      uSH: { value: Array.from({ length: 9 }, () => new THREE.Vector3()) },
      uHaze: { value: new THREE.Vector4(AIR, 1500, 0.05, 1) }, uHazeRGB: { value: new THREE.Vector3(0.78, 1.0, 1.35) },
      uRing: { value: this.ring }, uRelief: { value: white }, uReliefBox: { value: new THREE.Vector4(-46080, -30720, 1 / 92160, 1 / 61440) },
      uShA: { value: depth }, uShB: { value: depth }, uShMA: { value: new THREE.Matrix4() }, uShMB: { value: new THREE.Matrix4() }, uShK: { value: new THREE.Vector4(0.03, 0.2, 0, 0) },
      uCloudMap: { value: noiseMap() }, uCloud: { value: new THREE.Vector4(0, 0, 2, 0) }, uTime: { value: 0 },
      uSkyA: { value: black }, uSkyB: { value: black }, uSkyKA: { value: new THREE.Vector4(0, 1, 0, 1) }, uSkyKB: { value: new THREE.Vector4(0, 1, 0, 1) }, uSkyWarp: { value: new THREE.Vector4(1, 45, 1, 45) }, uSkyMix: { value: 0 },
      uDisc: { value: new THREE.Vector4(1, 1, 1, 0) }, uExposure: { value: 1 }, uPixel: { value: 0.001 }, uStep: { value: 0 },
    };
  }

  async load() {
    this.file = await (await fetch(`${this.base}sky/skies.json`)).json() as SkyFile;
    this.setTime(this.day, this.hour);
  }

  private picture(k: string): THREE.Texture | null {
    const t = this.pics.get(k);
    if (t) return t;
    if (!this.wanted.has(k)) {
      this.wanted.add(k);
      picture(`${this.base}sky/${k}.webp`, { mip: false, repeat: true }).then((x) => { this.pics.set(k, x); this.setTime(this.day, this.hour); this.onChange(); this.queue.splice(0).forEach((f) => f()); }, () => {});
    }
    return null;
  }
  /** Moves the eye. above: height over the ground; from high up the haze is thinned, or the plains would drown in it. */
  look(x: number, y: number, z: number, above: number) {
    this.eye.set(x, y, z); (this.u.uEye.value as THREE.Vector3).copy(this.eye);
    const t = Math.min(1, Math.max(0, (above - 300) / 6000));
    const k = t * t * (3 - 2 * t);
    (this.u.uHaze.value as THREE.Vector4).x = AIR * (1 - 0.7 * k) * (1 - this.clear * k);
  }
  /** Resolves once the sky for the current hour is on screen. */
  ready(): Promise<void> {
    return this.pics.size ? Promise.resolve() : new Promise((ok) => this.queue.push(ok));
  }

  setTime(day: number, hour: number) {
    this.day = day; this.hour = hour;
    const s = sunAt(day, hour);
    this.sunEl = s.el; this.sunAz = s.az;
    const u = this.u, el = s.el;
    let i = 0;
    while (i < LIGHT.length - 2 && el > LIGHT[i + 1][0]) i++;
    const a = LIGHT[i], b = LIGHT[i + 1], t = Math.min(1, Math.max(0, (el - a[0]) / (b[0] - a[0])));
    const sun = lerp(a[1], b[1], t), sky = Math.exp(lerp(Math.log(a[3]), Math.log(b[3]), t));
    this.night = 1 - Math.min(1, Math.max(0, (el + 8) / 7));
    // the moon stands high in the south-west all night: enough light to see the animals move
    const isMoon = el < -5, MOON = { az: 225, el: 52 }, SUN = { az: s.az, el: Math.max(el, 0.4) };
    const from = isMoon ? MOON : SUN;
    toVec(from.az, from.el, u.uSun.value as THREE.Vector3);
    const c = [0, 1, 2].map((k) => lerp(a[2][k], b[2][k], t) * sun);
    (u.uSunCol.value as THREE.Vector3).set(c[0], c[1], c[2]);
    if (!this.file) return;
    // pictures dissolve into each other over the last part of each step
    const early = hour < 12, name = (k: string) => (early && MORNING[k]) || k;
    const ka = name(a[4]), kb = name(b[4]);
    const f = ka === kb ? 0 : Math.min(1, Math.max(0, (t - 0.5) / 0.5)), w = f * f * (3 - 2 * f);
    const pa = w < 1 ? this.picture(ka) : null, pb = w > 0 ? this.picture(kb) : null;
    const k = pa && pb ? w : pa || !pb ? 0 : 1, na = pa || !pb ? ka : kb, nb = pb || !pa ? kb : ka;
    const sa = this.file.skies[na], sb = this.file.skies[nb], place = (n: string) => (n === 'night' ? MOON : SUN);
    const turn = (n: string) => place(n).az - 90 - this.file!.skies[n].az, warp = (n: string) => Math.min(4, Math.max(0.3, Math.max(this.file!.skies[n].el, 1) / Math.max(place(n).el, 1)));
    if (pa || pb) {
      u.uSkyA.value = pa ?? pb; u.uSkyB.value = pb ?? pa;
      (u.uSkyKA.value as THREE.Vector4).set(sa.lo, sa.hi, turn(na) / 360, sky); (u.uSkyKB.value as THREE.Vector4).set(sb.lo, sb.hi, turn(nb) / 360, sky);
      (u.uSkyWarp.value as THREE.Vector4).set(warp(na), place(na).el, warp(nb), place(nb).el);
      u.uSkyMix.value = k;
    }
    (u.uDisc.value as THREE.Vector4).set(c[0], c[1], c[2], isMoon ? 2 : el > -1 ? 1 : 0);
    // light from the sky, turned with the picture, plus what the ground throws back
    const sh = u.uSH.value as THREE.Vector3[], up = Math.max(0, Math.sin(from.el * RAD));
    const g = [0.11, 0.115, 0.07].map((x, n) => x * (c[n] * up + sky * [0.85, 1, 1.25][n]));
    for (let n = 0; n < 9; n++) sh[n].set(this.file.ground[n] * g[0], this.file.ground[n] * g[1], this.file.ground[n] * g[2]);
    for (const [x, r, m] of [[sa, turn(na) * RAD, 1 - k], [sb, turn(nb) * RAD, k]] as [SkyInfo, number, number][]) {
      if (m <= 0) continue;
      const C = Math.cos(r), S = Math.sin(r), C2 = Math.cos(2 * r), S2 = Math.sin(2 * r);
      for (let c3 = 0; c3 < 3; c3++) {
        const l = x.sh.map((v) => v[c3] * m * sky);
        // second order as p (xx + zz - 2 yy) + q (xx - zz) + b xz: only q and b change when turned about the vertical
        const a2 = l[6] * 0.315392, b2 = l[7] * 1.092548, d2 = l[8] * 0.546274, p = (d2 + a2) / 2, q = (d2 - 3 * a2) / 2;
        const q1 = q * C2 - (b2 / 2) * S2, b1 = 2 * q * S2 + b2 * C2, a1 = (p - q1) / 2;
        [l[0], l[1], l[2] * C + l[3] * S, l[3] * C - l[2] * S, l[4] * C - l[5] * S, l[5] * C + l[4] * S, a1 / 0.315392, b1 / 1.092548, (2 * p - a1) / 0.546274]
          .forEach((v, n) => sh[n].setComponent(c3, sh[n].getComponent(c3) + v));
      }
    }
    for (const v of sh) v.multiplyScalar(1 / Math.PI);
    const d = this.ring.image.data as Float32Array, N = 128;
    for (let n = 0; n < N; n++) for (let c3 = 0; c3 < 3; c3++) {
      const v = (x: SkyInfo, r: number) => { const p = (((n + 0.5) / N) * 360 - r) / 360 * 64 - 0.5, q = ((p % 64) + 64) % 64, j = Math.floor(q); return lerp(x.ring[j][c3], x.ring[(j + 1) % 64][c3], q - j); };
      d[n * 4 + c3] = (v(sa, turn(na)) * (1 - k) + v(sb, turn(nb)) * k) * sky;
      d[n * 4 + 3] = 1;
    }
    this.ring.needsUpdate = true;
  }
  dispose() { for (const t of this.pics.values()) t.dispose(); this.ring.dispose(); (this.u.uCloudMap.value as THREE.Texture).dispose(); }
}

/** A one-pixel texture, used until the real one has loaded. */
export function flat(rgba: number[]) {
  const t = new THREE.DataTexture(new Uint8Array(rgba), 1, 1, THREE.RGBAFormat);
  t.needsUpdate = true;
  return t;
}

/** Loads a picture as a texture, decoded off the main thread and not flipped. */
export async function picture(url: string, o: { mip?: boolean; repeat?: boolean; srgb?: boolean; aniso?: number } = {}): Promise<THREE.Texture> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  const img = await createImageBitmap(await r.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const t = new THREE.Texture(img);
  t.flipY = false;
  t.generateMipmaps = o.mip !== false;
  t.minFilter = t.generateMipmaps ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  if (o.repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (o.srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (o.aniso) t.anisotropy = o.aniso;
  t.needsUpdate = true;
  return t;
}

/** Material with our own shaders: shared uniforms are passed by reference and so stay up to date by themselves. */
export function shader(frame: Frame, vertexShader: string, fragmentShader: string, uniforms: Record<string, THREE.IUniform> = {}, extra: THREE.ShaderMaterialParameters = {}) {
  return new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: HEAD + vertexShader, fragmentShader: HEAD + fragmentShader, uniforms: { ...frame.u, ...uniforms }, ...extra });
}
