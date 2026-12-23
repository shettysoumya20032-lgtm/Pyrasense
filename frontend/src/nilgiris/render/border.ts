// Lines laid over the land, such as the border of the district: always a few pixels wide, hidden behind mountains.
import * as THREE from 'three';
import type { Region } from '../region';
import { shader, type Frame } from './frame';

const VERT = /* glsl */ `
in vec3 position;   // place in the region, metres
in vec3 aNext;
in vec2 aSide;      // side of the line, metres along it
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform vec3 uEye;
uniform vec2 uView; // width of the picture in line widths, height in line widths
out vec2 vS;
out float vD;
void main() {
  // drawn a little closer than it is, so that small bumps of the ground do not cut it
  vec3 a = (position - uEye) * 0.985, b = (aNext - uEye) * 0.985;
  vec4 p = projectionMatrix * viewMatrix * vec4(a, 1.0), q = projectionMatrix * viewMatrix * vec4(b, 1.0);
  if (p.w < 0.5) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vec2 d = (q.xy / max(q.w, 0.5) - p.xy / p.w) * uView;
  d = length(d) > 1e-5 ? normalize(d) : vec2(1.0, 0.0);
  p.xy += vec2(-d.y, d.x) * aSide.x / uView * p.w * 2.0;
  vS = aSide; vD = length(a);
  gl_Position = p;
}`;

const FRAG = /* glsl */ `
in vec2 vS;
in float vD;
out vec4 o;
uniform vec4 uColour;
uniform vec4 uHaze;
void main() {
  // soft edges; the line fades away close to the eye, where it would only disturb
  float e = 1.0 - smoothstep(0.35, 1.0, abs(vS.x)), a = uColour.a * e * smoothstep(1500.0, 7000.0, vD);
  if (a < 0.004) discard;
  o = vec4(uColour.rgb, a);
}`;

export class Border {
  readonly mesh: THREE.Mesh;
  private view = { value: new THREE.Vector2(1, 1) };
  /** rings: [x, z, x, z, ...]; width in pixels; colour as light values with opacity */
  constructor(frame: Frame, region: Region, rings: number[][], private width: number, colour: [number, number, number, number]) {
    const p: number[] = [], n: number[] = [], s: number[] = [], ix: number[] = [];
    for (const r of rings) {
      // a point every 90 m, so that the line follows the ground
      const pts: [number, number, number][] = [];
      for (let i = 0; i + 3 < r.length; i += 2) {
        const len = Math.hypot(r[i + 2] - r[i], r[i + 3] - r[i + 1]), k = Math.max(1, Math.ceil(len / 90));
        for (let q = 0; q < k; q++) { const x = r[i] + ((r[i + 2] - r[i]) * q) / k, z = r[i + 1] + ((r[i + 3] - r[i + 1]) * q) / k; pts.push([x, region.base(x, z).y + 7, z]); }
      }
      const e = r.length - 2;
      pts.push([r[e], region.base(r[e], r[e + 1]).y + 7, r[e + 1]]);
      const base = p.length / 3;
      pts.forEach((a, i) => {
        const last = i === pts.length - 1, b = last ? a.map((v, c) => v * 2 - pts[Math.max(0, i - 1)][c]) : pts[i + 1];
        for (const side of [-1, 1]) { p.push(...a); n.push(...b); s.push(side, i * 90); }
        if (!last) { const o = base + i * 2; ix.push(o, o + 1, o + 2, o + 1, o + 3, o + 2); }
      });
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('aNext', new THREE.Float32BufferAttribute(n, 3)); g.setAttribute('aSide', new THREE.Float32BufferAttribute(s, 2)); g.setIndex(ix);
    this.mesh = new THREE.Mesh(g, shader(frame, VERT, FRAG, { uView: this.view, uColour: { value: new THREE.Vector4(...colour) } }, { transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 60; this.mesh.matrixAutoUpdate = false;
  }
  /** w, h: size of the picture in pixels; dpr: picture pixels per CSS pixel. The line disappears once the eye is close to the ground. */
  update(w: number, h: number, dpr: number, above: number) { this.view.value.set(w / (this.width * dpr), h / (this.width * dpr)); this.mesh.visible = above > 500; }
  dispose() { this.mesh.geometry.dispose(); (this.mesh.material as THREE.Material).dispose(); }
}
