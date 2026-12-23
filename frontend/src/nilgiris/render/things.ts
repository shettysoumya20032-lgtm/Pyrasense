// Things that do not bend: vehicles, masts, cameras, huts and people at work. Every kind is one mesh, drawn once for all
// things of that kind: a detailed one with pictures near the eye and a light one with plain colours further away.
import * as THREE from 'three';
import { BURN } from './burn';
import { flat, picture, shader, type Frame } from './frame';
import { BUMP, LIGHT } from './glsl';
import { gunzip } from './model';

const PLACE = /* glsl */ `
in vec4 position;
in vec4 normal;
in vec4 iP;   // foot relative to the eye, scale
in vec4 iQ;   // turn
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform vec3 uMin;
uniform float uExt;
vec3 turn(vec4 q, vec3 v) { vec3 t = 2.0 * cross(q.xyz, v); return v + q.w * t + cross(q.xyz, t); }
`;

const VERT = /* glsl */ `
${PLACE}
in vec4 iT;   // tint, share of its own colour
in vec2 uv;
in vec4 color;
out vec3 vRel;
out vec3 vNor;
out float vUp;
out vec2 vUv;
flat out vec4 vTint;
#ifdef FAR
out vec3 vCol;
#endif
void main() {
  vec3 own = uMin + position.xyz * uExt;
  vRel = iP.xyz + turn(iQ, own) * iP.w; vNor = turn(iQ, normal.xyz); vUp = own.y; vTint = iT;
#ifdef FAR
  vCol = color.rgb * color.rgb; // stored as square roots
#else
  vUv = uv;
#endif
  gl_Position = projectionMatrix * viewMatrix * vec4(vRel, 1.0);
}`;

const FRAG = /* glsl */ `
${LIGHT}
${BUMP}
#ifdef FIRE
${BURN}
#endif
uniform sampler2D uMap;
uniform sampler2D uNor;   // tilt along and across the picture, roughness
uniform float uTall;
in vec3 vRel;
in vec3 vNor;
in float vUp;
in vec2 vUv;
flat in vec4 vTint;
#ifdef FAR
in vec3 vCol;
#endif
out vec4 o;
void main() {
  vec3 g = normalize(vNor), v = normalize(-vRel), base;
  if (dot(g, v) < -0.02) g = -g;
  vec3 n = g;
  float rough = 0.75;
#ifdef FAR
  base = vCol;
#else
  base = texture(uMap, vUv).rgb;
  vec3 t = texture(uNor, vUv).rgb; vec2 k = t.rg * 2.0 - 1.0;
  rough = clamp(t.b, 0.08, 1.0);
  n = bump(n, vRel, vUv, vec3(k, sqrt(max(0.05, 1.0 - dot(k, k)))));
#endif
  base = mix(vec3(dot(base, vec3(0.2126, 0.7152, 0.0722))), base, vTint.w) * vTint.rgb;
  vec2 p = uEye.xz + vRel.xz, rs = relief(p);
  float lit = rs.r * cloudShade(p) * castShade(vRel, g), nv = max(dot(n, v), 0.0);
  // little light gets under a chassis or between the feet
  float ao = mix(0.35, 1.0, smoothstep(0.0, min(0.8, uTall * 0.35), vUp)) * mix(0.32, 1.0, clamp(n.y * 0.6 + 0.72, 0.0, 1.0)) * mix(0.6, 1.0, rs.g);
  vec3 c = base * (uSunCol * max(dot(n, uSun), 0.0) * lit + sky(n) * ao);
  // paint and glass mirror the sky
  vec3 m = reflect(-v, n), env = m.y > 0.0 ? mix(horizon(m), sky(m), clamp(m.y * 1.5, 0.0, 1.0)) : sky(m) * 0.6;
  c += env * (0.04 + 0.96 * pow(1.0 - nv, 5.0)) * (1.0 - rough) * (1.0 - rough) * ao + uSunCol * lit * glint(n, v, uSun, max(rough, 0.12), 0.04);
#ifdef FIRE
  c += base * FIRELIGHT * fireLight(p) * (0.7 + 0.3 * sin(uTime * 7.0 + p.x));
#endif
  o = vec4(haze(c, vRel), 1.0);
}`;

const CAST = /* glsl */ `
${PLACE}
void main() { gl_Position = projectionMatrix * viewMatrix * vec4(iP.xyz + turn(iQ, uMin + position.xyz * uExt) * iP.w, 1.0); }`;

interface Batch { mesh: THREE.Mesh; geo: THREE.InstancedBufferGeometry; p: THREE.InstancedBufferAttribute; q: THREE.InstancedBufferAttribute; t: THREE.InstancedBufferAttribute | null; n: number }
interface Kind { size: [number, number, number]; reach: number; hi: Batch; lo: Batch; cast: Batch; map: THREE.IUniform<THREE.Texture>; nor: THREE.IUniform<THREE.Texture>; tex: 'none' | 'loading' | 'ready'; plain: boolean; geos: THREE.BufferGeometry[]; mats: THREE.Material[] }
export interface Stand {
  /** the ground's slope (metres per metre to the east and south); left out for things that stand upright */
  slope?: { dx: number; dz: number };
  /** forward tilt in radians, for people at work */
  lean?: number;
  scale?: number;
  /** colour factors and the share of its own colour */
  tint?: readonly [number, number, number, number];
}
const PLAIN = [1, 1, 1, 1] as const;

export class Things {
  readonly scene = new THREE.Group();
  readonly casters = new THREE.Group();
  /** place relative to the eye and half width of everything near it: bushes make room */
  readonly guests: number[] = [];
  private kinds = new Map<string, Kind | 'loading' | 'failed'>();
  private grey = flat([128, 124, 116, 255]);
  private level = flat([128, 128, 190, 255]);
  private frustum = new THREE.Frustum(); private ball = new THREE.Sphere(); private focal = 1000;
  private m = new THREE.Matrix4(); private q = new THREE.Quaternion(); private f = new THREE.Vector3(); private u = new THREE.Vector3(); private r = new THREE.Vector3();

  constructor(private frame: Frame, private o: { base: string; per?: number; anisotropy?: number; fire?: boolean }) {}

  /** Length, height and width in metres once the model has arrived; asks for it otherwise. */
  size(id: string): [number, number, number] | null {
    const k = this.kinds.get(id);
    if (k === undefined) { void this.fetch(id); return null; }
    return typeof k === 'string' ? null : k.size;
  }
  async fetch(id: string): Promise<void> {
    if (this.kinds.has(id)) return;
    this.kinds.set(id, 'loading');
    try {
      const r = await fetch(`${this.o.base}things/${id}.bin`);
      if (!r.ok) throw new Error(String(r.status));
      this.kinds.set(id, this.make(await gunzip(await r.arrayBuffer())));
    } catch (e) { this.kinds.set(id, 'failed'); console.warn(`Model ${id} did not load`, e); }
  }

  private make(buf: ArrayBuffer): Kind {
    const n = new DataView(buf).getUint32(0, true), h = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n))) as { min: number[]; ext: number; size: [number, number, number]; hi: { v: number; t: number }; lo: { v: number; t: number } };
    let at = 4 + n;
    const take = (k: number) => { const s = buf.slice(at, at + k); at += k; return s; };
    const four = <T extends Uint16Array | Int8Array | Uint8Array>(a: T, out: T, last: number) => { for (let i = 0; i * 3 < a.length; i++) { out[i * 4] = a[i * 3]; out[i * 4 + 1] = a[i * 3 + 1]; out[i * 4 + 2] = a[i * 3 + 2]; out[i * 4 + 3] = last; } return out; };
    const geo = (part: 'hi' | 'lo') => {
      const { v, t } = h[part], g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(four(new Uint16Array(take(v * 6)), new Uint16Array(v * 4), 0), 4, true));
      g.setAttribute('normal', new THREE.BufferAttribute(four(new Int8Array(take(v * 3)), new Int8Array(v * 4), 0), 4, true));
      if (part === 'hi') g.setAttribute('uv', new THREE.BufferAttribute(new Uint16Array(take(v * 4)), 2, true));
      else g.setAttribute('color', new THREE.BufferAttribute(four(new Uint8Array(take(v * 3)), new Uint8Array(v * 4), 255), 4, true));
      g.setIndex(new THREE.BufferAttribute(v >= 65536 ? new Uint32Array(take(t * 12)) : new Uint16Array(take(t * 6)), 1));
      return g;
    };
    const hi = geo('hi'), lo = geo('lo');
    return this.kind(h, hi, lo, false);
  }
  /** plain: only the light mesh with its own colours, however close the eye is */
  private kind(h: { min: number[]; ext: number; size: [number, number, number] }, hi: THREE.BufferGeometry, lo: THREE.BufferGeometry, plain: boolean): Kind {
    const map = { value: this.grey as THREE.Texture }, nor = { value: this.level as THREE.Texture };
    const u = { uMin: { value: new THREE.Vector3().fromArray(h.min) }, uExt: { value: h.ext }, uTall: { value: h.size[1] }, uMap: map, uNor: nor }, fire: Record<string, string> = this.o.fire ? { FIRE: '' } : {};
    const mats = [shader(this.frame, VERT, FRAG, u, { side: THREE.DoubleSide, defines: fire }), shader(this.frame, VERT, FRAG, u, { side: THREE.DoubleSide, defines: { ...fire, FAR: '' } }), shader(this.frame, CAST, 'out vec4 o; void main() { o = vec4(1.0); }', u, { side: THREE.DoubleSide })];
    const per = this.o.per ?? 96;
    const batch = (g: THREE.BufferGeometry, mat: THREE.Material, into: THREE.Group, tint: boolean): Batch => {
      const q = new THREE.InstancedBufferGeometry(), mk = () => new THREE.InstancedBufferAttribute(new Float32Array(per * 4), 4).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute, p = mk(), r = mk(), t = tint ? mk() : null;
      q.index = g.index;
      for (const k in g.attributes) q.setAttribute(k, g.attributes[k]);
      q.setAttribute('iP', p); q.setAttribute('iQ', r); if (t) q.setAttribute('iT', t);
      q.instanceCount = 0; q.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
      const mesh = new THREE.Mesh(q, mat);
      mesh.frustumCulled = false; mesh.visible = false; mesh.matrixAutoUpdate = false; into.add(mesh);
      return { mesh, geo: q, p, q: r, t, n: 0 };
    };
    const [l, t, w] = h.size;
    return { size: h.size, reach: Math.hypot(l, w) / 2 + t, hi: batch(hi, mats[0], this.scene, true), lo: batch(lo, mats[1], this.scene, true), cast: batch(lo, mats[2], this.casters, false), map, nor, tex: 'none', plain, geos: plain ? [lo] : [hi, lo], mats };
  }
  private async paint(id: string, k: Kind) {
    k.tex = 'loading';
    const u = `${this.o.base}things/${id}`, aniso = this.o.anisotropy ?? 8;
    try { const [a, b] = await Promise.all([picture(`${u}.webp`, { srgb: true, repeat: true, aniso }), picture(`${u}_n.webp`, { repeat: true, aniso })]); k.map.value = a; k.nor.value = b; k.tex = 'ready'; } catch (e) { console.warn(`Pictures of ${id} did not load`, e); }
  }

  /** A simple shape made here instead of a loaded model; colour in light values. */
  shape(id: string, g: THREE.BufferGeometry, colour: [number, number, number]) {
    if (this.kinds.has(id)) return;
    const p = g.getAttribute('position'), n = g.getAttribute('normal'), v = p.count, P = new Float32Array(v * 4), N = new Float32Array(v * 4), K = new Float32Array(v * 4);
    g.computeBoundingBox();
    for (let i = 0; i < v; i++) { P.set([p.getX(i), p.getY(i), p.getZ(i), 0], i * 4); N.set([n.getX(i), n.getY(i), n.getZ(i), 0], i * 4); K.set([...colour.map(Math.sqrt), 1], i * 4); }
    const q = new THREE.BufferGeometry(), s = g.boundingBox!.getSize(new THREE.Vector3());
    q.setAttribute('position', new THREE.BufferAttribute(P, 4)); q.setAttribute('normal', new THREE.BufferAttribute(N, 4)); q.setAttribute('color', new THREE.BufferAttribute(K, 4)); q.setIndex(g.getIndex()); g.dispose();
    this.kinds.set(id, this.kind({ min: [0, 0, 0], ext: 1, size: [s.x, s.y, s.z] }, q, q, true));
  }

  /** focal: pixels per radian */
  begin(cam: THREE.PerspectiveCamera, focal: number) {
    this.frustum.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse), cam.coordinateSystem);
    this.focal = focal; this.guests.length = 0;
    for (const k of this.kinds.values()) if (typeof k !== 'string') k.hi.n = k.lo.n = k.cast.n = 0;
  }
  /** x, y, z: foot in the region; yaw as for animals: 0 east, growing towards the south. Returns its height on the picture in pixels, 0 if it cannot be seen. */
  put(id: string, x: number, y: number, z: number, yaw: number, s: Stand = {}): number {
    const k = this.kinds.get(id), e = this.frame.eye;
    if (k === undefined) { void this.fetch(id); return 0; }
    if (typeof k === 'string') return 0;
    const S = s.scale ?? 1, dx = x - e.x, dy = y - e.y, dz = z - e.z, d = Math.hypot(dx, dy + (k.size[1] * S) / 2, dz), px = (Math.max(k.size[1], k.size[0] * 0.6) * S * this.focal) / Math.max(d, 0.3);
    if (px < 1.2) return 0;
    this.ball.center.set(dx, dy + (k.size[1] * S) / 2, dz); this.ball.radius = k.reach * S;
    const seen = this.frustum.intersectsSphere(this.ball), shadow = d < 160;
    if (!seen && !shadow) return 0;
    const { f, u, r } = this, a = s.lean ?? 0, c = Math.cos(yaw), n = Math.sin(yaw);
    if (s.slope) u.set(-s.slope.dx, 1, -s.slope.dz).normalize(); else u.set(Math.sin(a) * c, Math.cos(a), Math.sin(a) * n);
    f.set(c, 0, n); f.addScaledVector(u, -f.dot(u)).normalize(); r.crossVectors(f, u);
    this.q.setFromRotationMatrix(this.m.makeBasis(f, u, r));
    const near = px > 26 && !k.plain;
    if (near && k.tex === 'none') void this.paint(id, k);
    const add = (b: Batch) => {
      const i = b.n * 4;
      if (i >= b.p.array.length) return;
      b.p.array[i] = dx; b.p.array[i + 1] = dy; b.p.array[i + 2] = dz; b.p.array[i + 3] = S;
      b.q.array[i] = this.q.x; b.q.array[i + 1] = this.q.y; b.q.array[i + 2] = this.q.z; b.q.array[i + 3] = this.q.w;
      if (b.t) (b.t.array as Float32Array).set(s.tint ?? PLAIN, i);
      b.n++;
    };
    if (seen) add(near && k.tex === 'ready' ? k.hi : k.lo);
    if (shadow) add(k.cast);
    if (d < 70) this.guests.push(dx, dz, (Math.max(k.size[0], k.size[2]) * S) / 2);
    return seen ? px : 0;
  }
  end() {
    for (const k of this.kinds.values()) {
      if (typeof k === 'string') continue;
      for (const b of [k.hi, k.lo, k.cast]) {
        b.mesh.visible = b.n > 0; b.geo.instanceCount = b.n;
        if (b.n) for (const a of [b.p, b.q, b.t]) if (a) { a.clearUpdateRanges(); a.addUpdateRange(0, b.n * 4); a.needsUpdate = true; }
      }
    }
  }
  dispose() {
    for (const k of this.kinds.values()) {
      if (typeof k === 'string') continue;
      for (const g of [...k.geos, k.hi.geo, k.lo.geo, k.cast.geo]) g.dispose();
      for (const m of k.mats) m.dispose();
      k.map.value.dispose(); k.nor.value.dispose();
    }
    this.kinds.clear(); this.grey.dispose(); this.level.dispose();
  }
}
