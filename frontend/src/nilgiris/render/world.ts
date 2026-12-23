// The landscape with everything that grows on it, drawn into one canvas: ground, sky, plants, grass, animals, shadows and
// the finished picture. The wildlife view and the 3D fire map both build on this. They move the eye and add their own things.
import * as THREE from 'three';
import { releaseRenderer, watchContextLoss } from '../../utils/webgl';
import { Region } from '../region';
import { Burn, type Study } from './burn';
import { Flora } from './flora';
import { Frame } from './frame';
import { Herd } from './herd';
import { Post } from './post';
import { Shade } from './shade';
import { Sky } from './sky';
import { Terrain } from './terrain';
import { Turf } from './turf';

export type Quality = 'low' | 'medium' | 'high';

interface Preset {
  /** samples per pixel for smooth edges, and the most screen pixels per CSS pixel */
  samples: number; ratio: number;
  /** pixels of a tree picture; metres up to which plants are full meshes, simple meshes and pictures; grass: dense and any */
  shot: number; trees: [number, number, number]; bushes: [number, number, number]; tea: [number, number, number]; turf: [number, number];
  shade: number; layers: number; aniso: number; small: boolean;
}
const PRESETS: Record<Quality, Preset> = {
  low: { samples: 2, ratio: 1, shot: 64, trees: [18, 55, 1500], bushes: [9, 26, 170], tea: [6, 14, 80], turf: [6, 20], shade: 1024, layers: 8, aniso: 4, small: true },
  medium: { samples: 4, ratio: 1.25, shot: 96, trees: [30, 95, 2400], bushes: [15, 45, 300], tea: [9, 20, 130], turf: [9, 32], shade: 1536, layers: 12, aniso: 8, small: false },
  high: { samples: 4, ratio: 2, shot: 96, trees: [45, 140, 3200], bushes: [22, 70, 420], tea: [13, 28, 190], turf: [13, 46], shade: 2048, layers: 16, aniso: 8, small: false },
};

/** A first guess from the name of the graphics card; the picture's sharpness then adapts by itself. */
export function guessQuality(gl: WebGLRenderingContext | WebGL2RenderingContext): Quality {
  const e = gl.getExtension('WEBGL_debug_renderer_info'), name = e ? String(gl.getParameter(e.UNMASKED_RENDERER_WEBGL)) : '';
  if (/swiftshader|llvmpipe|basic render|software/i.test(name)) return 'low';
  if (/nvidia|geforce|rtx|quadro|radeon (rx|pro)|\barc\b/i.test(name)) return 'high';
  if (/apple m\d|radeon/i.test(name)) return 'medium';
  return 'low';
}

// the map is large and never changes, so it is kept while the page is open
let kept: { base: string; region: Promise<Region> } | null = null;
export function regionOf(base: string, progress: (done: number) => void = () => {}): Promise<Region> {
  if (kept?.base !== base) {
    const region = Region.load(base, progress);
    kept = { base, region };
    region.catch(() => { if (kept?.region === region) kept = null; });
  }
  return kept.region;
}

export class World {
  readonly r: THREE.WebGLRenderer;
  readonly cam = new THREE.PerspectiveCamera(42, 1, 0.2, 160000);
  readonly scene = new THREE.Scene();
  readonly frame: Frame;
  readonly quality: Quality;
  region!: Region;
  terrain!: Terrain;
  flora!: Flora;
  turf!: Turf;
  shade!: Shade;
  herd!: Herd;
  /** other things that throw shadows */
  readonly casters = new THREE.Group();
  private sky: Sky;
  private post: Post;
  private p: Preset;
  private unwatch: () => void;
  private css = [0, 0, 1];
  /** share of full sharpness, lowered when the graphics card cannot keep up */
  sharp = 1;
  private pace = 16; private since = 0; private wait = 0.7; private work = 0;
  /** what the sharpness and the frame time were before it was lowered; seconds to leave it alone, and how many the next time */
  private from: { sharp: number; pace: number } | null = null; private hold = 0; private rest = 60;
  /** height of the picture in pixels */
  height = 1;
  lost = false;
  ready = false;
  /** the fire over the study area, in the fire view */
  readonly burn: Burn | null;

  constructor(canvas: HTMLCanvasElement, o: { base: string; quality?: Quality; fire?: Study; onLost?: () => void; keep?: boolean }) {
    this.r = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: !!o.keep });
    this.r.info.autoReset = false;
    this.unwatch = watchContextLoss(canvas, () => { this.lost = true; o.onLost?.(); });
    this.quality = o.quality ?? guessQuality(this.r.getContext());
    this.p = PRESETS[this.quality];
    this.frame = new Frame(o.base);
    this.burn = o.fire ? new Burn(this.frame, o.fire, this.quality === 'low' ? 512 : 1024) : null; // before anything that reads it
    this.base = o.base;
    this.sky = new Sky(this.frame);
    this.post = new Post(this.p.samples);
    this.cam.rotation.order = 'YXZ';
  }
  private base: string;

  async load(progress: (done: number) => void = () => {}) {
    let done = 0;
    const step = <T>(p: Promise<T>, w: number) => p.then((v) => { done += w; progress(Math.min(1, done)); return v; });
    const [region] = await Promise.all([step(regionOf(this.base, (k) => progress(done + k * 0.4)), 0.45), step(this.frame.load(), 0.05)]);
    if (this.lost) return;
    const { p, frame, base, r } = this;
    this.region = region;
    this.terrain = new Terrain(frame, region, { base, tileLayers: p.layers, anisotropy: p.aniso, detail: true, fire: !!this.burn });
    this.terrain.prepare(r);
    this.flora = new Flora(frame, region, { base, shot: p.shot, trees: p.trees, bushes: p.bushes, tea: p.tea, anisotropy: p.aniso, small: p.small, fire: !!this.burn });
    this.herd = new Herd(frame, { base, slots: 512, perKind: 256, anisotropy: p.aniso });
    this.shade = new Shade(frame, p.shade);
    await step(this.terrain.load(r), 0.25);
    if (this.lost) return;
    await step(this.flora.load(r, this.terrain.mat.uniforms.uGround), 0.25);
    this.turf = new Turf(frame, region, p.turf, this.flora.wind, this.terrain.mat.uniforms.uGround, this.flora.clear, this.flora.body, !!this.burn);
    this.terrain.mat.uniforms.uTurf.value = p.turf[1];
    this.scene.add(this.terrain.mesh, this.sky.mesh, this.flora.scene, this.turf.scene, this.herd.scene);
    this.shade.near.add(this.flora.castNear, this.herd.casters, this.casters);
    this.shade.far.add(this.flora.castFar);
    this.ready = true;
  }

  size(w: number, h: number, dpr: number) { this.css = [w, h, dpr]; this.fit(); }
  private fit() {
    const [w, h, dpr] = this.css, k = Math.min(dpr, this.p.ratio) * this.sharp, W = Math.max(2, Math.round(w * k)), H = Math.max(2, Math.round(h * k));
    if (this.r.domElement.width === W && this.r.domElement.height === H) return;
    this.r.setPixelRatio(1);
    this.r.setSize(W, H, false);
    this.post.size(W, H);
    this.height = H;
    this.cam.aspect = w / Math.max(1, h);
  }
  /** Lowers the sharpness when frames take too long and tries more when there is room. ms: time since the last frame. */
  adapt(ms: number) {
    if (ms > 250) return;
    this.pace += (ms - this.pace) * 0.05;
    this.since += ms / 1000; this.hold -= ms / 1000;
    // loading and planting new ground slow single frames down; that passes and is no reason to lose sharpness
    this.work = this.pending ? this.work + ms / 1000 : 0;
    if (this.work > 0 && this.work < 5) { this.since = 0; return; }
    if (this.pace > 23 && this.since > 1.2 && this.sharp > 0.5 && this.hold <= 0) {
      this.from ??= { sharp: this.sharp, pace: this.pace };
      this.sharp = Math.max(0.5, this.sharp * (this.pace > 34 ? 0.75 : 0.87)); this.wait = Math.min(60, this.wait * 2);
    } else if (this.pace > 23 && this.since > 2.5 && this.from) {
      // fewer pixels changed nothing: the browser itself holds the frames back, for example to save the battery
      const vain = this.pace > this.from.pace * 0.9;
      if (vain) { this.sharp = this.from.sharp; this.hold = this.rest; this.rest = Math.min(600, this.rest * 2); }
      this.from = null;
      if (!vain) return;
    } else if (this.pace < 17.6 && this.since > this.wait && this.sharp < 1) { this.sharp = Math.min(1, this.sharp * 1.15); this.from = null; } else return;
    this.since = 0; this.pace = 16.8; this.fit();
  }
  get fps() { return 1000 / Math.max(1, this.pace); }
  /** Call after a jump to another place or time. */
  wake() { this.post.wake(); }

  /** Where on the picture the camera looks, 0 to 1 from the top left: the middle of the space that no panel covers. */
  readonly mid = new THREE.Vector2(0.5, 0.5);
  /**
   * Moves the eye and turns the camera: yaw clockwise from north, pitch upwards, in radians.
   * closest: distance of the thing that is watched; from high above the ground only distant things are drawn otherwise.
   */
  look(eye: THREE.Vector3, yaw: number, pitch: number, closest = Infinity) {
    const above = Math.max(0.3, eye.y - this.region.height(eye.x, eye.z)), c = this.cam, a = c.aspect;
    this.frame.look(eye.x, eye.y, eye.z, above);
    c.near = Math.max(0.12, Math.min(200, above * 0.22, closest * 0.3));
    c.rotation.set(pitch, -yaw, 0);
    c.setViewOffset(a, 1, (0.5 - this.mid.x) * a, 0.5 - this.mid.y, a, 1); // also updates the projection
    c.updateMatrixWorld();
    this.frame.u.uPixel.value = (2 * Math.tan((c.fov * Math.PI) / 360)) / this.height;
  }
  /** Draws the picture. focus: where the sharp shadows matter, relative to the eye; half: how many metres they reach. */
  draw(focus: THREE.Vector3, half: number, dt: number, budget = 4, exposure = 1) {
    const { r, frame, cam, terrain, flora, turf, shade, post } = this, above = frame.eye.y - this.region.base(frame.eye.x, frame.eye.z).y;
    this.burn?.update(r);
    this.burn?.light.set(2.6, 0.86, 0.2).multiplyScalar(1 + 1.3 * frame.night); // it shows more in the dark
    frame.u.uStep.value = ((frame.u.uStep.value as number) + 1) % 64;
    terrain.sun(r); terrain.upload(r); terrain.update(cam); this.sky.update(cam);
    const w = flora.wind.value as THREE.Vector4;
    w.w = frame.u.uTime.value;
    const reach = Math.min(this.p.trees[1], focus.length() + half);
    flora.update(cam, budget, Math.max(reach, 30), 300);
    turf.update(cam, this.height, budget);
    r.info.reset();
    shade.update(r, focus, half, 260, above < 900 && this.p.shade > 0 && frame.sunEl > -20);
    r.setRenderTarget(post.target); r.clear(); r.render(this.scene, cam);
    post.run(r, exposure, frame.night, null, dt);
  }
  /** Direction of a point on the picture; x and y from 0 to 1, y downwards. */
  ray(x: number, y: number, out: THREE.Vector3) {
    const t = Math.tan((this.cam.fov * Math.PI) / 360);
    return out.set((x - this.mid.x) * 2 * t * this.cam.aspect, (this.mid.y - y) * 2 * t, -1).applyQuaternion(this.cam.quaternion).normalize();
  }
  get pending() { return this.terrain.loading || this.flora.missing > 0 || this.turf.missing > 0; }

  dispose() {
    this.unwatch();
    this.lost = true; // ends a load that is still going on
    if (this.ready || this.terrain) { this.terrain?.dispose(); this.flora?.dispose(); this.turf?.dispose(); this.shade?.dispose(); this.herd?.dispose(); }
    this.ready = false;
    this.burn?.dispose(); this.sky.dispose(); this.post.dispose(); this.frame.dispose();
    releaseRenderer(this.r);
  }
}
