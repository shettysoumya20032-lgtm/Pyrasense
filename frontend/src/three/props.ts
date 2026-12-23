// Cameras, firefighting units, people, alert and anomaly markers, place labels.
import * as THREE from 'three';
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import type { Asset, Device, UnitKind } from '../types';
import type { CameraView, Disturbance, FireAlert, Ignition, UnitView } from '../sim/types';
import type { WildlifeAnomaly } from '../types';
import { flat, labelEl, smooth, toX, toZ, type HeightField } from './common';
import { ALERT_STATE, PHASE } from '../modes/Simulation';
import { C } from '../theme';

const mesh = (g: THREE.BufferGeometry, m: THREE.Material, p: [number, number, number], s: [number, number, number] = [1, 1, 1], r: [number, number, number] = [0, 0, 0], shadow = true) => {
  const o = new THREE.Mesh(g, m);
  o.position.set(...p); o.scale.set(...s); o.rotation.set(...r);
  o.castShadow = shadow;
  return o;
};
const BOX = new THREE.BoxGeometry(1, 1, 1);
const CYL = new THREE.CylinderGeometry(1, 1, 1, 10);
const SPH = new THREE.SphereGeometry(1, 10, 8);
const RING = new THREE.RingGeometry(0.86, 1, 40).rotateX(-Math.PI / 2);

function label(text: string, color: string, y = 1.2) {
  const el = labelEl(text, color);
  const o = new CSS2DObject(el);
  o.center.set(0.5, 1);
  o.position.y = y;
  return { o, el };
}

// ---------------- cameras ----------------

interface Cam3D { group: THREE.Group; led: THREE.Mesh; ring: THREE.Mesh; lbl: { o: CSS2DObject; el: HTMLDivElement }; flash: number; kind: Device['kind'] }

export class Cameras {
  readonly group = new THREE.Group();
  private cams = new Map<string, Cam3D>();
  private labels = true;

  constructor(devices: Device[], hf: HeightField) {
    const pole = flat('#6f6b63'), trap = flat('#3d5a3c'), thermal = flat('#b98330'), lens = flat('#111111');
    for (const d of devices) {
      const g = new THREE.Group();
      const x = toX(d.col), z = toZ(d.row);
      g.position.set(x, hf.atXZ(x, z), z);
      g.add(mesh(CYL, pole, [0, 0.4, 0], [0.025, 0.8, 0.025]));
      g.add(mesh(BOX, d.kind === 'thermal_camera' ? thermal : trap, [0, 0.84, 0], [0.18, 0.14, 0.16]));
      g.add(mesh(CYL, lens, [0, 0.84, -0.09], [0.045, 0.04, 0.045], [Math.PI / 2, 0, 0]));
      if (d.kind === 'thermal_camera') g.add(mesh(BOX, thermal, [0, 0.95, 0], [0.2, 0.03, 0.2]));
      const led = new THREE.Mesh(SPH, new THREE.MeshBasicMaterial({ color: d.kind === 'thermal_camera' ? C.amber : C.mist }));
      led.position.set(0.06, 0.9, -0.085);
      led.scale.setScalar(0.022);
      g.add(led);
      const ring = new THREE.Mesh(RING, new THREE.MeshBasicMaterial({ color: C.mist, transparent: true, opacity: 0.8, depthWrite: false }));
      ring.position.y = 0.06;
      ring.visible = false;
      g.add(ring);
      const lbl = label(d.id, d.kind === 'thermal_camera' ? C.amber : C.mist, 1.25);
      lbl.o.visible = false;
      g.add(lbl.o);
      g.rotation.y = ((d.row * 37 + d.col * 11) % 8) * (Math.PI / 4);
      lbl.o.rotation.y = 0;
      this.group.add(g);
      this.cams.set(d.id, { group: g, led, ring, lbl, flash: 0, kind: d.kind });
    }
  }

  sync(views: CameraView[]) {
    for (const v of views) {
      const c = this.cams.get(v.id);
      if (!c) continue;
      const dead = v.status === 'offline' || v.status === 'no_response';
      (c.led.material as THREE.MeshBasicMaterial).color.set(dead ? '#444444' : c.kind === 'thermal_camera' ? C.amber : C.mist);
      const closer = v.sampling !== 'normal';
      c.ring.visible = closer && !dead;
      if (v.saw) c.flash = 1;
      const what = v.saw === 'hot_spot' ? 'hot spot' : v.saw === 'fire_sign' ? 'smoke' : v.saw === 'species' ? 'animals' : v.saw === 'object' ? 'people' : '';
      c.lbl.el.textContent = `${v.id}${dead ? ', offline' : what ? `, ${what}` : closer ? ', closer look' : ''}`;
      c.lbl.el.style.color = v.saw === 'hot_spot' || v.saw === 'fire_sign' ? C.orange : dead ? C.dim : c.kind === 'thermal_camera' ? C.amber : C.mist;
      c.lbl.o.visible = this.labels && (closer || !!v.saw);
    }
  }

  setLabels(v: boolean) { this.labels = v; if (!v) for (const c of this.cams.values()) c.lbl.o.visible = false; }

  update(dt: number, time: number) {
    for (const c of this.cams.values()) {
      c.flash = Math.max(0, c.flash - dt * 0.8);
      c.led.scale.setScalar(0.022 + c.flash * 0.05);
      if (c.ring.visible) {
        const p = (time * 0.6) % 1;
        c.ring.scale.setScalar(0.4 + p * 1.4);
        (c.ring.material as THREE.MeshBasicMaterial).opacity = 0.85 * (1 - p);
      }
    }
  }
}

// ---------------- firefighting units ----------------

function vehicle(kind: UnitKind) {
  const g = new THREE.Group();
  const red = flat('#b3261e'), white = flat('#e8e4da'), tyre = flat('#151515'), glass = flat('#2a3440', { rough: 0.3 }), steel = flat('#9aa1a6', { rough: 0.5 });
  const lights: THREE.Mesh[] = [];
  const wheel = (x: number, z: number, r = 0.08) => g.add(mesh(CYL, tyre, [x, r, z], [r, 0.06, r], [0, 0, Math.PI / 2]));
  if (kind === 'hand_crew') {
    const suit = flat('#d9a62e'), skin = flat('#8a5a3c'), helmet = flat('#e6e1d3');
    for (const [x, z] of [[-0.12, -0.1], [0.12, -0.12], [-0.1, 0.14], [0.14, 0.1]] as [number, number][]) {
      g.add(mesh(CYL, suit, [x, 0.14, z], [0.045, 0.24, 0.045]));
      g.add(mesh(SPH, skin, [x, 0.3, z], [0.04, 0.04, 0.04]));
      g.add(mesh(SPH, helmet, [x, 0.325, z], [0.045, 0.025, 0.045]));
      g.add(mesh(BOX, steel, [x + 0.05, 0.2, z - 0.04], [0.012, 0.26, 0.012], [0.4, 0, 0]));
    }
    return { g, lights };
  }
  if (kind === 'dozer') {
    const yellow = flat('#d6a21e');
    g.add(mesh(BOX, tyre, [-0.17, 0.08, 0], [0.09, 0.14, 0.56]));
    g.add(mesh(BOX, tyre, [0.17, 0.08, 0], [0.09, 0.14, 0.56]));
    g.add(mesh(BOX, yellow, [0, 0.22, 0.04], [0.3, 0.18, 0.46]));
    g.add(mesh(BOX, glass, [0, 0.38, 0.1], [0.22, 0.16, 0.2]));
    g.add(mesh(BOX, yellow, [0, 0.47, 0.1], [0.26, 0.03, 0.24]));
    g.add(mesh(BOX, steel, [0, 0.12, -0.34], [0.5, 0.18, 0.04], [-0.2, 0, 0]));
    return { g, lights };
  }
  // engine or water tender
  g.add(mesh(BOX, red, [0, 0.17, 0], [0.32, 0.12, 0.82]));
  g.add(mesh(BOX, red, [0, 0.31, -0.29], [0.3, 0.2, 0.22]));
  g.add(mesh(BOX, glass, [0, 0.35, -0.405], [0.27, 0.09, 0.01]));
  if (kind === 'water_tender') {
    g.add(mesh(CYL, steel, [0, 0.34, 0.12], [0.14, 0.5, 0.14], [Math.PI / 2, 0, 0]));
  } else {
    g.add(mesh(BOX, red, [0, 0.33, 0.12], [0.3, 0.24, 0.5]));
    g.add(mesh(BOX, white, [0, 0.3, 0.12], [0.305, 0.035, 0.5]));
    g.add(mesh(BOX, steel, [0, 0.47, 0.12], [0.08, 0.03, 0.46]));
  }
  for (const z of [-0.26, 0.16, 0.3]) { wheel(-0.16, z); wheel(0.16, z); }
  const blue = new THREE.Mesh(BOX, new THREE.MeshBasicMaterial({ color: '#3a7bff' }));
  blue.position.set(-0.07, 0.43, -0.29); blue.scale.set(0.07, 0.035, 0.05);
  const redL = new THREE.Mesh(BOX, new THREE.MeshBasicMaterial({ color: '#ff3b30' }));
  redL.position.set(0.07, 0.43, -0.29); redL.scale.set(0.07, 0.035, 0.05);
  g.add(blue, redL);
  lights.push(blue, redL);
  return { g, lights };
}

interface Unit3D { root: THREE.Group; lights: THREE.Mesh[]; x: number; z: number; tx: number; tz: number; yaw: number; view: UnitView; lbl: { o: CSS2DObject; el: HTMLDivElement }; placed: boolean; route: THREE.Line }

export class Units {
  readonly group = new THREE.Group();
  private units = new Map<string, Unit3D>();
  private labels = true;
  constructor(private hf: HeightField) {}

  /** `label` replaces the phase text, e.g. for a planned assignment on the map pages. */
  sync(views: (UnitView & { label?: string; color?: string })[]) {
    const seen = new Set<string>();
    for (const v of views) {
      if (v.phase === 'unavailable' && !v.failed) continue; // a failed unit stays on the map where it broke down
      seen.add(v.id);
      let u = this.units.get(v.id);
      if (!u) {
        const { g, lights } = vehicle(v.kind);
        g.scale.setScalar(1.5);
        const root = new THREE.Group();
        root.add(g);
        const lbl = label('', C.ink, 1.1);
        root.add(lbl.o);
        const route = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineDashedMaterial({ color: C.mist, dashSize: 0.4, gapSize: 0.3, transparent: true, opacity: 0.85 }));
        this.group.add(root, route);
        u = { root, lights, x: 0, z: 0, tx: 0, tz: 0, yaw: 0, view: v, lbl, placed: false, route };
        this.units.set(v.id, u);
      }
      u.view = v;
      u.tx = toX(v.col); u.tz = toZ(v.row);
      if (!u.placed || Math.hypot(u.tx - u.x, u.tz - u.z) > 12) { u.x = u.tx; u.z = u.tz; u.placed = true; }
      const ph = PHASE[v.phase];
      u.lbl.el.textContent = v.label ?? (v.failed ? `${v.name}, failed` : `${v.name}, ${ph.label.toLowerCase()}`);
      u.lbl.el.style.color = v.color ?? (v.failed ? C.red : ph.color);
      u.lbl.o.visible = this.labels;
      // dashed route to the target while driving
      if (v.phase === 'en_route' && v.target) {
        const pts: THREE.Vector3[] = [];
        const ax = toX(v.col), az = toZ(v.row), bx = toX(v.target[1]), bz = toZ(v.target[0]);
        const n = Math.max(2, Math.ceil(Math.hypot(bx - ax, bz - az) * 2));
        for (let i = 0; i <= n; i++) {
          const x = ax + ((bx - ax) * i) / n, z = az + ((bz - az) * i) / n;
          pts.push(new THREE.Vector3(x, this.hf.atXZ(x, z) + 0.15, z));
        }
        u.route.geometry.dispose();
        u.route.geometry = new THREE.BufferGeometry().setFromPoints(pts);
        u.route.computeLineDistances();
        u.route.visible = true;
      } else u.route.visible = false;
    }
    for (const [id, u] of this.units) if (!seen.has(id)) { this.group.remove(u.root, u.route); this.units.delete(id); }
  }

  setLabels(v: boolean) { this.labels = v; for (const u of this.units.values()) u.lbl.o.visible = v; }

  update(dt: number, time: number) {
    for (const u of this.units.values()) {
      const k = smooth(2.5, dt);
      const nx = u.x + (u.tx - u.x) * k, nz = u.z + (u.tz - u.z) * k;
      const dx = nx - u.x, dz = nz - u.z;
      u.x = nx; u.z = nz;
      let want: number | null = null;
      if (Math.hypot(dx, dz) > 0.002) want = Math.atan2(dx, -dz);
      else if (u.view.target) want = Math.atan2(toX(u.view.target[1]) - u.x, -(toZ(u.view.target[0]) - u.z));
      if (want !== null && Math.hypot(toX(u.view.target?.[1] ?? 0) - u.x, toZ(u.view.target?.[0] ?? 0) - u.z) > 0.05) {
        let d = ((-want - u.yaw + Math.PI) % (Math.PI * 2)) - Math.PI;
        if (d < -Math.PI) d += Math.PI * 2;
        u.yaw += d * smooth(3, dt);
      }
      u.root.position.set(u.x, this.hf.atXZ(u.x, u.z) + 0.02, u.z);
      u.root.children[0].rotation.y = u.yaw;
      const blink = u.view.phase === 'en_route' || u.view.phase === 'building_line';
      u.lights.forEach((l, i) => { l.visible = blink ? Math.sin(time * 9 + i * Math.PI) > 0 : false; });
    }
  }

  centroid() {
    const list = [...this.units.values()].filter((u) => u.view.phase !== 'standby' && u.view.phase !== 'cooldown');
    if (!list.length) return null;
    return new THREE.Vector3(list.reduce((s, u) => s + u.x, 0) / list.length, 0, list.reduce((s, u) => s + u.z, 0) / list.length);
  }
}

// ---------------- markers: alerts, anomalies, ignitions, people, places ----------------

export class Markers {
  readonly group = new THREE.Group();
  private alerts = new Map<string, { g: THREE.Group; gem: THREE.Mesh; lbl: { o: CSS2DObject; el: HTMLDivElement } }>();
  private anomalies = new Map<string, { ring: THREE.Mesh; lbl: { o: CSS2DObject; el: HTMLDivElement } }>();
  private ignitions: THREE.Group[] = [];
  private people: THREE.Group[] = [];
  private places: CSS2DObject[] = [];
  private labels = true;

  constructor(assets: Asset[], private hf: HeightField) {
    for (const a of assets) {
      if (!a.cells.length) continue;
      const r = a.cells.reduce((s, [x]) => s + x, 0) / a.cells.length;
      const c = a.cells.reduce((s, [, y]) => s + y, 0) / a.cells.length;
      const lbl = label(a.name, C.asset, 0);
      lbl.o.position.set(toX(c), hf.at(r, c) + 1.9, toZ(r));
      this.group.add(lbl.o);
      this.places.push(lbl.o);
    }
  }

  setLabels(v: boolean) {
    this.labels = v;
    for (const p of this.places) p.visible = v;
    for (const a of this.alerts.values()) a.lbl.o.visible = v && a.g.visible;
    for (const a of this.anomalies.values()) a.lbl.o.visible = v && a.ring.visible;
  }

  syncAlerts(alerts: FireAlert[]) {
    const gemGeo = new THREE.OctahedronGeometry(0.28, 0);
    for (const a of alerts) {
      let m = this.alerts.get(a.id);
      if (!m) {
        const g = new THREE.Group();
        const x = toX(a.col), z = toZ(a.row), y = this.hf.atXZ(x, z);
        g.position.set(x, y, z);
        const gem = new THREE.Mesh(gemGeo, new THREE.MeshBasicMaterial({ color: C.orange }));
        gem.position.y = 2.6;
        const stem = new THREE.Mesh(CYL, new THREE.MeshBasicMaterial({ color: C.orange, transparent: true, opacity: 0.6 }));
        stem.scale.set(0.015, 2.4, 0.015); stem.position.y = 1.2;
        const lbl = label('', C.orange, 3.05);
        g.add(gem, stem, lbl.o);
        this.group.add(g);
        m = { g, gem, lbl };
        this.alerts.set(a.id, m);
      }
      const st = ALERT_STATE[a.state];
      m.g.visible = a.state !== 'dismissed';
      (m.gem.material as THREE.MeshBasicMaterial).color.set(st.color);
      ((m.g.children[1] as THREE.Mesh).material as THREE.MeshBasicMaterial).color.set(st.color);
      m.lbl.el.textContent = `${a.id}, ${st.label}`;
      m.lbl.el.style.color = st.color;
      m.lbl.o.visible = this.labels && m.g.visible;
    }
    const ids = new Set(alerts.map((a) => a.id));
    for (const [id, m] of this.alerts) if (!ids.has(id)) { this.group.remove(m.g); this.alerts.delete(id); }
  }

  syncAnomalies(list: WildlifeAnomaly[]) {
    const color: Record<string, string> = { detected: C.mist, investigating: C.mist, corroborated: C.amber, potential_fire: C.orange, verified_incident: C.red, dismissed: C.dim };
    const label3 = (s: string) => s.replace('_', ' ');
    for (const a of list) {
      let m = this.anomalies.get(a.id);
      if (!m) {
        const ring = new THREE.Mesh(RING, new THREE.MeshBasicMaterial({ color: C.mist, transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide }));
        const x = toX(a.location.col), z = toZ(a.location.row);
        ring.position.set(x, this.hf.atXZ(x, z) + 0.12, z);
        ring.scale.setScalar(1.6);
        const lbl = label('', C.mist, 0);
        lbl.o.position.set(x, this.hf.atXZ(x, z) + 1.5, z);
        this.group.add(ring, lbl.o);
        m = { ring, lbl };
        this.anomalies.set(a.id, m);
      }
      const col = color[a.state] ?? C.mist;
      (m.ring.material as THREE.MeshBasicMaterial).color.set(col);
      m.ring.visible = a.state !== 'dismissed';
      m.lbl.el.textContent = `${a.id}, wildlife anomaly, ${label3(a.state)}`;
      m.lbl.el.style.color = col;
      m.lbl.o.visible = this.labels && m.ring.visible;
    }
    const ids = new Set(list.map((a) => a.id));
    for (const [id, m] of this.anomalies) if (!ids.has(id)) { this.group.remove(m.ring, m.lbl.o); this.anomalies.delete(id); }
  }

  /** Simulation truth: where fires started and where people are disturbing animals. */
  syncTruth(ignitions: Ignition[], disturbances: Disturbance[], tMin: number | null, show: boolean) {
    for (const g of [...this.ignitions, ...this.people]) this.group.remove(g);
    this.ignitions = []; this.people = [];
    if (!show) return;
    for (const ig of ignitions) {
      if (tMin === null || tMin < ig.at_min) continue;
      const g = new THREE.Group();
      const x = toX(ig.col), z = toZ(ig.row);
      g.position.set(x, this.hf.atXZ(x, z) + 0.1, z);
      const ring = new THREE.Mesh(RING, new THREE.MeshBasicMaterial({ color: C.red, transparent: true, opacity: 0.9, depthWrite: false }));
      ring.scale.setScalar(0.5);
      g.add(ring);
      const lbl = label('Fire start, truth', C.red, 0.9);
      lbl.o.visible = this.labels;
      g.add(lbl.o);
      this.group.add(g);
      this.ignitions.push(g);
    }
    for (const d of disturbances) {
      if (d.kind !== 'human' || tMin === null || tMin < d.at_min || tMin >= d.at_min + d.duration_min) continue;
      const g = new THREE.Group();
      const x = toX(d.col), z = toZ(d.row);
      g.position.set(x, this.hf.atXZ(x, z), z);
      const shirt = [flat('#3f6fb0'), flat('#c9c2b0'), flat('#a34a3a')], skin = flat('#8a5a3c');
      const spots: [number, number][] = [[-0.3, 0.1], [0.05, -0.2], [0.3, 0.15], [0.0, 0.35]];
      spots.forEach(([px, pz], i) => {
        g.add(mesh(CYL, shirt[i % 3], [px, 0.16, pz], [0.05, 0.28, 0.05]));
        g.add(mesh(SPH, skin, [px, 0.34, pz], [0.045, 0.045, 0.045]));
      });
      const jeep = new THREE.Group();
      jeep.add(mesh(BOX, flat('#4f5d3a'), [0, 0.16, 0], [0.3, 0.16, 0.55]));
      jeep.add(mesh(BOX, flat('#2a3440', { rough: 0.3 }), [0, 0.29, -0.05], [0.26, 0.12, 0.22]));
      for (const [wx, wz] of [[-0.15, -0.18], [0.15, -0.18], [-0.15, 0.18], [0.15, 0.18]] as [number, number][]) jeep.add(mesh(CYL, flat('#151515'), [wx, 0.07, wz], [0.07, 0.05, 0.07], [0, 0, Math.PI / 2]));
      jeep.position.set(0.7, 0, -0.4);
      jeep.rotation.y = 0.7;
      g.add(jeep);
      g.scale.setScalar(1.5);
      const lbl = label('People, truth', C.lichen, 0.8);
      lbl.o.visible = this.labels;
      g.add(lbl.o);
      this.group.add(g);
      this.people.push(g);
    }
  }

  update(time: number) {
    for (const m of this.alerts.values()) {
      m.gem.rotation.y = time * 1.2;
      m.gem.position.y = 2.6 + Math.sin(time * 2) * 0.08;
    }
    for (const m of this.anomalies.values()) {
      if (!m.ring.visible) continue;
      const p = (time * 0.45) % 1;
      m.ring.scale.setScalar(1.2 + p * 1.2);
      (m.ring.material as THREE.MeshBasicMaterial).opacity = 0.9 * (1 - p * 0.8);
    }
  }
}
