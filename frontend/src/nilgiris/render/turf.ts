// Grass round the eye: single curved blades in tufts, thick up close and thinner further out, where the ground picture
// takes over. Its colour comes from the satellite picture, so meadow and distant hillside belong together.
import * as THREE from 'three';
import { roll } from '../planting';
import { DEPTH, Kind, MICRO, WIDTH, type Region } from '../region';
import { BURN } from './burn';
import { shader, type Frame } from './frame';
import { LIGHT } from './glsl';

const TILE = 8, N = 19, GAP = TILE / N;
const FULL = 34, THIN = 11;

/** share of the ground with grass, height in metres, dryness, 1 = colour from space (0 under trees, where only crowns were seen) */
const GRASS: Record<number, [number, number, number, number]> = {
  [Kind.Town]: [0.5, 0.1, 0.4, 1], [Kind.Field]: [0.72, 0.17, 0.3, 1], [Kind.Tea]: [0.1, 0.14, 0.3, 0], [Kind.HighGrass]: [1, 0.33, 0.52, 1], [Kind.DryGrass]: [0.95, 0.48, 0.8, 1],
  [Kind.Scrub]: [0.55, 0.36, 0.85, 1], [Kind.DryForest]: [0.7, 0.42, 0.8, 0.3], [Kind.MoistForest]: [0.42, 0.26, 0.4, 0], [Kind.Evergreen]: [0.2, 0.2, 0.15, 0], [Kind.Shola]: [0.3, 0.2, 0.2, 0],
  [Kind.Gum]: [0.4, 0.22, 0.55, 0], [Kind.Pine]: [0.34, 0.22, 0.6, 0], [Kind.Shade]: [0.5, 0.18, 0.3, 0], [Kind.River]: [0.55, 0.3, 0.3, 0], [Kind.Rock]: [0.16, 0.24, 0.8, 1],
};

const VERT = /* glsl */ `
in vec4 position;  // side, height along the blade, random, random
in vec4 aBlade;    // foot (x, z), direction, order
in vec4 iA;        // place in the tile, height
in vec4 iB;        // slope (x, z), random, dryness + colour source
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform vec3 uOrigin;
uniform vec3 uBand;     // extra blades go, grass begins to go, grass is gone
uniform float uPixel;   // width of a pixel at one metre
uniform vec4 uWind;
uniform sampler2D uGround;
uniform vec4 uClear;    // towards the watched animal and its distance, 0: none
uniform float uBody;    // its height
${LIGHT}
#ifdef FIRE
${BURN}
out float vWarm;
#endif
out vec3 vRel;
out vec3 vNor;
out vec3 vCol;
out vec2 vH;
out vec2 vLit;
void main() {
  float r = iB.z, own = floor(iB.w) * 0.1, dry = fract(iB.w), ang = r * 47.0 + aBlade.z, c = cos(r * 6.2831853), s = sin(r * 6.2831853);
  vec2 f = vec2(aBlade.x * c - aBlade.y * s, aBlade.x * s + aBlade.y * c), dir = vec2(cos(ang), sin(ang));
  vec3 foot = uOrigin + iA.xyz + vec3(f.x, dot(f, iB.xy), f.y);
  float d = length(foot), t = position.y;
  // blades beyond the first third thin out first; at the far end the rest sinks into the ground
  float keep = aBlade.w < ${(THIN / FULL).toFixed(4)} ? 1.0 : 1.0 - smoothstep(uBand.x * 0.6, uBand.x, d);
  float gone = 1.0 - smoothstep(uBand.y, uBand.z, d + (r - 0.5) * (uBand.z - uBand.y) * 0.7);
  float H = iA.w * (0.55 + 0.75 * position.z) * keep * gone;
  if (uClear.w > 0.0) {
    // the line of sight to the lower half of the body stays open
    float along = clamp(dot(foot, uClear.xyz), 0.0, uClear.w);
    vec3 l = uClear.xyz * along - foot;
    float part = along / uClear.w, side = 0.3 + uBody * (0.5 + 0.6 * part);
    H = mix(clamp(l.y - uBody * 0.42 * part, 0.03, H), H, smoothstep(side, side * 1.7, length(l.xz)));
  }
#ifdef FIRE
  // burnt to black stubble; scraped off on fire lines
  vec4 burn = burnAt(uEye.xz + foot.xz);
  float burnt = smoothstep(0.0, 3.5, burn.x + (r - 0.5) * 6.0);
  H *= (1.0 - 0.86 * burnt) * smoothstep(-0.2, 1.4, burn.z);
#endif
  if (H < 0.004) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  float bend = 0.25 + 0.75 * position.w * position.w + 0.35 * dry;
  vec2 q = uEye.xz + foot.xz;
  float gust = 0.5 + 0.5 * sin(dot(q, uWind.xy) * 0.35 - uWind.w * 2.1 + sin(dot(q, uWind.yx) * 0.21) * 1.7);
  vec2 blow = uWind.xy * uWind.z * (0.10 + 0.34 * gust) + dir.yx * 0.05 * sin(uWind.w * 6.0 + r * 60.0 + aBlade.z);
  vec2 lean = dir * bend + blow;
  vec3 p = foot + vec3(lean.x * t * t, t * (1.0 - 0.28 * dot(lean, lean) * t), lean.y * t * t) * H;
  vec3 along = normalize(vec3(2.0 * lean.x * t, 1.0, 2.0 * lean.y * t));
  // narrow blades are turned a little to the eye and never get thinner than a pixel
  vec2 across = vec2(-dir.y, dir.x), see = normalize(vec2(-foot.z, foot.x) + 1e-5);
  across = normalize(mix(across, see * sign(dot(see, across) + 1e-4), 0.45));
  float w = max((0.0032 + 0.0030 * position.z) * mix(1.75, 1.0, keep * step(d, uBand.x)), d * uPixel * 0.62) * (1.0 - pow(t, 1.8) * 0.94);
  vRel = p + vec3(across.x, 0.0, across.y) * position.x * w;
  vec3 up = normalize(vec3(-iB.x, 1.0, -iB.y));
  vNor = normalize(cross(vec3(across.x, 0.0, across.y), along) * 0.55 * sign(foot.x * across.y - foot.z * across.x + 1e-4) + up * 0.8 + vec3(across.x, 0.0, across.y) * position.x * 0.35);
  vH = vec2(t, d);
  // straw and fresh blades mixed; brightness as seen from space where the satellite saw the grass itself
  vec3 m = textureLod(uGround, (q + vec2(${WIDTH / 2}.0, ${DEPTH / 2}.0)) / vec2(${WIDTH}.0, ${DEPTH}.0), 1.0).rgb * 0.5;
  float k = clamp(dry + (fract(position.z * 7.7 + r * 3.1) - 0.5) * 0.7, 0.0, 1.0);
  vec3 a = mix(vec3(0.062, 0.098, 0.024), vec3(0.255, 0.200, 0.098), k * k), avg = mix(vec3(0.062, 0.098, 0.024), vec3(0.255, 0.200, 0.098), dry * dry);
  float lm = dot(m, vec3(0.3, 0.6, 0.1)), la = dot(avg, vec3(0.3, 0.6, 0.1));
  vec3 seen = a * mix(0.75, clamp(lm / la * 2.1, 0.45, 2.2), own);
  seen = mix(seen, m * 2.1 * (0.7 + 0.6 * position.z), 0.35 * own);
  vCol = seen * (0.78 + 0.44 * fract(position.w * 5.3 + r));
#ifdef FIRE
  vec4 paint = dataAt(q);
  if (paint.a > 0.004) vCol = mix(vCol, paint.rgb / paint.a * clamp(0.11 + 1.7 * dot(vCol, vec3(0.3, 0.6, 0.1)), 0.13, 0.42), paint.a);
  vCol = mix(vCol, vec3(0.020, 0.017, 0.015), burnt * 0.96);
  vWarm = fireLight(q);
#endif
  vec2 rs = relief(q);
  vLit = vec2(rs.r * cloudShade(q), rs.g);
  gl_Position = projectionMatrix * viewMatrix * vec4(vRel, 1.0);
}`;

const FRAG = /* glsl */ `
${LIGHT}
in vec3 vRel;
in vec3 vNor;
in vec3 vCol;
in vec2 vH;
in vec2 vLit;
#ifdef FIRE
in float vWarm;
#endif
out vec4 o;
void main() {
  vec3 n = normalize(vNor), v = -vRel / max(length(vRel), 0.001);
  float open = 1.0;
  if (uShK.z > 0.5) {
    vec3 a = (uShMA * vec4(vRel, 1.0)).xyz;
    vec2 e = abs(a.xy - 0.5) * 2.0;
    if (max(e.x, e.y) < 0.97) open = texture(uShA, vec3(a.xy, clamp(a.z, 0.0, 1.0) - 0.0002));
    else { a = (uShMB * vec4(vRel, 1.0)).xyz; e = abs(a.xy - 0.5) * 2.0; if (max(e.x, e.y) < 0.97) open = texture(uShB, vec3(a.xy, clamp(a.z, 0.0, 1.0) - 0.0004)); }
  }
  float lit = vLit.x * open, ao = mix(0.25, 1.0, smoothstep(0.0, 0.75, vH.x)), nl = max(dot(n, uSun), 0.0);
  float thru = pow(max(dot(-v, uSun), 0.0), 4.0) * 0.9 + 0.18;
  vec3 c = vCol * (uSunCol * lit * (nl * 0.86 + thru * smoothstep(0.15, 0.9, vH.x)) * mix(0.35, 1.0, vH.x) + sky(n) * ao * mix(0.45, 1.0, vLit.y));
  c += uSunCol * lit * glint(n, v, uSun, 0.5, 0.035) * 0.16 * vH.x;
#ifdef FIRE
  c += vCol * vec3(2.6, 0.86, 0.20) * vWarm;
#endif
  o = vec4(haze(c, vRel), 1.0);
}`;

interface Tile { x: number; z: number; n: number; thick: THREE.Mesh; thin: THREE.Mesh; at: THREE.Vector3 }

export class Turf {
  readonly scene = new THREE.Group();
  private tiles = new Map<string, Tile>();
  private thick: THREE.BufferGeometry;
  private thin: THREE.BufferGeometry;
  private mat: THREE.RawShaderMaterial;
  private frustum = new THREE.Frustum();
  private box = new THREE.Box3();
  missing = 0;
  drawn = 0;

  /** reach: metres of dense grass, and of any grass; clear: see Flora */
  constructor(private frame: Frame, private region: Region, private reach: [number, number], wind: THREE.IUniform, ground: THREE.IUniform, clear: THREE.IUniform = { value: new THREE.Vector4() }, body: THREE.IUniform = { value: 1 }, fire = false) {
    this.thick = tuft(FULL, 3); this.thin = tuft(THIN, 2);
    this.mat = shader(frame, VERT, FRAG, { uOrigin: { value: new THREE.Vector3() }, uBand: { value: new THREE.Vector3(reach[0], reach[1] * 0.55, reach[1]) }, uPixel: { value: 0.001 }, uWind: wind, uGround: ground, uClear: clear, uBody: body }, { side: THREE.DoubleSide, defines: fire ? { FIRE: '' } : {} });
  }

  private make(i0: number, j0: number): Tile {
    const x0 = i0 * TILE, z0 = j0 * TILE, a = new Float32Array(N * N * 4), b = new Float32Array(N * N * 4), R = this.region, micro = R.micro;
    let n = 0;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const I = i0 * N + i, J = j0 * N + j, u = roll(I, J, 90);
      const x = x0 + (i + roll(I, J, 91)) * GAP, z = z0 + (j + roll(I, J, 92)) * GAP, g = GRASS[R.kind(x, z)];
      if (!g) continue;
      const at = (k: number) => micro[((((Math.floor(z * k) % MICRO) + MICRO) % MICRO) * MICRO) + (((Math.floor(x * k) % MICRO) + MICRO) % MICRO)], patch = at(1.7) * 0.6 + at(6.1) * 0.4;
      // tussocks and bare spots rather than a carpet
      if (u > g[0] * (1.05 + 0.75 * patch) || R.shoreAt(x, z) > -1) continue;
      const s = R.base(x, z), dx = s.dx, dz = s.dz, y = R.height(x, z);
      if (Math.hypot(dx, dz) > 1.15) continue;
      const o = n++ * 4;
      a[o] = x - x0; a[o + 1] = y - 0.015; a[o + 2] = z - z0; const big = roll(I, J, 93); a[o + 3] = g[1] * (0.5 + 0.55 * big + 0.75 * big ** 6) * (1 + 0.6 * patch);
      b[o] = dx; b[o + 1] = dz; b[o + 2] = roll(I, J, 94); b[o + 3] = Math.round(g[3] * 10) + Math.min(0.98, Math.max(0.02, g[2] + 0.28 * at(3.3)));
    }
    const A = new THREE.InstancedBufferAttribute(a.slice(0, n * 4), 4), B = new THREE.InstancedBufferAttribute(b.slice(0, n * 4), 4), at = new THREE.Vector3();
    const mk = (g: THREE.BufferGeometry) => {
      const q = new THREE.InstancedBufferGeometry();
      q.setAttribute('position', g.getAttribute('position')); q.setAttribute('aBlade', g.getAttribute('aBlade')); q.setIndex(g.getIndex());
      q.setAttribute('iA', A); q.setAttribute('iB', B); q.instanceCount = n;
      q.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
      const m = new THREE.Mesh(q, this.mat);
      m.frustumCulled = false; m.matrixAutoUpdate = false; m.visible = false; m.renderOrder = 4;
      m.onBeforeRender = () => { (this.mat.uniforms.uOrigin.value as THREE.Vector3).copy(at); this.mat.uniformsNeedUpdate = true; };
      this.scene.add(m);
      return m;
    };
    return { x: x0, z: z0, n, thick: mk(this.thick), thin: mk(this.thin), at };
  }
  private drop(k: string, t: Tile) {
    for (const m of [t.thick, t.thin]) {
      this.scene.remove(m);
      m.geometry.deleteAttribute('position'); m.geometry.deleteAttribute('aBlade'); m.geometry.setIndex(null); // shared
      m.geometry.dispose();
    }
    this.tiles.delete(k);
  }

  update(cam: THREE.PerspectiveCamera, px: number, ms: number) {
    const eye = this.frame.eye, far = this.reach[1], R = Math.ceil(far / TILE) + 1, ci = Math.floor(eye.x / TILE), cj = Math.floor(eye.z / TILE);
    this.mat.uniforms.uPixel.value = (2 * Math.tan((cam.fov * Math.PI) / 360)) / px;
    this.frustum.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse), cam.coordinateSystem);
    const up = eye.y - this.region.base(eye.x, eye.z).y;
    this.missing = 0; this.drawn = 0;
    const want: [number, number, number][] = [];
    if (up < far) for (let j = cj - R; j <= cj + R; j++) for (let i = ci - R; i <= ci + R; i++) {
      const x = i * TILE, z = j * TILE, d = Math.hypot(Math.max(x - eye.x, 0, eye.x - x - TILE), Math.max(z - eye.z, 0, eye.z - z - TILE));
      if (d < far && Math.abs(x) < WIDTH / 2 && Math.abs(z) < DEPTH / 2 && !this.tiles.has(`${i},${j}`)) want.push([d, i, j]);
    }
    want.sort((a, b) => a[0] - b[0]);
    const t0 = performance.now();
    let done = 0;
    for (const [, i, j] of want) { this.tiles.set(`${i},${j}`, this.make(i, j)); done++; if (performance.now() - t0 > ms) break; }
    this.missing = want.length - done;
    for (const [k, t] of this.tiles) {
      const dx = Math.max(t.x - eye.x, 0, eye.x - t.x - TILE), dz = Math.max(t.z - eye.z, 0, eye.z - t.z - TILE), d = Math.hypot(dx, dz);
      if (d > far + TILE * 3) { this.drop(k, t); continue; }
      t.at.set(t.x - eye.x, -eye.y, t.z - eye.z);
      const y = this.region.base(t.x + TILE / 2, t.z + TILE / 2).y - eye.y, dist = Math.hypot(d, Math.max(0, -y - 4));
      this.box.min.set(t.x - eye.x, y - 6, t.z - eye.z); this.box.max.set(t.x + TILE - eye.x, y + 7, t.z + TILE - eye.z);
      const see = t.n > 0 && dist < far && this.frustum.intersectsBox(this.box), near = dist < this.reach[0];
      t.thick.visible = see && near; t.thin.visible = see && !near;
      if (see) this.drawn += t.n;
    }
  }
  dispose() {
    for (const [k, t] of [...this.tiles]) this.drop(k, t);
    this.thick.dispose(); this.thin.dispose(); this.mat.dispose();
  }
}

/** Some blades standing close together; the first ones are the same in the thick and the thin tuft. */
function tuft(blades: number, parts: number): THREE.BufferGeometry {
  const per = parts * 2 + 1, p = new Float32Array(blades * per * 4), q = new Float32Array(blades * per * 4), ix: number[] = [];
  for (let b = 0; b < blades; b++) {
    const r = 0.3 * Math.sqrt(roll(b, 1, 70)), a = roll(b, 2, 70) * Math.PI * 2, dir = roll(b, 3, 70) * Math.PI * 2, u = roll(b, 4, 70), w = roll(b, 5, 70), o = b * per;
    for (let k = 0; k < per; k++) {
      const row = k >> 1, tip = k === per - 1, t = tip ? 1 : (row / parts) * 0.94;
      p.set([tip ? 0 : k & 1 ? 1 : -1, t, u, w], (o + k) * 4); q.set([Math.cos(a) * r, Math.sin(a) * r, dir, (b + 0.5) / FULL], (o + k) * 4);
    }
    for (let k = 0; k < parts - 1; k++) { const v = o + k * 2; ix.push(v, v + 1, v + 2, v + 1, v + 3, v + 2); }
    const v = o + (parts - 1) * 2;
    ix.push(v, v + 1, v + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(p, 4)); g.setAttribute('aBlade', new THREE.BufferAttribute(q, 4)); g.setIndex(ix);
  return g;
}
