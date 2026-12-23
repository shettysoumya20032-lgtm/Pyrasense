// Shadows of plants, animals and rocks: a sharp map for the first tens of metres and a wide one for the surroundings.
// Shadows of the mountains themselves are worked out separately (terrain.ts).
import * as THREE from 'three';
import type { Frame } from './frame';

const BIAS = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);

class Cascade {
  readonly rt: THREE.WebGLRenderTarget;
  private cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  constructor(readonly px: number) {
    const depth = new THREE.DepthTexture(px, px, THREE.UnsignedIntType);
    depth.compareFunction = THREE.LessEqualCompare;
    depth.minFilter = depth.magFilter = THREE.LinearFilter;
    this.rt = new THREE.WebGLRenderTarget(px, px, { depthBuffer: true, depthTexture: depth });
  }
  /** centre: relative to the eye; the grid is locked to the ground so that edges do not crawl while walking. */
  draw(r: THREE.WebGLRenderer, scene: THREE.Scene, sun: THREE.Vector3, eye: THREE.Vector3, centre: THREE.Vector3, half: number, tall: number, out: THREE.Matrix4) {
    const c = this.cam, z = sun, x = new THREE.Vector3(0, 1, 0).cross(z);
    if (x.lengthSq() < 1e-4) x.set(1, 0, 0);
    x.normalize();
    const y = new THREE.Vector3().crossVectors(z, x), t = (half * 2) / this.px;
    const w = centre.clone().add(eye), a = w.dot(x), b = w.dot(y);
    const at = centre.clone().addScaledVector(x, Math.round(a / t) * t - a).addScaledVector(y, Math.round(b / t) * t - b);
    c.left = c.bottom = -half; c.right = c.top = half; c.near = 0; c.far = tall * 2; c.updateProjectionMatrix();
    c.matrixAutoUpdate = false;
    c.matrix.makeBasis(x, y, z).setPosition(at.addScaledVector(z, tall));
    c.updateMatrixWorld(true);
    r.setRenderTarget(this.rt);
    r.clear(true, true, false);
    r.render(scene, c);
    out.copy(BIAS).multiply(c.projectionMatrix).multiply(c.matrixWorldInverse);
  }
  dispose() { this.rt.depthTexture?.dispose(); this.rt.dispose(); }
}

export class Shade {
  readonly near = new THREE.Scene();
  readonly far = new THREE.Scene();
  private a: Cascade;
  private b: Cascade;
  private at = new THREE.Vector3(1e9, 0, 0);
  private sunAt = new THREE.Vector3();
  private mb = new THREE.Matrix4();
  private age = 0;
  constructor(private frame: Frame, px: number) { this.a = new Cascade(px); this.b = new Cascade(px); }

  /** focus: middle of the sharp map relative to the eye. half: its half width, wide: that of the outer map. */
  update(r: THREE.WebGLRenderer, focus: THREE.Vector3, half: number, wide: number, on: boolean, fresh = false) {
    const u = this.frame.u, k = u.uShK.value as THREE.Vector4, sun = u.uSun.value as THREE.Vector3, eye = this.frame.eye;
    if (!on) { k.set(0.03, 0.2, 0, 0); return; }
    const before = r.getRenderTarget();
    u.uShA.value = this.empty; u.uShB.value = this.empty; // a map must not be read while it is drawn
    this.a.draw(r, this.near, sun, eye, focus, half, 90, u.uShMA.value as THREE.Matrix4);
    // the wide map changes slowly, so it is only redrawn after some way or time; it stays fixed to the ground in between
    if (fresh || ++this.age > 40 || this.at.distanceTo(eye) > wide * 0.05 || this.sunAt.angleTo(sun) > 0.004) {
      this.age = 0; this.at.copy(eye); this.sunAt.copy(sun);
      this.b.draw(r, this.far, sun, eye, new THREE.Vector3(focus.x * 0.5, focus.y, focus.z * 0.5), wide, wide * 2.2, this.mb);
    }
    const moved = new THREE.Matrix4().makeTranslation(eye.x - this.at.x, eye.y - this.at.y, eye.z - this.at.z);
    (u.uShMB.value as THREE.Matrix4).copy(this.mb).multiply(moved);
    r.setRenderTarget(before);
    u.uShA.value = this.a.rt.depthTexture; u.uShB.value = this.b.rt.depthTexture;
    k.set((half * 2) / this.a.px, (wide * 2) / this.b.px, 1, wide * 1.3);
  }
  private empty = (() => { const t = new THREE.DepthTexture(1, 1); t.compareFunction = THREE.LessEqualCompare; t.needsUpdate = true; return t; })();
  dispose() { this.a.dispose(); this.b.dispose(); this.empty.dispose(); }
}
