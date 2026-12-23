// Pictures the shaders need that are made here or filled piece by piece.
import * as THREE from 'three';

/** Soft random patterns that repeat without a seam: three cloudy ones and, in the fourth channel, round tree crowns. */
export function noiseMap(size = 512): THREE.DataTexture {
  const N = size, out = new Uint8Array(N * N * 4), f = new Float32Array(N * N);
  let s = 90217;
  const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  for (let c = 0; c < 3; c++) {
    f.fill(0);
    let cells = c === 2 ? 8 : 4, amp = 1, lo = 1e9, hi = -1e9;
    for (let o = 0; o < 6; o++, cells *= 2, amp *= 0.55) {
      const g = new Float32Array(cells * cells).map(() => rnd() * 2 - 1), k = cells / N;
      const at = new Int32Array(N), nx = new Int32Array(N), w = new Float32Array(N);
      for (let i = 0; i < N; i++) { const u = i * k, a = Math.floor(u), t = u - a; at[i] = a; nx[i] = (a + 1) % cells; w[i] = t * t * t * (t * (t * 6 - 15) + 10); }
      for (let y = 0; y < N; y++) {
        const r0 = at[y] * cells, r1 = nx[y] * cells, v = w[y];
        for (let x = 0; x < N; x++) {
          const a = at[x], b = nx[x], u = w[x], p = g[r0 + a] + (g[r0 + b] - g[r0 + a]) * u, q = g[r1 + a] + (g[r1 + b] - g[r1 + a]) * u;
          f[y * N + x] += (p + (q - p) * v) * amp;
        }
      }
    }
    for (const v of f) { if (v < lo) lo = v; if (v > hi) hi = v; }
    for (let i = 0; i < N * N; i++) out[i * 4 + c] = ((f[i] - lo) / (hi - lo)) * 255;
  }
  const C = 24, cell = N / C, px = new Float32Array(C * C), py = new Float32Array(C * C), pr = new Float32Array(C * C), pl = new Float32Array(C * C);
  for (let i = 0; i < C * C; i++) { px[i] = 0.12 + rnd() * 0.76; py[i] = 0.12 + rnd() * 0.76; pr[i] = 0.62 + rnd() * 0.34; pl[i] = 0.6 + rnd() * 0.4; }
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const u = x / cell, v = y / cell, a = Math.floor(u), b = Math.floor(v);
    let m = 0;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const k = ((b + j + C) % C) * C + ((a + i + C) % C), dx = u - a - i - px[k], dy = v - b - j - py[k], d = (dx * dx + dy * dy) / (pr[k] * pr[k]);
      if (d < 1) m = Math.max(m, Math.sqrt(1 - d) * pl[k]);
    }
    out[(y * N + x) * 4 + 3] = m * 255;
  }
  const t = new THREE.DataTexture(out, N, N, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

/** Many equally sized pictures in one texture. Space is reserved once and layers are copied in as they arrive. */
export class Stack {
  readonly tex: THREE.DataArrayTexture;
  readonly w: number;
  readonly h: number;
  constructor(w: number, h: number, layers: number, o: { srgb?: boolean; aniso?: number; repeat?: boolean } = {}) {
    this.w = w; this.h = h;
    const t = (this.tex = new THREE.DataArrayTexture(null, w, h, layers));
    if (o.srgb) t.colorSpace = THREE.SRGBColorSpace;
    if (o.repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true;
    t.anisotropy = o.aniso ?? 4;
    t.source.dataReady = false; // reserve only
    t.needsUpdate = true;
  }
  /** Copies pictures into a layer: the full size first, then each half size. */
  put(r: THREE.WebGLRenderer, layer: number, levels: (ImageBitmap | Uint8Array)[]) {
    const gl = this.bind(r);
    let w = this.w, h = this.h;
    levels.forEach((img, l) => {
      if (img instanceof Uint8Array) gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, l, 0, 0, layer, w, h, 1, gl.RGBA, gl.UNSIGNED_BYTE, img);
      else gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, l, 0, 0, layer, w, h, 1, gl.RGBA, gl.UNSIGNED_BYTE, img);
      w = Math.max(1, w >> 1); h = Math.max(1, h >> 1);
    });
    r.state.unbindTexture();
  }
  /** Makes the smaller sizes of every layer on the graphics card. */
  shrink(r: THREE.WebGLRenderer) {
    const gl = this.bind(r);
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    r.state.unbindTexture();
  }
  private bind(r: THREE.WebGLRenderer): WebGL2RenderingContext {
    const gl = r.getContext() as WebGL2RenderingContext;
    r.initTexture(this.tex);
    r.state.activeTexture(gl.TEXTURE0);
    r.state.bindTexture(gl.TEXTURE_2D_ARRAY, (r.properties.get(this.tex) as { __webglTexture: WebGLTexture }).__webglTexture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4); gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0); gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0); gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
    return gl;
  }
  dispose() { this.tex.dispose(); }
}

const RAW = { premultiplyAlpha: 'none', colorSpaceConversion: 'none' } as const;
export async function fetchBlob(url: string): Promise<Blob> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.blob();
}
/** A picture and all its half sizes, made off the main thread. */
export async function withSizes(b: Blob, w: number, h: number): Promise<ImageBitmap[]> {
  const jobs: Promise<ImageBitmap>[] = [createImageBitmap(b, RAW)];
  for (let x = w >> 1, y = h >> 1; ; x >>= 1, y >>= 1) {
    const last = x <= 1 && y <= 1;
    jobs.push(createImageBitmap(b, { ...RAW, resizeWidth: Math.max(1, x), resizeHeight: Math.max(1, y), resizeQuality: 'medium' }));
    if (last) break;
  }
  return Promise.all(jobs);
}
/** Cuts a tall picture into its square layers. */
export async function cutLayers(url: string, size: number, layers: number): Promise<ImageBitmap[]> {
  const b = await fetchBlob(url);
  const all = await createImageBitmap(b, RAW);
  const out = await Promise.all(Array.from({ length: layers }, (_, i) => createImageBitmap(all, 0, i * size, size, size, RAW)));
  all.close();
  return out;
}
