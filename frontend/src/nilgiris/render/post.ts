// From light values to the screen: smooth edges, a little lens glare, film-like tones and fine grain against banding.
import * as THREE from 'three';
import { HEAD } from './glsl';

const VERT = /* glsl */ `
in vec3 position;
out vec2 vUv;
void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const DOWN = /* glsl */ `
in vec2 vUv; out vec4 o;
uniform sampler2D uSrc; uniform vec2 uPx; uniform float uFirst;
vec3 g(vec2 d) { vec3 c = min(textureLod(uSrc, vUv + d * uPx, 0.0).rgb, vec3(60.0)); return uFirst > 0.5 ? c / (1.0 + 0.12 * max(c.r, max(c.g, c.b))) : c; }
void main() {
  vec3 c = g(vec2(0.0)) * 0.125;
  c += (g(vec2(-1.0, -1.0)) + g(vec2(1.0, -1.0)) + g(vec2(-1.0, 1.0)) + g(vec2(1.0, 1.0))) * 0.125;
  c += (g(vec2(-2.0, 0.0)) + g(vec2(2.0, 0.0)) + g(vec2(0.0, -2.0)) + g(vec2(0.0, 2.0))) * 0.0625;
  c += (g(vec2(-2.0, -2.0)) + g(vec2(2.0, -2.0)) + g(vec2(-2.0, 2.0)) + g(vec2(2.0, 2.0))) * 0.03125;
  o = vec4(max(c, vec3(0.0)), 1.0);
}`;

const UP = /* glsl */ `
in vec2 vUv; out vec4 o;
uniform sampler2D uSrc; uniform vec2 uPx; uniform float uGain;
vec3 g(vec2 d) { return textureLod(uSrc, vUv + d * uPx, 0.0).rgb; }
void main() {
  vec3 c = g(vec2(0.0)) * 4.0 + (g(vec2(-1.0, 0.0)) + g(vec2(1.0, 0.0)) + g(vec2(0.0, -1.0)) + g(vec2(0.0, 1.0))) * 2.0
    + g(vec2(-1.0, -1.0)) + g(vec2(1.0, -1.0)) + g(vec2(-1.0, 1.0)) + g(vec2(1.0, 1.0));
  o = vec4(c / 16.0 * uGain, 1.0);
}`;

/** Average brightness of the picture, followed slowly like an eye getting used to the dark. */
const ADAPT = /* glsl */ `
in vec2 vUv; out vec4 o; uniform sampler2D uSrc; uniform float uRate;
void main() {
  float s = 0.0, w = 0.0;
  for (int j = 0; j < 8; j++) for (int i = 0; i < 12; i++) {
    vec2 p = (vec2(i, j) + 0.5) / vec2(12.0, 8.0), q = p - 0.5;
    float l = dot(textureLod(uSrc, p, 0.0).rgb, vec3(0.2126, 0.7152, 0.0722)), k = 1.3 - dot(q, q) * 2.0;
    s += log2(l + 0.002) * k; w += k;
  }
  o = vec4(vec3(s / w), uRate);
}`;

const FINAL = /* glsl */ `
in vec2 vUv; out vec4 o;
uniform sampler2D uSrc; uniform sampler2D uGlow; uniform float uExposure; uniform float uGlowGain; uniform float uSeed; uniform vec2 uPx; uniform float uSharp; uniform float uNight; uniform sampler2D uSeen;
// AgX tone curve (Troy Sobotka), polynomial fit by Benjamin Wrensch; keeps bright skies and fire from turning neon
vec3 curve(vec3 x) { vec3 a = x * x, b = a * a; return 15.5 * b * a - 40.14 * b * x + 31.96 * b - 6.868 * a * x + 0.4298 * a + 0.1191 * x - 0.00232; }
vec3 agx(vec3 c) {
  c = mat3(0.842479062253094, 0.0423282422610123, 0.0423756549057051, 0.0784335999999992, 0.878468636469772, 0.0784336, 0.0792237451477643, 0.0791661274605434, 0.879142973793104) * c;
  c = clamp((log2(max(c, 1e-10)) + 12.47393) / 16.5, 0.0, 1.0);
  c = curve(c);
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = pow(max(c, 0.0), vec3(1.24));          // a touch more contrast
  c = l + (c - l) * 1.24;                     // and colour than the neutral look
  c = mat3(1.19687900512017, -0.0528968517574562, -0.0529716355144438, -0.0980208811401368, 1.15190312990417, -0.0980434501171241, -0.0990297440797205, -0.0989611768448433, 1.15107367264116) * c;
  return max(c, 0.0);
}
float h(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
void main() {
  vec3 c = textureLod(uSrc, vUv, 0.0).rgb;
  if (uSharp > 0.0) {
    vec3 n = textureLod(uSrc, vUv + vec2(uPx.x, 0.0), 0.0).rgb, s = textureLod(uSrc, vUv - vec2(uPx.x, 0.0), 0.0).rgb, e = textureLod(uSrc, vUv + vec2(0.0, uPx.y), 0.0).rgb, w = textureLod(uSrc, vUv - vec2(0.0, uPx.y), 0.0).rgb;
    vec3 lo = min(c, min(min(n, s), min(e, w))), hi = max(c, max(max(n, s), max(e, w)));
    c = clamp(c + (c - (n + s + e + w) * 0.25) * uSharp, lo, hi);
  }
  c = mix(c, textureLod(uGlow, vUv, 0.0).rgb, uGlowGain);
  vec2 d = vUv - 0.5;
  c *= 1.0 - dot(d, d) * 0.32;
  // eyes lose colour in moonlight, though not in the light of a fire
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(c, l * vec3(0.72, 0.92, 1.25), uNight * 0.55 * (1.0 - smoothstep(0.03, 0.16, max(c.r, max(c.g, c.b)))));
  // shade is lifted and glare held back, though never fully: a dark forest stays darker than a meadow
  float seen = exp2(textureLod(uSeen, vec2(0.5), 0.0).r), key = clamp(pow(0.20 / max(seen, 0.001), 0.55), 0.8, mix(2.3, 1.9, uNight));
  c = agx(c * uExposure * key);
  // the AgX curve already gives display values
  float r = h(gl_FragCoord.xy + uSeed), q = h(gl_FragCoord.yx + uSeed + 17.0);
  o = vec4(c + (r + q - 1.0) / 255.0, 1.0);
}`;

export class Post {
  readonly target: THREE.WebGLRenderTarget;
  private glow: THREE.WebGLRenderTarget[] = [];
  private back: THREE.WebGLRenderTarget[] = [];
  private down: THREE.RawShaderMaterial;
  private up: THREE.RawShaderMaterial;
  readonly last: THREE.RawShaderMaterial;
  private quad: THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
  private scene = new THREE.Scene();
  private cam = new THREE.Camera();
  private seed = 0;
  private seen: THREE.WebGLRenderTarget;
  private adapt: THREE.RawShaderMaterial;
  private fresh = true;

  constructor(samples: number) {
    const o = { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false } as const;
    this.target = new THREE.WebGLRenderTarget(4, 4, { ...o, samples, depthBuffer: true });
    for (let i = 0; i < 6; i++) this.glow.push(new THREE.WebGLRenderTarget(4, 4, { ...o, depthBuffer: false }));
    for (let i = 0; i < 5; i++) this.back.push(new THREE.WebGLRenderTarget(4, 4, { ...o, depthBuffer: false }));
    const mk = (f: string, u: Record<string, THREE.IUniform>, extra: THREE.ShaderMaterialParameters = {}) => new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: HEAD + VERT, fragmentShader: HEAD + f, uniforms: u, depthTest: false, depthWrite: false, ...extra });
    this.down = mk(DOWN, { uSrc: { value: null }, uPx: { value: new THREE.Vector2() }, uFirst: { value: 0 } });
    this.up = mk(UP, { uSrc: { value: null }, uPx: { value: new THREE.Vector2() }, uGain: { value: 1 } }, { blending: THREE.AdditiveBlending, transparent: true });
    this.seen = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false });
    this.adapt = mk(ADAPT, { uSrc: { value: null }, uRate: { value: 1 } }, { blending: THREE.NormalBlending, transparent: true });
    this.last = mk(FINAL, {
      uSeen: { value: this.seen.texture }, uSrc: { value: null }, uGlow: { value: null }, uExposure: { value: 1 }, uGlowGain: { value: 0.045 }, uSeed: { value: 0 }, uPx: { value: new THREE.Vector2() }, uSharp: { value: 0.25 }, uNight: { value: 0 } });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.quad = new THREE.Mesh(g, this.down);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
  }

  size(w: number, h: number) {
    this.target.setSize(w, h);
    let a = w, b = h;
    for (let i = 0; i < 6; i++) { a = Math.max(2, a >> 1); b = Math.max(2, b >> 1); this.glow[i].setSize(a, b); }
  }

  /** Forgets the brightness the eye had got used to, for example after a jump to another place. */
  wake() { this.fresh = true; }
  /** Draws the finished picture. The scene must already be in target. dt: seconds since the last one. */
  run(r: THREE.WebGLRenderer, exposure: number, night: number, out: THREE.WebGLRenderTarget | null = null, dt = 10) {
    const draw = (m: THREE.RawShaderMaterial, t: THREE.WebGLRenderTarget | null) => { this.quad.material = m; r.setRenderTarget(t); r.render(this.scene, this.cam); };
    const auto = r.autoClear;
    r.autoClear = false;
    let src: THREE.WebGLRenderTarget = this.target;
    for (let i = 0; i < 6; i++) {
      this.down.uniforms.uSrc.value = src.texture; (this.down.uniforms.uPx.value as THREE.Vector2).set(1 / src.width, 1 / src.height); this.down.uniforms.uFirst.value = i === 0 ? 1 : 0;
      draw(this.down, this.glow[i]); src = this.glow[i];
    }
    this.adapt.uniforms.uSrc.value = this.glow[5].texture; this.adapt.uniforms.uRate.value = this.fresh ? 1 : 1 - Math.exp(-dt / 0.7);
    this.fresh = false;
    draw(this.adapt, this.seen);
    for (let i = 5; i > 0; i--) {
      this.up.uniforms.uSrc.value = this.glow[i].texture; (this.up.uniforms.uPx.value as THREE.Vector2).set(1 / this.glow[i].width, 1 / this.glow[i].height); this.up.uniforms.uGain.value = 0.85;
      draw(this.up, this.glow[i - 1]);
    }
    const u = this.last.uniforms;
    this.seed = (this.seed + 7.13) % 97;
    u.uSrc.value = this.target.texture; u.uGlow.value = this.glow[0].texture; u.uExposure.value = exposure; u.uSeed.value = this.seed; u.uNight.value = night;
    (u.uPx.value as THREE.Vector2).set(1 / this.target.width, 1 / this.target.height);
    draw(this.last, out);
    r.autoClear = auto;
  }

  dispose() {
    this.target.dispose(); this.seen.dispose(); this.adapt.dispose();
    for (const t of [...this.glow, ...this.back]) t.dispose();
    for (const m of [this.down, this.up, this.last]) m.dispose();
    this.quad.geometry.dispose();
  }
}
