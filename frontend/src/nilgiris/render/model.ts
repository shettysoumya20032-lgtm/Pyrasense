// Reads an animal model file: a gzip'd .bin holding a detailed mesh, a light far mesh and the skeleton,
// next to two pictures (<id>.webp colour, <id>_n.webp surface detail).
import * as THREE from 'three';
import { buildRig, type BoneRow, type Gait, type Rig } from './rig';

interface Header {
  id: string; fam: Gait; h: number;
  min: [number, number, number]; ext: number;
  hi: { v: number; t: number }; lo: { v: number; t: number };
  bones: BoneRow[];
  alpha?: number; span?: number; len?: number;
}

export interface Model {
  id: string;
  gait: Gait;
  /** back height in metres */
  h: number;
  /** largest distance from the ground point under the body, for culling */
  reach: number;
  alpha: boolean;
  rig: Rig;
  hi: THREE.BufferGeometry;
  lo: THREE.BufferGeometry;
}

export async function gunzip(b: ArrayBuffer): Promise<ArrayBuffer> {
  const u = new Uint8Array(b);
  // some servers already unpack .gz bodies on the way
  if (u[0] !== 0x1f || u[1] !== 0x8b) return b;
  return new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

function geometry(buf: ArrayBuffer, at: number, h: Header, part: 'hi' | 'lo'): { g: THREE.BufferGeometry; next: number } {
  const { v, t } = h[part];
  let o = at;
  const take = (n: number) => { const s = buf.slice(o, o + n); o += n; return s; };
  const p3 = new Uint16Array(take(v * 6)), n3 = new Int8Array(take(v * 3));
  const si = new Uint8Array(take(v * 4)), sw = new Uint8Array(take(v * 4));
  const uv = part === 'hi' ? new Uint16Array(take(v * 4)) : null, c3 = part === 'lo' ? new Uint8Array(take(v * 3)) : null;
  const wide = v >= 65536, idx = wide ? new Uint32Array(take(t * 12)) : new Uint16Array(take(t * 6));
  // four components each, so that every attribute sits on a 4-byte boundary
  const p4 = new Uint16Array(v * 4), n4 = new Int8Array(v * 4);
  for (let i = 0; i < v; i++) {
    p4[i * 4] = p3[i * 3]; p4[i * 4 + 1] = p3[i * 3 + 1]; p4[i * 4 + 2] = p3[i * 3 + 2];
    n4[i * 4] = n3[i * 3]; n4[i * 4 + 1] = n3[i * 3 + 1]; n4[i * 4 + 2] = n3[i * 3 + 2];
  }
  // outward faces must run counter-clockwise
  let sum = 0;
  for (let i = 0; i < idx.length; i += 3 * Math.max(1, Math.floor(t / 400))) {
    const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3;
    const ux = p3[b] - p3[a], uy = p3[b + 1] - p3[a + 1], uz = p3[b + 2] - p3[a + 2], wx = p3[c] - p3[a], wy = p3[c + 1] - p3[a + 1], wz = p3[c + 2] - p3[a + 2];
    sum += Math.sign((uy * wz - uz * wy) * n3[a] + (uz * wx - ux * wz) * n3[a + 1] + (ux * wy - uy * wx) * n3[a + 2]);
  }
  if (sum < 0) for (let i = 0; i < idx.length; i += 3) { const k = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = k; }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(p4, 4, true));
  g.setAttribute('normal', new THREE.BufferAttribute(n4, 4, true));
  g.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4, true));
  if (uv) g.setAttribute('uv', new THREE.BufferAttribute(uv, 2, true));
  if (c3) {
    const c4 = new Uint8Array(v * 4);
    for (let i = 0; i < v; i++) { c4[i * 4] = c3[i * 3]; c4[i * 4 + 1] = c3[i * 3 + 1]; c4[i * 4 + 2] = c3[i * 3 + 2]; c4[i * 4 + 3] = 255; }
    g.setAttribute('color', new THREE.BufferAttribute(c4, 4, true));
  }
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  return { g, next: o };
}

/** Height of the belly between fore and hind legs: how far the body can sink when the animal lies down. */
function underside(h: Header, g: THREE.BufferGeometry): number {
  const F = h.bones.find((b) => b[0] === 'FL_up'), H = h.bones.find((b) => b[0] === 'HL_up');
  if (!F || !H) return 0;
  const p = g.getAttribute('position').array as Uint16Array, si = g.getAttribute('skinIndex').array as Uint8Array, sw = g.getAttribute('skinWeight').array as Uint8Array;
  const leg = h.bones.map((b) => /^[FH][LR]_/.test(b[0])), a = Math.min(F[2], H[2]), w = Math.abs(F[2] - H[2]) || 1;
  // lowest point of eight slices through the middle of the trunk; bare: without anything that belongs to a leg
  const low = (bare: boolean) => {
    const o = new Array<number>(8).fill(Infinity);
    for (let i = 0; i < h.hi.v; i++) {
      const k = Math.floor(((h.min[0] + (p[i * 4] / 65535) * h.ext - a) / w - 0.3) / 0.05);
      if (k < 0 || k > 7 || Math.abs(h.min[2] + (p[i * 4 + 2] / 65535) * h.ext) > h.h * 0.12) continue;
      let legs = 0;
      if (bare) for (let c = 0; c < 4; c++) if (leg[si[i * 4 + c]]) legs += sw[i * 4 + c];
      if (legs < 90) o[k] = Math.min(o[k], h.min[1] + (p[i * 4 + 1] / 65535) * h.ext);
    }
    const s = o.filter((v) => Number.isFinite(v)).sort((x, y) => x - y);
    return s.length ? s[Math.floor(s.length / 4)] : 0;
  };
  // some models were built with a paw under the belly
  const all = low(false);
  if (all > h.h * 0.25 || h.fam === 'bound' || h.fam === 'croc') return Math.max(0, all);
  const bare = low(true);
  return bare > 0 && bare < h.h * 0.65 ? Math.min(bare, h.h * 0.42) : h.h * 0.36;
}

export async function parseModel(file: ArrayBuffer): Promise<Model> {
  const buf = await gunzip(file);
  const n = new DataView(buf).getUint32(0, true);
  const h = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n))) as Header;
  const a = geometry(buf, 4 + n, h, 'hi'), b = geometry(buf, a.next, h, 'lo');
  let reach = 0;
  const p = b.g.getAttribute('position').array as Uint16Array;
  for (let i = 0; i < h.lo.v; i++) reach = Math.max(reach, Math.hypot(h.min[0] + (p[i * 4] / 65535) * h.ext, h.min[1] + (p[i * 4 + 1] / 65535) * h.ext, h.min[2] + (p[i * 4 + 2] / 65535) * h.ext));
  for (const g of [a.g, b.g]) g.userData = { min: new THREE.Vector3(...h.min), ext: h.ext };
  return { id: h.id, gait: h.fam, h: h.h, reach, alpha: !!h.alpha, rig: buildRig(h.bones, h.h, h.fam, underside(h, a.g)), hi: a.g, lo: b.g };
}
