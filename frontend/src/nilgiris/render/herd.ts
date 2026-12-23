// Draws all animals. Poses are solved on the CPU (rig.ts) into one bone texture; the GPU then bends one mesh per
// species for every animal of that species in a single call, so a herd of a hundred costs a handful of draws.
import * as THREE from 'three';
import { BUMP, LIGHT, SKIN } from './glsl';
import { flat, picture, shader, type Frame } from './frame';
import { parseModel, type Model } from './model';
import { MAX_BONES, solve, type Pose } from './rig';

const ROW = 128;

const VERT = /* glsl */ `
${SKIN}
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
in vec2 uv;
in vec4 color;
out vec3 vRel;
out vec3 vNor;
out vec3 vBind;
out vec2 vUv;
out vec4 vTint;
#ifdef FAR
out vec3 vCol;
#endif
void main() {
  skin(vRel, vNor, vBind);
  vTint = aTint;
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
uniform sampler2D uMap;
uniform sampler2D uNor;
uniform float uHeight;
uniform float uWet;
uniform vec4 uHead;   // middle of the head and its size
in vec3 vRel;
in vec3 vNor;
in vec3 vBind;
in vec2 vUv;
in vec4 vTint;
#ifdef FAR
in vec3 vCol;
#endif
out vec4 o;
void main() {
  vec3 n = normalize(vNor), base;
  float a = 1.0;
#ifdef FAR
  base = vCol;
#else
  vec4 t = texture(uMap, vUv);
  #ifdef CUT
  a = clamp((t.a - 0.5) / max(fwidth(t.a), 0.0001) + 0.5, 0.0, 1.0);
  if (a < 0.02) discard;
  if (!gl_FrontFacing) n = -n;
  #endif
  base = t.rgb;
  vec3 g = n;
  n = bump(n, vRel, vUv, texture(uNor, vUv).xyz * 2.0 - 1.0);
#endif
  float lum = dot(base, vec3(0.2126, 0.7152, 0.0722));
  base = mix(vec3(lum), base, vTint.w) * vTint.rgb;
  vec3 v = normalize(-vRel);
  vec2 rs = relief(uEye.xz + vRel.xz);
  float lit = rs.r * cloudShade(uEye.xz + vRel.xz) * castShade(vRel, normalize(vNor));
  float nl = dot(n, uSun), nv = max(dot(n, v), 0.0);
  // hair catches light a little beyond the edge of the shade, and glows along the outline
  float d = max(0.0, (nl + 0.12) / 1.12);
  float low = smoothstep(0.0, 0.75, vBind.y / uHeight);
  float ao = mix(0.42, 1.0, low) * mix(0.72, 1.0, clamp(n.y * 0.5 + 0.75, 0.0, 1.0)) * mix(0.6, 1.0, rs.g);
  vec3 amb = sky(n) * ao;
  vec3 c = base * (uSunCol * d * lit + amb);
  float rim = pow(1.0 - nv, 3.5);
  c += (base * 0.9 + 0.008) * rim * (amb * 0.9 + uSunCol * lit * max(0.0, dot(-v, uSun) * 0.5 + 0.45) * 0.55);
  float rough = mix(0.62, 0.34, uWet);
  c += uSunCol * lit * glint(n, v, uSun, rough, 0.035) * mix(0.3, 1.0, uWet);
  // eyes and wet noses: small, very dark and smooth
#ifndef FAR
  float eye = smoothstep(0.016, 0.004, lum) * step(distance(vBind, uHead.xyz), uHead.w) * uHead.w / max(uHead.w, 0.001);
  c += eye * (uSunCol * lit * glint(normalize(vNor), v, uSun, 0.13, 0.04) * 0.6 + sky(reflect(-v, normalize(vNor))) * 0.012);
#endif
  o = vec4(haze(c, vRel), a);
}`;

const DEPTH_VERT = /* glsl */ `
${SKIN}
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
in vec2 uv;
out vec2 vUv;
void main() { vec3 r, n, b; skin(r, n, b); vUv = uv; gl_Position = projectionMatrix * viewMatrix * vec4(r, 1.0); }`;
const DEPTH_FRAG = /* glsl */ `
uniform sampler2D uMap; in vec2 vUv; out vec4 o;
void main() {
#ifdef CUT
  if (texture(uMap, vUv).a < 0.5) discard;
#endif
  o = vec4(1.0);
}`;

interface Batch { mesh: THREE.Mesh; geo: THREE.InstancedBufferGeometry; slot: THREE.InstancedBufferAttribute; tint: THREE.InstancedBufferAttribute; n: number }
interface Kind {
  model: Model;
  hi: Batch; lo: Batch; shHi: Batch; shLo: Batch;
  mats: THREE.RawShaderMaterial[];
  map: THREE.IUniform<THREE.Texture>; nor: THREE.IUniform<THREE.Texture>;
  tex: 'none' | 'loading' | 'ready';
  used: number;
}

export interface HerdOptions { base: string; slots?: number; perKind?: number; anisotropy?: number }

export class Herd {
  readonly scene = new THREE.Group();
  readonly casters = new THREE.Group();
  private bones: THREE.DataTexture;
  private data: Float32Array;
  private kinds = new Map<string, Kind | 'loading' | 'failed'>();
  private slots: number;
  private per: number;
  private n = 0;
  private stamp = 0;
  private frame: Frame;
  private o: HerdOptions;
  private grey = flat([128, 120, 105, 255]);
  private level = flat([128, 128, 255, 255]);
  /** textures kept in memory at once */
  keep = 18;

  constructor(frame: Frame, o: HerdOptions) {
    this.frame = frame; this.o = o;
    this.slots = o.slots ?? 512; this.per = o.perKind ?? 256;
    this.data = new Float32Array(ROW * this.slots * 4);
    this.bones = new THREE.DataTexture(this.data, ROW, this.slots, THREE.RGBAFormat, THREE.FloatType);
    this.bones.needsUpdate = true;
  }

  /** The model if it is loaded; asks for it otherwise. */
  model(id: string): Model | null {
    const k = this.kinds.get(id);
    if (k === undefined) { void this.fetch(id); return null; }
    return typeof k === 'string' ? null : k.model;
  }
  async fetch(id: string): Promise<Model | null> {
    if (this.kinds.has(id)) return this.model(id);
    this.kinds.set(id, 'loading');
    try {
      const r = await fetch(`${this.o.base}animals/${id}.bin`);
      if (!r.ok) throw new Error(String(r.status));
      const m = await parseModel(await r.arrayBuffer());
      this.kinds.set(id, this.make(m));
      return m;
    } catch (e) {
      this.kinds.set(id, 'failed');
      console.warn(`Animal model ${id} did not load`, e);
      return null;
    }
  }

  private make(m: Model): Kind {
    const map = { value: this.grey as THREE.Texture }, nor = { value: this.level as THREE.Texture };
    const cut: Record<string, string> = m.alpha ? { CUT: '' } : {};
    const bare = ['elephant', 'croc', 'snake'].includes(m.gait);
    const mat = (vs: string, fs: string, far: boolean) => {
      const g = far ? m.lo : m.hi;
      return shader(this.frame, vs, fs, {
        uBones: { value: this.bones }, uMin: { value: g.userData.min }, uExt: { value: g.userData.ext }, uMap: map, uNor: nor,
        uHeight: { value: m.h }, uWet: { value: bare ? 0.35 : 0 }, uHead: { value: headBall(m) },
      }, { defines: far ? { FAR: '' } : cut, side: m.alpha ? THREE.DoubleSide : THREE.FrontSide, alphaToCoverage: m.alpha && !far });
    };
    const mats = [mat(VERT, FRAG, false), mat(VERT, FRAG, true), mat(DEPTH_VERT, DEPTH_FRAG, false), mat(DEPTH_VERT, DEPTH_FRAG, true)];
    const batch = (g: THREE.BufferGeometry, mt: THREE.Material, into: THREE.Group): Batch => {
      const geo = new THREE.InstancedBufferGeometry();
      geo.index = g.index;
      for (const k in g.attributes) geo.setAttribute(k, g.attributes[k]);
      const slot = new THREE.InstancedBufferAttribute(new Float32Array(this.per), 1), tint = new THREE.InstancedBufferAttribute(new Float32Array(this.per * 4), 4);
      slot.setUsage(THREE.DynamicDrawUsage); tint.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('aSlot', slot); geo.setAttribute('aTint', tint);
      geo.instanceCount = 0;
      const mesh = new THREE.Mesh(geo, mt);
      mesh.frustumCulled = false; mesh.visible = false; mesh.matrixAutoUpdate = false;
      into.add(mesh);
      return { mesh, geo, slot, tint, n: 0 };
    };
    return { model: m, hi: batch(m.hi, mats[0], this.scene), lo: batch(m.lo, mats[1], this.scene), shHi: batch(m.hi, mats[2], this.casters), shLo: batch(m.lo, mats[3], this.casters), mats, map, nor, tex: 'none', used: 0 };
  }

  private async paint(k: Kind) {
    k.tex = 'loading';
    const u = `${this.o.base}animals/${k.model.id}`, aniso = this.o.anisotropy ?? 8;
    try {
      const [a, b] = await Promise.all([picture(`${u}.webp`, { srgb: true, repeat: true, aniso }), picture(`${u}_n.webp`, { repeat: true, aniso })]);
      k.map.value = a; k.nor.value = b; k.tex = 'ready';
    } catch (e) { console.warn(`Pictures for ${k.model.id} did not load`, e); }
  }

  begin() {
    this.n = 0;
    this.stamp++;
    for (const k of this.kinds.values()) if (typeof k !== 'string') k.hi.n = k.lo.n = k.shHi.n = k.shLo.n = 0;
  }

  /** Adds one animal. p is relative to the eye; near: detailed mesh with pictures; visible: in view (otherwise only its shadow matters). */
  add(id: string, p: Pose, tint: readonly number[], near: boolean, visible: boolean, shadow: boolean): boolean {
    const k = this.kinds.get(id);
    if (k === undefined) { void this.fetch(id); return false; }
    if (typeof k === 'string' || this.n >= this.slots) return false;
    if (near) { k.used = this.stamp; if (k.tex === 'none') void this.paint(k); }
    const hi = near && k.tex === 'ready', b = hi ? k.hi : k.lo, s = near && hi ? k.shHi : k.shLo;
    if (b.n >= this.per) return false;
    const slot = this.n++;
    solve(k.model.rig, p, this.data, slot * ROW * 4);
    const put = (x: Batch) => { x.slot.array[x.n] = slot; (x.tint.array as Float32Array).set(tint, x.n * 4); x.n++; };
    if (visible) put(b);
    if (shadow && s.n < this.per) put(s);
    return true;
  }

  end() {
    if (this.n) {
      // one range per row is what three.js can send; past that a full upload is cheaper
      this.bones.clearUpdateRanges();
      if (this.n < 200) for (let i = 0; i < this.n; i++) this.bones.addUpdateRange(i * ROW * 4, ROW * 4);
      this.bones.needsUpdate = true;
    }
    let ready = 0;
    for (const k of this.kinds.values()) {
      if (typeof k === 'string') continue;
      if (k.tex === 'ready') ready++;
      for (const b of [k.hi, k.lo, k.shHi, k.shLo]) {
        b.mesh.visible = b.n > 0;
        b.geo.instanceCount = b.n;
        if (!b.n) continue;
        b.slot.clearUpdateRanges(); b.slot.addUpdateRange(0, b.n); b.slot.needsUpdate = true;
        b.tint.clearUpdateRanges(); b.tint.addUpdateRange(0, b.n * 4); b.tint.needsUpdate = true;
      }
    }
    if (ready > this.keep) this.forget();
  }
  /** Frees the pictures of the species that has been out of sight longest. */
  private forget() {
    let old: Kind | null = null;
    for (const k of this.kinds.values()) if (typeof k !== 'string' && k.tex === 'ready' && this.stamp - k.used > 600 && (!old || k.used < old.used)) old = k;
    if (!old) return;
    old.map.value.dispose(); old.nor.value.dispose();
    old.map.value = this.grey; old.nor.value = this.level; old.tex = 'none';
  }

  get count() { return this.n; }

  dispose() {
    for (const k of this.kinds.values()) {
      if (typeof k === 'string') continue;
      k.model.hi.dispose(); k.model.lo.dispose();
      for (const b of [k.hi, k.lo, k.shHi, k.shLo]) b.geo.dispose();
      for (const m of k.mats) m.dispose();
      k.map.value.dispose(); k.nor.value.dispose();
    }
    this.kinds.clear();
    this.bones.dispose(); this.grey.dispose(); this.level.dispose();
  }
}

/** black all over, so that dark says nothing about the eyes */
const DARK = /^(sloth|liontail|langur_nilgiri|boar|porcupine|civet_palm|gaur|black_eagle|vulture)/;
/** Sphere round the head without the muzzle's tip: where dark means an eye rather than dark hair. */
function headBall(m: Model) {
  const r = m.rig, i = r.head;
  if (i < 0) return new THREE.Vector4(0, 0, 0, 0);
  const l = r.len[i], k = i * 3;
  return new THREE.Vector4(r.a[k] + r.d[k] * l * 0.45, r.a[k + 1] + r.d[k + 1] * l * 0.45 + l * 0.1, r.a[k + 2], m.gait === 'snake' || DARK.test(m.id) ? 0 : l * 0.42);
}

export { MAX_BONES };
