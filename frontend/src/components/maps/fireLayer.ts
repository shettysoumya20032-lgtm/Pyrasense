// The simulated fire on the 2D map: burnt ground, the glowing front and the smoke that drifts off with the wind. As in the 3D
// view the picture only smooths the simulation's arrival times (nilgiris/front.ts) and adds no fire of its own. Smoke and the
// flicker are there so that the picture lives; nothing reads them back.
import { MercatorCoordinate, type CustomLayerInterface, type CustomRenderMethodInput, type Map as MLMap } from 'maplibre-gl';
import { GRID } from '../../config';
import { fillGaps } from '../../nilgiris/front';
import { cellCorner } from '../../utils/geo';

export interface FirePicture {
  /** minute the fire reaches each cell (Infinity: never), and minutes each cell burns */
  arrival: ArrayLike<number>; stay: ArrayLike<number>;
  /** a second strategy to compare with: ground that only one of them burns is coloured */
  other?: ArrayLike<number> | null;
  minute: number;
  /** wind: compass bearing it comes from, metres per second */
  from: number; speed: number;
  /** a fine line where the front stood every so many minutes, 0 for none */
  every: number;
}

const { rows, cols, cellMeters } = GRID, N = rows * cols;
/** Cells beyond the study area that smoke may cover. */
const OUT = 150;

const VERT = `#version 300 es
in vec4 aClip; in vec2 aAt; out vec2 vAt;
void main() { vAt = aAt; gl_Position = aClip; }`;

const FRAG = `#version 300 es
precision highp float; precision highp sampler2D;
in vec2 vAt;            // columns and rows from the study area's north-west corner
out vec4 o;
uniform sampler2D uCells, uOther, uHot;
uniform vec4 uGrid;     // columns, rows, metres per cell, minute shown
uniform vec4 uWind;     // where it blows (east, south), metres per second, seconds since the start
uniform vec3 uLook;     // device pixels per pixel, minutes between the fine lines, 1: two strategies side by side
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.0), f.x), f.y); }
float fbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * noise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 7.3; a *= 0.5; } return s; }

// x: metres behind the front (below 0: ahead of it), y: share of the fuel gone, z: minute the front came, w: minutes it needs per metre;
// reach: share of the cells round the place that the fire gets to at all
vec4 fireAt(sampler2D cells, vec2 at, out float reach) {
  vec2 g = at / uGrid.z - 0.5, c = floor(g), f = g - c, f2 = f * f, f3 = f2 * f;
  ivec2 k = ivec2(c), top = ivec2(uGrid.xy) - 1;
  vec2 W[4] = vec2[4](-0.5 * f + f2 - 0.5 * f3, 1.0 - 2.5 * f2 + 1.5 * f3, 0.5 * f + 2.0 * f2 - 1.5 * f3, 0.5 * (f3 - f2));
  vec2 D[4] = vec2[4](-0.5 + 2.0 * f - 1.5 * f2, -5.0 * f + 4.5 * f2, 0.5 + 4.0 * f - 4.5 * f2, 1.5 * f2 - f);
  vec3 r = vec3(0.0); float lo = 1e9, hi = -1e9, stay = 0.0; reach = 0.0;
  for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) {
    vec4 v = texelFetch(cells, clamp(k + ivec2(i - 1, j - 1), ivec2(0), top), 0);
    r += v.x * vec3(W[i].x * W[j].y, D[i].x * W[j].y, W[i].x * D[j].y);
    if (i > 0 && i < 3 && j > 0 && j < 3) {
      float b = (i == 1 ? 1.0 - f.x : f.x) * (j == 1 ? 1.0 - f.y : f.y) * v.y;
      lo = min(lo, v.x); hi = max(hi, v.x); reach += b; stay += b * v.z;
    }
  }
  float came = clamp(r.x, lo, hi), age = uGrid.w - came, slope = max(length(r.yz) / uGrid.z, 0.045);
  // the fire stops half way to a cell it never enters
  return vec4(min(clamp(age / slope, -900.0, 900.0), (reach - 0.5) * uGrid.z), age / max(stay / max(reach, 0.01), 4.0), came, slope);
}

void main() {
  vec2 at = vAt * uGrid.z, e = abs(vAt / uGrid.xy - 0.5);
  float px = 0.5 * (length(dFdx(at)) + length(dFdy(at))) * uLook.x;   // metres per pixel
  vec4 col = vec4(0.0); vec3 light = vec3(0.0);
  if (max(e.x, e.y) < 0.5) {
    // fronts are ragged, not ruled along the cells
    vec2 w = (vec2(noise(at / 130.0), noise(at / 130.0 + 19.7)) - 0.5) * 84.0 + (vec2(noise(at / 37.0 + 5.1), noise(at / 37.0 + 41.3)) - 0.5) * 30.0;
    float reach, other;
    vec4 f = fireAt(uCells, at + w, reach);
    float soft = max(px * 0.8, 2.5), burnt = smoothstep(-soft, soft, f.x);
    if (uLook.z > 0.5) {
      float b = smoothstep(-soft, soft, fireAt(uOther, at + w, other).x), both = burnt * b;
      col = vec4(vec3(0.33, 0.17, 0.11) * both + vec3(0.36, 0.72, 0.42) * (burnt - both) + vec3(0.96, 0.33, 0.29) * (b - both), burnt + b - both) * 0.8;
    } else if (f.x > -400.0) {
      float n = fbm(at / 34.0), m = noise(at / 170.0), left = 1.0 - smoothstep(0.75, 1.1, f.y);
      // charcoal, with paler ash where the fuel has burnt out
      vec3 coal = mix(vec3(0.052, 0.045, 0.042), vec3(0.22, 0.195, 0.175), smoothstep(0.32, 0.72, 0.62 * n + 0.38 * m) * smoothstep(0.2, 1.6, f.y));
      float a = burnt * mix(0.76, 0.92, n);
      col = vec4(coal * a, a);
      if (uLook.y > 0.0) {
        float t = f.z / uLook.y, d = abs(fract(t + 0.5) - 0.5) * uLook.y / f.w;
        float l = (1.0 - smoothstep(0.4 * px, 1.3 * px, d)) * burnt * step(0.5, t) * 0.6;
        col = mix(col, vec4(0.95, 0.80, 0.60, 1.0), l);
      }
      float flick = 0.72 + 0.56 * noise(at / 13.0 + vec2(uWind.w * 1.9, -uWind.w * 1.3)), deep = max(15.0, px * 2.3);
      float front = burnt * (1.0 - smoothstep(deep * 0.4, deep * 1.6, f.x)) * left, core = burnt * (1.0 - smoothstep(deep * 0.05, deep * 0.6, f.x)) * left;
      light += vec3(1.0, 0.33, 0.05) * front * flick + vec3(0.55, 0.5, 0.26) * core * flick;
      light += vec3(0.85, 0.24, 0.04) * exp(-abs(f.x) / (px * 3.0 + 9.0)) * left * 0.42 * smoothstep(0.05, 0.5, reach);
      // scattered embers until the fuel is used up; their size keeps to the screen, in steps
      float s = 10.0 * exp2(ceil(log2(max(1.0, px * 0.24))));
      light += vec3(1.0, 0.33, 0.07) * smoothstep(0.62, 0.86, noise(at / s + 3.3)) * smoothstep(0.3, 0.65, noise(at / s * 0.7 + uWind.w * 0.4)) * burnt * left * (1.0 - smoothstep(0.05, 0.95, f.y)) * 0.75;
    }
  }
  // smoke: whatever burns upwind of here, thinner and wider the further it has drifted
  if (uLook.z < 0.5) {
    vec2 dir = uWind.xy, side = vec2(-dir.y, dir.x);
    float len = 900.0 + 720.0 * min(uWind.z, 9.0), bend = (noise(at / 1500.0 - dir * uWind.w * 0.01) - 0.5) * 2.0, smoke = 0.0;
    for (int i = 0; i < 18; i++) {
      float s = (float(i) + 0.5) / 18.0, d = len * s * s;
      vec2 p = (at - dir * d + side * bend * d * 0.2) / uGrid.z / uGrid.xy, q = abs(p - 0.5);
      smoke += textureLod(uHot, p, s * 4.0).r * smoothstep(0.5, 0.49, max(q.x, q.y)) * (1.0 - s) * (0.35 + 5.0 * s);
    }
    if (smoke > 0.004) {
      vec2 u = at / 560.0 - dir * uWind.w * 0.05;
      float n = fbm(u), lit = clamp(0.5 + 3.0 * (n - fbm(u - 0.13)), 0.0, 1.0);
      float thick = (1.0 - exp(-smoke * 0.85 * smoothstep(0.2, 0.75, n))) * 0.8;
      vec3 grey = mix(vec3(0.36, 0.345, 0.335), vec3(0.80, 0.775, 0.74), lit);
      if (max(e.x, e.y) < 0.5) grey += vec3(0.42, 0.16, 0.03) * textureLod(uHot, vAt / uGrid.xy, 1.2).r;
      col = col * (1.0 - thick) + vec4(grey * thick, thick);
      light *= 1.0 - 0.4 * thick;
    }
  }
  o = vec4(col.rgb + light, col.a);
}`;

export class FireLayer implements CustomLayerInterface {
  readonly id = 'fire';
  readonly type = 'custom' as const;
  readonly renderingMode = '2d' as const;
  private map: MLMap | null = null;
  private prog: WebGLProgram | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private buf: WebGLBuffer | null = null;
  private tex: WebGLTexture[] = [];
  private at: Record<string, WebGLUniformLocation | null> = {};
  private pic: FirePicture | null = null;
  private time: Float32Array = new Float32Array(N); private known: Uint8Array = new Uint8Array(N); private stay = new Float32Array(N);
  private fresh = false; private heatAt = NaN; private alight = false;
  /** minute on the picture, the one the simulation is at, and how fast the first follows */
  private shown = 0; private goal = 0; private pace = 0; private told = 0; private last = 0;
  private start = performance.now(); private timer = 0; private hidden = false;
  private still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  /** the study area and its surroundings on the map: mercator x, y and the place in cells */
  private quad = [[-OUT, -OUT], [cols + OUT, -OUT], [-OUT, rows + OUT], [cols + OUT, rows + OUT]].map(([c, r]) => { const m = MercatorCoordinate.fromLngLat(cellCorner(r, c)); return [m.x, m.y, c, r]; });

  onAdd(map: MLMap, gl: WebGL2RenderingContext) {
    this.map = map;
    const shader = (type: number, src: string) => { const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader'); return s; };
    try {
      const p = gl.createProgram()!;
      gl.attachShader(p, shader(gl.VERTEX_SHADER, VERT)); gl.attachShader(p, shader(gl.FRAGMENT_SHADER, FRAG));
      gl.bindAttribLocation(p, 0, 'aClip'); gl.bindAttribLocation(p, 1, 'aAt'); gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'program');
      this.prog = p;
      for (const u of ['uCells', 'uOther', 'uHot', 'uGrid', 'uWind', 'uLook']) this.at[u] = gl.getUniformLocation(p, u);
    } catch (e) { console.warn('The fire cannot be drawn on the 2D map.', e); return; }
    this.vao = gl.createVertexArray(); this.buf = gl.createBuffer();
    gl.bindVertexArray(this.vao); gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 24, 16);
    gl.bindVertexArray(null);
    this.tex = [0, 1, 2].map((i) => {
      const t = gl.createTexture()!, soft = i === 2;
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, soft ? gl.LINEAR_MIPMAP_LINEAR : gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, soft ? gl.LINEAR : gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return t;
    });
    this.fresh = true;
  }

  onRemove(_map: MLMap, gl: WebGL2RenderingContext) {
    window.clearTimeout(this.timer); this.timer = 0;
    for (const t of this.tex) gl.deleteTexture(t);
    gl.deleteBuffer(this.buf); gl.deleteVertexArray(this.vao); gl.deleteProgram(this.prog);
    this.tex = []; this.prog = null; this.map = null;
  }

  /** What to show; null for no fire. While the simulation plays, the picture glides from step to step instead of jumping. */
  set(p: FirePicture | null) {
    const was = this.pic, now = performance.now(), before = this.goal;
    this.pic = p;
    if (p) {
      if (!was || this.still || p.minute < before || p.minute - before > 25) { this.shown = this.goal = p.minute; this.pace = 0; } else if (p.minute > before) {
        this.goal = p.minute; this.pace = (p.minute - this.shown) / Math.min(1.2, Math.max(0.05, (now - this.told) / 1000));
      }
      if (p.minute !== before || !was) this.told = now;
      this.fresh = true;
    }
    if (p || was) this.map?.triggerRepaint();
  }
  /** Flames and smoke rest while the 3D view covers the map. */
  cover(hidden: boolean) { this.hidden = hidden; if (!hidden) this.map?.triggerRepaint(); }

  private cells(gl: WebGL2RenderingContext, unit: number, arrival: ArrayLike<number>, keep: boolean) {
    const g = fillGaps(arrival, rows, cols), d = new Float32Array(N * 4), stay = this.pic!.stay;
    for (let k = 0; k < N; k++) { d[k * 4] = g.time[k]; d[k * 4 + 1] = g.known[k]; d[k * 4 + 2] = stay[k]; if (keep) this.stay[k] = stay[k]; }
    if (keep) { this.time = g.time; this.known = g.known; }
    gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, this.tex[unit]);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, cols, rows, 0, gl.RGBA, gl.FLOAT, d);
  }
  /** Where something burns at the moment, and how fiercely. */
  private heat(gl: WebGL2RenderingContext) {
    const d = new Uint8Array(N);
    this.alight = false; this.heatAt = this.shown;
    for (let k = 0; k < N; k++) {
      const a = this.shown - this.time[k], end = this.stay[k] * 1.15;
      if (!this.known[k] || a < 0 || a >= end) continue;
      d[k] = 255 * (a < 25 ? 1 : 0.4 * (1 - a / end) + 0.08); this.alight = true;
    }
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.tex[2]);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, cols, rows, 0, gl.RED, gl.UNSIGNED_BYTE, d);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.generateMipmap(gl.TEXTURE_2D);
  }

  render(gl: WebGL2RenderingContext, o: CustomRenderMethodInput) {
    const p = this.pic;
    if (!p || !this.prog || !this.map) return;
    const now = performance.now(), dt = Math.min(0.3, (now - this.last) / 1000), left = this.goal - this.shown;
    this.last = now;
    this.shown = this.pace <= 0 || left <= this.pace * dt ? this.goal : this.shown + this.pace * dt;
    if (this.fresh) { this.fresh = false; this.cells(gl, 0, p.arrival, true); if (p.other) this.cells(gl, 1, p.other, false); this.heatAt = NaN; }
    if (!(Math.abs(this.heatAt - this.shown) < 0.8)) this.heat(gl);

    // the corners are placed here, in double precision: the graphics card counts too coarsely for a whole earth
    const M = o.defaultProjectionData.mainMatrix as ArrayLike<number>, v = new Float32Array(24);
    this.quad.forEach(([x, y, c, r], i) => { for (let q = 0; q < 4; q++) v[i * 6 + q] = M[q] * x + M[4 + q] * y + M[12 + q]; v[i * 6 + 4] = c; v[i * 6 + 5] = r; });
    gl.useProgram(this.prog);
    gl.bindVertexArray(this.vao); gl.bindBuffer(gl.ARRAY_BUFFER, this.buf); gl.bufferData(gl.ARRAY_BUFFER, v, gl.DYNAMIC_DRAW);
    this.tex.forEach((t, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); });
    const a = ((p.from + 180) * Math.PI) / 180;
    gl.uniform1i(this.at.uCells, 0); gl.uniform1i(this.at.uOther, 1); gl.uniform1i(this.at.uHot, 2);
    gl.uniform4f(this.at.uGrid, cols, rows, cellMeters, this.shown);
    gl.uniform4f(this.at.uWind, Math.sin(a), -Math.cos(a), p.speed, this.still ? 0 : ((now - this.start) / 1000) % 3600);
    gl.uniform3f(this.at.uLook, Math.max(1, gl.drawingBufferWidth / Math.max(1, this.map.getCanvas().clientWidth)), p.every, p.other ? 1 : 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null); gl.activeTexture(gl.TEXTURE0);

    // flames and smoke move, at a pace that leaves the machine alone
    if (!this.timer && !this.hidden && (this.shown < this.goal || (this.alight && !this.still && !p.other))) this.timer = window.setTimeout(() => { this.timer = 0; if (!this.hidden) this.map?.triggerRepaint(); }, 45);
  }
}
