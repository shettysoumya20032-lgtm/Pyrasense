// Flames and smoke. The flames are filmed ones; the graphics card sets them wherever the burn map (burn.ts) says that something
// burns, as high as the vegetation there allows. The smoke is a cloud of soft puffs that rise from the burning cells, drift
// with the simulation's wind, grow and thin out. Both are there to be looked at: nothing in the simulation reads them.
import * as THREE from 'three';
import type { Region } from '../region';
import { DEPTH, KX, KZ, WIDTH } from '../region';
import { BURN, type Burn } from './burn';
import { shader, type Frame } from './frame';
import { LIGHT } from './glsl';
import { fetchBlob, Stack } from './maps';
import { HEIGHT } from './terrain';

const ROW = 7, MANY = ROW * ROW, PATCHES = 3000, FRAMES = 48;

const FLAME_VERT = /* glsl */ `
in vec3 position;   // side, height, number in the patch
in vec4 iA;         // corner of the patch relative to the eye (x, z), its size, random
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform vec3 uEye;
uniform float uPixel;
uniform vec4 uBlow; // where the wind blows to, metres per second, time
${BURN}
${HEIGHT}
out vec3 vA;
out vec3 vB;
out vec3 vRel;
flat out vec2 vK;   // blend of the two pictures, brightness
out float vFoot;
// height of flames by ground kind, metres
//                       water town field tea hgrass dgrass scrub dry moist everg shola gum pine shade river rock
const float TALL[16] = float[16](.5, 1.6, 1.5, 1.5, 2.3, 2.9, 4.2, 4.8, 4.4, 4.6, 4.4, 6.8, 6.2, 2.6, 3.2, 1.3);
// top of the crowns, metres; 0 where flames are in the open anyway
const float CROWN[16] = float[16](.0, .0, .0, .0, .0, .0, .0, 14.0, 17.0, 23.0, 12.0, 27.0, 15.0, 14.0, 15.0, .0);
vec4 rnd(vec2 p) { vec4 q = fract(vec4(p.xyxy) * vec4(0.1031, 0.1030, 0.0973, 0.1099)); q += dot(q, q.wzxy + 33.33); return fract((q.xxyz + q.yzzw) * q.zywx); }
void main() {
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  vec4 r = rnd(vec2(position.z + 1.7, iA.w * 977.0)), s = rnd(vec2(iA.w * 731.0 + 3.0, position.z * 3.1 + 5.0));
  vec2 foot = iA.xy + (vec2(mod(position.z, ${ROW}.0), floor(position.z / ${ROW}.0)) + 0.1 + 0.8 * r.xy) / ${ROW}.0 * iA.z, p = uEye.xz + foot;
  float heat = burnAt(p).w;
  // as many flames as the fire is fierce, each flaring up and dying down
  float beat = 0.78 + 0.22 * sin(uBlow.w * (0.7 + 1.4 * s.x) + s.y * 40.0);
  if (min(1.0, heat * 2.2) * beat < 0.05 + 0.82 * r.z) return;
  vec3 h = baseHeight(p);
  float d = length(vec3(foot.x, h.x - uEye.y, foot.y));
  vec3 at = vec3(foot.x, h.x + (d < 420.0 ? bumpAt(p, h.yz) : 0.0) - uEye.y - 0.06, foot.y);
  int kind = int(texelFetch(uShore, clamp(ivec2((p + vec2(${WIDTH / 2}.0, ${DEPTH / 2}.0)) / 20.0), ivec2(0), ivec2(${KX - 1}, ${KZ - 1})), 0).g * 255.0 + 0.5);
  float own = TALL[kind] * (0.5 + 0.95 * r.w * r.w + 0.25 * r.w) * (0.3 + 0.7 * heat) * beat;
  // in the woods single trees flare up to their crowns where the front is fierce
  if (kind >= 7 && kind <= 14 && fract(s.z * 7.3) > 0.80) own *= 1.0 + 2.1 * smoothstep(0.42, 0.85, heat);
  // a slow fire creeps along under the crowns, out of sight; here and there a whole tree takes fire
  float lift = 0.0;
  vec2 tree = floor(p / 9.0); vec4 t = rnd(tree + 0.5);
  if (CROWN[kind] > 0.0 && heat > 0.2 && t.x < 0.6 * (1.0 - smoothstep(0.45, 0.8, heat)) && distance(p, (tree + 0.25 + 0.5 * t.yz) * 9.0) < max(3.0, iA.z * 0.16)) { own = CROWN[kind] * (0.55 + 0.45 * r.w) * beat; lift = CROWN[kind] * (0.1 + 0.6 * s.z); }
  at.y += lift;
  // from afar one flame stands for its neighbours, or it would be thinner than a pixel
  float tall = max(own, uPixel * d * 4.5), wide = min(max(tall * 0.54, iA.z / ${ROW}.0 * 1.25), tall * 1.7);
  vec3 v = -at / max(d, 0.01), side = normalize(vec3(v.z, 0.0, -v.x) + vec3(1e-5, 0.0, 0.0)), up = normalize(mix(vec3(0.0, 1.0, 0.0), cross(v, side), 0.8 * smoothstep(0.45, 0.95, v.y)));
  float lean = min(0.9, uBlow.z * 0.085) * (0.6 + 0.8 * s.z);
  vRel = at + (side + vec3(0.0, dot(h.yz, side.xz), 0.0)) * position.x * wide * 0.5 + (up + vec3(uBlow.x, 0.0, uBlow.y) * lean) * position.y * tall;
  // tall flames move more slowly
  float f = fract(uBlow.w * 26.0 / sqrt(max(own / 1.4, 1.0)) / ${FRAMES}.0 + r.x * 7.0) * ${FRAMES}.0, a = floor(f), b = mod(a + 1.0, ${FRAMES}.0), layer = floor(s.w * 2.999);
  vec2 uv = vec2(0.5 + position.x * (s.y > 0.5 ? 0.49 : -0.49), mix(0.956, 0.012, position.y));
  vA = vec3((vec2(mod(a, 8.0), floor(a / 8.0)) + uv) / vec2(8.0, 6.0), layer);
  vB = vec3((vec2(mod(b, 8.0), floor(b / 8.0)) + uv) / vec2(8.0, 6.0), layer);
  vK = vec2(f - a, 0.75 + 0.5 * s.z); vFoot = position.y;
  gl_Position = projectionMatrix * viewMatrix * vec4(vRel, 1.0);
}`;

const FLAME_FRAG = /* glsl */ `
uniform sampler2DArray uFlame;
uniform float uPower;
${LIGHT}
in vec3 vA;
in vec3 vB;
in vec3 vRel;
flat in vec2 vK;
in float vFoot;
out vec4 o;
void main() {
  vec3 c = mix(texture(uFlame, vA).rgb, texture(uFlame, vB).rgb, vK.x);
  float body = max(c.r, max(c.g, c.b)), d = length(vRel);
  if (body < 0.004) discard;
  o = vec4(c * vK.y * uPower * hazeT(vRel, max(d, 0.01)), min(body * 1.1, 0.7)) * smoothstep(2.0, 7.0, d) * smoothstep(0.0, 0.13, vFoot);
}`;

const SMOKE_VERT = /* glsl */ `
in vec2 position;
in vec4 iA;         // place relative to the eye, radius
in vec4 iB;         // turn, picture, opacity, firelight
in vec4 iC;         // age 0 to 1, random, height above the ground, freshness
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
${LIGHT}
out vec2 vUv;
out vec3 vRel;
flat out vec4 vK;   // corner of the picture, opacity, firelight
flat out vec4 vC;
flat out vec3 vSun; // sun and sky as seen from the turned puff
flat out vec3 vTop;
flat out float vLit;
flat out float vThin; // 1 for the veil over burnt ground
void main() {
  float d = length(iA.xyz), c = cos(iB.x), s = sin(iB.x);
  vec3 v = -iA.xyz / max(d, 0.01), side = normalize(vec3(v.z, 0.0, -v.x) + vec3(1e-5, 0.0, 0.0)), up = cross(v, side), X = side * c + up * s, Y = up * c - side * s;
  vRel = iA.xyz + (X * position.x + Y * position.y) * iA.w;
  vUv = vec2(position.x, -position.y) * 0.5 + 0.5;
  vThin = step(5.5, iB.y);
  float pic = mod(iB.y, 6.0);
  vK = vec4(mod(pic, 3.0), floor(pic / 3.0), iB.z * smoothstep(0.15, 1.1, d / iA.w), iB.w);
  vC = iC;
  vSun = vec3(dot(uSun, X), dot(uSun, Y), dot(uSun, v)); vTop = vec3(X.y, Y.y, v.y);
  vec2 q = uEye.xz + iA.xz;
  vLit = mix(relief(q).r, 1.0, clamp(iC.z / 500.0, 0.0, 1.0)) * cloudShade(q);
  gl_Position = projectionMatrix * viewMatrix * vec4(vRel, 1.0);
}`;

const SMOKE_FRAG = /* glsl */ `
${LIGHT}
uniform sampler2D uSmokeA;  // light from the right, from above, from the viewer; opacity
uniform sampler2D uSmokeB;  // light from the left, from below, from behind
uniform sampler2D uHeights;
uniform float uNight;       // how much the light of the flames shows in the smoke
in vec2 vUv;
in vec3 vRel;
flat in vec4 vK;
flat in vec4 vC;
flat in vec3 vSun;
flat in vec3 vTop;
flat in float vLit;
flat in float vThin;
out vec4 o;
float from(vec3 l, vec4 a, vec3 b) { vec3 q = l * l; return dot(q, vec3(l.x > 0.0 ? a.r : b.r, l.y > 0.0 ? a.g : b.g, l.z > 0.0 ? a.b : b.b)); }
void main() {
  vec2 uv = (vK.xy + clamp(vUv, 0.004, 0.996)) / vec2(3.0, 2.0);
  vec4 a = texture(uSmokeA, uv);
  if (a.a < 0.004) discard;
  // the wind tears old puffs apart
  float n = texture(uCloudMap, vUv * 0.19 + vec2(vC.y, vC.y * 7.3)).r * 0.6 + texture(uCloudMap, vUv * 0.55 + vec2(vC.y * 3.1, vC.x * 0.12)).g * 0.4;
  vec2 e = vUv * 2.0 - 1.0;
  // young puffs are compact, old ones fade towards their rim: a single one must not look like a ball
  float soft = max(vThin, smoothstep(0.04, 0.35, vC.x)), al = a.a * smoothstep(1.0, mix(0.4, -0.25, soft), dot(e, e)) * mix(1.0, smoothstep(0.30, 0.70, n + (a.a - 0.55) * 0.5), max(vThin, 0.5 + 0.5 * vC.x)) * vK.z;
  // no hard edge where a puff meets the ground
  float land = texture(uHeights, (uEye.xz + vRel.xz + vec2(${WIDTH / 2}.0, ${DEPTH / 2}.0)) / vec2(${WIDTH}.0, ${DEPTH}.0)).r;
  al *= smoothstep(-2.0, 16.0, uEye.y + vRel.y - land);
  if (al < 0.003) discard;
  vec3 b = texture(uSmokeB, uv).rgb, tone = mix(vec3(0.66, 0.68, 0.71), vec3(0.44, 0.41, 0.385), vC.w);
  vec3 c = tone * (uSunCol * vLit * (from(vSun, a, b) * 0.95 + 0.10) + sky(vec3(0.0, 1.0, 0.0)) * (0.30 + 0.70 * from(vTop, a, b)) + sky(vec3(0.0, -1.0, 0.0)) * 0.6 * from(-vTop, a, b));
  c += vec3(1.6, 0.5, 0.1) * uNight * vK.w * (0.10 + 0.90 * from(-vTop, a, b));
  o = vec4(haze(c, vRel) * al, al);
}`;

export interface BlazeOptions { base: string; /** most smoke puffs at once */ puffs: number }

export class Blaze {
  readonly scene = new THREE.Group();
  private flames: THREE.Mesh | null = null;
  private smoke: THREE.Mesh | null = null;
  private patch!: THREE.InstancedBufferAttribute;
  private at: THREE.InstancedBufferAttribute; private look: THREE.InstancedBufferAttribute; private state: THREE.InstancedBufferAttribute;
  private blow = { value: new THREE.Vector4(1, 0, 2, 0) };
  private power = { value: 2.6 };
  private dark = { value: 0.3 };
  private cells: { x: number; y: number; z: number; heat: number; k: number; slope: number }[] = [];
  private seen = NaN; private version = -1; private total = 0;
  private frustum = new THREE.Frustum(); private ball = new THREE.Sphere();
  private things: { dispose(): void }[] = [];
  // one entry per puff
  private n: number; private x: Float64Array; private y: Float64Array; private z: Float64Array; private age: Float32Array; private r0: Float32Array; private seed: Float32Array; private rise: Float32Array; private gone: Float32Array; private floor: Float32Array; private way: Float32Array; private thick: Float32Array; private thin: Uint8Array;
  /** places from which a column of smoke rises for some time */
  private stacks: { x: number; z: number; y: number; big: number; swing: number }[] = [];
  private clock = 0; private nextStack = 0;
  private due = 0; private turn = 0; private pace = 1; private fresh = true;
  private order: Uint32Array; private depth: Float32Array;
  /** smoke is drawn */
  smoky = true;

  constructor(private frame: Frame, private region: Region, private burn: Burn, private shared: Record<string, THREE.IUniform>, private o: BlazeOptions) {
    const n = (this.n = o.puffs), f = () => new Float32Array(n), d = () => new Float64Array(n);
    this.x = d(); this.y = d(); this.z = d(); this.age = f().fill(1); this.r0 = f(); this.seed = f(); this.rise = f(); this.gone = f(); this.floor = f(); this.way = f(); this.thick = f(); this.thin = new Uint8Array(n);
    this.order = new Uint32Array(n); this.depth = f();
    const at = () => new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute;
    this.at = at(); this.look = at(); this.state = at();
  }

  async load(r: THREE.WebGLRenderer) {
    const b = `${this.o.base}fire/`, raw = { premultiplyAlpha: 'none', colorSpaceConversion: 'none' } as const, get = async (n: string) => createImageBitmap(await fetchBlob(`${b}${n}.webp`), raw);
    const [f0, f1, f2, a, c] = await Promise.all(['flame0', 'flame1', 'flame2', 'smoke_a', 'smoke_b'].map(get));
    const atlas = new Stack(1024, 1440, 3, { srgb: true, aniso: 2 });
    [f0, f1, f2].forEach((x, i) => { atlas.put(r, i, [x]); x.close(); });
    atlas.shrink(r);
    const tex = (img: ImageBitmap) => { const t = new THREE.Texture(img); t.flipY = false; t.minFilter = THREE.LinearMipmapLinearFilter; t.needsUpdate = true; return t; }, sa = tex(a), sb = tex(c);
    // flames: many quads in one patch, each instance is a patch of ground
    const g = new THREE.InstancedBufferGeometry(), p = new Float32Array(MANY * 12), ix = new Uint16Array(MANY * 6);
    for (let i = 0; i < MANY; i++) { p.set([-1, 0, i, 1, 0, i, 1, 1, i, -1, 1, i], i * 12); ix.set([0, 1, 2, 0, 2, 3].map((v) => v + i * 4), i * 6); }
    g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setIndex(new THREE.BufferAttribute(ix, 1));
    this.patch = new THREE.InstancedBufferAttribute(new Float32Array(PATCHES * 4), 4).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute;
    g.setAttribute('iA', this.patch); g.instanceCount = 0; g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    const over: THREE.ShaderMaterialParameters = { transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor };
    const fm = shader(this.frame, FLAME_VERT, FLAME_FRAG, { ...this.shared, uFlame: { value: atlas.tex }, uBlow: this.blow, uPower: this.power }, over);
    this.flames = new THREE.Mesh(g, fm);
    const q = new THREE.InstancedBufferGeometry();
    q.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]), 2)); q.setIndex([0, 1, 2, 0, 2, 3]);
    q.setAttribute('iA', this.at); q.setAttribute('iB', this.look); q.setAttribute('iC', this.state); q.instanceCount = 0; q.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    const sm = shader(this.frame, SMOKE_VERT, SMOKE_FRAG, { uHeights: this.shared.uHeights, uSmokeA: { value: sa }, uSmokeB: { value: sb }, uNight: this.dark }, over);
    this.smoke = new THREE.Mesh(q, sm);
    // flames last: they shine through the smoke, and the front stays easy to find
    this.smoke.renderOrder = 40; this.flames.renderOrder = 41;
    for (const m of [this.flames, this.smoke]) { m.frustumCulled = false; m.matrixAutoUpdate = false; m.visible = false; this.scene.add(m); }
    this.things = [atlas, sa, sb, g, q, fm, sm];
  }

  /** Lists the burning cells again when the fire has moved on. */
  private look2() {
    const b = this.burn, S = b.study;
    if (b.version === this.version && Math.abs(b.now - this.seen) < 0.5) return;
    this.version = b.version; this.seen = b.now;
    this.cells = b.burning().map(({ cell, heat }) => {
      const r = Math.floor(cell / S.cols), c = cell % S.cols, x = S.x + (c + 0.5) * S.cell, z = S.z + (r + 0.5) * S.cell, T = b.time;
      const w = T[r * S.cols + Math.max(0, c - 1)], e = T[r * S.cols + Math.min(S.cols - 1, c + 1)], n = T[Math.max(0, r - 1) * S.cols + c], s = T[Math.min(S.rows - 1, r + 1) * S.cols + c];
      return { x, z, y: this.region.base(x, z).y, heat, k: cell, slope: Math.min(4, Math.hypot(e - w, s - n) / (2 * S.cell)) };
    });
    this.total = this.cells.reduce((s, c) => s + c.heat, 0);
  }
  /** Is anything burning? */
  get alight() { return this.total > 0; }
  /** Every separate fire, the fiercest first: a burning place near its middle, and how far it reaches. */
  fires(): { x: number; z: number; reach: number }[] {
    const lit = this.cells.filter((c) => c.heat > 0), far = this.burn.study.cell * 3.2, left = new Set(lit), out: { x: number; z: number; reach: number; n: number }[] = [];
    for (const first of lit) {
      if (!left.delete(first)) continue;
      const all = [first];
      for (let i = 0; i < all.length; i++) for (const c of left) if (Math.hypot(c.x - all[i].x, c.z - all[i].z) < far) { left.delete(c); all.push(c); }
      // the front rather than the embers, and a burning place close to its middle: inside a ring of fire there is only burnt ground
      const hot = all.filter((c) => c.heat > 0.9), use = hot.length ? hot : all, x = use.reduce((s, c) => s + c.x, 0) / use.length, z = use.reduce((s, c) => s + c.z, 0) / use.length, best = use.reduce((a, c) => (Math.hypot(c.x - x, c.z - z) < Math.hypot(a.x - x, a.z - z) ? c : a));
      out.push({ x: best.x, z: best.z, reach: Math.max(...use.map((c) => Math.hypot(c.x - best.x, c.z - best.z))), n: all.reduce((s, c) => s + c.heat, 0) });
    }
    return out.sort((a, b) => b.n - a.n);
  }

  /** wind: metres per second towards east (x) and south (z); lapse: minutes of the simulation per second of real time. */
  update(cam: THREE.PerspectiveCamera, dt: number, real: number, wind: { x: number; z: number }, lapse: number, still = false) {
    if (!this.flames || !this.smoke) return;
    this.look2();
    // the wind of a new hour takes over within a few seconds
    const B = this.blow.value, k = this.fresh ? 1 : 1 - Math.exp(-dt * 0.7), vx = B.x * B.z + (wind.x - B.x * B.z) * k, vz = B.y * B.z + (wind.z - B.y * B.z) * k, v = Math.hypot(vx, vz);
    if (v > 0.01) B.set(vx / v, vz / v, v, real % 3600); else B.set(B.x, B.y, 0.01, real % 3600);
    this.power.value = 2.1 - 1.2 * this.frame.night; this.dark.value = 0.25 + 0.75 * this.frame.night;
    this.frustum.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse), cam.coordinateSystem);
    this.spread();
    if (this.smoky) this.drift(dt, vx, vz, lapse, still); else this.smoke.visible = false;
    this.fresh = false;
  }

  /** Covers the burning cells with patches of flames, small ones near the eye. */
  private spread() {
    const e = this.frame.eye, A = this.patch.array as Float32Array, S = this.burn.study.cell, F = this.flames!;
    let n = 0;
    const put = (x: number, z: number, s: number, c: { y: number; slope: number }) => {
      if (n >= PATCHES) return;
      const a = this.burn.age(x + s / 2, z + s / 2);
      if (a !== null && a < -Math.max(5, (s * 0.75 + 42) * c.slope)) return; // the fire is still far from here
      A[n * 4] = x - e.x; A[n * 4 + 1] = z - e.z; A[n * 4 + 2] = s; A[n * 4 + 3] = ((Math.round(x * 8) * 7919 + Math.round(z * 8) * 104729) % 1000 + 1000) % 1000 / 1000; n++;
    };
    const cut = (x: number, z: number, s: number, c: { y: number; slope: number }) => {
      const cx = x + s / 2 - e.x, cz = z + s / 2 - e.z, d = Math.hypot(cx, c.y - e.y, cz);
      this.ball.center.set(cx, c.y - e.y, cz); this.ball.radius = s * 0.75 + 25;
      if (!this.frustum.intersectsSphere(this.ball)) return;
      if (s > 13 && d < s * (s > 60 ? 28 : s > 30 ? 13 : 5)) { const h = s / 2; cut(x, z, h, c); cut(x + h, z, h, c); cut(x, z + h, h, c); cut(x + h, z + h, h, c); return; }
      put(x, z, s, c);
    };
    for (const c of this.cells) cut(c.x - S / 2, c.z - S / 2, S, c);
    F.visible = n > 0; (F.geometry as THREE.InstancedBufferGeometry).instanceCount = n;
    if (n) { this.patch.clearUpdateRanges(); this.patch.addUpdateRange(0, n * 4); this.patch.needsUpdate = true; }
  }

  /** Forgets all smoke, for example after a jump back in time. */
  clear() { this.age.fill(1); this.stacks = []; this.fresh = true; this.seen = NaN; }

  /** A random burning spot, fierce ones more often. */
  private spot() {
    let t = Math.random() * this.total, c = this.cells[0];
    for (const q of this.cells) { t -= q.heat; if (q.heat > 0) c = q; if (t <= 0) break; }
    const S = this.burn.study.cell;
    let x = c.x, z = c.z;
    for (let k = 0; k < 6; k++) { x = c.x + (Math.random() - 0.5) * S; z = c.z + (Math.random() - 0.5) * S; const a = this.burn.age(x, z); if (a !== null && a > 0 && a < 40) break; }
    return { x, z, y: this.region.base(x, z).y, big: (1 + 0.14 * Math.log2(1 + this.total / 10)) * (0.8 + 0.5 * Math.random()), swing: Math.random() * 40 };
  }
  private born(i: number) {
    // most smoke rises in a few columns that wander with the front; the rest hangs over the burning ground as a thin veil
    const want = Math.min(9, 2 + Math.round(this.total / 5)), S = this.stacks, veil = Math.random() < 0.24;
    while (S.length > want) S.pop();
    while (S.length < want) S.push(this.spot());
    const k = this.nextStack++ % want, old = this.burn.age(S[k].x, S[k].z);
    if (old === null || old < -2 || old > 50 || Math.random() < 0.002) S[k] = this.spot();
    const s = veil ? this.spot() : S[k], wide = 30 * s.big;
    let x = s.x, z = s.z;
    // a stretch of the front feeds one column
    if (!veil) for (let q = 0; q < 4; q++) { const u = s.x + (Math.random() + Math.random() - 1) * wide, w = s.z + (Math.random() + Math.random() - 1) * wide, a = this.burn.age(u, w); if (a !== null && a > -1 && a < 40) { x = u; z = w; break; } }
    const y = veil ? s.y : this.region.base(x, z).y;
    this.x[i] = x; this.z[i] = z; this.y[i] = y + 3; this.floor[i] = y; this.age[i] = 0; this.gone[i] = 0; this.seed[i] = Math.random(); this.thin[i] = veil ? 1 : 0;
    this.r0[i] = (veil ? 34 + 26 * Math.random() : 6 + 9 * Math.random()) * s.big; this.rise[i] = (veil ? 0.9 : 3.0) * (0.75 + 0.5 * Math.random()) * s.big;
    this.thick[i] = veil ? 0.13 : 0.26 + 0.2 * Math.random();
    // one column bends as a whole, only a little puff by puff
    this.way[i] = 0.20 * Math.sin(this.clock * 0.016 + s.swing) + 0.09 * Math.sin(this.clock * 0.051 + s.swing * 2) + 0.10 * (Math.random() - 0.5);
  }
  /** Radius of a puff: quick to grow at first, then in step with the way it has gone. */
  private wide(i: number) { return this.r0[i] + 9 * (1 - Math.exp(-this.gone[i] / 40)) + this.gone[i] * 0.12; }
  private drift(dt: number, vx: number, vz: number, lapse: number, still: boolean) {
    const M = this.smoke!, e = this.frame.eye, v = Math.hypot(vx, vz), long = Math.min(460, 2500 / Math.max(1.2, v));
    // seen from afar real smoke hardly moves: it is shown faster there, and faster still while the simulation runs in time-lapse
    const c = this.cells.length ? this.cells[Math.floor(this.cells.length / 2)] : null, d = c ? Math.hypot(c.x - e.x, c.y - e.y, c.z - e.z) : 3000, want = Math.min(16, Math.max(1 + 5 * Math.min(1, Math.max(0, (d - 400) / 5000)), lapse * 0.55));
    this.pace += (want - this.pace) * Math.min(1, dt * 1.5);
    const goal = this.total > 0 ? Math.min(this.n, 260 + 130 * Math.sqrt(this.total)) : 0;
    const walk = (step: number) => {
      this.due = Math.min(this.n, this.due + (goal * step) / long);
      const near = Math.exp(-step / 55);
      this.clock += step;
      for (let i = 0; i < this.n; i++) {
        if (this.age[i] >= 1) { if (this.due >= 1) { this.due--; this.born(i); } continue; }
        this.age[i] += step / long;
        const up = this.y[i] - this.floor[i], w = 0.42 + 0.58 * Math.min(1, up / 110), wob = this.way[i];
        const dx = (vx * w - vz * wob) * step, dz = (vz * w + vx * wob) * step;
        this.x[i] += dx; this.z[i] += dz; this.y[i] += (this.rise[i] + 0.16) * step; this.gone[i] += Math.hypot(dx, dz) + this.rise[i] * step * 0.7;
        this.rise[i] *= near;
        if ((i + this.turn) % 12 === 0) this.floor[i] = this.region.base(this.x[i], this.z[i]).y;
        const low = this.floor[i] + (this.r0[i] + this.gone[i] * 0.1) * 0.3;
        if (this.y[i] < low) this.y[i] += (low - this.y[i]) * Math.min(1, step * 0.2);
      }
      this.turn++;
    };
    // a fire that has burnt for hours already has its plume when the view opens
    if (this.fresh && goal > 0) for (let i = 0; i < 70; i++) walk(long / 60);
    else if (!still) { let t = dt * this.pace; while (t > 0) { const s = Math.min(t, 2.5); walk(s); t -= s; } }
    const f = new THREE.Vector3(), O = this.order;
    // far puffs first
    let n = 0;
    for (let i = 0; i < this.n; i++) {
      if (this.age[i] >= 1) continue;
      const x = this.x[i] - e.x, y = this.y[i] - e.y, z = this.z[i] - e.z, r = this.wide(i);
      this.ball.center = f.set(x, y, z); this.ball.radius = r * 1.1;
      if (!this.frustum.intersectsSphere(this.ball)) continue;
      this.depth[i] = x * x + y * y + z * z; O[n++] = i;
    }
    O.subarray(0, n).sort((a, b) => this.depth[b] - this.depth[a]);
    const A = this.at.array as Float32Array, B = this.look.array as Float32Array, C = this.state.array as Float32Array;
    for (let q = 0; q < n; q++) {
      const i = O[q], o = q * 4, r = this.wide(i), a = this.age[i], s = this.seed[i];
      A[o] = this.x[i] - e.x; A[o + 1] = this.y[i] - e.y; A[o + 2] = this.z[i] - e.z; A[o + 3] = r;
      B[o] = s * 6.283 + (s - 0.5) * this.gone[i] * 0.0012; B[o + 1] = Math.floor(s * 5.999) + this.thin[i] * 6;
      B[o + 2] = this.thick[i] * Math.min(1, this.gone[i] / 34) * (1 - a) ** 1.2 * (11 / r) ** (this.thin[i] ? 0.2 : 0.42);
      B[o + 3] = Math.exp(-(this.y[i] - this.floor[i]) / 32) * Math.exp(-a * 14);
      C[o] = a; C[o + 1] = s; C[o + 2] = this.y[i] - this.floor[i]; C[o + 3] = Math.exp(-a * 7) * 0.9;
    }
    M.visible = n > 0; (M.geometry as THREE.InstancedBufferGeometry).instanceCount = n;
    if (n) for (const t of [this.at, this.look, this.state]) { t.clearUpdateRanges(); t.addUpdateRange(0, n * 4); t.needsUpdate = true; }
  }

  dispose() { for (const t of this.things) t.dispose(); }
}
