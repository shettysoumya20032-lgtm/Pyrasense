// The 3D simulation view: one three.js scene that follows the simulation frame.
import { freeInsets, onFreeInsets } from '../command/freeArea';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { CSS2DObject, CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import type { SimInputs } from '../sim/world';
import type { CameraView, Disturbance, Frame, HerdView, Ignition, TickWeather, UnitView } from '../sim/types';
import type { WildlifeAnomaly } from '../types';
import { CSS2DObject as Label2D } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { HERDS } from '../sim/params';
import { releaseRenderer, watchContextLoss } from '../utils/webgl';
import type { BuiltLine } from './place';
import { clearMaterialCache, COLS, HALF_C, HALF_R, HeightField, labelEl, ROWS, reducedMotion, toX, toZ } from './common';

/** Size of the study area relative to the 64-cell design size; camera, sky and hills scale with it. */
const S = Math.max(ROWS, COLS) / 64;
import { Terrain, waterTime } from './terrain';
import { seeThrough, Vegetation } from './vegetation';
import { Herds, disposeAnimalGeometry } from './animals';
import { Cameras, Markers, Units } from './props';
import { Fire3D } from './fire3d';

/** The fire as times instead of a snapshot, for a view that draws it moving. */
export interface SpreadTimes {
  /** minute the fire reaches each cell, Infinity where it never does */
  arrival: ArrayLike<number>;
  /** minutes each cell burns */
  stay: ArrayLike<number>;
  /** minute that is shown */
  minute: number;
  /** fire lines as far as they are built */
  lines: BuiltLine[];
}

/** What both 3D views can do: the realistic landscape (landscape.ts) and this plain model. open.ts chooses. */
export interface View3D {
  update(s: ViewState): void;
  showMap(s: MapViewState): void;
  setLabels(v: boolean): void;
  resetView(animate?: boolean): void;
  topView(): void;
  focusFire(): boolean;
  nextHerd(): string | null;
  onCompass: ((deg: number) => void) | null;
  onClock: ((label: string) => void) | null;
  onContextLost: (() => void) | null;
  /** The landscape only: a click on a cell, going to a cell, and marking one (picking: a cell is being chosen). */
  onCell?: ((row: number, col: number) => void) | null;
  goTo?(row: number, col: number, reach?: number): void;
  mark?(cell: [number, number] | null, picking: boolean): void;
  dispose(): void;
}

export interface ViewState {
  frame: Frame | null;
  fire: Uint8Array | null;
  utc: string;
  ignitions: Ignition[];
  disturbances: Disturbance[];
  showTruth: boolean;
  spread?: SpreadTimes | null;
}

/** A line draped on the ground: a wildlife track, a zone outline, a satellite footprint. Points are [row, col]. */
export interface GroundLine { points: [number, number][]; color: string; dashed?: boolean; closed?: boolean; lift?: number }
/** A text label pinned to a cell. loud: a warning, shown also when it is crowded. */
export interface GroundLabel { row: number; col: number; text: string; color: string; loud?: boolean }
/** A detected group on a map page, named after its event. loud: a possible fire, always named; minor: dismissed, gives way to the others. */
export type MapHerd = HerdView & { label?: string; color?: string; loud?: boolean; minor?: boolean };

/** What a command-centre map page shows in 3D (everything except the Live simulation). */
export interface MapViewState {
  utc: string;
  /** RGBA per cell (0..1, linear colour) for the base data layer; null = land cover only. */
  overlay: Float32Array | null;
  overlayKey: string;
  fire: Uint8Array | null;
  fireKey: string;
  spread?: SpreadTimes | null;
  weather: TickWeather | null;
  cameras: CameraView[] | null;
  units: (UnitView & { label?: string; color?: string })[];
  anomalies: WildlifeAnomaly[];
  herds: MapHerd[];
  lines: GroundLine[];
  linesKey: string;
  labels: GroundLabel[];
}

const DAY = { top: new THREE.Color('#4f86c0'), horizon: new THREE.Color('#c4d3d8'), hemiSky: new THREE.Color('#bcd4ea'), hemiGround: new THREE.Color('#4a4630') };
const NIGHT = { top: new THREE.Color('#03060d'), horizon: new THREE.Color('#121a29'), hemiSky: new THREE.Color('#25324d'), hemiGround: new THREE.Color('#0d0d0a') };

export class Scene3D implements View3D {
  private renderer: THREE.WebGLRenderer;
  private labels: CSS2DRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private hf: HeightField;
  private terrain: Terrain;
  private veg: Vegetation;
  private herds = new Herds();
  private cams: Cameras;
  private units: Units;
  private markers: Markers;
  private fire: Fire3D;
  private sun: THREE.DirectionalLight;
  private moon: THREE.DirectionalLight;
  private hemi: THREE.HemisphereLight;
  private sky: THREE.Mesh;
  private skyMat: THREE.ShaderMaterial;
  private raf = 0;
  private timer = new THREE.Timer();
  private ro: ResizeObserver;
  private offFree: () => void = () => {};
  private tween: { from: [THREE.Vector3, THREE.Vector3]; to: [THREE.Vector3, THREE.Vector3]; t: number } | null = null;
  private calm = reducedMotion();
  private herdFocus = -1;
  private fireKey = '';
  private lastTick = -1;
  onCompass: ((deg: number) => void) | null = null;
  onClock: ((label: string) => void) | null = null;
  /** Called if the browser takes the WebGL context away; the React wrapper then offers a restart. */
  onContextLost: (() => void) | null = null;
  private stopWatching: () => void;

  constructor(private host: HTMLElement, inputs: SimInputs) {
    const w = host.clientWidth || 800, h = host.clientHeight || 600;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.stopWatching = watchContextLoss(this.renderer.domElement, () => this.onContextLost?.());
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(w, h);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap; // PCFSoftShadowMap was removed in recent three.js
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.domElement.style.display = 'block';
    host.appendChild(this.renderer.domElement);
    this.labels = new CSS2DRenderer();
    this.labels.setSize(w, h);
    Object.assign(this.labels.domElement.style, { position: 'absolute', inset: '0', pointerEvents: 'none' });
    host.appendChild(this.labels.domElement);

    this.camera = new THREE.PerspectiveCamera(42, w / h, 0.3, 1500 * S);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 3;
    this.controls.maxDistance = 150 * S;
    this.controls.maxPolarAngle = 1.42;
    this.controls.screenSpacePanning = false;

    this.hf = new HeightField(inputs.terrain);
    this.terrain = new Terrain(inputs.terrain, this.hf);
    this.veg = new Vegetation(inputs.terrain, inputs.assets, this.hf);
    this.cams = new Cameras(inputs.devices, this.hf);
    this.units = new Units(this.hf);
    this.markers = new Markers(inputs.assets, this.hf);
    this.fire = new Fire3D(this.hf);

    // sky dome, fog and a dark ground beyond the model
    this.skyMat = new THREE.ShaderMaterial({
      uniforms: { top: { value: DAY.top.clone() }, horizon: { value: DAY.horizon.clone() }, sunDir: { value: new THREE.Vector3(0, 1, 0) }, sunCol: { value: new THREE.Color('#fff0d4') } },
      vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      // gradient sky with a soft glow around the sun
      fragmentShader: 'uniform vec3 top; uniform vec3 horizon; uniform vec3 sunDir; uniform vec3 sunCol; varying vec3 vP; void main(){ vec3 d = normalize(vP); float t = clamp(d.y * 1.6, 0.0, 1.0); vec3 c = mix(horizon, top, pow(t, 0.7)); float s = max(dot(d, normalize(sunDir)), 0.0); c += sunCol * (pow(s, 600.0) * 1.2 + pow(s, 12.0) * 0.25); gl_FragColor = vec4(c, 1.0); }',
      side: THREE.BackSide, depthWrite: false, fog: false,
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(700 * S, 32, 16), this.skyMat);
    this.scene.add(this.sky);
    this.scene.fog = new THREE.Fog(DAY.horizon.clone(), 90 * S, 430 * S);
    this.scene.add(buildHills());

    this.hemi = new THREE.HemisphereLight(DAY.hemiSky, DAY.hemiGround, 1.4);
    this.sun = new THREE.DirectionalLight('#fff0d4', 2.6);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera;
    const ext = Math.hypot(HALF_C, HALF_R) + 1;
    sc.left = -ext; sc.right = ext; sc.top = ext; sc.bottom = -ext; sc.near = 10; sc.far = 320 * S;
    this.sun.shadow.bias = -0.0005;
    this.sun.shadow.normalBias = 0.03;
    this.moon = new THREE.DirectionalLight('#8ea6d6', 0);
    this.moon.position.set(-60 * S, 90 * S, -40 * S);
    this.scene.add(this.hemi, this.sun, this.sun.target, this.moon);

    this.scene.add(this.terrain.group, this.veg.group, this.herds.group, this.cams.group, this.units.group, this.markers.group, this.fire.group);
    this.resetView(false);
    this.fire.setCamera(this.camera, h);
    // until a run starts, show the herds grazing at home
    this.herds.sync(HERDS.map((d): HerdView => ({ id: d.id, species: d.species, group_size: d.group_size, row: d.home[0], col: d.home[1], heading_deg: 0, speed_m_s: 0, state: 'normal' })));

    this.ro = new ResizeObserver(() => this.resize());
    this.offFree = onFreeInsets(() => this.resize());
    this.ro.observe(host);
    this.loop = this.loop.bind(this);
    this.raf = requestAnimationFrame(this.loop);
    if (import.meta.env.DEV) (window as unknown as { __pyra3d?: Scene3D }).__pyra3d = this;
  }

  update(s: ViewState) {
    const f = s.frame;
    this.labelScan = 0; // re-scan labels on the next frame
    // new run or a jump back in time: old smoke must not linger
    const tick = f?.tick ?? -1;
    if (tick < this.lastTick || !s.fire) this.fire.clearSmoke();
    this.lastTick = tick;
    // fire: only rebuild when the burning pattern changes
    const key = s.fire ? `${f?.tick}:${f?.line_cells}:${f?.burned_ha}:${f?.burning_ha}` : '';
    if (key !== this.fireKey) {
      this.fireKey = key;
      this.terrain.setFire(s.fire);
      this.veg.setFire(s.fire, key);
      this.fire.setFire(s.fire, key);
    }
    this.fire.setWeather(f?.weather ?? null);
    if (f) {
      this.herds.sync(f.herds);
      this.cams.sync(f.cameras);
      this.units.sync(f.units);
      this.markers.syncAlerts(f.alerts);
      this.markers.syncAnomalies(f.anomalies);
    } else {
      this.units.sync([]);
      this.markers.syncAlerts([]);
      this.markers.syncAnomalies([]);
    }
    this.herds.group.visible = s.showTruth;
    this.markers.syncTruth(s.ignitions, s.disturbances, f ? f.t_min : null, s.showTruth);
    this.setTime(s.utc);
  }

  // ---------- map pages (not the Live simulation) ----------
  private lineGroup = new THREE.Group();
  private linesKey = '';
  private mapLabels: { o: Label2D; el: HTMLDivElement }[] = [];
  private showLabels = true;
  /** Lowest daylight used for lighting (0 = true night). Map pages raise it so data stays readable. */
  private minLight = 0;

  /** Shows a command-centre page's own data: a data layer, cameras, units, anomalies, tracks and zones. */
  showMap(s: MapViewState) {
    this.labelScan = 0;
    this.minLight = 0.75;
    if (!this.lineGroup.parent) this.scene.add(this.lineGroup);
    this.terrain.setOverlay(s.overlay, s.overlayKey);
    const key = `${s.fireKey}|${s.overlayKey}`;
    if (key !== this.fireKey) {
      this.fireKey = key;
      if (!s.fire) this.fire.clearSmoke();
      this.terrain.setFire(s.fire);
      this.veg.setFire(s.fire, key, s.overlay);
      this.fire.setFire(s.fire, s.fireKey);
    }
    this.fire.setWeather(s.weather);
    this.cams.group.visible = !!s.cameras;
    if (s.cameras) this.cams.sync(s.cameras);
    this.units.sync(s.units);
    this.markers.syncAlerts([]);
    this.markers.syncAnomalies(s.anomalies);
    this.markers.syncTruth([], [], null, false);
    this.herds.sync(s.herds);
    this.herds.group.visible = s.herds.length > 0;
    if (s.linesKey !== this.linesKey) {
      this.linesKey = s.linesKey;
      this.buildLines(s.lines);
    }
    this.syncMapLabels(s.labels);
    this.setTime(s.utc);
  }

  private buildLines(lines: GroundLine[]) {
    for (const o of [...this.lineGroup.children]) {
      this.lineGroup.remove(o);
      const l = o as THREE.Line;
      l.geometry.dispose();
      (l.material as THREE.Material).dispose();
    }
    const drape = (ax: number, az: number, bx: number, bz: number, lift: number, out: THREE.Vector3[], first: boolean) => {
      const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) * 2)); // follow the ground every half cell
      for (let k = first ? 0 : 1; k <= n; k++) {
        const x = ax + ((bx - ax) * k) / n, z = az + ((bz - az) * k) / n;
        out.push(new THREE.Vector3(x, this.hf.atXZ(x, z) + lift, z));
      }
    };
    // Plain two-point segments (zone outlines) are batched into one LineSegments per colour.
    const batches = new Map<string, THREE.Vector3[]>();
    for (const ln of lines) {
      if (ln.points.length !== 2 || ln.dashed || ln.closed) continue;
      const key = `${ln.color}|${ln.lift ?? 0.25}`;
      const pts: THREE.Vector3[] = [];
      const [[r0, c0], [r1, c1]] = ln.points;
      drape(toX(c0), toZ(r0), toX(c1), toZ(r1), ln.lift ?? 0.25, pts, true);
      const out = batches.get(key) ?? [];
      for (let i = 0; i < pts.length - 1; i++) out.push(pts[i], pts[i + 1]);
      batches.set(key, out);
    }
    for (const [key, pts] of batches) {
      const seg = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.LineBasicMaterial({ color: key.split('|')[0], transparent: true, opacity: 0.95, depthWrite: false }));
      seg.renderOrder = 3;
      this.lineGroup.add(seg);
    }
    for (const ln of lines) {
      if (ln.points.length === 2 && !ln.dashed && !ln.closed) continue;
      const ptsRC = ln.closed && ln.points.length > 2 ? [...ln.points, ln.points[0]] : ln.points;
      if (ptsRC.length < 2) continue;
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i < ptsRC.length - 1; i++) {
        const [r0, c0] = ptsRC[i], [r1, c1] = ptsRC[i + 1];
        drape(toX(c0), toZ(r0), toX(c1), toZ(r1), ln.lift ?? 0.25, pts, i === 0);
      }
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const mat = ln.dashed
        ? new THREE.LineDashedMaterial({ color: ln.color, dashSize: 0.5, gapSize: 0.35, transparent: true, opacity: 0.95, depthWrite: false })
        : new THREE.LineBasicMaterial({ color: ln.color, transparent: true, opacity: 0.95, depthWrite: false });
      const line = new THREE.Line(geo, mat);
      if (ln.dashed) line.computeLineDistances();
      line.renderOrder = 3;
      this.lineGroup.add(line);
    }
  }

  private syncMapLabels(list: GroundLabel[]) {
    while (this.mapLabels.length > list.length) {
      const l = this.mapLabels.pop()!;
      this.scene.remove(l.o);
    }
    list.forEach((g, i) => {
      let l = this.mapLabels[i];
      if (!l) {
        const el = labelEl('', g.color);
        l = { o: new Label2D(el), el };
        l.o.center.set(0.5, 1);
        this.scene.add(l.o);
        this.mapLabels.push(l);
      }
      l.el.textContent = g.text;
      l.el.style.color = g.color;
      const x = toX(g.col), z = toZ(g.row);
      l.o.position.set(x, this.hf.atXZ(x, z) + 1.4, z);
      l.o.visible = this.showLabels;
    });
  }

  /** Sun and sky follow the simulated clock (India Standard Time). */
  private setTime(utc: string) {
    const d = new Date(Date.parse(utc) + 330 * 60_000);
    const hour = d.getUTCHours() + d.getUTCMinutes() / 60;
    const dayFrac = (hour - 6.2) / 12.4; // sunrise ~06:12, sunset ~18:36 in March
    const el = Math.sin(Math.PI * dayFrac);
    const trueDay = THREE.MathUtils.smoothstep(el, -0.12, 0.22);
    // map pages keep enough light to read the data at night; the Live simulation shows real darkness
    const day = Math.max(trueDay, this.minLight);
    const az = Math.PI * Math.min(1, Math.max(0, dayFrac));
    // when the light is floored, light from a neutral, higher sun so night is not drawn as a sunset
    const lit = trueDay < this.minLight ? Math.max(el, 0.5) : el;
    this.sun.position.set(Math.cos(az) * 120 * S, Math.max(8, lit * 130) * S, 45 * S);
    (this.skyMat.uniforms.sunDir.value as THREE.Vector3).set(Math.cos(az) * 120, el * 130, 45).normalize();
    this.sun.intensity = 2.8 * day;
    this.sun.color.set('#fff0d4').lerp(new THREE.Color('#ff9a52'), 1 - Math.min(1, Math.max(0, lit * 3)));
    (this.skyMat.uniforms.sunCol.value as THREE.Color).copy(this.sun.color).multiplyScalar(day);
    this.sun.castShadow = day > 0.05;
    this.moon.intensity = 0.55 * (1 - day);
    this.hemi.color.copy(NIGHT.hemiSky).lerp(DAY.hemiSky, day);
    this.hemi.groundColor.copy(NIGHT.hemiGround).lerp(DAY.hemiGround, day);
    this.hemi.intensity = 0.35 + 1.05 * day;
    (this.skyMat.uniforms.top.value as THREE.Color).copy(NIGHT.top).lerp(DAY.top, day);
    const hz = (this.skyMat.uniforms.horizon.value as THREE.Color).copy(NIGHT.horizon).lerp(DAY.horizon, day);
    if (el > -0.1 && el < 0.3) hz.lerp(new THREE.Color('#e0a070'), 0.35 * (1 - Math.abs(el - 0.1) / 0.2));
    (this.scene.fog as THREE.Fog).color.copy(hz);
    this.renderer.toneMappingExposure = 0.9 + 0.2 * day;
    this.fire.setNight(1 - day);
    this.onClock?.(`${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')} IST, ${trueDay > 0.5 ? 'day' : trueDay > 0.05 ? 'twilight' : 'night'}`);
  }

  setLabels(v: boolean) {
    this.showLabels = v;
    for (const l of this.mapLabels) l.o.visible = v;
    this.herds.setLabels(v);
    this.cams.setLabels(v);
    this.units.setLabels(v);
    this.markers.setLabels(v);
  }

  // ---------- camera moves ----------
  private centre() { return new THREE.Vector3(0, this.hf.maxH * 0.35, 3 * S); }
  resetView(animate = true) {
    const t = this.centre();
    this.moveTo(t, t.clone().add(new THREE.Vector3(-18, 60, 70).multiplyScalar(S)), animate);
  }
  topView() {
    const t = this.centre();
    this.moveTo(t, t.clone().add(new THREE.Vector3(0, 92 * S, 0.1)), true);
  }
  focusFire(): boolean {
    const p = this.fire.focus() ?? this.units.centroid();
    if (!p) return false;
    p.y = this.hf.atXZ(p.x, p.z);
    this.moveTo(p, p.clone().add(new THREE.Vector3(-7, 11, 14)), true);
    return true;
  }
  /** Fly to the next herd and frame it close up. Returns the herd's name. */
  nextHerd(): string | null {
    const list = this.herds.list();
    if (!list.length || !this.herds.group.visible) return null;
    this.herdFocus = (this.herdFocus + 1) % list.length;
    const h = list[this.herdFocus];
    const p = h.position;
    p.y = this.hf.atXZ(p.x, p.z) + 0.3;
    // stand off to the herd's front quarter so the animals are seen side-on, not from behind
    const dist = h.kind === 'elephant' ? 1.35 : 1;
    const a = h.facing + 1.05;
    const off = new THREE.Vector3(Math.sin(a) * 4.4, 1.9, -Math.cos(a) * 4.4).multiplyScalar(dist);
    this.moveTo(p, p.clone().add(off), true);
    return `${h.id}, ${h.view?.species ?? ''}`;
  }
  private moveTo(target: THREE.Vector3, pos: THREE.Vector3, animate: boolean) {
    if (!animate || this.calm) {
      this.controls.target.copy(target);
      this.camera.position.copy(pos);
      this.controls.update();
      this.tween = null;
      return;
    }
    this.tween = { from: [this.controls.target.clone(), this.camera.position.clone()], to: [target, pos], t: 0 };
  }

  private resize() {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.labels.setSize(w, h);
    this.camera.aspect = w / h;
    // Centre the view on the part of the screen no panel covers.
    const f = freeInsets();
    const dx = (f.left - f.right) / 2, dy = (f.top - f.bottom) / 2;
    if (dx || dy) this.camera.setViewOffset(w, h, -dx, -dy, w, h);
    else this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
    this.fire.setCamera(this.camera, h);
  }

  private loop() {
    this.raf = requestAnimationFrame(this.loop);
    this.timer.update();
    const dt = Math.min(0.05, this.timer.getDelta());
    const time = this.timer.getElapsed();
    if (this.tween) {
      this.tween.t = Math.min(1, this.tween.t + dt / 1.1);
      const e = this.tween.t < 0.5 ? 4 * this.tween.t ** 3 : 1 - (-2 * this.tween.t + 2) ** 3 / 2;
      this.controls.target.lerpVectors(this.tween.from[0], this.tween.to[0], e);
      this.camera.position.lerpVectors(this.tween.from[1], this.tween.to[1], e);
      if (this.tween.t >= 1) this.tween = null;
    }
    // keep the orbit centre on the model
    const t = this.controls.target;
    t.x = THREE.MathUtils.clamp(t.x, -HALF_C, HALF_C);
    t.z = THREE.MathUtils.clamp(t.z, -HALF_R, HALF_R);
    this.controls.update();
    // cut away foliage in front of the camera when close to the ground
    const camDist = this.camera.position.distanceTo(this.controls.target);
    seeThrough.uTarget.value.copy(this.controls.target);
    seeThrough.uFadeR.value = camDist < 22 ? 1.4 : 0;
    // never let the camera dip under the ground
    const ground = this.hf.atXZ(THREE.MathUtils.clamp(this.camera.position.x, -HALF_C, HALF_C), THREE.MathUtils.clamp(this.camera.position.z, -HALF_R, HALF_R));
    if (this.camera.position.y < ground + 0.6) this.camera.position.y = ground + 0.6;
    if (!this.calm) waterTime.value = time;
    this.herds.update(dt, time, this.hf, this.calm);
    this.cams.update(dt, time);
    this.units.update(dt, time);
    this.markers.update(time);
    this.fire.update(dt, time, this.calm);
    if (this.onCompass) {
      const d = new THREE.Vector3();
      this.camera.getWorldDirection(d);
      this.onCompass((Math.atan2(d.x, -d.z) * 180) / Math.PI);
    }
    this.renderer.render(this.scene, this.camera);
    this.labels.render(this.scene, this.camera);
    this.fadeLabels(camDist);
  }

  private labelObjs: CSS2DObject[] = [];
  private labelScan = 0;
  private tmpV = new THREE.Vector3();
  private labelSize = new Map<HTMLElement, [number, number]>();
  private placed: number[] = [];
  /**
   * Keep labels readable: fade labels of far-away things in close-ups, and where two labels would
   * overlap on screen, show only the one nearer the camera.
   */
  private fadeLabels(camDist: number) {
    if (--this.labelScan <= 0) {
      this.labelScan = 30;
      this.labelObjs = [];
      this.scene.traverse((o) => { if (o instanceof CSS2DObject) this.labelObjs.push(o); });
      // three.js only drops a label's HTML when the label itself is removed, not its parent
      // group, so clear out labels whose units, alerts or markers have gone
      const live = new Set(this.labelObjs.map((o) => o.element));
      for (const el of [...this.labels.domElement.children]) if (!live.has(el as HTMLElement)) el.remove();
      // measure every label once per scan, in one pass (reading sizes every frame would force layout)
      this.labelSize.clear();
      for (const o of this.labelObjs) {
        const el = o.element;
        if (el.style.display !== 'none') this.labelSize.set(el, [el.offsetWidth, el.offsetHeight]);
      }
    }
    const far = Math.max(26, camDist * 2.6);
    const W = this.renderer.domElement.clientWidth, H = this.renderer.domElement.clientHeight;
    const items: { el: HTMLElement; d: number; a: number; x: number; y: number; cx: number; cy: number }[] = [];
    for (const o of this.labelObjs) {
      const el = o.element;
      if (el.style.display === 'none') continue;
      const p = o.getWorldPosition(this.tmpV);
      const d = this.camera.position.distanceTo(p);
      const a = THREE.MathUtils.clamp((far - d) / (far * 0.25), 0, 1);
      p.project(this.camera);
      items.push({ el, d, a, x: (p.x * 0.5 + 0.5) * W, y: (-p.y * 0.5 + 0.5) * H, cx: o.center.x, cy: o.center.y });
    }
    items.sort((m, n) => m.d - n.d);
    const placed = this.placed;
    placed.length = 0;
    for (const it of items) {
      let a = it.a;
      if (a > 0.02) {
        const sz = this.labelSize.get(it.el);
        if (sz) {
          const x0 = it.x - sz[0] * it.cx - 3, y0 = it.y - sz[1] * it.cy - 2;
          const x1 = x0 + sz[0] + 6, y1 = y0 + sz[1] + 4;
          let hit = false;
          for (let k = 0; k < placed.length; k += 4) {
            if (x0 < placed[k + 2] && x1 > placed[k] && y0 < placed[k + 3] && y1 > placed[k + 1]) { hit = true; break; }
          }
          if (hit) a = 0; else placed.push(x0, y0, x1, y1);
        }
      }
      const v = a.toFixed(2);
      if (it.el.style.opacity !== v) it.el.style.opacity = v;
    }
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.offFree();
    this.controls.dispose();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      const mat = m.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose()); else mat?.dispose();
    });
    clearMaterialCache();
    disposeAnimalGeometry();
    this.stopWatching();
    releaseRenderer(this.renderer);
    this.labels.domElement.remove();
  }
}

/** Rolling Nilgiri hills around the study area, fading into haze. */
function buildHills() {
  const h21 = (x: number, y: number) => { const v = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return v - Math.floor(v); };
  const vn = (x: number, y: number) => {
    const ix = Math.floor(x), iy = Math.floor(y); let fx = x - ix, fy = y - iy;
    fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
    const a = h21(ix, iy), b = h21(ix + 1, iy), c = h21(ix, iy + 1), d = h21(ix + 1, iy + 1);
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  };
  const geo = new THREE.PlaneGeometry(1100 * S, 1100 * S, 110, 110).rotateX(-Math.PI / 2);
  const pos = geo.getAttribute('position');
  const cols = new Float32Array(pos.count * 3);
  const low = new THREE.Color('#4d5f35'), mid = new THREE.Color('#3d5434'), high = new THREE.Color('#6f7a62'), c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const r = Math.hypot(x, z);
    const n = vn(x * 0.012, z * 0.012) * 0.6 + vn(x * 0.03, z * 0.03) * 0.3 + vn(x * 0.09, z * 0.09) * 0.1;
    // flat valley floor around the model, hills rising with distance
    const rise = THREE.MathUtils.smoothstep(r, 60 * S, 300 * S);
    const y = -3.3 + rise * (3 + n * 40) + n * 1.2;
    pos.setY(i, y);
    const t = THREE.MathUtils.clamp((y + 3) / 35, 0, 1);
    c.copy(low).lerp(mid, Math.min(1, t * 2)).lerp(high, Math.max(0, t - 0.55) * 1.6);
    c.offsetHSL(0, 0, (vn(x * 0.2, z * 0.2) - 0.5) * 0.05);
    cols.set([c.r, c.g, c.b], i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, flatShading: true }));
  mesh.receiveShadow = true;
  mesh.name = 'hills';
  return mesh;
}
