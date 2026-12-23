// Low-poly animal models built from simple shapes, and herds that follow the simulation.
// Each model faces -z (north) with its feet at y = 0. Legs swing from the hip.
import * as THREE from 'three';
import type { HerdState, HerdView } from '../sim/types';
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { flat, hash2, labelEl, smooth, toX, toZ, type HeightField } from './common';
import { HERD_STATE } from '../modes/Simulation';
import { shortSpecies } from '../sim/world';

export type AnimalKind = 'elephant' | 'gaur' | 'chital' | 'boar';

export function kindOf(species: string): AnimalKind {
  const s = species.toLowerCase();
  if (s.includes('elephant')) return 'elephant';
  if (s.includes('gaur') || s.includes('bison')) return 'gaur';
  if (s.includes('boar') || s.includes('pig')) return 'boar';
  return 'chital';
}

/** Shoulder-height in world units. Larger than life so they read from above. */
const HEIGHT: Record<AnimalKind, number> = { elephant: 0.95, gaur: 0.7, chital: 0.56, boar: 0.46 };
const MAX_SHOWN = 12;

interface Rig {
  root: THREE.Group;
  body: THREE.Object3D;
  bodyY: number;
  legs: THREE.Object3D[]; // FL, FR, BL, BR
  head: THREE.Object3D;
  tail: THREE.Object3D | null;
}

const geoCache = new Map<string, THREE.BufferGeometry>();
const geo = (key: string, make: () => THREE.BufferGeometry) => {
  let g = geoCache.get(key);
  if (!g) { g = make(); geoCache.set(key, g); }
  return g;
};
export function disposeAnimalGeometry() { for (const g of geoCache.values()) g.dispose(); geoCache.clear(); }

const sphere = (k: string) => geo(`sph${k}`, () => new THREE.SphereGeometry(1, 10, 8));
const mesh = (g: THREE.BufferGeometry, m: THREE.Material, p: [number, number, number], s: [number, number, number] = [1, 1, 1], r: [number, number, number] = [0, 0, 0]) => {
  const o = new THREE.Mesh(g, m);
  o.position.set(...p); o.scale.set(...s); o.rotation.set(...r);
  o.castShadow = true;
  return o;
};
/** A leg pivoting at the hip: upper colour down to `len`, optional lower colour for socks. */
function leg(hip: [number, number, number], len: number, rad: number, mat: THREE.Material, lower?: { mat: THREE.Material; frac: number }) {
  const pivot = new THREE.Object3D();
  pivot.position.set(...hip);
  const g = geo(`leg${rad}`, () => new THREE.CylinderGeometry(rad, rad * 0.8, 1, 6).translate(0, -0.5, 0));
  if (lower) {
    const up = (1 - lower.frac) * len;
    pivot.add(mesh(g, mat, [0, 0, 0], [1, up, 1]));
    pivot.add(mesh(g, lower.mat, [0, -up, 0], [0.92, lower.frac * len, 0.92]));
  } else pivot.add(mesh(g, mat, [0, 0, 0], [1, len, 1]));
  return pivot;
}

function elephant(): Rig {
  // mid grey with a faint self-light so the hide does not go black in its own shadow
  const skin = flat('#746d67', { emissive: '#141210' }), ear = flat('#86796f', { emissive: '#141210' }), ivory = flat('#f3ecdc');
  const root = new THREE.Group(), body = new THREE.Group();
  // long barrel body, arched back, high shoulders
  body.add(mesh(sphere(''), skin, [0, 1.08, 0.1], [0.5, 0.5, 0.8]));
  body.add(mesh(sphere(''), skin, [0, 1.22, -0.3], [0.47, 0.47, 0.46]));
  body.add(mesh(sphere(''), skin, [0, 1.1, 0.6], [0.41, 0.41, 0.36]));
  // thick pillar legs
  const legs = [
    leg([-0.27, 0.8, -0.4], 0.8, 0.2, skin), leg([0.27, 0.8, -0.4], 0.8, 0.2, skin),
    leg([-0.26, 0.8, 0.6], 0.8, 0.19, skin), leg([0.26, 0.8, 0.6], 0.8, 0.19, skin),
  ];
  const head = new THREE.Group();
  head.position.set(0, 1.36, -0.84);
  head.add(mesh(sphere(''), skin, [0, 0, -0.08], [0.38, 0.45, 0.38]));
  // the twin domes of an Asian elephant's head
  head.add(mesh(sphere(''), skin, [-0.13, 0.33, -0.02], [0.19, 0.17, 0.22]));
  head.add(mesh(sphere(''), skin, [0.13, 0.33, -0.02], [0.19, 0.17, 0.22]));
  // ears: wide flaps on the sides of the head, swung out so they show from any side
  head.add(mesh(sphere(''), ear, [-0.4, -0.06, 0.1], [0.05, 0.5, 0.44], [0, 0.5, 0.12]));
  head.add(mesh(sphere(''), ear, [0.4, -0.06, 0.1], [0.05, 0.5, 0.44], [0, -0.5, -0.12]));
  // trunk in two parts, thick at the face: down from the face, then a forward curl near the ground
  const trunkG = geo('trunk-v2', () => new THREE.CylinderGeometry(0.16, 0.085, 1, 8).translate(0, -0.5, 0));
  const trunk = new THREE.Group();
  trunk.position.set(0, -0.14, -0.38);
  trunk.rotation.x = 0.1;
  trunk.add(mesh(trunkG, skin, [0, 0, 0], [1, 0.9, 1]));
  const tip = new THREE.Group();
  tip.position.set(0, -0.88, 0);
  tip.rotation.x = 0.8;
  tip.add(mesh(trunkG, skin, [0, 0, 0], [0.55, 0.28, 0.55]));
  trunk.add(tip);
  head.add(trunk);
  const tusk = geo('tusk', () => new THREE.ConeGeometry(0.045, 0.46, 6));
  head.add(mesh(tusk, ivory, [-0.15, -0.3, -0.4], [1, 1, 1], [-2.05, 0, 0.12]));
  head.add(mesh(tusk, ivory, [0.15, -0.3, -0.4], [1, 1, 1], [-2.05, 0, -0.12]));
  const tail = new THREE.Group();
  tail.position.set(0, 1.3, 0.94);
  tail.add(mesh(geo('tail', () => new THREE.CylinderGeometry(0.018, 0.012, 1, 4).translate(0, -0.5, 0)), skin, [0, 0, 0], [1, 0.5, 1], [0.25, 0, 0]));
  root.add(body, head, tail, ...legs);
  return { root, body, bodyY: 0, legs, head, tail };
}

function gaur(): Rig {
  const hide = flat('#2e231d'), sock = flat('#d8cfb8'), horn = flat('#cfc4a8'), muzzle = flat('#4a3b31');
  const root = new THREE.Group(), body = new THREE.Group();
  body.add(mesh(sphere(''), hide, [0, 0.98, 0.02], [0.33, 0.35, 0.74]));
  body.add(mesh(sphere(''), hide, [0, 1.17, -0.36], [0.27, 0.3, 0.34]));
  const legs = [
    leg([-0.18, 0.75, -0.48], 0.75, 0.065, hide, { mat: sock, frac: 0.42 }), leg([0.18, 0.75, -0.48], 0.75, 0.065, hide, { mat: sock, frac: 0.42 }),
    leg([-0.18, 0.75, 0.46], 0.75, 0.065, hide, { mat: sock, frac: 0.42 }), leg([0.18, 0.75, 0.46], 0.75, 0.065, hide, { mat: sock, frac: 0.42 }),
  ];
  const head = new THREE.Group();
  head.position.set(0, 1.04, -0.76);
  head.add(mesh(geo('gaurhead', () => new THREE.BoxGeometry(0.24, 0.28, 0.42)), hide, [0, -0.1, -0.14], [1, 1, 1], [0.35, 0, 0]));
  head.add(mesh(geo('gaurmuz', () => new THREE.BoxGeometry(0.2, 0.14, 0.12)), muzzle, [0, -0.25, -0.32], [1, 1, 1], [0.35, 0, 0]));
  const hornG = geo('horn', () => new THREE.ConeGeometry(0.035, 0.26, 5));
  head.add(mesh(hornG, horn, [-0.17, 0.06, -0.06], [1, 1, 1], [0, 0, 0.95]));
  head.add(mesh(hornG, horn, [0.17, 0.06, -0.06], [1, 1, 1], [0, 0, -0.95]));
  const tail = new THREE.Group();
  tail.position.set(0, 1.08, 0.74);
  tail.add(mesh(geo('tail', () => new THREE.CylinderGeometry(0.018, 0.012, 1, 4).translate(0, -0.5, 0)), hide, [0, 0, 0], [1, 0.55, 1], [0.2, 0, 0]));
  root.add(body, head, tail, ...legs);
  return { root, body, bodyY: 0, legs, head, tail };
}

/** Chital body with white spots and a pale belly, as vertex colours on one sphere. */
function chitalBodyGeo() {
  const g = new THREE.SphereGeometry(1, 14, 10).toNonIndexed(); // sphere geometry is indexed
  const pos = g.getAttribute('position');
  const cols = new Float32Array(pos.count * 3);
  const coat = new THREE.Color('#b6622c'), spot = new THREE.Color('#f1e8d6'), belly = new THREE.Color('#e9dfcb');
  for (let f = 0; f < pos.count; f += 3) {
    // colour per face so spots stay crisp
    const y = (pos.getY(f) + pos.getY(f + 1) + pos.getY(f + 2)) / 3;
    const z = (pos.getZ(f) + pos.getZ(f + 1) + pos.getZ(f + 2)) / 3;
    const x = (pos.getX(f) + pos.getX(f + 1) + pos.getX(f + 2)) / 3;
    let c = coat;
    if (y < -0.45) c = belly;
    else if (y > -0.2 && hash2(Math.round(x * 40) + 99, Math.round(z * 40) * 7 + Math.round(y * 40) * 13) > 0.8) c = spot;
    for (let v = 0; v < 3; v++) cols.set([c.r, c.g, c.b], (f + v) * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  return g;
}

function chital(stag: boolean): Rig {
  const coat = flat('#b6622c'), pale = flat('#efe6d4'), antler = flat('#d8c9a8'), dark = flat('#3b2a20');
  const bodyMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, flatShading: true });
  const root = new THREE.Group(), body = new THREE.Group();
  body.add(mesh(geo('chitalbody', chitalBodyGeo), bodyMat, [0, 0.82, 0], [0.19, 0.22, 0.46]));
  const legs = [
    leg([-0.1, 0.68, -0.3], 0.68, 0.028, coat, { mat: pale, frac: 0.3 }), leg([0.1, 0.68, -0.3], 0.68, 0.028, coat, { mat: pale, frac: 0.3 }),
    leg([-0.1, 0.68, 0.3], 0.68, 0.028, coat, { mat: pale, frac: 0.3 }), leg([0.1, 0.68, 0.3], 0.68, 0.028, coat, { mat: pale, frac: 0.3 }),
  ];
  const head = new THREE.Group();
  head.position.set(0, 0.95, -0.36);
  head.add(mesh(geo('neck', () => new THREE.CylinderGeometry(0.055, 0.075, 1, 6).translate(0, 0.5, 0)), coat, [0, 0, 0], [1, 0.36, 1], [-0.5, 0, 0]));
  const skull = new THREE.Group();
  skull.position.set(0, 0.3, -0.17);
  skull.add(mesh(sphere(''), coat, [0, 0, -0.07], [0.075, 0.08, 0.15]));
  skull.add(mesh(sphere(''), dark, [0, -0.02, -0.21], [0.03, 0.03, 0.03]));
  const ear = geo('ear', () => new THREE.ConeGeometry(0.035, 0.12, 4));
  skull.add(mesh(ear, coat, [-0.07, 0.07, 0.02], [1, 1, 0.5], [0, 0, 0.9]));
  skull.add(mesh(ear, coat, [0.07, 0.07, 0.02], [1, 1, 0.5], [0, 0, -0.9]));
  if (stag) {
    const beam = geo('beam', () => new THREE.CylinderGeometry(0.01, 0.016, 1, 4).translate(0, 0.5, 0));
    for (const sx of [-1, 1]) {
      skull.add(mesh(beam, antler, [sx * 0.04, 0.06, 0.0], [1, 0.38, 1], [0.25, 0, sx * -0.35]));
      skull.add(mesh(beam, antler, [sx * 0.09, 0.2, -0.02], [1, 0.16, 1], [-0.5, 0, sx * -0.2]));
    }
  }
  head.add(skull);
  const tail = new THREE.Group();
  tail.position.set(0, 0.92, 0.45);
  tail.add(mesh(geo('dtail', () => new THREE.ConeGeometry(0.035, 0.16, 4).translate(0, -0.08, 0)), pale, [0, 0, 0], [1, 1, 1], [0.4, 0, 0]));
  root.add(body, head, tail, ...legs);
  return { root, body, bodyY: 0, legs, head, tail };
}

function boar(): Rig {
  const hide = flat('#3c322b'), mane = flat('#211b17'), snout = flat('#6c5a4e'), ivory = flat('#e9e2cf');
  const root = new THREE.Group(), body = new THREE.Group();
  body.add(mesh(sphere(''), hide, [0, 0.6, 0.02], [0.24, 0.27, 0.52]));
  body.add(mesh(geo('mane', () => new THREE.BoxGeometry(1, 1, 1)), mane, [0, 0.86, -0.12], [0.07, 0.08, 0.5]));
  const legs = [
    leg([-0.13, 0.42, -0.3], 0.42, 0.045, hide), leg([0.13, 0.42, -0.3], 0.42, 0.045, hide),
    leg([-0.13, 0.42, 0.32], 0.42, 0.045, hide), leg([0.13, 0.42, 0.32], 0.42, 0.045, hide),
  ];
  const head = new THREE.Group();
  head.position.set(0, 0.64, -0.46);
  head.add(mesh(geo('boarhead', () => new THREE.ConeGeometry(0.19, 0.46, 6).rotateX(-Math.PI / 2)), hide, [0, -0.06, -0.16]));
  head.add(mesh(geo('snout', () => new THREE.CylinderGeometry(0.06, 0.06, 0.05, 8).rotateX(Math.PI / 2)), snout, [0, -0.08, -0.4]));
  const tusk = geo('btusk', () => new THREE.ConeGeometry(0.018, 0.1, 4));
  head.add(mesh(tusk, ivory, [-0.07, -0.08, -0.32], [1, 1, 1], [-0.6, 0, 0.4]));
  head.add(mesh(tusk, ivory, [0.07, -0.08, -0.32], [1, 1, 1], [-0.6, 0, -0.4]));
  const tail = new THREE.Group();
  tail.position.set(0, 0.72, 0.52);
  tail.add(mesh(geo('tail', () => new THREE.CylinderGeometry(0.018, 0.012, 1, 4).translate(0, -0.5, 0)), hide, [0, 0, 0], [1, 0.25, 1], [0.35, 0, 0]));
  root.add(body, head, tail, ...legs);
  return { root, body, bodyY: 0, legs, head, tail };
}

export function buildAnimal(kind: AnimalKind, variant = 0): Rig {
  const rig = kind === 'elephant' ? elephant() : kind === 'gaur' ? gaur() : kind === 'boar' ? boar() : chital(variant % 3 === 0);
  // normalise so the model's top sits at the target height
  const box = new THREE.Box3().setFromObject(rig.root);
  const s = HEIGHT[kind] / Math.max(0.01, box.max.y);
  rig.root.scale.setScalar(s);
  rig.bodyY = rig.body.position.y;
  // only the body casts a shadow: keeps draw calls down with dozens of animals
  rig.root.traverse((o) => { o.castShadow = false; });
  rig.body.traverse((o) => { o.castShadow = true; });
  return rig;
}

interface Member {
  rig: Rig;
  /** Formation offset in herd space: x to the right, z backwards. */
  ox: number; oz: number;
  phase: number;
  yaw: number;
  wanderYaw: number;
  graze: number;
  grazeTimer: number;
  gait: number;
  x: number; z: number;
}

/** One herd: several animals that move together and a floating label. */
class Herd3D {
  readonly group = new THREE.Group();
  readonly kind: AnimalKind;
  private members: Member[] = [];
  private label: CSS2DObject;
  private labelText: HTMLDivElement;
  private x = 0; z = 0;
  private tx = 0; tz = 0;
  private vx = 0; vz = 0;
  private heading = 0;
  /** compass bearing the herd is moving or facing, radians */
  get facing() { return this.heading; }
  state: HerdState = 'normal';
  view: HerdView | null = null;
  private placed = false;

  constructor(readonly id: string, species: string, size: number) {
    this.kind = kindOf(species);
    const n = Math.min(MAX_SHOWN, size);
    const spread = this.kind === 'elephant' ? 0.75 : this.kind === 'gaur' ? 0.6 : 0.45;
    for (let i = 0; i < n; i++) {
      const rig = buildAnimal(this.kind, i);
      const a = hash2(i * 31 + id.length, id.charCodeAt(id.length - 1)) * Math.PI * 2;
      const rad = spread * Math.sqrt(i + 0.6) * (0.8 + 0.4 * hash2(i, 7));
      const ox = Math.cos(a) * rad, oz = Math.sin(a) * rad;
      this.members.push({ rig, ox, oz, phase: hash2(i, 3) * 6.28, yaw: hash2(i, 5) * 6.28, wanderYaw: 0, graze: 0, grazeTimer: hash2(i, 11) * 6, gait: 0, x: 0, z: 0 });
      this.group.add(rig.root);
    }
    this.labelText = labelEl('', '#b9b6aa');
    this.label = new CSS2DObject(this.labelText);
    this.label.center.set(0.5, 1.4);
    this.group.add(this.label);
  }

  /** `label` replaces the default "species ×n · state" text. */
  setTarget(v: HerdView & { label?: string; color?: string }) {
    this.view = v;
    this.state = v.state;
    this.tx = toX(v.col); this.tz = toZ(v.row);
    if (!this.placed || Math.hypot(this.tx - this.x, this.tz - this.z) > 6) {
      this.x = this.tx; this.z = this.tz; this.vx = 0; this.vz = 0; this.placed = true;
      this.heading = (v.heading_deg * Math.PI) / 180;
    }
    const st = HERD_STATE[v.state];
    this.labelText.textContent = v.label ?? `${shortSpecies(v.species)} ×${v.group_size}, ${st.label.toLowerCase()}`;
    this.labelText.style.color = v.color ?? st.color;
  }

  setLabelVisible(v: boolean) { this.label.visible = v; }
  get position() { return new THREE.Vector3(this.x, 0, this.z); }

  update(dt: number, time: number, hf: HeightField, calm: boolean) {
    const k = smooth(2.2, dt);
    const nx = this.x + (this.tx - this.x) * k, nz = this.z + (this.tz - this.z) * k;
    const ivx = (nx - this.x) / Math.max(dt, 1e-3), ivz = (nz - this.z) / Math.max(dt, 1e-3);
    this.vx += (ivx - this.vx) * smooth(6, dt);
    this.vz += (ivz - this.vz) * smooth(6, dt);
    this.x = nx; this.z = nz;
    const speed = Math.hypot(this.vx, this.vz);
    const moving = Math.min(1, speed / 0.35);
    if (speed > 0.05) {
      const want = Math.atan2(this.vx, -this.vz); // compass bearing of motion
      this.heading = lerpAngle(this.heading, want, smooth(4, dt));
    }
    const fleeing = this.state === 'fleeing';
    const tight = this.state === 'aggregated' || this.state === 'disturbed' ? 0.65 : 1;
    const sinH = Math.sin(this.heading), cosH = Math.cos(this.heading);
    for (const m of this.members) {
      // formation: stretch out along the direction of travel when running
      const along = m.oz * (fleeing ? 1.7 : 1) * tight, side = m.ox * (fleeing ? 0.6 : 1) * tight;
      const wobble = calm ? 0 : 0.08 * Math.sin(time * 0.3 + m.phase);
      // herd space: forward = heading; +z offset trails behind
      const wx = this.x + side * cosH - along * sinH + wobble;
      const wz = this.z + side * sinH + along * cosH;
      m.x += (wx - m.x) * (m.x === 0 && m.z === 0 ? 1 : smooth(3, dt));
      m.z += (wz - m.z) * (m.x === 0 && m.z === 0 ? 1 : smooth(3, dt));
      const y = hf.atXZ(m.x, m.z);
      m.rig.root.position.set(m.x, y, m.z);
      // face the way the herd goes, or wander slowly while grazing
      m.wanderYaw += (calm ? 0 : (hash2(Math.floor(time / 4), Math.floor(m.phase * 100)) - 0.5) * dt * 0.4);
      const idleYaw = m.yaw + m.wanderYaw;
      const travelYaw = this.heading + (hash2(Math.floor(m.phase * 50), 1) - 0.5) * 0.3;
      const yaw = moving > 0.3 ? travelYaw : idleYaw;
      m.rig.root.rotation.y = lerpAngle(m.rig.root.rotation.y, -yaw, smooth(3, dt));
      // gait
      const targetGait = moving * (fleeing ? 1 : 0.55);
      m.gait += (targetGait - m.gait) * smooth(3, dt);
      const freq = fleeing ? 10 : 5.5;
      m.phase += dt * freq * Math.max(0.15, m.gait) * (calm ? 0.4 : 1);
      const amp = (calm ? 0.25 : 0.6) * m.gait * (this.kind === 'elephant' ? 0.6 : 1);
      const sw = Math.sin(m.phase) * amp;
      m.rig.legs[0].rotation.x = sw; m.rig.legs[3].rotation.x = sw;
      m.rig.legs[1].rotation.x = -sw; m.rig.legs[2].rotation.x = -sw;
      m.rig.body.position.y = m.rig.bodyY + Math.abs(Math.sin(m.phase)) * 0.04 * m.gait;
      // grazing: lower the head now and then while standing
      m.grazeTimer -= dt;
      if (m.grazeTimer < 0) m.grazeTimer = 3 + hash2(Math.floor(time), Math.floor(m.phase * 10)) * 6;
      const grazing = m.gait < 0.15 && m.grazeTimer < 2.5 && !calm;
      m.graze += ((grazing ? 1 : 0) - m.graze) * smooth(2.5, dt);
      m.rig.head.rotation.x = m.graze * (this.kind === 'chital' ? 0.9 : 0.45) + (fleeing ? -0.15 * m.gait : 0);
      if (m.rig.tail) m.rig.tail.rotation.z = calm ? 0 : Math.sin(time * 2 + m.phase) * 0.25;
    }
    this.label.position.set(this.x, hf.atXZ(this.x, this.z) + HEIGHT[this.kind] + 0.5, this.z);
  }
}

function lerpAngle(a: number, b: number, t: number) {
  let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

export class Herds {
  readonly group = new THREE.Group();
  private herds = new Map<string, Herd3D>();

  sync(views: (HerdView & { label?: string; color?: string })[]) {
    const seen = new Set<string>();
    for (const v of views) {
      seen.add(v.id);
      let h = this.herds.get(v.id);
      if (!h) {
        h = new Herd3D(v.id, v.species, v.group_size);
        this.herds.set(v.id, h);
        this.group.add(h.group);
      }
      h.setTarget(v);
    }
    for (const [id, h] of this.herds) if (!seen.has(id)) { this.group.remove(h.group); this.herds.delete(id); }
  }

  setLabels(v: boolean) { for (const h of this.herds.values()) h.setLabelVisible(v); }
  list() { return [...this.herds.values()]; }

  update(dt: number, time: number, hf: HeightField, calm: boolean) {
    for (const h of this.herds.values()) h.update(dt, time, hf, calm);
  }
}
