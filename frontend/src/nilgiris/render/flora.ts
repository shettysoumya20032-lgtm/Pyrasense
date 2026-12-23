// Trees and bushes. Close by they are real meshes made of bark tubes and photographed leafy branches; further away each
// one is a picture of itself, taken by the graphics card from 36 directions when the view opens and lit like the mesh.
import * as THREE from 'three';
import { isStone, PLANTS, plantsIn, STRIDE } from '../planting';
import { unpack, WIDTH, DEPTH, type Region } from '../region';
import { BURN } from './burn';
import { shader, type Frame } from './frame';
import { BUMP, HEAD, LIGHT } from './glsl';
import { cutLayers, Stack } from './maps';

const BARK = 10; // first bark layer; everything below is foliage
const VIEWS = 6;
const N = PLANTS.length;

/** How leaves take light: soft edge of the shade, sun shining through thin leaves, dark inside of the crown. */
export const LEAFY = /* glsl */ `
vec3 leafy(vec3 base, vec3 n, vec3 v, float ao, float thin, float lit, float open) {
  float nl = dot(n, uSun), wrap = 0.3 * thin, d = max(0.0, (nl + wrap) / (1.0 + wrap));
  float deep = mix(0.30, 1.0, smoothstep(0.02, 0.55, ao));
  float through = thin * (0.22 + 0.9 * pow(max(dot(-v, uSun), 0.0), 3.0)) * (0.35 + 0.65 * max(0.0, 0.5 - 0.5 * nl));
  vec3 amb = sky(n) * mix(0.16, 1.0, ao) * mix(0.45, 1.0, open);
  vec3 c = base * (uSunCol * d * lit * deep + amb);
  c += base * vec3(1.25, 1.3, 0.45) * uSunCol * through * lit * deep * 0.8;
  c += uSunCol * lit * deep * glint(n, v, uSun, 0.52, 0.035) * 0.28 * thin;
  return c;
}
// changes from picture to picture, so that the eye sees a blend instead of a pattern
float grain(vec2 p) { return fract(52.9829189 * fract(dot(p + 5.588238 * uStep, vec2(0.06711056, 0.00583715)))); }
`;

/** Tint from the satellite picture, so the wood has the colour it really has there. */
const TINT = /* glsl */ `
uniform sampler2D uGround;
vec3 landTint(vec2 p, float r) {
  vec3 m = textureLod(uGround, (p + vec2(${WIDTH / 2}.0, ${DEPTH / 2}.0)) / vec2(${WIDTH}.0, ${DEPTH}.0), 1.0).rgb * 0.5;
  vec3 k = clamp(m / vec3(0.037, 0.046, 0.025), 0.45, 2.1);
  float l = dot(k, vec3(0.3, 0.6, 0.1));
  k = mix(vec3(l), k, 0.8);
  return mix(vec3(1.0), k, 0.6) * (0.82 + 0.36 * r) * mix(vec3(1.0), vec3(1.10, 1.0, 0.92), fract(r * 7.31));
}
`;

/** What fire does to a plant. foot: its place in the region; r: a random number of its own. Sets how burnt it is, 0 to 1. */
const BURNT = /* glsl */ `
#ifdef FIRE
${BURN}
float gChar = 0.0;
vec4 gPaint = vec4(0.0);
bool scorch(vec2 foot, float r) {
  vec4 b = burnAt(foot);
  gPaint = dataAt(foot);
  // the fire runs under some trees without reaching their crowns
  gChar = smoothstep(0.0, 7.0, b.x + (r - 0.5) * 9.0) * mix(1.0, 0.45, step(0.82, fract(r * 5.37)));
  return b.z < 0.4;   // on a fire line
}
vec3 scorched(vec3 tint, float r) { return mix(tint, dot(tint, vec3(0.3, 0.6, 0.1)) * mix(vec3(1.34, 0.78, 1.02), vec3(0.86, 0.60, 0.58), fract(r * 9.1)) * 0.78, gChar); }
vec3 painted(vec3 tint) { return gPaint.a > 0.004 ? mix(tint, gPaint.rgb / gPaint.a * vec3(3.4, 2.7, 5.2), gPaint.a * 0.8) : tint; }
#endif
`;

const PLACE = /* glsl */ `
in vec4 position;  // place in the box, share of open sky
in vec4 normal;
in vec2 uv;
in vec4 aX;        // picture, phase, looseness, random
in vec4 iA;        // offset from the anchor, size
in vec4 iB;        // sin, cos, random, cover
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform vec3 uMin;
uniform vec3 uExt;
uniform vec3 uAnchor;
uniform vec4 uWind;  // direction, strength, time
uniform vec3 uEye;
uniform float uTall;  // height of the tree's lit crown; 0 for bushes
${BURNT}
vec3 place(out vec3 n, out vec3 t, out float layer) {
  vec3 p = (uMin + position.xyz * uExt) * iA.w;
  layer = floor(aX.x * 255.0 + 0.5);
  t = vec3(layer < ${BARK}.0 ? uv : uv * 32.0, layer);
  n = normalize(normal.xyz);
  n = vec3(n.x * iB.y + n.z * iB.x, n.y, n.z * iB.y - n.x * iB.x);
  p = vec3(p.x * iB.y + p.z * iB.x, p.y, p.z * iB.y - p.x * iB.x);
  vec3 at = uAnchor + iA.xyz;
#ifdef FIRE
  if (scorch(uEye.xz + at.xz, iB.z)) return at;
  if (gChar > 0.0) {
    // leaves are lost triangle by triangle; bushes and herbs are left as black stumps
    if (layer < ${BARK}.0 && aX.w < gChar * (uTall > 0.0 ? 0.35 + 0.55 * fract(iB.z * 3.7) : 0.78)) return at;
    if (uTall <= 0.0) p *= 1.0 - gChar * (0.45 + 0.3 * fract(iB.z * 3.7));
  }
#endif
  // gusts travel over the land; stems lean, twigs tremble
  float g = sin(dot(at.xz, uWind.xy) * 0.045 - uWind.w * 0.9 + iB.z * 1.7) * 0.5 + 0.5, up = max(p.y, 0.0);
  float lean = uWind.z * (0.35 + 0.65 * g) * up * up * 0.0011;
  p.xz += uWind.xy * lean + vec2(sin(uWind.w * 1.9 + iB.z * 40.0), cos(uWind.w * 1.6 + iB.z * 23.0)) * lean * 0.35;
  float f = aX.z * uWind.z * 0.05;
  p += vec3(sin(uWind.w * 5.1 + aX.y * 44.0), cos(uWind.w * 4.3 + aX.y * 61.0) * 0.8, sin(uWind.w * 4.7 + aX.y * 29.0)) * f * (0.4 + g);
  return at + p;
}
`;

const VERT = /* glsl */ `
${PLACE}
${TINT}
uniform vec4 uBand;  // fades in between x and y, out between z and w
out vec3 vRel;
out vec3 vNor;
out vec3 vUv;
out vec3 vTint;
out vec3 vK;         // open sky, share drawn when fading in, and out
#ifdef FIRE
out float vWarm;
#endif
void main() {
  float layer;
  vRel = place(vNor, vUv, layer);
  float d = length(uAnchor + iA.xyz);
  // neighbours keep light from the lower parts of a closed wood
  float low = smoothstep(-0.1, 0.75, uTall > 0.0 ? max(vRel.y - uAnchor.y - iA.y, 0.0) / (uTall * iA.w) : 0.3);
  vK = vec3(position.w * mix(1.0, low, iB.w * 0.8), smoothstep(uBand.x, uBand.y, d), 1.0 - smoothstep(uBand.z, uBand.w, d));
  vTint = layer < ${BARK}.0 ? landTint(uEye.xz + uAnchor.xz + iA.xz, iB.z) * (0.86 + 0.28 * aX.w) : (0.62 + 0.44 * iB.z) * mix(vec3(1.06, 1.0, 0.92), vec3(0.96, 1.0, 1.04), fract(iB.z * 7.31));
#ifdef FIRE
  float up = vRel.y - uAnchor.y - iA.y;
  if (layer < ${BARK}.0) vTint = painted(scorched(vTint, iB.z)); else vTint *= 1.0 - gChar * 0.88 * (1.0 - smoothstep(1.5, uTall > 0.0 ? 7.0 : 90.0, up));
  vWarm = fireLight(uEye.xz + uAnchor.xz + iA.xz) * (1.0 - smoothstep(4.0, 26.0, up) * 0.75);
#endif
  gl_Position = projectionMatrix * viewMatrix * vec4(vRel, 1.0);
}`;

const FRAG = /* glsl */ `
${LIGHT}
${BUMP}
${LEAFY}
uniform sampler2DArray uLeaf;
uniform sampler2DArray uLeafN;
uniform vec4 uClear;   // line of sight to the watched animal: direction from the eye, distance
uniform float uBody;   // its height
in vec3 vRel;
in vec3 vNor;
in vec3 vUv;
in vec3 vTint;
in vec3 vK;
#ifdef FIRE
in float vWarm;
#endif
out vec4 o;
void main() {
  float g = grain(gl_FragCoord.xy);
  if (g < 1.0 - vK.y || g > vK.z) discard;
  float dist = length(vRel);
  bool leaf = vUv.z < ${BARK - 0.5};
  // twigs right in front of the lens, or between it and the animal being followed, dissolve
  float shut = 1.0 - smoothstep(0.35, 1.1, dist);
  if (uClear.w > 0.0) {
    float along = clamp(dot(vRel, uClear.xyz), 0.0, uClear.w), part = along / uClear.w, r = 0.35 + uBody * 0.95 * part;
    vec3 q = vRel - uClear.xyz * along;
    // a stem goes from top to bottom, not just the piece that is in the way
    if (!leaf) q.y *= 0.12;
    shut = max(shut, (1.0 - smoothstep(r, r * 1.5 + 0.25, length(q))) * step(along, uClear.w - 0.35 * uBody));
  }
  if (shut > 0.0 && g < shut) discard;
  vec4 t = texture(uLeaf, vUv);
  float a = 1.0;
  if (leaf) {
    vec2 dx = dFdx(vUv.xy) * 1024.0, dy = dFdy(vUv.xy) * 1024.0;
    float lod = max(0.0, 0.5 * log2(max(dot(dx, dx), dot(dy, dy))));
    t.a *= 1.0 + lod * 0.24;
    a = clamp((t.a - 0.5) / max(fwidth(t.a), 0.0001) + 0.5, 0.0, 1.0);
    if (a < 0.03) discard;
  }
  vec3 m = texture(uLeafN, vUv).xyz, n = bump(normalize(vNor), vRel, vUv.xy, normalize(vec3((m.xy * 2.0 - 1.0) * vec2(1.0, -1.0) * (leaf ? 0.8 : 1.3), 1.0)));
  vec3 v = -vRel / dist, base = t.rgb * vTint;
  vec2 rs = relief(uEye.xz + vRel.xz);
  float lit = rs.r * cloudShade(uEye.xz + vRel.xz) * castShade(vRel, normalize(vNor));
  float ao = vK.x;
  vec3 c = leaf ? leafy(base, n, v, ao, m.z, lit, rs.g) : base * (uSunCol * max(dot(n, uSun), 0.0) * lit * mix(0.45, 1.0, ao) + sky(n) * mix(0.25, 1.0, ao) * mix(0.45, 1.0, rs.g));
#ifdef FIRE
  c += base * vec3(2.6, 0.86, 0.20) * vWarm * mix(0.45, 1.0, ao);
#endif
  o = vec4(haze(c, vRel), a);
}`;

const CAST_VERT = /* glsl */ `${PLACE} out vec3 vUv; void main() { vec3 n; float l; vec3 r = place(n, vUv, l); gl_Position = projectionMatrix * viewMatrix * vec4(r, 1.0); }`;
const CAST_FRAG = /* glsl */ `uniform sampler2DArray uLeaf; in vec3 vUv; out vec4 o; void main() { if (vUv.z < ${BARK - 0.5} && texture(uLeaf, vUv).a < 0.42) discard; o = vec4(1.0); }`;

/** Directions of the 36 pictures: a square folded over the upper half of a sphere. */
const OCTA = /* glsl */ `
vec2 toSquare(vec3 d) { d.y = max(d.y, 0.0); d /= abs(d.x) + d.y + abs(d.z); return vec2(d.x + d.z, d.x - d.z); }
vec3 fromSquare(vec2 e) { vec2 p = vec2(e.x + e.y, e.x - e.y) * 0.5; return normalize(vec3(p.x, 1.0 - abs(p.x) - abs(p.y), p.y)); }
void axes(vec3 d, out vec3 x, out vec3 y) { x = d.y > 0.999 ? vec3(1.0, 0.0, 0.0) : normalize(vec3(d.z, 0.0, -d.x)); y = cross(d, x); }
`;

const BAKE_VERT = /* glsl */ `
in vec4 position; in vec4 normal; in vec2 uv; in vec4 aX;
uniform vec3 uMin; uniform vec3 uExt; uniform vec4 uBall; uniform vec3 uX; uniform vec3 uY; uniform vec3 uZ;
out vec3 vUv; out vec4 vN; out float vR;
void main() {
  vec3 p = uMin + position.xyz * uExt - uBall.xyz;
  float layer = floor(aX.x * 255.0 + 0.5);
  vUv = vec3(layer < ${BARK}.0 ? uv : uv * 32.0, layer);
  vN = vec4(normalize(normal.xyz), position.w); vR = aX.w;
  gl_Position = vec4(dot(p, uX) / uBall.w, dot(p, uY) / uBall.w, -dot(p, uZ) / uBall.w * 0.98, 1.0);
}`;
const BAKE_FRAG = /* glsl */ `
uniform sampler2DArray uLeaf; uniform float uMode; in vec3 vUv; in vec4 vN; in float vR; out vec4 o;
void main() {
  vec4 t = texture(uLeaf, vUv);
  if (vUv.z < ${BARK - 0.5} && t.a < 0.4) discard;
  o = uMode < 0.5 ? vec4(sqrt(t.rgb * (0.86 + 0.28 * vR)), 1.0) : vec4(normalize(vN.xyz) * 0.5 + 0.5, 0.004 + 0.996 * vN.w);
}`;
const SHRINK_FRAG = /* glsl */ `
uniform sampler2D uSrc; uniform float uMode; uniform vec4 uEmpty; out vec4 o;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy) * 2; vec4 s = vec4(0.0); float n = 0.0;
  for (int j = 0; j < 2; j++) for (int i = 0; i < 2; i++) { vec4 q = texelFetch(uSrc, p + ivec2(i, j), 0); if (q.a > 0.0) { s += q; n += 1.0; } }
  // colour of the nearest leaves behind the edge, so that smaller copies stay clean
  if (n < 0.5) { vec4 e = vec4(0.0); float w = 0.0; for (int j = -3; j <= 3; j++) for (int i = -3; i <= 3; i++) { vec4 q = texelFetch(uSrc, p + ivec2(i, j) * 2, 0); if (q.a > 0.0) { e += q; w += 1.0; } } e = w > 0.0 ? e / w : uEmpty; o = uMode < 0.5 ? vec4(e.rgb, 0.0) : e; return; }
  s /= n; o = uMode < 0.5 ? vec4(s.rgb, n * 0.25) : s;
}`;

const CARD_VERT = /* glsl */ `
in vec2 position;
in vec4 iA;          // place in the tile, size
in vec4 iB;          // sin, cos, plant, random + cover
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform vec3 uOrigin;
uniform vec4 uBall[${N}];
uniform vec4 uBand;
uniform float uGrow;
uniform vec3 uEye;
${BURNT}
#ifdef CAST
uniform vec3 uSun;
#else
${TINT}
#ifdef FIRE
flat out float vWarm;
#endif
out vec3 vTint;
out vec3 vRel;
flat out vec4 vTurn;
out float vLow;
#endif
${OCTA}
flat out float vLayer;
flat out vec4 vCellA;
flat out vec2 vCellB;
flat out vec3 vW;
out vec4 vP;
out vec2 vQ;
flat out vec2 vFade;
void main() {
  int id = int(iB.z + 0.5);
  vec4 b = uBall[id];
  vec3 foot = uOrigin + iA.xyz;
  float d = length(foot), s = iA.w * uGrow;
  vFade = vec2(smoothstep(uBand.x, uBand.y, d), 1.0 - smoothstep(uBand.z, uBand.w, d));
  if (vFade.x <= 0.0 || vFade.y <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
#ifdef FIRE
  float own = fract(iB.w);
  if (scorch(uEye.xz + foot.xz, own)) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  if (b.w < 3.6) s *= 1.0 - gChar * (0.45 + 0.3 * fract(own * 3.7));
#endif
  float S = iB.x, C = iB.y;
  vec3 c = foot + vec3(b.x * C + b.z * S, b.y, b.z * C - b.x * S) * s;
#ifdef CAST
  vec3 e = uSun;
#else
  vec3 e = -normalize(c);
#endif
  vec3 l = vec3(e.x * C - e.z * S, max(e.y, 0.02), e.z * C + e.x * S);
  l = normalize(l);
  vec3 X, Y;
  axes(l, X, Y);
  vec3 q = X * position.x + Y * position.y;
  // the three pictures taken from the nearest directions
  vec2 g = (toSquare(l) * 0.5 + 0.5) * ${VIEWS - 1}.0, f = min(floor(g), vec2(${VIEWS - 2}.0)), r = g - f, B = r.x > r.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vW = r.x > r.y ? vec3(1.0 - r.x, r.x - r.y, r.y) : vec3(1.0 - r.y, r.y - r.x, r.x);
  vCellA = vec4(f, f + B); vCellB = f + 1.0;
  vec3 x, y;
  axes(fromSquare(vCellA.xy / ${VIEWS - 1}.0 * 2.0 - 1.0), x, y); vP.xy = vec2(dot(q, x), dot(q, y)) * 0.5 + 0.5;
  axes(fromSquare(vCellA.zw / ${VIEWS - 1}.0 * 2.0 - 1.0), x, y); vP.zw = vec2(dot(q, x), dot(q, y)) * 0.5 + 0.5;
  axes(fromSquare(vCellB / ${VIEWS - 1}.0 * 2.0 - 1.0), x, y); vQ = vec2(dot(q, x), dot(q, y)) * 0.5 + 0.5;
  vLayer = float(id);
  vec3 w = c + vec3(q.x * C + q.z * S, q.y, q.z * C - q.x * S) * b.w * s;
#ifndef CAST
  vRel = w;
  vTurn = vec4(S, C, floor(iB.w) / 15.0, 0.0);
  vLow = b.w < 3.6 ? 0.3 : (w.y - foot.y) / (b.w * s * 1.6); // bushes stand in the shade as a whole
  vTint = landTint(uEye.xz + foot.xz, fract(iB.w));
#ifdef FIRE
  vTint = painted(scorched(vTint, own) * mix(1.0, 0.30, gChar * step(b.w, 3.6)));
  vTurn.w = gChar * (b.w < 3.6 ? 0.25 : 0.10 + 0.22 * fract(own * 3.7));
  vWarm = fireLight(uEye.xz + foot.xz);
#endif
#endif
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
}`;

const CARD_FRAG = /* glsl */ `
#ifndef CAST
${LIGHT}
${LEAFY}
uniform sampler2DArray uCardN;
in vec3 vTint;
in vec3 vRel;
flat in vec4 vTurn;
in float vLow;
#ifdef FIRE
flat in float vWarm;
#endif
#endif
uniform sampler2DArray uCard;
flat in float vLayer;
flat in vec4 vCellA;
flat in vec2 vCellB;
flat in vec3 vW;
in vec4 vP;
in vec2 vQ;
flat in vec2 vFade;
out vec4 o;
vec3 spot(vec2 cell, vec2 p) { return vec3((cell + clamp(p, 0.006, 0.994)) / ${VIEWS}.0, vLayer); }
float whole(vec2 p) { return step(max(abs(p.x - 0.5), abs(p.y - 0.5)), 0.5); }
void main() {
  vec3 A = spot(vCellA.xy, vP.xy), B = spot(vCellA.zw, vP.zw), C = spot(vCellB, vQ);
  vec2 dx = dFdx(vP.xy) / ${VIEWS}.0, dy = dFdy(vP.xy) / ${VIEWS}.0;
  vec4 a = textureGrad(uCard, A, dx, dy), b = textureGrad(uCard, B, dx, dy), c = textureGrad(uCard, C, dx, dy);
  vec3 w = vW * vec3(a.a * whole(vP.xy), b.a * whole(vP.zw), c.a * whole(vQ));
  float cut = w.x + w.y + w.z;
#ifdef CAST
  if (cut < 0.42) discard;
  o = vec4(1.0);
#else
  float g = grain(gl_FragCoord.xy);
  if (cut < 0.02 || g < 1.0 - vFade.x || g > vFade.y) discard;
  float k = clamp((cut - 0.42 - vTurn.w) / max(fwidth(cut), 0.0001) + 0.5, 0.0, 1.0);  // burnt crowns are thinner
  if (k < 0.03) discard;
  vec3 col = (a.rgb * a.rgb * w.x + b.rgb * b.rgb * w.y + c.rgb * c.rgb * w.z) / cut;
  vec4 t = (textureGrad(uCardN, A, dx, dy) * w.x + textureGrad(uCardN, B, dx, dy) * w.y + textureGrad(uCardN, C, dx, dy) * w.z) / cut;
  vec3 n = normalize(t.xyz * 2.0 - 1.0);
  n = vec3(n.x * vTurn.y + n.z * vTurn.x, n.y, n.z * vTurn.y - n.x * vTurn.x);
  vec2 rs = relief(uEye.xz + vRel.xz);
  float lit = rs.r * cloudShade(uEye.xz + vRel.xz) * castShade(vRel, n);
  // neighbours keep light from the lower parts of a closed wood
  float low = mix(1.0, smoothstep(-0.1, 0.75, vLow), vTurn.z * 0.8), ao = t.w * low;
  float bark = smoothstep(0.02, 0.0, col.g - max(col.r, col.b) * 0.98);
  vec3 L = leafy(col * mix(vTint, vec3(0.9), bark), n, normalize(-vRel), ao, 1.0 - bark, lit * mix(0.35, 1.0, low), rs.g);
#ifdef FIRE
  L += col * vTint * vec3(2.6, 0.86, 0.20) * vWarm * mix(1.0, 0.35, clamp(vLow, 0.0, 1.0)) * ao;
#endif
  o = vec4(haze(L, vRel), k);
#endif
}`;

interface Mesh2 { mesh: THREE.Mesh; geo: THREE.InstancedBufferGeometry; a: THREE.InstancedBufferAttribute; b: THREE.InstancedBufferAttribute; n: number; cap: number }
interface Kind { min: number[]; ext: number[]; ball: THREE.Vector4; lods: THREE.BufferGeometry[]; near: Mesh2[]; cast: Mesh2 }
interface Tile { x: number; z: number; d: Float32Array; mesh: THREE.Mesh; cast: THREE.Mesh; geo: THREE.InstancedBufferGeometry; n: number; far: number }

export interface FloraOptions {
  base: string;
  /** pixels of one tree picture */
  shot: number;
  /** metres: full mesh, simple mesh, then pictures up to far */
  trees: [number, number, number];
  bushes: [number, number, number];
  tea: [number, number, number];
  anisotropy: number;
  /** half-size leaf pictures for small graphics cards */
  small?: boolean;
  /** plants burn (render/burn.ts) */
  fire?: boolean;
}

/** One kind of planting: trees or bushes, cut into square tiles that are filled as the eye moves. */
class Layer {
  readonly tiles = new Map<string, Tile>();
  readonly group = new THREE.Group();
  readonly casters = new THREE.Group();
  constructor(readonly name: 'trees' | 'bushes' | 'tea', readonly size: number, readonly band: [number, number, number], readonly mat: THREE.RawShaderMaterial, readonly castMat: THREE.RawShaderMaterial, private quad: THREE.BufferGeometry) {}

  private make(region: Region, i: number, j: number): Tile {
    const s = this.size, x = i * s, z = j * s, d = plantsIn(region, this.name, x, z, s), n = d.length / STRIDE;
    // the most important ones first, so that a distant tile can be thinned by drawing fewer
    const order = Array.from({ length: n }, (_, k) => k).sort((p, q) => d[p * STRIDE + 7] - d[q * STRIDE + 7]);
    const a = new Float32Array(n * 4), b = new Float32Array(n * 4);
    order.forEach((k, m) => {
      const o = k * STRIDE;
      a[m * 4] = d[o] - x; a[m * 4 + 1] = d[o + 1]; a[m * 4 + 2] = d[o + 2] - z; a[m * 4 + 3] = d[o + 3];
      b[m * 4] = Math.sin(d[o + 4]); b[m * 4 + 1] = Math.cos(d[o + 4]); b[m * 4 + 2] = d[o + 5]; b[m * 4 + 3] = Math.round(region.cover(d[o], d[o + 2]) * 15) + d[o + 6] * 0.99;
    });
    for (let k = 0; k < n; k++) d[k * STRIDE + 7] = region.cover(d[k * STRIDE], d[k * STRIDE + 2]); // the order is known now; how closed the wood is will be needed
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', this.quad.getAttribute('position')); geo.setIndex(this.quad.getIndex());
    geo.setAttribute('iA', new THREE.InstancedBufferAttribute(a, 4)); geo.setAttribute('iB', new THREE.InstancedBufferAttribute(b, 4));
    geo.instanceCount = n;
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    const mk = (m: THREE.Material, into: THREE.Group) => {
      const q = new THREE.Mesh(geo, m);
      q.frustumCulled = false; q.matrixAutoUpdate = false; q.visible = false;
      q.onBeforeRender = () => { const u = (m as THREE.RawShaderMaterial).uniforms; (u.uOrigin.value as THREE.Vector3).copy(q.userData.at as THREE.Vector3); u.uGrow.value = q.userData.grow as number; (m as THREE.RawShaderMaterial).uniformsNeedUpdate = true; };
      q.userData = { at: new THREE.Vector3(), grow: 1 };
      into.add(q);
      return q;
    };
    return { x, z, d, geo, n, far: 0, mesh: mk(this.mat, this.group), cast: mk(this.castMat, this.casters) };
  }
  private drop(k: string, t: Tile) {
    this.group.remove(t.mesh); this.casters.remove(t.cast);
    t.geo.deleteAttribute('position'); t.geo.setIndex(null); // shared with the others
    t.geo.dispose();
    this.tiles.delete(k);
  }

  /** Fills missing tiles, nearest first, for at most ms milliseconds. Returns how many are still missing. */
  fill(region: Region, eye: THREE.Vector3, ms: number): number {
    const s = this.size, R = this.band[2] + s * 0.2, i0 = Math.floor((eye.x - R) / s), i1 = Math.floor((eye.x + R) / s), j0 = Math.floor((eye.z - R) / s), j1 = Math.floor((eye.z + R) / s);
    const above = eye.y - region.base(eye.x, eye.z).y;
    const want: [number, number, number][] = [];
    if (above < this.band[2]) for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = i * s, z = j * s;
      if (x + s < -WIDTH / 2 || x > WIDTH / 2 || z + s < -DEPTH / 2 || z > DEPTH / 2) continue;
      const d = Math.hypot(Math.max(x - eye.x, 0, eye.x - x - s), Math.max(z - eye.z, 0, eye.z - z - s));
      if (d < this.band[2] && !this.tiles.has(`${i},${j}`)) want.push([d, i, j]);
    }
    want.sort((a, b) => a[0] - b[0]);
    const t0 = performance.now();
    let done = 0;
    for (const [, i, j] of want) { this.tiles.set(`${i},${j}`, this.make(region, i, j)); done++; if (performance.now() - t0 > ms) break; }
    for (const [k, t] of this.tiles) if (Math.hypot(t.x + s / 2 - eye.x, t.z + s / 2 - eye.z) > this.band[2] + s * 1.6) this.drop(k, t);
    return want.length - done;
  }

  /** Decides which tiles are drawn as pictures this frame. */
  show(eye: THREE.Vector3, frustum: THREE.Frustum, box: THREE.Box3, castTo: number) {
    const s = this.size, [, mid, far] = this.band;
    for (const t of this.tiles.values()) {
      const dx = Math.max(t.x - eye.x, 0, eye.x - t.x - s), dz = Math.max(t.z - eye.z, 0, eye.z - t.z - s), d = Math.hypot(dx, dz), out = Math.hypot(Math.max(Math.abs(t.x - eye.x), Math.abs(t.x + s - eye.x)), Math.max(Math.abs(t.z - eye.z), Math.abs(t.z + s - eye.z)));
      box.min.set(t.x - eye.x, -eye.y, t.z - eye.z); box.max.set(t.x + s - eye.x, 2700 - eye.y, t.z + s - eye.z);
      const share = d > far * 0.62 ? 0.5 : d > far * 0.4 ? 0.72 : 1;
      t.mesh.visible = t.n > 0 && d < far && Math.hypot(out, eye.y) > mid * 0.8 && frustum.intersectsBox(box);
      t.cast.visible = t.n > 0 && d < castTo;
      (t.mesh.userData.at as THREE.Vector3).set(t.x - eye.x, -eye.y, t.z - eye.z); (t.cast.userData.at as THREE.Vector3).copy(t.mesh.userData.at as THREE.Vector3);
      t.mesh.userData.grow = share === 1 ? 1 : share > 0.6 ? 1.1 : 1.24;
      t.mesh.renderOrder = 10 + Math.min(9, Math.floor((d / far) * 10));
      t.geo.instanceCount = Math.ceil(t.n * share);
    }
  }
  dispose() { for (const [k, t] of [...this.tiles]) this.drop(k, t); }
}

export class Flora {
  readonly scene = new THREE.Group();
  /** shadow throwers close to the eye (meshes) and further out (pictures) */
  readonly castNear = new THREE.Group();
  readonly castFar = new THREE.Group();
  private frame: Frame;
  private region: Region;
  private o: FloraOptions;
  private kinds: Kind[] = [];
  private leaf: Stack | null = null;
  private leafN: Stack | null = null;
  private card: Stack | null = null;
  private cardN: Stack | null = null;
  private layers: Layer[] = [];
  private quad = new THREE.BufferGeometry();
  private anchor = { value: new THREE.Vector3() };
  readonly wind = { value: new THREE.Vector4(0.8, 0.6, 1, 0) };
  /** kept free of branches: direction to the watched animal and its distance; w = 0 switches it off */
  readonly clear = { value: new THREE.Vector4(0, 0, -1, 0) };
  /** height of the watched animal */
  readonly body = { value: 1 };
  /** animals near the eye, which press bushes down: x, z (relative to the eye), half width, ... */
  guests: number[] = [];
  private frustum = new THREE.Frustum();
  private box = new THREE.Box3();
  private ball = new THREE.Sphere();
  private mats: THREE.Material[] = [];
  missing = 0;
  drawn = 0;

  constructor(frame: Frame, region: Region, o: FloraOptions) {
    this.frame = frame; this.region = region; this.o = o;
    this.quad.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]), 2));
    this.quad.setIndex([0, 1, 2, 0, 2, 3]);
  }

  async load(r: THREE.WebGLRenderer, ground: THREE.IUniform) {
    const b = `${this.o.base}plants/`, S = 1024, layers = 15;
    const [raw, col, nor] = await Promise.all([unpack(`${b}plants.bin`), cutLayers(`${b}leaf.webp`, S, layers), cutLayers(`${b}leafn.webp`, S / 2, layers)]);
    this.leaf = new Stack(S, S, layers, { srgb: true, aniso: this.o.anisotropy, repeat: true });
    this.leafN = new Stack(S / 2, S / 2, layers, { aniso: Math.min(4, this.o.anisotropy), repeat: true });
    col.forEach((x, i) => { this.leaf!.put(r, i, [x]); x.close(); });
    nor.forEach((x, i) => { this.leafN!.put(r, i, [x]); x.close(); });
    this.leaf.shrink(r); this.leafN.shrink(r);
    this.parse(raw);
    this.bake(r);
    this.build(ground);
  }

  private parse(raw: Uint8Array) {
    const hl = new DataView(raw.buffer, raw.byteOffset).getUint32(0, true), h = JSON.parse(new TextDecoder().decode(raw.subarray(4, 4 + hl))) as { plants: Record<string, { min: number[]; ext: number[]; lod: [number, number, number][] }> };
    let at = 4 + hl;
    const got = new Map<string, Kind>();
    for (const [id, m] of Object.entries(h.plants)) {
      const lods = m.lod.map(([nv, ni, w]) => {
        const v = raw.subarray(at, at + nv * 20), d = new DataView(v.buffer, v.byteOffset, v.byteLength);
        at += nv * 20;
        const p = new Uint16Array(nv * 4), n = new Int8Array(nv * 4), u = new Uint16Array(nv * 2), x = new Uint8Array(nv * 4);
        for (let i = 0; i < nv; i++) {
          const o = i * 20;
          for (let c = 0; c < 4; c++) { p[i * 4 + c] = d.getUint16(o + c * 2, true); n[i * 4 + c] = d.getInt8(o + 8 + c); x[i * 4 + c] = v[o + 16 + c]; }
          u[i * 2] = d.getUint16(o + 12, true); u[i * 2 + 1] = d.getUint16(o + 14, true);
        }
        const bytes = ni * w, ib = raw.slice(at, at + bytes);
        at += bytes + ((4 - (bytes % 4)) % 4);
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(p, 4, true)); g.setAttribute('normal', new THREE.BufferAttribute(n, 4, true)); g.setAttribute('uv', new THREE.BufferAttribute(u, 2, true)); g.setAttribute('aX', new THREE.BufferAttribute(x, 4, true));
        g.setIndex(new THREE.BufferAttribute(w === 4 ? new Uint32Array(ib.buffer) : new Uint16Array(ib.buffer), 1));
        return g;
      });
      // smallest ball round the plant, for its pictures and for culling
      const g = lods[0].getAttribute('position'), c = m.min.map((v, i) => v + m.ext[i] / 2);
      let r = 0;
      for (let i = 0; i < g.count; i += 3) r = Math.max(r, Math.hypot(m.min[0] + g.getX(i) * m.ext[0] - c[0], m.min[1] + g.getY(i) * m.ext[1] - c[1], m.min[2] + g.getZ(i) * m.ext[2] - c[2]));
      got.set(id, { min: m.min, ext: m.ext, ball: new THREE.Vector4(c[0], c[1], c[2], r * 1.01), lods, near: [], cast: null as unknown as Mesh2 });
    }
    this.kinds = PLANTS.map((id) => { const k = got.get(id); if (!k) throw new Error(`plant ${id} is missing`); return k; });
  }

  /** Takes the pictures: every plant from 36 directions. */
  private bake(r: THREE.WebGLRenderer) {
    const S = this.o.shot * VIEWS, gl = r.getContext() as WebGL2RenderingContext;
    this.card = new Stack(S, S, N, { aniso: 2 }); this.cardN = new Stack(S, S, N, { aniso: 1 });
    const big = new THREE.WebGLRenderTarget(S * 2, S * 2, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }), small = new THREE.WebGLRenderTarget(S, S, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false });
    const u = { uMin: { value: new THREE.Vector3() }, uExt: { value: new THREE.Vector3() }, uBall: { value: new THREE.Vector4() }, uX: { value: new THREE.Vector3() }, uY: { value: new THREE.Vector3() }, uZ: { value: new THREE.Vector3() }, uLeaf: { value: this.leaf!.tex }, uMode: { value: 0 } };
    const mat = new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: HEAD + BAKE_VERT, fragmentShader: HEAD + BAKE_FRAG, uniforms: u, side: THREE.DoubleSide });
    const shrink = new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: `${HEAD}in vec2 position; void main() { gl_Position = vec4(position, 0.0, 1.0); }`, fragmentShader: HEAD + SHRINK_FRAG, uniforms: { uSrc: { value: big.texture }, uMode: u.uMode, uEmpty: { value: new THREE.Vector4() } }, depthTest: false, depthWrite: false });
    const mesh = new THREE.Mesh(this.quad, mat), scene = new THREE.Scene(), cam = new THREE.Camera(), flat = new THREE.Mesh(this.quad, shrink), fs = new THREE.Scene();
    mesh.frustumCulled = flat.frustumCulled = false; scene.add(mesh); fs.add(flat);
    for (const g of [this.quad, ...this.kinds.map((k) => k.lods[0])]) g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    const before = r.getRenderTarget(), auto = r.autoClear, alpha = r.getClearAlpha(), colour = r.getClearColor(new THREE.Color());
    r.autoClear = false; r.setClearColor(0, 0);
    const d = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    this.kinds.forEach((k, id) => {
      mesh.geometry = k.lods[0];
      u.uMin.value.fromArray(k.min); u.uExt.value.fromArray(k.ext); u.uBall.value.copy(k.ball);
      for (let mode = 0; mode < 2; mode++) {
        u.uMode.value = mode;
        (shrink.uniforms.uEmpty.value as THREE.Vector4).set(mode ? 0.5 : 0.26, mode ? 1 : 0.28, mode ? 0.5 : 0.16, mode ? 0.4 : 0);
        r.setRenderTarget(big); r.clear();
        for (let j = 0; j < VIEWS; j++) for (let i = 0; i < VIEWS; i++) {
          const ex = (i / (VIEWS - 1)) * 2 - 1, ey = (j / (VIEWS - 1)) * 2 - 1, px = (ex + ey) / 2, pz = (ex - ey) / 2;
          d.set(px, 1 - Math.abs(px) - Math.abs(pz), pz).normalize();
          u.uZ.value.copy(d);
          if (d.y > 0.999) u.uX.value.set(1, 0, 0); else u.uX.value.crossVectors(up, d).normalize();
          u.uY.value.crossVectors(d, u.uX.value);
          big.viewport.set(i * this.o.shot * 2, j * this.o.shot * 2, this.o.shot * 2, this.o.shot * 2);
          big.scissor.copy(big.viewport); big.scissorTest = true;
          r.setRenderTarget(big);
          r.render(scene, cam);
        }
        big.viewport.set(0, 0, S * 2, S * 2); big.scissorTest = false;
        r.setRenderTarget(small); r.clear(); r.render(fs, cam);
        // copy into the layer of this plant
        const t = mode ? this.cardN! : this.card!;
        r.initTexture(t.tex);
        r.setRenderTarget(small);
        r.state.activeTexture(gl.TEXTURE0);
        r.state.bindTexture(gl.TEXTURE_2D_ARRAY, (r.properties.get(t.tex) as { __webglTexture: WebGLTexture }).__webglTexture);
        gl.copyTexSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, id, 0, 0, S, S);
        r.state.unbindTexture();
      }
    });
    this.card.shrink(r); this.cardN.shrink(r);
    // small copies of neighbouring pictures would run into each other
    r.setRenderTarget(before); r.autoClear = auto; r.setClearColor(colour, alpha);
    big.dispose(); small.dispose(); mat.dispose(); shrink.dispose();
  }

  private build(ground: THREE.IUniform) {
    const f = this.frame, leaf = { uLeaf: { value: this.leaf!.tex }, uLeafN: { value: this.leafN!.tex } }, balls = this.kinds.map((k) => k.ball);
    const defines: Record<string, string> = this.o.fire ? { FIRE: '' } : {};
    const small = new Set(['bush_a', 'bush_b', 'fern', 'rock_a', 'rock_b', 'log']), bandOf = (id: string) => (id === 'tea' ? this.o.tea : small.has(id) ? this.o.bushes : this.o.trees);
    const inst = (g: THREE.BufferGeometry, m: THREE.Material, into: THREE.Group, cap: number): Mesh2 => {
      const geo = new THREE.InstancedBufferGeometry();
      geo.index = g.index;
      for (const k in g.attributes) geo.setAttribute(k, g.attributes[k]);
      const a = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute, b = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute;
      geo.setAttribute('iA', a); geo.setAttribute('iB', b); geo.instanceCount = 0;
      geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
      const mesh = new THREE.Mesh(geo, m);
      mesh.frustumCulled = false; mesh.matrixAutoUpdate = false; mesh.visible = false;
      into.add(mesh); this.mats.push(m);
      return { mesh, geo, a, b, n: 0, cap };
    };
    this.kinds.forEach((k, i) => {
      const [d0, d1] = bandOf(PLANTS[i]), u = { ...leaf, uMin: { value: new THREE.Vector3().fromArray(k.min) }, uExt: { value: new THREE.Vector3().fromArray(k.ext) }, uAnchor: this.anchor, uWind: this.wind, uGround: ground, uClear: this.clear, uBody: this.body, uTall: { value: small.has(PLANTS[i]) || PLANTS[i] === 'tea' ? 0 : k.ball.w * 1.6 } };
      const near = (band: number[]) => shader(f, VERT, FRAG, { ...u, uBand: { value: new THREE.Vector4().fromArray(band) } }, { side: THREE.DoubleSide, alphaToCoverage: true, defines });
      k.near = [inst(k.lods[0], near([-2, -1, d0 * 0.86, d0]), this.scene, 384), inst(k.lods[1], near([d0 * 0.86, d0, d1 * 0.88, d1]), this.scene, 3072)];
      k.near.forEach((m, l) => { m.mesh.renderOrder = l + 1; });
      k.cast = inst(k.lods[1], shader(f, CAST_VERT, CAST_FRAG, u, { side: THREE.DoubleSide, defines }), this.castNear, 1536);
    });
    const mk = (band: [number, number, number], cast: boolean) => {
      const m = shader(f, CARD_VERT, CARD_FRAG, { uCard: { value: this.card!.tex }, uCardN: { value: this.cardN!.tex }, uGround: ground, uBall: { value: balls }, uOrigin: { value: new THREE.Vector3() }, uGrow: { value: 1 }, uBand: { value: cast ? new THREE.Vector4(-2, -1, 1e8, 2e8) : new THREE.Vector4(band[1] * 0.88, band[1], band[2] * 0.86, band[2]) } }, { side: THREE.DoubleSide, alphaToCoverage: !cast, defines: cast ? { CAST: '', ...defines } : defines });
      this.mats.push(m);
      return m;
    };
    this.layers = [new Layer('trees', 384, this.o.trees, mk(this.o.trees, false), mk(this.o.trees, true), this.quad), new Layer('bushes', 192, this.o.bushes, mk(this.o.bushes, false), mk(this.o.bushes, true), this.quad), new Layer('tea', 64, this.o.tea, mk(this.o.tea, false), mk(this.o.tea, true), this.quad)];
    for (const l of this.layers) { this.scene.add(l.group); this.castFar.add(l.casters); }
  }

  /** ms: time that may be spent on planting new ground this frame. castNear and castFar: how far shadow throwers are needed. */
  update(cam: THREE.PerspectiveCamera, ms: number, castNear: number, castFar: number) {
    if (!this.layers.length) return;
    const eye = this.frame.eye;
    this.frustum.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse), cam.coordinateSystem);
    this.missing = 0;
    for (const k of this.kinds) for (const m of [...k.near, k.cast]) m.n = 0;
    this.anchor.value.set(0, 0, 0); // lists are rebuilt every frame, already relative to the eye
    this.drawn = 0;
    for (const l of this.layers) {
      this.missing += l.fill(this.region, eye, ms / this.layers.length);
      l.show(eye, this.frustum, this.box, castFar);
      const [d0, d1] = l.band, s = l.size, G = this.guests, soft = l.name !== 'trees' && G.length > 0;
      for (const t of l.tiles.values()) {
        if (Math.hypot(Math.max(t.x - eye.x, 0, eye.x - t.x - s), Math.max(t.z - eye.z, 0, eye.z - t.z - s)) > d1) continue;
        const D = t.d;
        for (let o = 0; o < D.length; o += STRIDE) {
          const x = D[o] - eye.x, z = D[o + 2] - eye.z, y = D[o + 1] - eye.y, d = Math.sqrt(x * x + y * y + z * z);
          if (d > d1) continue;
          const k = this.kinds[D[o + 5]], S = Math.sin(D[o + 4]), C = Math.cos(D[o + 4]);
          let sc = D[o + 3];
          if (soft && d < 70 && !isStone(D[o + 5])) for (let g = 0; g < G.length; g += 3) { const q = Math.hypot(x - G[g], z - G[g + 1]) - G[g + 2]; if (q < 0.9) { const t = Math.max(0, q / 0.9); sc *= 0.3 + 0.7 * t * t * (3 - 2 * t); } }
          const put = (m: Mesh2) => { if (m.n >= m.cap) return; const q = m.n++ * 4, a = m.a.array as Float32Array, b = m.b.array as Float32Array; a[q] = x; a[q + 1] = y; a[q + 2] = z; a[q + 3] = sc; b[q] = S; b[q + 1] = C; b[q + 2] = D[o + 6]; b[q + 3] = D[o + 7]; };
          if (d < castNear) put(k.cast);
          this.ball.center.set(x, y + k.ball.y * sc, z); this.ball.radius = k.ball.w * sc + 0.5;
          if (!this.frustum.intersectsSphere(this.ball)) continue;
          if (d < d0) put(k.near[0]);
          if (d > d0 * 0.86) put(k.near[1]);
        }
      }
    }
    for (const k of this.kinds) for (const m of [...k.near, k.cast]) {
      m.mesh.visible = m.n > 0; m.geo.instanceCount = m.n; this.drawn += m.n;
      if (!m.n) continue;
      for (const a of [m.a, m.b]) { a.clearUpdateRanges(); a.addUpdateRange(0, m.n * 4); a.needsUpdate = true; }
    }
  }

  dispose() {
    for (const l of this.layers) l.dispose();
    for (const k of this.kinds) { for (const g of k.lods) g.dispose(); for (const m of [...k.near, k.cast]) m.geo.dispose(); }
    for (const m of this.mats) m.dispose();
    for (const s of [this.leaf, this.leafN, this.card, this.cardN]) s?.dispose();
    this.quad.dispose();
  }
}
