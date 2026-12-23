// The landscape: a height-mapped terrain block coloured by land cover, with soil
// sides like a table-top model, and a river ribbon along the water cells.
import * as THREE from 'three';
import type { LandCover, TerrainCell } from '../types';
import { COLS, HALF_C, HALF_R, ROWS, hash2, type HeightField } from './common';
import { FIRE_BURNED, FIRE_BURNING, FIRE_LINE } from '../sim/fire';

const RES = 2; // vertices per cell edge
const NVR = ROWS * RES + 1; // vertex rows, from row -0.5 to ROWS - 0.5
const NVC = COLS * RES + 1; // vertex columns
const BASE_Y = -3.2;

const COVER: Record<LandCover, string> = {
  // keep in step with LandCover; unknown values are mapped to these on load (utils/sanitize.ts)
  tree: '#2c4a2a', shrub: '#566b38', grass: '#93984f', cropland: '#7f8a40',
  built: '#8c877c', bare: '#7a6a57', water: '#2b506b',
};
const FIELDS = ['#7d8a3e', '#9b8c4f', '#6c7d38', '#a8945c', '#86934a'];
const ROCK = new THREE.Color('#6e665b');
const NOISE = `
float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y); }
`;
/** Shared clock for the river ripples. */
export const waterTime = { value: 0 };
const CHAR = new THREE.Color('#1b1815');
const EMBER = new THREE.Color('#4a1a0b');
const SOIL = new THREE.Color('#8d6b45');

export class Terrain {
  readonly group = new THREE.Group();
  readonly mesh: THREE.Mesh;
  private base: Float32Array; // base colours, rgb per vertex
  private colors: THREE.BufferAttribute;
  /** For each vertex, up to four cells that touch it (-1 = none). */
  private vcells: Int32Array;
  private lastKey = '';

  constructor(terrain: TerrainCell[], hf: HeightField) {
    const byIdx = terrain;
    const pos = new Float32Array(NVR * NVC * 3);
    this.base = new Float32Array(NVR * NVC * 3);
    this.vcells = new Int32Array(NVR * NVC * 4).fill(-1);
    const col = new THREE.Color();
    const tmp = new THREE.Color();
    for (let i = 0; i < NVR; i++) {
      for (let j = 0; j < NVC; j++) {
        const v = i * NVC + j;
        const gr = -0.5 + i / RES, gc = -0.5 + j / RES;
        const x = gc + 0.5 - HALF_C, z = gr + 0.5 - HALF_R;
        pos.set([x, hf.at(gr, gc), z], v * 3);
        // cells touching this vertex
        const rs = Number.isInteger(gr) ? [gr] : [Math.floor(gr), Math.ceil(gr)];
        const cs = Number.isInteger(gc) ? [gc] : [Math.floor(gc), Math.ceil(gc)];
        let n = 0;
        col.setRGB(0, 0, 0);
        for (const r of rs) for (const c of cs) {
          if (r < 0 || c < 0 || r >= ROWS || c >= COLS) continue;
          const k = r * COLS + c;
          this.vcells[v * 4 + n++] = k;
          col.add(cellColor(byIdx[k], tmp));
        }
        col.multiplyScalar(1 / Math.max(1, n));
        // grain and rocky steep slopes
        const t = byIdx[Math.min(ROWS - 1, Math.max(0, Math.round(gr))) * COLS + Math.min(COLS - 1, Math.max(0, Math.round(gc)))];
        const grain = 0.92 + 0.16 * hash2(i * 7 + 3, j * 13 + 1);
        col.multiplyScalar(grain);
        if (t.slope_deg > 22 && t.land_cover !== 'water') col.lerp(ROCK, Math.min(0.55, (t.slope_deg - 22) / 30));
        this.base.set([col.r, col.g, col.b], v * 3);
      }
    }
    const idx: number[] = [];
    for (let i = 0; i < NVR - 1; i++) for (let j = 0; j < NVC - 1; j++) {
      const a = i * NVC + j, b = a + 1, c = a + NVC, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.colors = new THREE.BufferAttribute(this.base.slice(), 3);
    geo.setAttribute('color', this.colors);
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
    // break up the flat land-cover colours with fine patchy noise (soil, dry grass, shade)
    mat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWP;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWP = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>\nvarying vec3 vWP;${NOISE}`)
        .replace('#include <color_fragment>', `#include <color_fragment>
          float n = vn(vWP.xz * 0.45) * 0.45 + vn(vWP.xz * 2.1) * 0.35 + vn(vWP.xz * 9.0) * 0.2;
          float dry = smoothstep(0.55, 0.8, vn(vWP.xz * 0.9 + 7.3));
          diffuseColor.rgb *= 0.8 + n * 0.4;
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.12, 1.05, 0.82), dry * 0.5);`);
    };
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.receiveShadow = true;
    this.mesh.name = 'terrain';
    this.group.add(this.mesh);
    this.group.add(this.buildSkirt(pos));
    this.group.add(this.buildRiver(terrain, hf));
  }

  /** Recolour cells for fire: burning embers, charcoal when burned, bare soil on fire lines. */
  setFire(state: Uint8Array | null) {
    const key = state ? hashState(state) : '';
    if (key === this.lastKey) return;
    this.lastKey = key;
    const out = this.colors.array as Float32Array;
    const c = new THREE.Color();
    for (let v = 0; v < NVR * NVC; v++) {
      c.setRGB(this.base[v * 3], this.base[v * 3 + 1], this.base[v * 3 + 2]);
      if (state) {
        let burned = 0, burning = 0, line = 0, n = 0;
        for (let q = 0; q < 4; q++) {
          const k = this.vcells[v * 4 + q];
          if (k < 0) break;
          n++;
          const s = state[k];
          if (s === FIRE_BURNED) burned++; else if (s === FIRE_BURNING) burning++; else if (s === FIRE_LINE) line++;
        }
        if (n) {
          if (line) c.lerp(SOIL, 0.8 * (line / n));
          if (burning) c.lerp(EMBER, 0.9 * (burning / n));
          if (burned) c.lerp(CHAR, 0.88 * (burned / n));
        }
      }
      out[v * 3] = c.r; out[v * 3 + 1] = c.g; out[v * 3 + 2] = c.b;
    }
    this.colors.needsUpdate = true;
  }

  private overlay: THREE.Mesh | null = null;
  private overlayKey = '';
  /**
   * A see-through data layer draped on the ground (risk, slope, moisture...), one RGBA
   * colour per cell; alpha 0 leaves a cell clear. Shares the terrain's vertices.
   */
  setOverlay(rgba: Float32Array | null, key: string) {
    if (key === this.overlayKey) return;
    this.overlayKey = key;
    if (!rgba) { if (this.overlay) this.overlay.visible = false; return; }
    if (!this.overlay) {
      const src = this.mesh.geometry;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', src.getAttribute('position'));
      geo.setIndex(src.getIndex());
      geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(NVR * NVC * 4), 4));
      const mat = new THREE.MeshBasicMaterial({
        vertexColors: true, transparent: true, depthWrite: false, fog: true,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      });
      this.overlay = new THREE.Mesh(geo, mat);
      this.overlay.name = 'data-overlay';
      this.overlay.position.y = 0.02;
      this.overlay.renderOrder = 2;
      this.group.add(this.overlay);
    }
    const out = (this.overlay.geometry.getAttribute('color') as THREE.BufferAttribute).array as Float32Array;
    for (let v = 0; v < NVR * NVC; v++) {
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let q = 0; q < 4; q++) {
        const k = this.vcells[v * 4 + q];
        if (k < 0) break;
        n++;
        const al = rgba[k * 4 + 3];
        r += rgba[k * 4] * al; g += rgba[k * 4 + 1] * al; b += rgba[k * 4 + 2] * al; a += al;
      }
      // colour weighted by alpha so clear cells do not darken their neighbours' edges
      out.set(a > 0 ? [r / a, g / a, b / a, a / Math.max(1, n)] : [0, 0, 0, 0], v * 4);
    }
    this.overlay.geometry.getAttribute('color').needsUpdate = true;
    this.overlay.visible = true;
  }

  private buildSkirt(pos: Float32Array) {
    // Four soil walls from the terrain edge down to the base, plus a floor.
    const verts: number[] = [], cols: number[] = [], idx: number[] = [];
    const top = new THREE.Color('#4a3b2c'), bottom = new THREE.Color('#231c15');
    const edge = (list: number[]) => {
      const start = verts.length / 3;
      for (const v of list) {
        verts.push(pos[v * 3], pos[v * 3 + 1] - 0.02, pos[v * 3 + 2]);
        cols.push(top.r, top.g, top.b);
        verts.push(pos[v * 3], BASE_Y, pos[v * 3 + 2]);
        cols.push(bottom.r, bottom.g, bottom.b);
      }
      for (let k = 0; k < list.length - 1; k++) {
        const a = start + k * 2, b = a + 1, c = a + 2, d = a + 3;
        idx.push(a, b, c, c, b, d); // material is double-sided
      }
    };
    const north: number[] = [], south: number[] = [], west: number[] = [], east: number[] = [];
    for (let j = 0; j < NVC; j++) { north.push(j); south.push((NVR - 1) * NVC + j); }
    for (let i = 0; i < NVR; i++) { west.push(i * NVC); east.push(i * NVC + NVC - 1); }
    edge(north); edge(south); edge(west); edge(east);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const walls = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, side: THREE.DoubleSide }));
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(COLS, ROWS), new THREE.MeshStandardMaterial({ color: '#1f1912', roughness: 1 }));
    floor.rotation.x = Math.PI / 2;
    floor.position.y = BASE_Y;
    const g = new THREE.Group();
    g.add(walls, floor);
    return g;
  }

  private buildRiver(terrain: TerrainCell[], hf: HeightField) {
    // Centre line from the water cells in each row, then a ribbon a little above the bed.
    const pts: { x: number; z: number; w: number; y: number }[] = [];
    let waterCells = 0;
    for (let r = 0; r < ROWS; r++) {
      let sum = 0, n = 0;
      for (let c = 0; c < COLS; c++) if (terrain[r * COLS + c].land_cover === 'water') { sum += c; n++; }
      waterCells += n;
      if (!n) continue;
      const cm = sum / n;
      pts.push({ x: cm + 0.5 - HALF_C, z: r + 0.5 - HALF_R, w: Math.max(0.9, n * 0.9), y: hf.at(r, cm) + 0.22 });
    }
    if (!waterCells) return new THREE.Group();
    // A narrow north-south river gets a smooth ribbon. Any other water (east-west rivers,
    // lakes, several streams) is drawn cell by cell so it lands where the data puts it.
    const ribbon = pts.length >= ROWS * 0.6 && waterCells / pts.length <= 4;
    const mat = this.waterMaterial();
    if (!ribbon) return this.waterCells(terrain, hf, mat);
    // extend to both edges of the model
    pts.unshift({ ...pts[0], z: pts[0].z - 0.5 });
    pts.push({ ...pts[pts.length - 1], z: pts[pts.length - 1].z + 0.5 });
    const verts: number[] = [], uvs: number[] = [], idx: number[] = [];
    for (let k = 0; k < pts.length; k++) {
      const p = pts[k], a = pts[Math.max(0, k - 1)], b = pts[Math.min(pts.length - 1, k + 1)];
      const dx = b.x - a.x, dz = b.z - a.z, len = Math.hypot(dx, dz) || 1;
      const nx = -dz / len, nz = dx / len; // left normal
      // keep the water level falling smoothly downstream
      const y = k > 0 ? Math.min(p.y, verts[(k - 1) * 6 + 1] + 0.05) : p.y;
      verts.push(p.x + nx * p.w / 2, y, p.z + nz * p.w / 2, p.x - nx * p.w / 2, y, p.z - nz * p.w / 2);
      uvs.push(0, k / 4, 1, k / 4);
      if (k > 0) { const s = (k - 1) * 2; idx.push(s, s + 2, s + 1, s + 1, s + 2, s + 3); }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const river = new THREE.Mesh(geo, mat);
    river.receiveShadow = true;
    river.name = 'river';
    return river;
  }

  private waterMaterial() {
    const mat = new THREE.MeshStandardMaterial({
      color: '#3a6f8f', roughness: 0.08, metalness: 0.1, transparent: true, opacity: 0.88,
      emissive: new THREE.Color('#0b1f2c'), emissiveIntensity: 0.6, side: THREE.DoubleSide,
    });
    // moving ripples: wobble the surface normal so the sun glints off flowing water
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uT = waterTime;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWP;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWP = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>\nvarying vec3 vWP;\nuniform float uT;${NOISE}`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
          vec2 q = vWP.xz * 3.0 + vec2(0.0, uT * 0.9);
          float rx = vn(q) - vn(q + vec2(0.15, 0.0));
          float rz = vn(q * 1.7 + 3.1) - vn(q * 1.7 + vec2(3.1, 3.25));
          normal = normalize(normal + vec3(rx, 0.0, rz) * 1.6);
          diffuseColor.rgb *= 0.9 + vn(vWP.xz * 1.3 + uT * 0.2) * 0.2;`);
    };
    return mat;
  }

  /** Water as one flat tile per water cell, for rivers and lakes of any shape. */
  private waterCells(terrain: TerrainCell[], hf: HeightField, mat: THREE.Material) {
    const verts: number[] = [], idx: number[] = [];
    for (const t of terrain) {
      if (t.land_cover !== 'water') continue;
      const x = t.col + 0.5 - HALF_C, z = t.row + 0.5 - HALF_R, y = hf.at(t.row, t.col) + 0.22, h = 0.52;
      const s = verts.length / 3;
      verts.push(x - h, y, z - h, x + h, y, z - h, x - h, y, z + h, x + h, y, z + h);
      idx.push(s, s + 2, s + 1, s + 1, s + 2, s + 3);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, mat);
    m.receiveShadow = true;
    m.name = 'river';
    return m;
  }
}

function cellColor(t: TerrainCell, out: THREE.Color) {
  if (t.land_cover === 'cropland') return out.set(FIELDS[Math.floor(hash2(Math.floor(t.row / 2), Math.floor(t.col / 3)) * FIELDS.length)]);
  out.set(COVER[t.land_cover] ?? COVER.bare);
  if (t.land_cover === 'grass' && t.tree_fraction > 0.2) out.lerp(new THREE.Color(COVER.shrub), 0.35);
  if (t.land_cover === 'grass') out.offsetHSL(0, 0, (hash2(t.row, t.col) - 0.5) * 0.05);
  return out;
}

function hashState(s: Uint8Array) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) if (s[i]) h = Math.imul(h ^ (i * 4 + s[i]), 16777619);
  return String(h >>> 0);
}
