// Fire on the 3D landscape: flickering flames and glowing ground on burning cells,
// smoke that drifts downwind, fire-line strips, and lights that glow from each fire.
import * as THREE from 'three';
import { COLS, ROWS, hash2, toX, toZ, type HeightField } from './common';
import { FIRE_BURNING, FIRE_LINE } from '../sim/fire';
import type { TickWeather } from '../sim/types';

const FLAMES_PER_CELL = 3;
const MAX_CELLS = 1400;
const SMOKE = 1400;

export class Fire3D {
  readonly group = new THREE.Group();
  private flames: THREE.InstancedMesh;
  private embers: THREE.InstancedMesh;
  private lines: THREE.InstancedMesh;
  private lights: THREE.PointLight[] = [];
  private burning: number[] = [];
  private flameBase: { x: number; y: number; z: number; s: number; ph: number }[] = [];
  private smoke: Smoke;
  private wind = { x: 0, z: 0, speed: 0 };
  private lastKey = '';

  constructor(private hf: HeightField) {
    const flameGeo = new THREE.ConeGeometry(0.15, 0.62, 6).translate(0, 0.31, 0);
    this.flames = new THREE.InstancedMesh(flameGeo, new THREE.MeshBasicMaterial({
      color: '#ffffff', transparent: true, opacity: 0.92, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    }), MAX_CELLS * FLAMES_PER_CELL);
    this.flames.count = 0;
    this.flames.frustumCulled = false;
    const emberGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.embers = new THREE.InstancedMesh(emberGeo, new THREE.MeshBasicMaterial({
      color: '#ff5a1a', transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false,
    }), MAX_CELLS);
    this.embers.count = 0;
    this.embers.frustumCulled = false;
    // the ground of a fire-line cell is drawn as cleared soil by the terrain; this adds a small
    // cyan marker per cell so the line still reads on the map like the 2D legend
    this.lines = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.13, 0.13, 0.05, 8), new THREE.MeshStandardMaterial({
      color: '#62c6d3', emissive: new THREE.Color('#2a8f9c'), emissiveIntensity: 0.9, roughness: 0.6,
    }), ROWS * COLS);
    this.lines.count = 0;
    this.lines.frustumCulled = false;
    for (let i = 0; i < 3; i++) {
      const l = new THREE.PointLight('#ff7a2a', 0, 22, 1.6);
      l.visible = false;
      this.lights.push(l);
      this.group.add(l);
    }
    this.smoke = new Smoke();
    this.group.add(this.embers, this.flames, this.lines, this.smoke.points);
  }

  setWeather(w: TickWeather | null) {
    if (!w) return;
    const to = ((w.wind_from_deg + 180) * Math.PI) / 180; // smoke drifts the way the wind blows
    this.wind = { x: Math.sin(to), z: -Math.cos(to), speed: w.wind_speed_m_s };
  }

  setFire(state: Uint8Array | null, key: string) {
    if (key === this.lastKey) return;
    this.lastKey = key;
    this.burning = [];
    const lineCells: number[] = [];
    if (state) for (let k = 0; k < state.length; k++) {
      if (state[k] === FIRE_BURNING) this.burning.push(k);
      else if (state[k] === FIRE_LINE) lineCells.push(k);
    }
    // embers lie flat on the slope of each burning cell
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), n = new THREE.Vector3();
    const cells = this.burning.slice(0, MAX_CELLS);
    this.flameBase = [];
    cells.forEach((k, i) => {
      const r = Math.floor(k / COLS), c = k % COLS, x = toX(c), z = toZ(r), y = this.hf.atXZ(x, z);
      q.setFromUnitVectors(up, this.hf.normalXZ(x, z, n));
      this.embers.setMatrixAt(i, m.compose(new THREE.Vector3(x, y + 0.08, z), q, new THREE.Vector3(1.02, 1, 1.02)));
      for (let f = 0; f < FLAMES_PER_CELL; f++) {
        const fx = x + (hash2(k, f * 3 + 1) - 0.5) * 0.8, fz = z + (hash2(k, f * 3 + 2) - 0.5) * 0.8;
        this.flameBase.push({ x: fx, y: this.hf.atXZ(fx, fz) - 0.03, z: fz, s: 0.75 + hash2(k, f + 9) * 0.7, ph: hash2(k, f + 17) * 20 });
      }
    });
    this.embers.count = cells.length;
    this.embers.instanceMatrix.needsUpdate = true;
    this.flames.count = this.flameBase.length;
    const col = new THREE.Color();
    const palette = ['#ffb347', '#ff7a1a', '#ff4d12', '#ffd36b'];
    for (let i = 0; i < this.flameBase.length; i++) this.flames.setColorAt(i, col.set(palette[i % palette.length]));
    if (this.flames.instanceColor) this.flames.instanceColor.needsUpdate = true;
    lineCells.forEach((k, i) => {
      const r = Math.floor(k / COLS), c = k % COLS, x = toX(c), z = toZ(r);
      m.makeTranslation(x, this.hf.atXZ(x, z) + 0.03, z);
      this.lines.setMatrixAt(i, m);
    });
    this.lines.count = lineCells.length;
    this.lines.instanceMatrix.needsUpdate = true;
    this.placeLights(state);
  }

  /** One light per separate fire (largest three), at its centre. */
  private placeLights(state: Uint8Array | null) {
    const comps: number[][] = [];
    if (state) {
      const seen = new Uint8Array(ROWS * COLS);
      for (const k of this.burning) {
        if (seen[k]) continue;
        const comp: number[] = [];
        const stack = [k];
        seen[k] = 1;
        while (stack.length) {
          const u = stack.pop()!;
          comp.push(u);
          const r = Math.floor(u / COLS), c = u % COLS;
          for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) {
            const rr = r + dr, cc = c + dc;
            if (rr < 0 || cc < 0 || rr >= ROWS || cc >= COLS) continue;
            const v = rr * COLS + cc;
            if (!seen[v] && state[v] === FIRE_BURNING) { seen[v] = 1; stack.push(v); }
          }
        }
        comps.push(comp);
      }
    }
    comps.sort((a, b) => b.length - a.length);
    this.lights.forEach((l, i) => {
      const comp = comps[i];
      l.visible = !!comp;
      if (!comp) return;
      const r = comp.reduce((s, k) => s + Math.floor(k / COLS), 0) / comp.length;
      const c = comp.reduce((s, k) => s + (k % COLS), 0) / comp.length;
      l.position.set(toX(c), this.hf.at(r, c) + 2.2, toZ(r));
      l.userData.base = 18 + Math.sqrt(comp.length) * 9;
    });
  }

  /** Centre of the biggest fire, for the camera. */
  focus(): THREE.Vector3 | null {
    const l = this.lights.find((x) => x.visible);
    return l ? l.position.clone() : null;
  }

  get burningCells() { return this.burning.length; }

  update(dt: number, time: number, calm: boolean) {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3();
    const lean = Math.min(0.5, this.wind.speed * 0.05);
    const axis = new THREE.Vector3(this.wind.z, 0, -this.wind.x).normalize();
    for (let i = 0; i < this.flameBase.length; i++) {
      const f = this.flameBase[i];
      const fl = calm ? 1 : 0.75 + 0.35 * Math.sin(time * 11 + f.ph) + 0.15 * Math.sin(time * 23 + f.ph * 2);
      q.setFromAxisAngle(axis, lean + (calm ? 0 : 0.08 * Math.sin(time * 7 + f.ph)));
      m.compose(p.set(f.x, f.y, f.z), q, s.set(f.s * (0.9 + 0.15 * fl), f.s * fl * 1.1, f.s * (0.9 + 0.15 * fl)));
      this.flames.setMatrixAt(i, m);
    }
    if (this.flameBase.length) this.flames.instanceMatrix.needsUpdate = true;
    for (const l of this.lights) if (l.visible) l.intensity = (l.userData.base as number) * (calm ? 1 : 0.85 + 0.25 * Math.sin(time * 13 + l.position.x));
    (this.embers.material as THREE.MeshBasicMaterial).opacity = calm ? 0.38 : 0.34 + 0.1 * Math.sin(time * 5);
    this.smoke.update(dt, this.burning, this.hf, this.wind, calm);
  }

  setNight(night: number) { this.smoke.setNight(night); }
  /** Drop all smoke at once (new run, or the timeline jumped back). */
  clearSmoke() { this.smoke.clear(); }
  setCamera(cam: THREE.PerspectiveCamera, h: number) { this.smoke.setScale(cam, h); }
}

/** Soft round smoke puffs as GPU points that rise, spread and drift downwind. */
class Smoke {
  readonly points: THREE.Points;
  private pos = new Float32Array(SMOKE * 3);
  private vel = new Float32Array(SMOKE * 3);
  private life = new Float32Array(SMOKE);
  private maxLife = new Float32Array(SMOKE);
  private size = new Float32Array(SMOKE);
  private alpha = new Float32Array(SMOKE);
  clear() {
    this.life.fill(0);
    this.alpha.fill(0);
    (this.points.geometry.getAttribute('aAlpha') as THREE.BufferAttribute).needsUpdate = true;
  }
  private next = 0;
  private carry = 0;
  private mat: THREE.ShaderMaterial;

  constructor() {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1));
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uScale: { value: 400 }, uColor: { value: new THREE.Color('#8f8a84') } },
      vertexShader: `
        attribute float aSize; attribute float aAlpha; varying float vAlpha; uniform float uScale;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          // fade puffs that are right in front of the camera
          vAlpha = aAlpha * smoothstep(1.5, 9.0, -mv.z);
          gl_PointSize = aSize * uScale / max(0.1, -mv.z);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        uniform vec3 uColor; varying float vAlpha;
        void main() {
          vec2 d = gl_PointCoord - 0.5;
          float a = (1.0 - smoothstep(0.05, 0.5, length(d))) * vAlpha;
          if (a < 0.01) discard;
          gl_FragColor = vec4(uColor, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      transparent: true, depthWrite: false,
    });
    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
  }

  setScale(cam: THREE.PerspectiveCamera, h: number) {
    this.mat.uniforms.uScale.value = h / (2 * Math.tan((cam.fov * Math.PI) / 360));
  }
  setNight(night: number) {
    (this.mat.uniforms.uColor.value as THREE.Color).set('#8f8a84').lerp(new THREE.Color('#3a302a'), night);
  }

  update(dt: number, burning: number[], hf: HeightField, wind: { x: number; z: number; speed: number }, calm: boolean) {
    const rate = burning.length ? Math.min(180, 18 + burning.length * 1.1) * (calm ? 0.4 : 1) : 0;
    this.carry += rate * dt;
    while (this.carry >= 1) {
      this.carry -= 1;
      const k = burning[Math.floor(Math.random() * burning.length)];
      const r = Math.floor(k / COLS), c = k % COLS;
      const x = toX(c) + (Math.random() - 0.5) * 0.8, z = toZ(r) + (Math.random() - 0.5) * 0.8;
      const i = this.next;
      this.next = (this.next + 1) % SMOKE;
      this.pos.set([x, hf.atXZ(x, z) + 0.6, z], i * 3);
      const drift = 0.12 + wind.speed * 0.06;
      this.vel.set([wind.x * drift * (0.7 + Math.random() * 0.6), 0.55 + Math.random() * 0.45, wind.z * drift * (0.7 + Math.random() * 0.6)], i * 3);
      this.maxLife[i] = 8 + Math.random() * 5;
      this.life[i] = this.maxLife[i];
    }
    for (let i = 0; i < SMOKE; i++) {
      if (this.life[i] <= 0) { this.alpha[i] = 0; continue; }
      this.life[i] -= dt;
      const age = 1 - this.life[i] / this.maxLife[i];
      // slow down the climb as it spreads out
      this.vel[i * 3 + 1] *= 1 - dt * 0.12;
      this.pos[i * 3] += this.vel[i * 3] * dt;
      this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      this.size[i] = 1.2 + age * 5;
      this.alpha[i] = Math.min(1, age * 8) * Math.pow(1 - age, 1.4) * 0.42;
    }
    const g = this.points.geometry;
    g.attributes.position.needsUpdate = true;
    g.attributes.aSize.needsUpdate = true;
    g.attributes.aAlpha.needsUpdate = true;
  }
}
