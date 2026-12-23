// Forest, scrub and settlement buildings, drawn with instancing so thousands of
// trees cost a handful of draw calls. Trees char and lose their crowns when burned.
import * as THREE from 'three';
import type { Asset, TerrainCell } from '../types';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { COLS, ROWS, rng, toX, toZ, type HeightField } from './common';
import { FIRE_BURNED, FIRE_BURNING, FIRE_LINE } from '../sim/fire';

interface Inst { cell: number; m: THREE.Matrix4; color: THREE.Color }

/**
 * See-through foliage: trees standing between the camera and what it looks at are
 * cut away, so close-ups of animals are not hidden behind crowns.
 */
export const seeThrough = { uTarget: { value: new THREE.Vector3() }, uFadeR: { value: 0 } };
function withSeeThrough(mat: THREE.MeshStandardMaterial) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTarget = seeThrough.uTarget;
    sh.uniforms.uFadeR = seeThrough.uFadeR;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vFadeWP;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        vec4 fadeWP = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          fadeWP = instanceMatrix * fadeWP;
        #endif
        vFadeWP = (modelMatrix * fadeWP).xyz;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vFadeWP;\nuniform vec3 uTarget;\nuniform float uFadeR;')
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
        if (uFadeR > 0.0) {
          vec3 seg = uTarget - cameraPosition;
          float L = length(seg);
          vec3 dir = seg / max(L, 0.001);
          float t = dot(vFadeWP - cameraPosition, dir);
          if (t > 0.0 && t < L - 0.4) {
            float d = length(vFadeWP - (cameraPosition + dir * t));
            if (d < uFadeR * min(1.0, 0.35 + t / L)) discard;
          }
        }`);
  };
  return mat;
}

const LEAF = ['#2f5a2c', '#3a6331', '#29502a', '#44703a', '#35592f', '#4f6e2e', '#5b6a2a'];
const PINE = ['#24432a', '#2b4d30', '#1f3d27', '#2f4a2c'];
const SHRUB = ['#5d7438', '#6a7d3f', '#52682f', '#78803f', '#4f6a35'];
const GRASS = ['#8d9a4c', '#a1a35a', '#768c3e', '#b0a865', '#6f8a40'];
const ROCKS = ['#7d766c', '#8a8377', '#6c665e'];
const TRUNK = new THREE.Color('#5a4030');

/** Pick a palette colour and nudge its hue and lightness so no two plants match. */
function jitter(pal: string[], rand: () => number, l = 0.06) {
  const c = new THREE.Color(pal[Math.floor(rand() * pal.length)]);
  c.offsetHSL((rand() - 0.5) * 0.03, (rand() - 0.5) * 0.1, (rand() - 0.5) * l * 2);
  return c;
}

/** Lumpy broadleaf canopy: a few overlapping blobs merged into one mesh. */
/** Icosahedrons are already non-indexed; only convert geometries that have an index (avoids a three.js warning). */
const nonIndexed = (g: THREE.BufferGeometry) => (g.index ? g.toNonIndexed() : g);

function canopyGeo() {
  const parts = [
    new THREE.IcosahedronGeometry(0.24, 0).scale(1, 0.8, 1).translate(0, 0.62, 0),
    new THREE.IcosahedronGeometry(0.17, 0).scale(1, 0.85, 1).translate(0.15, 0.55, 0.06),
    new THREE.IcosahedronGeometry(0.16, 0).scale(1, 0.85, 1).translate(-0.12, 0.57, -0.1),
    new THREE.IcosahedronGeometry(0.14, 0).translate(0.02, 0.8, 0.03),
  ];
  return mergeGeometries(parts.map(nonIndexed))!;
}

/** Tiered conifer: three stacked cones. */
function conferGeo() {
  const parts = [
    new THREE.ConeGeometry(0.22, 0.4, 7).translate(0, 0.48, 0),
    new THREE.ConeGeometry(0.17, 0.36, 7).translate(0, 0.7, 0),
    new THREE.ConeGeometry(0.11, 0.3, 7).translate(0, 0.9, 0),
  ];
  return mergeGeometries(parts.map(nonIndexed))!;
}

/** A tuft of five grass blades. */
function tuftGeo() {
  const blades: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const h = 0.09 + (i % 3) * 0.025;
    const b = new THREE.BufferGeometry();
    // both windings, so the blade is lit the same from either side
    b.setAttribute('position', new THREE.Float32BufferAttribute([-0.012, 0, 0, 0.012, 0, 0, 0, h, 0.02, 0.012, 0, 0, -0.012, 0, 0, 0, h, 0.02], 3));
    b.rotateY(a).translate(Math.cos(a) * 0.02, 0, Math.sin(a) * 0.02);
    b.computeVertexNormals();
    blades.push(b);
  }
  const g = mergeGeometries(blades)!;
  // point normals up so blades light like the ground under them
  const n = g.getAttribute('normal');
  for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0);
  return g;
}
const CHARRED = new THREE.Color('#141210');
const SCORCH = new THREE.Color('#7a2c0e');

class Batch {
  readonly mesh: THREE.InstancedMesh;
  readonly items: Inst[];
  constructor(geo: THREE.BufferGeometry, items: Inst[], shadow: boolean, flatShading = true) {
    this.items = items;
    const mat = withSeeThrough(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9, metalness: 0, flatShading }));
    this.mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, items.length));
    this.mesh.count = items.length;
    items.forEach((it, i) => { this.mesh.setMatrixAt(i, it.m); this.mesh.setColorAt(i, it.color); });
    this.mesh.castShadow = shadow;
    this.mesh.receiveShadow = true;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
}

export class Vegetation {
  readonly group = new THREE.Group();
  private trunks: Batch;
  private crowns: Batch[];
  private shrubs: Batch;
  private grass: Batch;
  private rocks: Batch;
  private lastKey = '';

  constructor(terrain: TerrainCell[], assets: Asset[], hf: HeightField) {
    const rand = rng(20210312);
    const shola = new Set((assets.find((a) => a.kind === 'habitat')?.cells ?? []).map(([r, c]) => r * COLS + c));
    const trunks: Inst[] = [], leaf: Inst[] = [], pine: Inst[] = [], shrubs: Inst[] = [], grass: Inst[] = [], rocks: Inst[] = [];
    const q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    const place = (r: number, c: number) => {
      const x = toX(c) + (rand() - 0.5) * 0.86, z = toZ(r) + (rand() - 0.5) * 0.86;
      return p.set(x, hf.atXZ(x, z) - 0.03, z);
    };
    const addTree = (cell: number, r: number, c: number, broadleaf: boolean) => {
      if (density < 1 && rand() > density) return;
      const at = place(r, c).clone();
      // a mix of saplings and big old trees
      const k = 0.65 + rand() * 0.45 + (rand() < 0.15 ? 0.45 : 0);
      q.setFromAxisAngle(up, rand() * Math.PI * 2);
      trunks.push({ cell, m: new THREE.Matrix4().compose(at, q, s.set(k, k * (broadleaf ? 1 : 1.25), k)), color: TRUNK.clone().offsetHSL(0, 0, (rand() - 0.5) * 0.08) });
      if (broadleaf) leaf.push({ cell, m: new THREE.Matrix4().compose(at, q, s.set(k * (0.9 + rand() * 0.35), k * (0.9 + rand() * 0.25), k * (0.9 + rand() * 0.35))), color: jitter(LEAF, rand) });
      else pine.push({ cell, m: new THREE.Matrix4().compose(at, q, s.set(k, k * (1.05 + rand() * 0.35), k)), color: jitter(PINE, rand, 0.04) });
    };
    const addShrub = (cell: number, r: number, c: number) => {
      if (density < 1 && rand() > density) return;
      const at = place(r, c);
      const k = 0.7 + rand() * 0.7;
      q.setFromAxisAngle(up, rand() * Math.PI * 2);
      shrubs.push({ cell, m: new THREE.Matrix4().compose(at, q, s.set(k, k * 0.8, k)), color: jitter(SHRUB, rand) });
    };
    const addGrass = (cell: number, r: number, c: number, n: number) => {
      n = Math.round(n * density);
      for (let i = 0; i < n; i++) {
        const at = place(r, c);
        at.y += 0.02;
        const k = 0.8 + rand() * 0.9;
        q.setFromAxisAngle(up, rand() * Math.PI * 2);
        grass.push({ cell, m: new THREE.Matrix4().compose(at, q, s.set(k, k * (0.8 + rand() * 0.6), k)), color: jitter(GRASS, rand, 0.08) });
      }
    };
    const addRock = (cell: number, r: number, c: number) => {
      const at = place(r, c);
      const k = 0.06 + rand() * 0.12;
      q.setFromEuler(new THREE.Euler(rand() * 3, rand() * 3, rand() * 3));
      rocks.push({ cell, m: new THREE.Matrix4().compose(at, q, s.set(k * (1 + rand()), k * 0.7, k)), color: jitter(ROCKS, rand) });
    };
    // Larger study areas get proportionally fewer plants per cell, so the 3D view stays
    // about as light as the 64 x 64 design size.
    const density = Math.min(1, 4096 / (ROWS * COLS));
    const waterCols: number[][] = Array.from({ length: ROWS }, () => []);
    for (const t of terrain) if (t.land_cover === 'water') waterCols[t.row].push(t.col);
    for (const t of terrain) {
      const k = t.row * COLS + t.col;
      const nearRiver = waterCols[t.row].some((c) => Math.abs(c - t.col) <= 3);
      if (t.land_cover !== 'water' && t.land_cover !== 'built') {
        addGrass(k, t.row, t.col, t.land_cover === 'grass' ? 9 : t.land_cover === 'cropland' ? 3 : t.land_cover === 'shrub' ? 6 : 3);
        if (t.slope_deg > 18 && rand() < 0.5) addRock(k, t.row, t.col);
      }
      switch (t.land_cover) {
        case 'tree': {
          const n = shola.has(k) ? 5 : 2 + Math.round(t.tree_fraction * 3);
          for (let i = 0; i < n; i++) addTree(k, t.row, t.col, shola.has(k) || nearRiver || rand() < 0.45);
          if (rand() < 0.6) addShrub(k, t.row, t.col);
          break;
        }
        case 'shrub': {
          const n = 2 + Math.round(t.shrub_fraction * 3);
          for (let i = 0; i < n; i++) addShrub(k, t.row, t.col);
          if (rand() < t.tree_fraction * 1.5) addTree(k, t.row, t.col, rand() < 0.5);
          break;
        }
        case 'grass':
          if (rand() < t.tree_fraction * 1.1) addTree(k, t.row, t.col, rand() < 0.6);
          if (rand() < 0.35 + t.shrub_fraction) addShrub(k, t.row, t.col);
          break;
        case 'cropland':
          if (rand() < 0.12) addTree(k, t.row, t.col, true);
          break;
        case 'built':
          if (rand() < 0.35) addTree(k, t.row, t.col, true);
          break;
        default:
          break;
      }
    }
    const trunkGeo = new THREE.CylinderGeometry(0.035, 0.055, 0.42, 5).translate(0, 0.21, 0);
    const shrubGeo = mergeGeometries([
      nonIndexed(new THREE.IcosahedronGeometry(0.15, 0).scale(1, 0.7, 1).translate(0, 0.08, 0)),
      nonIndexed(new THREE.IcosahedronGeometry(0.1, 0).scale(1, 0.75, 1).translate(0.1, 0.06, 0.05)),
    ])!;
    this.trunks = new Batch(trunkGeo, trunks, true);
    this.crowns = [new Batch(canopyGeo(), leaf, true), new Batch(conferGeo(), pine, true)];
    this.shrubs = new Batch(shrubGeo, shrubs, false);
    this.grass = new Batch(tuftGeo(), grass, false, false);
    this.rocks = new Batch(new THREE.DodecahedronGeometry(1, 0), rocks, true);
    this.group.add(this.trunks.mesh, ...this.crowns.map((b) => b.mesh), this.shrubs.mesh, this.grass.mesh, this.rocks.mesh);
    this.group.add(buildSettlement(terrain, assets, hf));
  }

  get count() { return this.trunks.items.length + this.shrubs.items.length; }

  /** Scorch burning crowns, strip burned ones to black trunks, clear fire lines. */
  /**
   * Fire state per cell, and optionally a data tint (RGBA per cell) blended into crowns,
   * shrubs and grass so a layer such as ignition risk stays readable under the forest.
   */
  setFire(state: Uint8Array | null, key: string, tint: Float32Array | null = null) {
    if (key === this.lastKey) return;
    this.lastKey = key;
    const tc = new THREE.Color();
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    const apply = (b: Batch, kind: 'trunk' | 'crown' | 'shrub') => {
      const c = new THREE.Color();
      b.items.forEach((it, i) => {
        const s = state ? state[it.cell] : 0;
        let m = it.m;
        c.copy(it.color);
        if (s === FIRE_BURNING) {
          if (kind === 'trunk') c.copy(CHARRED); else c.lerp(SCORCH, 0.75);
        } else if (s === FIRE_BURNED) {
          if (kind === 'trunk') c.copy(CHARRED); else m = zero;
        } else if (s === FIRE_LINE) {
          m = zero; // cleared to make the fire line
        } else if (tint && kind !== 'trunk' && tint[it.cell * 4 + 3] > 0) {
          tc.setRGB(tint[it.cell * 4], tint[it.cell * 4 + 1], tint[it.cell * 4 + 2]);
          c.lerp(tc, Math.min(0.85, tint[it.cell * 4 + 3] * 1.25));
        }
        b.mesh.setMatrixAt(i, m);
        b.mesh.setColorAt(i, c);
      });
      b.mesh.instanceMatrix.needsUpdate = true;
      if (b.mesh.instanceColor) b.mesh.instanceColor.needsUpdate = true;
    };
    apply(this.trunks, 'trunk');
    for (const b of this.crowns) apply(b, 'crown');
    apply(this.shrubs, 'shrub');
    apply(this.grass, 'shrub');
  }
}

/** Houses on built-up cells, and the forest rest house. */
function buildSettlement(terrain: TerrainCell[], assets: Asset[], hf: HeightField) {
  const rand = rng(52049);
  const walls: { m: THREE.Matrix4; c: THREE.Color }[] = [], roofs: { m: THREE.Matrix4; c: THREE.Color }[] = [];
  const WALL = ['#d8cfbd', '#e3dccb', '#c99b74', '#b9c4c6', '#d9b98f'];
  const ROOF = ['#8a3b2a', '#6b4a3a', '#58616b', '#9c4a30'];
  const q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  const house = (x: number, z: number, size: number) => {
    const y = hf.atXZ(x, z);
    q.setFromAxisAngle(up, Math.floor(rand() * 4) * (Math.PI / 2) + (rand() - 0.5) * 0.3);
    const w = size, d = size * (0.7 + rand() * 0.5), h = size * 0.6;
    walls.push({ m: new THREE.Matrix4().compose(new THREE.Vector3(x, y + h / 2 - 0.05, z), q, new THREE.Vector3(w, h, d)), c: new THREE.Color(WALL[Math.floor(rand() * WALL.length)]) });
    const roofQ = q.clone().multiply(new THREE.Quaternion().setFromAxisAngle(up, Math.PI / 4));
    roofs.push({ m: new THREE.Matrix4().compose(new THREE.Vector3(x, y + h - 0.05 + size * 0.22, z), roofQ, new THREE.Vector3(Math.max(w, d) * 0.78, size * 0.45, Math.max(w, d) * 0.78)), c: new THREE.Color(ROOF[Math.floor(rand() * ROOF.length)]) });
  };
  for (const t of terrain) {
    if (t.land_cover !== 'built') continue;
    const n = 1 + Math.floor(rand() * 2.6);
    for (let i = 0; i < n; i++) house(toX(t.col) + (rand() - 0.5) * 0.7, toZ(t.row) + (rand() - 0.5) * 0.7, 0.26 + rand() * 0.16);
  }
  const rest = assets.find((a) => a.kind === 'infrastructure');
  if (rest && rest.cells.length) {
    const r = rest.cells.reduce((s, [a]) => s + a, 0) / rest.cells.length;
    const c = rest.cells.reduce((s, [, b]) => s + b, 0) / rest.cells.length;
    house(toX(c), toZ(r), 0.6);
    house(toX(c) + 0.55, toZ(r) + 0.35, 0.32);
  }
  const g = new THREE.Group();
  const mk = (geo: THREE.BufferGeometry, list: { m: THREE.Matrix4; c: THREE.Color }[]) => {
    const mesh = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.8, flatShading: true }), Math.max(1, list.length));
    mesh.count = list.length;
    list.forEach((it, i) => { mesh.setMatrixAt(i, it.m); mesh.setColorAt(i, it.c); });
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  };
  g.add(mk(new THREE.BoxGeometry(1, 1, 1), walls), mk(new THREE.ConeGeometry(1, 1, 4), roofs));
  return g;
}
