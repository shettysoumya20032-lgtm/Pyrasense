// Lines of the map laid over the land: routes, zones, tracks and borders. They keep their width on the screen, run above
// the trees where there is forest, and show faintly through hills and leaves so that they never disappear altogether.
import * as THREE from 'three';
import { Kind, type Region } from '../region';
import { shader, type Frame } from './frame';

export interface Line {
  /** places in the region, metres */
  points: [x: number, z: number][];
  /** light values and opacity */
  colour: [number, number, number, number];
  /** width in CSS pixels */
  width?: number;
  dashed?: boolean;
  closed?: boolean;
}

const VERT = /* glsl */ `
in vec3 position;   // place in the region, metres
in vec3 aNext;
in vec3 aSide;      // side of the line, metres along it, width in CSS pixels (below 0: dashed)
in vec4 aCol;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform vec3 uEye;
uniform vec3 uView; // size of the picture in CSS pixels
out vec4 vCol;
out vec3 vS;
out float vD;
void main() {
  // drawn a little closer than it is, so that small bumps of the ground do not cut it
  vec3 a = (position - uEye) * 0.99, b = (aNext - uEye) * 0.99;
  vec4 p = projectionMatrix * viewMatrix * vec4(a, 1.0), q = projectionMatrix * viewMatrix * vec4(b, 1.0);
  if (p.w < 0.5) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vec2 d = (q.xy / max(q.w, 0.5) - p.xy / p.w) * uView.xy;
  d = length(d) > 1e-5 ? normalize(d) : vec2(1.0, 0.0);
  float w = abs(aSide.z) * 0.5 + 1.6; // dark edge on both sides
  p.xy += vec2(-d.y, d.x) * aSide.x * w * 2.0 / uView.xy * p.w;
  vCol = aCol; vS = vec3(aSide.x * w, aSide.y, aSide.z); vD = length(a);
  gl_Position = p;
}`;

const FRAG = /* glsl */ `
in vec4 vCol;
in vec3 vS;
in float vD;
out vec4 o;
uniform float uDash;    // metres of a dash and its gap
uniform float uFaint;
uniform float uShine;   // lower at night, when the picture is brightened
uniform float uFade;    // 0 when the camera is close to the ground: there the lines would only float in the way
void main() {
  float half0 = abs(vS.z) * 0.5, x = abs(vS.x), core = 1.0 - smoothstep(half0 - 0.5, half0 + 0.5, x), edge = 1.0 - smoothstep(half0 + 0.3, half0 + 1.6, x), on = 1.0;
  if (vS.z < 0.0) { float t = fract(vS.y / uDash), s = fwidth(vS.y) / uDash; on = smoothstep(0.0, s, t) * (1.0 - smoothstep(0.58, 0.58 + s, t)); }
  float a = vCol.a * on * uFaint * uFade * smoothstep(40.0, 220.0, vD);
  o = vec4(vCol.rgb * uShine * core * a, a * max(core, edge * 0.45)); // light first, then what it covers
  if (o.a < 0.004) discard;
}`;

const WOODS = new Set<number>([Kind.Evergreen, Kind.MoistForest, Kind.DryForest, Kind.River, Kind.Shola, Kind.Pine, Kind.Gum]);

export class Lines {
  readonly scene = new THREE.Group();
  private geo = new THREE.BufferGeometry();
  private view = { value: new THREE.Vector3(1, 1, 1) };
  private dash = { value: 60 };
  private fade = { value: 1 };
  private shine = { value: 1 };
  private mats: THREE.Material[];
  private key = '';

  constructor(frame: Frame, private region: Region) {
    const o: THREE.ShaderMaterialParameters = { transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor };
    this.mats = [shader(frame, VERT, FRAG, { uView: this.view, uDash: this.dash, uFaint: { value: 0.3 }, uFade: this.fade, uShine: this.shine }, { ...o, depthTest: false }), shader(frame, VERT, FRAG, { uView: this.view, uDash: this.dash, uFaint: { value: 1 }, uFade: this.fade, uShine: this.shine }, o)];
    this.mats.forEach((m, i) => { const q = new THREE.Mesh(this.geo, m); q.frustumCulled = false; q.matrixAutoUpdate = false; q.renderOrder = 30 + i; q.visible = false; this.scene.add(q); });
  }

  /** key: says whether anything has changed since the last call. */
  set(lines: Line[], key: string) {
    if (key === this.key) return;
    this.key = key;
    const p: number[] = [], n: number[] = [], s: number[] = [], c: number[] = [], ix: number[] = [], R = this.region;
    for (const l of lines) {
      const [p0, p1] = l.points, src: [number, number][] = l.closed && l.points.length > 2 ? [...l.points, p0, [p0[0] + (p1[0] - p0[0]) * 0.02, p0[1] + (p1[1] - p0[1]) * 0.02]] : l.points, pts: number[][] = [];
      if (src.length < 2) continue;
      // a point every 40 m, so that the line follows the ground
      let way = 0;
      for (let i = 0; i + 1 < src.length; i++) {
        const [ax, az] = src[i], [bx, bz] = src[i + 1], len = Math.hypot(bx - ax, bz - az), k = Math.max(1, Math.ceil(len / 40)), end = i + 2 === src.length;
        for (let q = 0; q < k + (end ? 1 : 0); q++) { const x = ax + ((bx - ax) * q) / k, z = az + ((bz - az) * q) / k; pts.push([x, R.base(x, z).y, z, way + (len * q) / k, WOODS.has(R.kind(x, z)) ? 1 : 0]); }
        way += len;
      }
      // over the crowns in the woods, rising and sinking gently at their edges
      const lift = pts.map((_, i) => { let v = 0, w = 0; for (let k = -3; k <= 3; k++) { const q = pts[i + k]; if (q) { v += q[4]; w++; } } return 6 + (15 * v) / w; });
      const base = p.length / 3, w = (l.width ?? 2) * (l.dashed ? -1 : 1);
      pts.forEach((a, i) => {
        const A = [a[0], a[1] + lift[i], a[2]], b = pts[i + 1], q = pts[Math.max(0, i - 1)], B = b ? [b[0], b[1] + lift[i + 1], b[2]] : A.map((v, k) => v * 2 - [q[0], q[1] + lift[Math.max(0, i - 1)], q[2]][k]);
        for (const side of [-1, 1]) { p.push(...A); n.push(...B); s.push(side, a[3], w); c.push(...l.colour); }
        if (b) { const o = base + i * 2; ix.push(o, o + 1, o + 2, o + 1, o + 3, o + 2); }
      });
    }
    this.geo.dispose();
    this.geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); this.geo.setAttribute('aNext', new THREE.Float32BufferAttribute(n, 3)); this.geo.setAttribute('aSide', new THREE.Float32BufferAttribute(s, 3)); this.geo.setAttribute('aCol', new THREE.Float32BufferAttribute(c, 4));
    this.geo.setIndex(ix); this.geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    for (const m of this.scene.children) m.visible = ix.length > 0;
  }
  /** w, h: size of the picture in CSS pixels; dist: metres to what the camera looks at; fov in degrees; night: 0 to 1. */
  update(w: number, h: number, dist: number, fov: number, night = 0) {
    this.shine.value = 1 - 0.78 * night;
    this.view.value.set(w, h, 1);
    const f = Math.min(1, Math.max(0, (dist - 110) / 260));
    this.fade.value = f * f * (3 - 2 * f);
    this.scene.visible = f > 0;
    // dashes of about 14 pixels, in steps so that they do not crawl while zooming
    this.dash.value = 2 ** Math.round(Math.log2(Math.max(4, ((2 * Math.tan((fov * Math.PI) / 360)) / h) * dist * 14)));
  }
  dispose() { this.geo.dispose(); for (const m of this.mats) m.dispose(); }
}
