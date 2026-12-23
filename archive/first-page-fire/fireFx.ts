// Fire effects for the hero relief: glowing hotspots on the simulated fire front, embers that rise and
// drift downwind, and wind arrows that follow the ground. Everything is placed from the same spread run
// and the same weather hour the rest of the story uses, so the picture matches the simulation: the
// hotspots are where the free-burn run has its front at minute `t`, and the embers and arrows travel
// with the data's wind direction. It is an illustration of a simulated fire, and the hero says so.
import * as THREE from 'three';
import { GRID } from '../config';

export interface FxContext {
  /** World height (scene units, 1 = one cell) at a fractional cell position. */
  heightAt: (row: number, col: number) => number;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  reduced: boolean;
}

export interface StageFx {
  object: THREE.Object3D;
  update(time: number, dt: number): void;
  dispose(): void;
}

export interface FireFxInput {
  /** Minutes until each cell burns (Infinity = never), from the free-burn run. */
  arrival: Float64Array;
  /** The moment shown, in minutes after ignition. */
  t: number;
  windFromDeg: number;
  windSpeed: number;
}

const NR = () => GRID.rows, NC = () => GRID.cols;

/** A soft round glow, white at the centre: tinted by the material colour. */
function glowTexture() {
  const s = 128;
  const cv = document.createElement('canvas');
  cv.width = cv.height = s;
  const g = cv.getContext('2d')!;
  const r = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  r.addColorStop(0, 'rgba(255,255,255,1)');
  r.addColorStop(0.18, 'rgba(255,255,255,.75)');
  r.addColorStop(0.45, 'rgba(255,255,255,.22)');
  r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r;
  g.fillRect(0, 0, s, s);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

// Points sized in world units, so they shrink with distance like the relief does.
const POINT_VERT = /* glsl */ `
attribute float aSize;
attribute float aSeed;
attribute float aHeat;
uniform float uTime;
uniform float uScale;
uniform float uFlicker;
varying float vHeat;
varying float vSeed;
void main() {
  vHeat = aHeat;
  vSeed = aSeed;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float f = 1.0 + uFlicker * (0.22 * sin(uTime * 7.3 + aSeed * 17.0) + 0.14 * sin(uTime * 2.9 + aSeed * 5.0));
  gl_PointSize = aSize * f * uScale / max(0.001, -mv.z);
  gl_Position = projectionMatrix * mv;
}`;

const POINT_FRAG = /* glsl */ `
uniform sampler2D uMap;
uniform float uAlpha;
varying float vHeat;
varying float vSeed;
void main() {
  vec4 g = texture2D(uMap, gl_PointCoord);
  // heat 1: white-yellow core; 0: deep flame red
  vec3 hot = vec3(1.0, 0.86, 0.55);
  vec3 mid = vec3(1.0, 0.42, 0.1);
  vec3 cool = vec3(1.0, 0.22, 0.16);
  vec3 c = vHeat > 0.5 ? mix(mid, hot, (vHeat - 0.5) * 2.0) : mix(cool, mid, vHeat * 2.0);
  gl_FragColor = vec4(c * g.rgb, g.a * uAlpha);
}`;

const EMBER_VERT = /* glsl */ `
attribute float aLife;
attribute float aSize;
uniform float uScale;
varying float vLife;
void main() {
  vLife = aLife;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float shrink = 1.0 - aLife * aLife;
  gl_PointSize = aSize * shrink * uScale / max(0.001, -mv.z);
  gl_Position = projectionMatrix * mv;
}`;

const EMBER_FRAG = /* glsl */ `
uniform sampler2D uMap;
varying float vLife;
void main() {
  vec4 g = texture2D(uMap, gl_PointCoord);
  vec3 c = vLife < 0.25 ? mix(vec3(1.0, 0.93, 0.7), vec3(1.0, 0.62, 0.22), vLife * 4.0)
         : mix(vec3(1.0, 0.62, 0.22), vec3(0.95, 0.2, 0.12), (vLife - 0.25) / 0.75);
  float a = smoothstep(0.0, 0.08, vLife) * (1.0 - smoothstep(0.7, 1.0, vLife));
  gl_FragColor = vec4(c * g.rgb, g.a * a);
}`;

const ARROW_VERT = /* glsl */ `
attribute float aAlpha;
varying float vAlpha;
varying float vX;
void main() {
  vAlpha = aAlpha;
  vX = position.x;
  gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
}`;

const ARROW_FRAG = /* glsl */ `
uniform vec3 uColor;
varying float vAlpha;
varying float vX;
void main() {
  // the tail fades out behind the head
  float tail = smoothstep(-1.2, 0.6, vX);
  gl_FragColor = vec4(uColor, vAlpha * tail);
}`;

/** Unit-length arrow in the XZ plane pointing +X: a thin shaft and a chevron head. */
function arrowGeometry() {
  const s = new THREE.Shape();
  const w = 0.07, hw = 0.34, L0 = -1.2, H0 = 0.45, L1 = 1.0;
  s.moveTo(L0, -w); s.lineTo(H0, -w); s.lineTo(H0 - 0.1, -hw); s.lineTo(L1, 0); s.lineTo(H0 - 0.1, hw); s.lineTo(H0, w); s.lineTo(L0, w); s.closePath();
  const g = new THREE.ShapeGeometry(s);
  g.rotateX(-Math.PI / 2);
  return g;
}

export class FireFx implements StageFx {
  object = new THREE.Group();
  private tex = glowTexture();
  private hot: THREE.Points | null = null;
  private hotMat: THREE.ShaderMaterial | null = null;
  private glows: THREE.Sprite[] = [];
  private embers: THREE.Points | null = null;
  private emberMat: THREE.ShaderMaterial | null = null;
  private emberState: { x: Float32Array; y: Float32Array; z: Float32Array; vy: Float32Array; life: Float32Array; span: Float32Array; seed: Float32Array } | null = null;
  private arrows: THREE.InstancedMesh | null = null;
  private arrowMat: THREE.ShaderMaterial | null = null;
  private arrowState: { r: Float32Array; c: Float32Array; life: Float32Array } | null = null;
  private sources: [number, number][] = [];
  private wind: { dx: number; dz: number; speed: number };
  private scaleVec = new THREE.Vector2();

  constructor(private ctx: FxContext, input: FireFxInput) {
    const { arrival, t } = input;
    // Wind towards: meteorological "from" + 180°. World +x is east, +z is south.
    const th = (input.windFromDeg * Math.PI) / 180;
    this.wind = { dx: -Math.sin(th), dz: Math.cos(th), speed: input.windSpeed };
    const mobile = window.matchMedia('(max-width: 767px), (pointer: coarse)').matches;

    // Hotspots: the front (burning in the last 40 min) glows; the cells behind it smoulder.
    const pos: number[] = [], size: number[] = [], seed: number[] = [], heat: number[] = [];
    const front: [number, number][] = [];
    let cr = 0, cc = 0, n = 0;
    for (let i = 0; i < arrival.length; i++) {
      const a = arrival[i];
      if (!(a <= t)) continue;
      const age = t - a;
      const r = Math.floor(i / NC()), c = i % NC();
      // front (last 40 min) burns bright; behind it the burnt ground smoulders, dimmer with age
      const k = age < 40 ? 1 - age / 40 : 0;
      const y = ctx.heightAt(r, c) + 0.18;
      pos.push(c + 0.5 - NC() / 2, y, r + 0.5 - NR() / 2);
      size.push(age < 40 ? 1.3 + k * 1.1 : Math.max(0.45, 0.9 - age / 300));
      seed.push(Math.random());
      heat.push(age < 40 ? 0.45 + k * 0.55 : Math.max(0.04, 0.22 - age / 1500));
      cr += r; cc += c; n++;
      if (age < 40) front.push([r, c]);
      if (age < 75) this.sources.push([r, c]);
    }
    if (pos.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('aSize', new THREE.Float32BufferAttribute(size, 1));
      g.setAttribute('aSeed', new THREE.Float32BufferAttribute(seed, 1));
      g.setAttribute('aHeat', new THREE.Float32BufferAttribute(heat, 1));
      this.hotMat = new THREE.ShaderMaterial({
        vertexShader: POINT_VERT, fragmentShader: POINT_FRAG, transparent: true, depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: { uMap: { value: this.tex }, uTime: { value: 0 }, uScale: { value: 800 }, uFlicker: { value: ctx.reduced ? 0 : 1 }, uAlpha: { value: 0.95 } },
      });
      this.hot = new THREE.Points(g, this.hotMat);
      this.hot.renderOrder = 3;
      this.object.add(this.hot);
    }

    // A few large, soft glows along the front light the smoke and the slopes around it.
    const step = Math.max(1, Math.floor(front.length / (mobile ? 6 : 12)));
    const addGlow = (r: number, c: number, size: number, opacity: number, color: string, lift: number) => {
      const m = new THREE.SpriteMaterial({ map: this.tex, color: new THREE.Color(color), transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending });
      const sp = new THREE.Sprite(m);
      sp.position.set(c + 0.5 - NC() / 2, ctx.heightAt(r, c) + lift, r + 0.5 - NR() / 2);
      sp.scale.setScalar(size);
      sp.userData = { seed: Math.random() * 10, base: opacity };
      sp.renderOrder = 2;
      this.glows.push(sp);
      this.object.add(sp);
    };
    // firelight: one wide, faint pool over the whole burn lights the slopes around it
    if (n) addGlow(cr / n, cc / n, 30, 0.2, '#ff4a14', 2.5);
    for (let i = 0; i < front.length; i += step) addGlow(front[i][0], front[i][1], 8 + Math.random() * 5, 0.42, '#ff6a24', 1);

    // Embers rise from the burning cells and drift downwind. None with reduced motion.
    if (!ctx.reduced && this.sources.length) {
      const ne = mobile ? 160 : 420;
      const st = { x: new Float32Array(ne), y: new Float32Array(ne), z: new Float32Array(ne), vy: new Float32Array(ne), life: new Float32Array(ne), span: new Float32Array(ne), seed: new Float32Array(ne) };
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(ne * 3), 3));
      g.setAttribute('aLife', new THREE.BufferAttribute(new Float32Array(ne), 1));
      const sz = new Float32Array(ne);
      for (let i = 0; i < ne; i++) { sz[i] = 0.2 + Math.random() * 0.28; this.respawn(st, i, Math.random()); }
      g.setAttribute('aSize', new THREE.BufferAttribute(sz, 1));
      this.emberState = st;
      this.emberMat = new THREE.ShaderMaterial({
        vertexShader: EMBER_VERT, fragmentShader: EMBER_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        uniforms: { uMap: { value: this.tex }, uScale: { value: 800 } },
      });
      this.embers = new THREE.Points(g, this.emberMat);
      this.embers.frustumCulled = false;
      this.embers.renderOrder = 4;
      this.object.add(this.embers);
    }

    // Wind arrows: drift across the whole area along the wind, a little above the ground.
    const na = mobile ? 18 : 34;
    this.arrowMat = new THREE.ShaderMaterial({
      vertexShader: ARROW_VERT, fragmentShader: ARROW_FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      uniforms: { uColor: { value: new THREE.Color('#ffe2c2') } },
    });
    const ag = arrowGeometry();
    ag.setAttribute('aAlpha', new THREE.InstancedBufferAttribute(new Float32Array(na), 1));
    this.arrows = new THREE.InstancedMesh(ag, this.arrowMat, na);
    this.arrows.frustumCulled = false;
    this.arrows.renderOrder = 1;
    this.arrowState = { r: new Float32Array(na), c: new Float32Array(na), life: new Float32Array(na) };
    for (let i = 0; i < na; i++) {
      this.arrowState.r[i] = Math.random() * NR();
      this.arrowState.c[i] = Math.random() * NC();
      this.arrowState.life[i] = ctx.reduced ? 0.5 : Math.random();
    }
    this.object.add(this.arrows);
    this.update(0, 0);
  }

  private respawn(st: NonNullable<FireFx['emberState']>, i: number, lifeStart = 0) {
    const [r, c] = this.sources[(Math.random() * this.sources.length) | 0];
    const jr = r + Math.random(), jc = c + Math.random();
    st.x[i] = jc - NC() / 2;
    st.z[i] = jr - NR() / 2;
    st.y[i] = this.ctx.heightAt(jr - 0.5, jc - 0.5) + 0.2;
    st.vy[i] = 0.7 + Math.random() * 1.1;
    st.span[i] = 2.6 + Math.random() * 3.2;
    st.seed[i] = Math.random() * 100;
    st.life[i] = lifeStart;
    if (lifeStart > 0) {
      // start part-way through its life, already up in the air
      const s = lifeStart * st.span[i];
      st.y[i] += st.vy[i] * s * 0.8;
      st.x[i] += this.wind.dx * s * (0.35 + this.wind.speed * 0.12);
      st.z[i] += this.wind.dz * s * (0.35 + this.wind.speed * 0.12);
    }
  }

  update(time: number, dt: number) {
    const { renderer, camera } = this.ctx;
    renderer.getDrawingBufferSize(this.scaleVec);
    const scale = this.scaleVec.y / (2 * Math.tan((camera.fov * Math.PI) / 360));
    const step = Math.min(dt, 0.05);

    if (this.hotMat) {
      this.hotMat.uniforms.uTime.value = time;
      this.hotMat.uniforms.uScale.value = scale;
    }
    for (const sp of this.glows) {
      const k = this.ctx.reduced ? 0 : Math.sin(time * 1.3 + sp.userData.seed) * 0.5 + Math.sin(time * 3.7 + sp.userData.seed * 2) * 0.2;
      (sp.material as THREE.SpriteMaterial).opacity = sp.userData.base * (1 + k * 0.28);
    }

    const st = this.emberState;
    if (st && this.embers && this.emberMat) {
      this.emberMat.uniforms.uScale.value = scale;
      const pos = this.embers.geometry.getAttribute('position') as THREE.BufferAttribute;
      const life = this.embers.geometry.getAttribute('aLife') as THREE.BufferAttribute;
      const drift = 0.35 + this.wind.speed * 0.12;
      for (let i = 0; i < st.x.length; i++) {
        st.life[i] += step / st.span[i];
        if (st.life[i] >= 1) this.respawn(st, i);
        const wob = Math.sin(time * 2.1 + st.seed[i]) * 0.35;
        st.x[i] += (this.wind.dx * drift + -this.wind.dz * wob * 0.4) * step;
        st.z[i] += (this.wind.dz * drift + this.wind.dx * wob * 0.4) * step;
        st.y[i] += st.vy[i] * step * (1 - st.life[i] * 0.5);
        pos.setXYZ(i, st.x[i], st.y[i], st.z[i]);
        life.setX(i, st.life[i]);
      }
      pos.needsUpdate = true;
      life.needsUpdate = true;
    }

    const as = this.arrowState;
    if (as && this.arrows) {
      const alpha = this.arrows.geometry.getAttribute('aAlpha') as THREE.InstancedBufferAttribute;
      const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -Math.atan2(this.wind.dz, this.wind.dx));
      const m = new THREE.Matrix4(), p = new THREE.Vector3(), sc = new THREE.Vector3(1.6, 1, 1.6);
      const speed = this.ctx.reduced ? 0 : 0.9 + this.wind.speed * 0.35; // cells a second
      for (let i = 0; i < as.r.length; i++) {
        as.life[i] += this.ctx.reduced ? 0 : step / 4.2;
        as.c[i] += this.wind.dx * speed * step;
        as.r[i] += this.wind.dz * speed * step;
        if (as.life[i] > 1 || as.r[i] < 1 || as.c[i] < 1 || as.r[i] > NR() - 1 || as.c[i] > NC() - 1) {
          as.r[i] = 1 + Math.random() * (NR() - 2); as.c[i] = 1 + Math.random() * (NC() - 2); as.life[i] = 0;
        }
        p.set(as.c[i] - NC() / 2, this.ctx.heightAt(as.r[i] - 0.5, as.c[i] - 0.5) + 1.1, as.r[i] - NR() / 2);
        m.compose(p, q, sc);
        this.arrows.setMatrixAt(i, m);
        alpha.setX(i, Math.sin(Math.max(0, Math.min(1, as.life[i])) * Math.PI) * 0.75);
      }
      this.arrows.instanceMatrix.needsUpdate = true;
      alpha.needsUpdate = true;
    }
  }

  dispose() {
    this.object.traverse((o) => {
      const any = o as THREE.Mesh;
      any.geometry?.dispose?.();
      const mat = any.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose()); else mat?.dispose?.();
    });
    this.tex.dispose();
    this.object.removeFromParent();
  }
}
