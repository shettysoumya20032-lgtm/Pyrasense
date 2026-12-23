// The ground of the whole district, from a few centimetres to a hundred kilometres away. One grid patch is drawn many
// times, finer near the eye (CDLOD: neighbouring sizes melt into each other, so there are no cracks or jumps).
// Heights come from the elevation model, colours from satellite pictures, close-up detail from photographed materials.
import * as THREE from 'three';
import { DEPTH, HX, HZ, KX, KZ, MICRO, WIDTH, type Region } from '../region';
import { BURN } from './burn';
import { BUMP, HEAD, LIGHT } from './glsl';
import { picture, shader, type Frame } from './frame';
import { cutLayers, fetchBlob, Stack, withSizes } from './maps';
import { SKY } from './sky';

const ROOT = 30720, LEVELS = 11, CELLS = 32, TILE = 7680, TX = 12, TZ = 8;
const REACH = 2.7;

/** Same height function as Region.height, for the graphics card. */
export const HEIGHT = /* glsl */ `
uniform sampler2D uHeights;
uniform sampler2D uMicro;
uniform sampler2D uShore;
vec3 baseHeight(vec2 p) {
  vec2 q = (p + vec2(${WIDTH / 2}.0, ${DEPTH / 2}.0)) / 30.0 - 0.5, c = floor(q), f = q - c, f2 = f * f, f3 = f2 * f;
  ivec2 o = ivec2(c), hi = ivec2(${HX - 1}, ${HZ - 1});
  vec2 w[4] = vec2[4]((1.0 - 3.0 * f + 3.0 * f2 - f3) / 6.0, (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0, (1.0 + 3.0 * f + 3.0 * f2 - 3.0 * f3) / 6.0, f3 / 6.0);
  vec2 d[4] = vec2[4]((-1.0 + 2.0 * f - f2) * 0.5, (-4.0 * f + 3.0 * f2) * 0.5, (1.0 + 2.0 * f - 3.0 * f2) * 0.5, f2 * 0.5);
  vec3 r = vec3(0.0);
  for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) {
    float h = texelFetch(uHeights, clamp(o + ivec2(i - 1, j - 1), ivec2(0), hi), 0).r;
    r += h * vec3(w[i].x * w[j].y, d[i].x * w[j].y, w[i].x * d[j].y);
  }
  return vec3(r.x, r.yz / 30.0);
}
float shoreAt(vec2 p) { return textureLod(uShore, (p + vec2(${WIDTH / 2}.0, ${DEPTH / 2}.0)) / vec2(${WIDTH}.0, ${DEPTH}.0), 0.0).r * 127.5 - 64.0; }
float bumpAt(vec2 p, vec2 slope) {
  float dry = clamp((-shoreAt(p) - 2.0) / 26.0, 0.0, 1.0);
  vec2 q = mod(p, ${MICRO}.0), c = floor(q), f = q - c; ivec2 o = ivec2(c), n = (o + 1) % ${MICRO}; o %= ${MICRO};
  float a = mix(texelFetch(uMicro, o, 0).r, texelFetch(uMicro, ivec2(n.x, o.y), 0).r, f.x), b = mix(texelFetch(uMicro, ivec2(o.x, n.y), 0).r, texelFetch(uMicro, n, 0).r, f.x);
  return mix(a, b, f.y) * min(1.7, 0.28 + 1.5 * length(slope)) * dry * dry * (3.0 - 2.0 * dry);
}
`;

const VERT = /* glsl */ `
in vec2 position;
in vec4 aPlace;  // corner relative to the eye (x, z), size, morph start
in vec4 aWhere;  // corner in the region (x, z), colour tile, morph end
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform float uBase;
uniform float uTop;
${HEIGHT}
out vec3 vRel;
out vec2 vPos;
flat out float vTile;
out vec2 vTileUv;
out float vMicro;
void main() {
  vec2 p = position, d = aPlace.xy + p * aPlace.z;
  // first guess of the distance from the smooth height, then slide odd vertices onto the coarser grid
  float y0 = texture(uHeights, (aWhere.xy + p * aPlace.z + vec2(${WIDTH / 2}.0, ${DEPTH / 2}.0)) / vec2(${WIDTH}.0, ${DEPTH}.0)).r - uBase;
  float e = length(vec3(d, y0)), k = clamp((e - aPlace.w) / (aWhere.w - aPlace.w), 0.0, 1.0);
  p -= fract(p * ${CELLS / 2}.0) / ${CELLS / 2}.0 * k;
  // the far side of a patch can already lie in the next coarser ring
  if (aPlace.w * 2.0 < uTop) p -= fract(p * ${CELLS / 4}.0) / ${CELLS / 4}.0 * clamp((e - aPlace.w * 2.0) / ((aWhere.w - aPlace.w) * 2.0), 0.0, 1.0);
  vec2 w = aWhere.xy + p * aPlace.z;
  vec3 h = baseHeight(w);
  d = aPlace.xy + p * aPlace.z;
  float far = length(vec3(d, h.x - uBase));
  vMicro = 1.0 - smoothstep(170.0, 420.0, far);
  float y = h.x + (vMicro > 0.0 ? bumpAt(w, h.yz) * vMicro : 0.0);
  vRel = vec3(d.x, y - uBase, d.y);
  vPos = w;
  vTile = aWhere.z;
  // position inside the 7.68 km colour tile, found from the patch corner so that edges stay on their own tile
  vec2 corner = floor((aWhere.xy + aPlace.z * 0.5) / ${TILE}.0) * ${TILE}.0;
  vTileUv = (w - corner) / ${TILE}.0;
  gl_Position = projectionMatrix * viewMatrix * vec4(vRel, 1.0);
}`;

const FRAG = /* glsl */ `
${LIGHT}
${BUMP}
${SKY}
uniform sampler2D uGround;
uniform sampler2DArray uTiles;
uniform sampler2D uNormals;
uniform sampler2D uShore;       // r: metres from the shore, g: ground kind
uniform sampler2DArray uMat;    // colour
uniform sampler2DArray uMatN;   // surface direction, height in blue
uniform vec3 uMatAvg[10];
uniform vec2 uFine;             // eye position modulo the detail repeat
uniform float uDetail;
uniform float uTurf;            // how far grass is drawn, metres
uniform float uCanopy;          // how far drawn trees reach; past it the ground shows the crowns itself
uniform float uPixel;           // width of a pixel one metre away
#ifdef FIRE
${BURN}
#endif
in vec3 vRel;
in vec2 vPos;
flat in float vTile;
in vec2 vTileUv;
in float vMicro;
out vec4 o;

// which photographed material lies where: two per ground kind, mixed in patches
//                       water town field tea hgrass dgrass scrub dry moist everg shola gum pine shade river rock
const float FIRST[16] = float[16](6., 4., 7., 1., 2., 3., 3., 0., 0., 1., 1., 0., 0., 1., 6., 5.);
const float SECOND[16] = float[16](6., 7., 3., 7., 3., 4., 4., 4., 1., 0., 2., 1., 2., 7., 1., 4.);
const float TURF[16] = float[16](0., .4, .6, 0., 1., 1., .6, .7, .4, .2, .2, .3, .3, .4, .4, .1);
const float WOOD[16] = float[16](0., 0., 0., .15, 0., 0., .1, .85, 1., 1., 1., 1., 1., .8, 1., 0.);

void main() {
  float dist = length(vRel);
  vec3 v = -vRel / dist;
  vec2 uv = (vPos + vec2(${WIDTH / 2}.0, ${DEPTH / 2}.0)) / vec2(${WIDTH}.0, ${DEPTH}.0);
  vec3 macro = texture(uGround, uv).rgb;
  if (vTile >= 0.0) {
    vec2 t = (vTileUv * 768.0 + 4.0) / 776.0;
    vec3 fine = textureGrad(uTiles, vec3(t, vTile), dFdx(vTileUv) * 0.99, dFdy(vTileUv) * 0.99).rgb;
    macro = mix(fine, macro, smoothstep(9000.0, 16000.0, dist));
  }
  macro *= 0.5;
  // winter grass is straw, not clay: the satellite's haze correction leaves it a little too red
  macro *= mix(vec3(1.0), vec3(1.02, 1.13, 0.80), smoothstep(1.02, 1.25, macro.r / max(macro.g, 0.001)));
  vec2 sl = texture(uNormals, uv).rg;
  vec3 n = normalize(vec3(-sl.x, 1.0, -sl.y)), g = n;
  float steep = length(sl);
  vec2 q = uFine + vRel.xz;  // repeats every 1024 m, so stays exact near the eye
  float shore = texture(uShore, uv).r * 127.5 - 64.0;
  float near = (1.0 - smoothstep(260.0, 900.0, dist)) * uDetail;
  vec4 nz = texture(uCloudMap, q / 64.0), nz2 = texture(uCloudMap, q / 512.0);
  vec3 col = macro;
  float rough = 0.95, ao = 1.0, wood = 0.0;
  float kindF = 0.0;
  {
    // soft, ragged borders between ground kinds
    vec2 kp = (vPos + (nz.rg - 0.5) * 26.0 * near + (nz2.rg - 0.5) * 20.0 * near + vec2(${WIDTH / 2}.0, ${DEPTH / 2}.0)) / 20.0;
    ivec2 kc = clamp(ivec2(floor(kp)), ivec2(0), ivec2(${KX - 1}, ${KZ - 1}));
    kindF = floor(texelFetch(uShore, kc, 0).g * 255.0 + 0.5);
    wood = WOOD[int(kindF)];
  }
  int kind = int(kindF);
  if (near > 0.0) {
    float a = FIRST[kind], b = SECOND[kind];
    float patchy = smoothstep(0.42, 0.62, nz2.b * 0.55 + nz.b * 0.45);
    // every length here divides 1024 m, so nothing jumps when the eye moves on
    vec2 u1 = q / 3.2, u2 = vec2(q.y, -q.x) / 16.0;
    vec2 gx = dFdx(q) / 3.2, gy = dFdy(q) / 3.2;
    vec3 A = textureGrad(uMat, vec3(u1, a), gx, gy).rgb, B = textureGrad(uMat, vec3(u1 * 0.875 + 0.37, b), gx, gy).rgb;
    vec3 An = textureGrad(uMatN, vec3(u1, a), gx, gy).rgb, Bn = textureGrad(uMatN, vec3(u1 * 0.875 + 0.37, b), gx, gy).rgb;
    float w = clamp((patchy - 0.5) * 2.2 + (Bn.z - An.z) * 1.2 + 0.5, 0.0, 1.0);
    vec3 aa = uMatAvg[int(a)], ab = uMatAvg[int(b)], avg = mix(aa, ab, w);
    vec3 m = mix(A, B, w), mn = mix(An, Bn, w), floorTone = mix(aa, ab, mix(0.5, w, 0.35 * (1.0 - smoothstep(40.0, 260.0, dist))));
    // bare rock where it is too steep for soil
    float rk = smoothstep(0.85, 1.25, steep + (nz.r - 0.5) * 0.5 + (nz2.g - 0.5) * 0.4) * (1.0 - wood * 0.55);
    if (rk > 0.0) {
      // seen from the side, so that cliffs are not smeared
      vec2 side = abs(n.x) > abs(n.z) ? vec2(q.y, vRel.y + uEye.y) : vec2(q.x, vRel.y + uEye.y);
      vec2 ru = mix(q, side, step(1.1, steep)) / 6.4;
      vec3 R = texture(uMat, vec3(ru, 5.0)).rgb, Rn = texture(uMatN, vec3(ru, 5.0)).rgb;
      float t = clamp(rk * 2.0 - 1.0 + (Rn.z - mn.z) * 0.9 + 0.5 * rk, 0.0, 1.0);
      m = mix(m, R, t); mn = mix(mn, Rn, t); avg = mix(avg, uMatAvg[5], t); floorTone = mix(floorTone, uMatAvg[5], t); wood *= 1.0 - t;
    }
    // the photographed ground takes on the tint seen from space, except under trees where the satellite saw only leaves
    vec3 tone = mix(macro, floorTone * vec3(0.40, 0.47, 0.52), max(wood * 0.78, 0.16));
    float large = texture(uMat, vec3(u2, a)).g / max(uMatAvg[int(a)].g, 0.01);
    vec3 det = m / max(avg, vec3(0.01)) * tone * mix(1.0, clamp(large, 0.55, 1.6), 0.35);
    det *= 0.84 + 0.32 * nz.r;
    // damp ground by the water
    float damp = smoothstep(-14.0, -1.0, shore) * step(shore, 0.0);
    det *= mix(1.0, 0.45, damp);
    col = mix(macro, det, near);
    vec2 nn = (mn.xy * 2.0 - 1.0) * near * 1.1;
    n = normalize(n + vec3(nn.x, 0.0, nn.y));
    rough = mix(0.95, mix(0.9, 0.35, damp), near);
    ao = mix(1.0, 0.55 + 0.45 * smoothstep(0.1, 0.6, mn.z), near);
    // soil between the blades that are drawn close by (turf.ts)
    col *= mix(1.0, 0.70, TURF[kind] * (1.0 - smoothstep(uTurf * 0.45, uTurf, dist)));
  }
  if (kind == 3) {
    // tea bushes, clipped flat and standing close
    float k = smoothstep(70.0, 190.0, dist) * (1.0 - smoothstep(900.0, 2600.0, dist));
    vec2 cu = q / 32.0; const vec2 E = vec2(1.0 / 512.0, 0.0);
    float top = texture(uCloudMap, cu).a;
    col *= mix(1.0, 0.42 + 0.86 * smoothstep(0.0, 0.7, top), k);
    n = normalize(n - vec3(texture(uCloudMap, cu + E.xy).a - texture(uCloudMap, cu - E.xy).a, 0.0, texture(uCloudMap, cu + E.yx).a - texture(uCloudMap, cu - E.yx).a) * 0.9 * k);
  }
  // crowns of the distant forest: light tops, dark gaps
  float crowns = wood * smoothstep(uCanopy * 0.55, uCanopy, dist);
  if (crowns > 0.0) {
    vec2 cu = q / 256.0; const vec2 E = vec2(1.0 / 512.0, 0.0);
    vec4 c1 = texture(uCloudMap, cu), c2 = texture(uCloudMap, cu * 2.0 + 0.31);
    float top = c1.a * 0.65 + c2.a * 0.35;
    vec2 tilt = vec2(texture(uCloudMap, cu + E.xy).a - texture(uCloudMap, cu - E.xy).a, texture(uCloudMap, cu + E.yx).a - texture(uCloudMap, cu - E.yx).a);
    col *= mix(1.0, (0.35 + 0.95 * smoothstep(0.0, 0.85, top)) * (0.8 + 0.4 * c2.r), crowns);
    n = normalize(n - vec3(tilt.x, 0.0, tilt.y) * 2.6 * crowns);
  } else if (near < 1.0) {
    vec4 c1 = texture(uCloudMap, q * 6.0 / 1024.0);
    col *= mix(1.0, 0.82 + 0.36 * c1.g, 1.0 - near);
  }  // shade under drawn trees that is too small or too far for the shadow map
  float under = wood * near * 0.35;
  ao *= 1.0 - under;

  vec2 rs = relief(vPos);
  float lit = rs.r * cloudShade(vPos);
#ifdef FIRE
  vec2 fu = (vPos - uBurnBox.xy) * uBurnBox.zw, fe = abs(fu - 0.5);
  float inside = step(max(fe.x, fe.y), 0.5), px = dist * uPixel;
  vec4 burn = mix(WHOLE, texture(uBurn, vec3(fu, 0.0)), inside), paint = texture(uBurn, vec3(fu, 1.0)) * inside;
  float back = burn.x + ((nz.b - 0.5) * 9.0 + (nz2.r - 0.5) * 8.0) * near;
  vec3 ash = mix(texture(uMat, vec3(q / 3.2, 8.0)).rgb, texture(uMat, vec3(vec2(q.y, -q.x) * 141.0 / 1024.0, 8.0)).rgb, 0.45), soil = texture(uMat, vec3(q / 3.2, 4.0)).rgb;
  // the data layer lies on the land like thin paint: hills and woods still show
  if (paint.a > 0.004) col = mix(col, paint.rgb / paint.a * clamp(0.11 + 1.7 * dot(col, vec3(0.3, 0.6, 0.1)), 0.13, 0.42), paint.a);
  // burnt ground: black at first, grey with ash later; small spots are always spared
  ash = mix(ash, uMatAvg[8], smoothstep(30.0, 170.0, dist) * 0.8);
  float burnt = smoothstep(-0.5, 3.5, back) * (1.0 - 0.8 * smoothstep(0.64, 0.74, nz2.b * 0.55 + nz.r * 0.45) * near);
  if (burnt > 0.0) {
    vec3 black = mix(vec3(0.021, 0.018, 0.016) * (0.5 + 1.0 * nz.g), ash * ash * vec3(1.05, 1.35, 1.9) * (0.35 + 1.1 * nz.b), near * (0.45 + 0.45 * smoothstep(0.7, 2.2, burn.y)));
    // where only crowns are seen: leaves scorched brown, some still green
    vec3 scorched = dot(col, vec3(0.3, 0.6, 0.1)) * mix(vec3(1.18, 0.92, 0.60), vec3(1.0, 1.1, 0.6), smoothstep(0.55, 0.8, nz2.g)) * (0.5 + 0.45 * nz.g);
    col = mix(col, mix(black, scorched, crowns * 0.8), burnt * 0.97);
    ao = mix(ao, 1.0, burnt * 0.5);
  }
  // fire lines: grass and litter scraped away down to the red soil; never thinner than a pixel, or they would vanish from afar
  float strip = 1.0 - smoothstep(-0.7, 0.7, burn.z - max(0.0, px * 0.8 - 5.0) + (nz.r - 0.5) * 2.2 * near);
  col = mix(col, mix(vec3(0.150, 0.085, 0.052), soil * vec3(0.62, 0.80, 1.05), near) * (0.75 + 0.5 * nz.g), strip * 0.94);
#endif
  float wet = smoothstep(-0.5, 0.8, shore + (nz.r - 0.5) * 1.2 * near);
  float land = lit;
  if (dist < uShK.w) land *= castShade(vRel, g);
  float nl = max(dot(n, uSun), 0.0) * smoothstep(-0.05, 0.12, dot(g, uSun));
  vec3 amb = sky(n) * ao * mix(0.45, 1.0, rs.g);
  vec3 c = col * (uSunCol * nl * land + amb);
  c += uSunCol * land * glint(n, v, uSun, max(rough, 0.4), 0.03) * 0.35;
  if (wet > 0.0) {
    // lakes and rivers: ripples, sky mirrored in them, darker where deep
    vec2 wq = q;
    float t = uTime;
    vec2 r1 = texture(uCloudMap, wq * 193.0 / 1024.0 + vec2(t * 0.021, t * 0.013)).rg + texture(uCloudMap, wq * 330.0 / 1024.0 - vec2(t * 0.017, -t * 0.019)).gb - 1.0;
    vec2 r2 = texture(uCloudMap, wq * 28.0 / 1024.0 + vec2(-t * 0.006, t * 0.008)).rg - 0.5;
    float calm = 1.0 / (1.0 + dist * 0.004);
    vec3 wn = normalize(vec3((r1.x * 0.045 * calm + r2.x * 0.035), 1.0, (r1.y * 0.045 * calm + r2.y * 0.035)));
    float nv = max(dot(wn, v), 0.02), f = 0.02 + 0.98 * pow(1.0 - nv, 5.0);
    f = mix(f, f * 0.75, smoothstep(200.0, 3000.0, dist));
    vec3 rv = reflect(-v, wn); rv.y = abs(rv.y) + 0.01;
    vec3 mirror = skyAt(normalize(rv)) * mix(0.55, 1.0, rs.g);
    float deep = 1.0 - exp(-max(shore, 0.0) * 0.16);
    vec3 body = mix(col * 0.55 * (uSunCol * max(uSun.y, 0.0) * lit + sky(vec3(0, 1, 0))), vec3(0.012, 0.032, 0.030) * (uSunCol * max(uSun.y, 0.0) * lit + sky(vec3(0, 1, 0))), deep);
    vec3 w = body * (1.0 - f) + mirror * f + uSunCol * lit * glint(wn, v, uSun, 0.10 + 0.10 * smoothstep(100.0, 4000.0, dist), 0.02);
    c = mix(c, w, wet);
  }
#ifdef FIRE
  float warm = textureLod(uBurn, vec3(fu, 0.0), 3.3).w * smoothstep(0.51, 0.5, max(fe.x, fe.y));
  if (warm > 0.0004) {
    c += col * FIRELIGHT * warm * (0.8 + 0.2 * sin(uTime * 9.0 + nz2.r * 40.0) * near);
    // glowing remains between the flames
    if (px < 0.12) {
      vec2 ec = floor(q * 4.0), ef = fract(q * 4.0) - 0.5;
      float eh = hash12(ec), es = 0.07 + 0.16 * fract(eh * 37.0), er = length(ef - (vec2(hash12(ec + 17.0), hash12(ec + 31.0)) - 0.5) * 0.6);
      float e = step(0.90, eh + 0.30 * (nz.b - 0.4)) * smoothstep(es, es * 0.3, er) * (0.55 + 0.45 * sin(uTime * (1.0 + 4.0 * fract(eh * 91.0)) + eh * 100.0));
      c += vec3(3.4, 0.62, 0.06) * e * smoothstep(0.0, 3.0, back) * (1.0 - smoothstep(0.05, 0.7, burn.y)) * smoothstep(-0.5, 1.5, burn.z) * smoothstep(0.12, 0.03, px);
    }
    // from far away the front is a thin bright line
    float w = max(9.0, px * 1.5), line = smoothstep(-0.25 * w, 0.1 * w, burn.x) * (1.0 - smoothstep(0.55 * w, 1.1 * w, burn.x));
    c += vec3(5.2, 1.45, 0.22) * line * smoothstep(0.004, 0.10, warm) * smoothstep(0.7, 2.4, px) * (0.15 + 1.7 * smoothstep(0.32, 0.68, texture(uCloudMap, q / 512.0 + vec2(uTime * 0.007, uTime * 0.004)).g));
  }
#endif
  // the far rim of the data melts into the haze instead of ending in an edge; close to the eye the land stays clear
  vec2 rim = vec2(${WIDTH / 2}.0, ${DEPTH / 2}.0) - abs(vPos);
  float melt = clamp(length(vRel) * 0.5, 120.0, 5200.0), fade = smoothstep(0.02, 1.0, min(rim.x, rim.y) / melt);
  c = haze(c, vRel);
  o = vec4(mix(horizon(-v), c, fade), 1.0);
}`;

const NORMAL_FRAG = /* glsl */ `
uniform sampler2D uHeights; in vec2 vUv; out vec4 o;
float h(ivec2 p) { return texelFetch(uHeights, clamp(p, ivec2(0), ivec2(${HX - 1}, ${HZ - 1})), 0).r; }
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  float a = h(p + ivec2(-1, -1)), b = h(p + ivec2(0, -1)), c = h(p + ivec2(1, -1)), d = h(p + ivec2(-1, 0)), e = h(p + ivec2(1, 0)), f = h(p + ivec2(-1, 1)), g = h(p + ivec2(0, 1)), i = h(p + ivec2(1, 1));
  o = vec4(((c + 4.0 * e + i) - (a + 4.0 * d + f)) / 360.0, ((f + 4.0 * g + i) - (a + 4.0 * b + c)) / 360.0, 0.0, 1.0);
}`;

/** Which places the sun reaches past the mountains, and how much sky they see. */
const RELIEF_FRAG = /* glsl */ `
uniform sampler2D uHeights; uniform vec3 uTo; uniform sampler2D uOpen; uniform float uMode; in vec2 vUv; out vec4 o;
const vec2 S = vec2(${WIDTH}.0, ${DEPTH}.0);
float h(vec2 p) { return textureLod(uHeights, p / S, 0.0).r; }
void main() {
  vec2 p = vUv * S; float h0 = h(p) + 4.0;
  if (uMode > 0.5) {
    float s = 0.0;
    for (int i = 0; i < 12; i++) {
      float a = (float(i) + 0.5) / 12.0 * 6.2831853; vec2 d = vec2(cos(a), sin(a)); float m = 0.0;
      for (int k = 0; k < 9; k++) { float t = 45.0 * pow(1.62, float(k)); m = max(m, (h(p + d * t) - h0) / t); }
      s += 1.0 - m / sqrt(1.0 + m * m);
    }
    o = vec4(0.0, clamp(s / 12.0, 0.0, 1.0), 0.0, 1.0); return;
  }
  vec2 dir = normalize(uTo.xz); float rise = uTo.y / max(length(uTo.xz), 1e-4), lit = 1.0, t = 40.0;
  for (int i = 0; i < 110; i++) {
    float up = h0 + t * rise;
    if (up > 2650.0) break;
    // the sun is a disc: its edge gives a soft border that widens with distance
    lit = min(lit, 0.5 + (up - h(p + dir * t)) / (t * 0.022 + 6.0));
    if (lit <= 0.0) break;
    t *= 1.055; t += 12.0;
  }
  o = vec4(clamp(lit, 0.0, 1.0), texelFetch(uOpen, ivec2(gl_FragCoord.xy), 0).g, 0.0, 1.0);
}`;

const FULL = /* glsl */ `in vec3 position; out vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

export interface TerrainOptions { base: string; tileLayers: number; anisotropy: number; detail: boolean; fire?: boolean }

interface Node { x: number; z: number; s: number; l: number }

export class Terrain {
  readonly mesh: THREE.Mesh;
  readonly mat: THREE.RawShaderMaterial;
  readonly heightTex: THREE.DataTexture;
  readonly shoreTex: THREE.DataTexture;
  readonly microTex: THREE.DataTexture;
  readonly shared: Record<string, THREE.IUniform>;
  private region: Region;
  private frame: Frame;
  private o: TerrainOptions;
  private geo: THREE.InstancedBufferGeometry;
  private place: THREE.InstancedBufferAttribute;
  private where: THREE.InstancedBufferAttribute;
  private lo: Float32Array[] = [];
  private hi: Float32Array[] = [];
  private normals: THREE.WebGLRenderTarget | null = null;
  private open: THREE.WebGLRenderTarget | null = null;
  private relief: THREE.WebGLRenderTarget | null = null;
  private lastSun = new THREE.Vector3(9, 9, 9);
  private tiles: Stack;
  private mats: [Stack, Stack] | null = null;
  private tileOf = new Map<number, { layer: number; state: 'loading' | 'ready'; used: number }>();
  private stamp = 0;
  private frustum = new THREE.Frustum();
  private box = new THREE.Box3();
  private busy = 0;
  patches = 0;

  constructor(frame: Frame, region: Region, o: TerrainOptions) {
    this.frame = frame; this.region = region; this.o = o;
    const data = (a: Float32Array | Uint8Array, w: number, h: number, type: THREE.TextureDataType, linear: boolean) => {
      const t = new THREE.DataTexture(a, w, h, THREE.RedFormat, type);
      t.magFilter = t.minFilter = linear ? THREE.LinearFilter : THREE.NearestFilter;
      t.unpackAlignment = 1; t.needsUpdate = true;
      return t;
    };
    this.heightTex = data(region.heights, HX, HZ, THREE.FloatType, true);
    // shore distance and ground kind share a texture: a shader can only read sixteen
    const two = new Uint8Array(KX * KZ * 2);
    for (let i = 0; i < KX * KZ; i++) { two[i * 2] = region.shore[i]; two[i * 2 + 1] = region.kinds[i]; }
    this.shoreTex = new THREE.DataTexture(two, KX, KZ, THREE.RGFormat, THREE.UnsignedByteType);
    this.shoreTex.magFilter = this.shoreTex.minFilter = THREE.LinearFilter; this.shoreTex.unpackAlignment = 1; this.shoreTex.needsUpdate = true;
    this.microTex = data(region.micro, MICRO, MICRO, THREE.FloatType, false);
    this.shared = { uHeights: { value: this.heightTex }, uMicro: { value: this.microTex }, uShore: { value: this.shoreTex }, uNormals: { value: null } };
    this.tiles = new Stack(776, 776, o.tileLayers, { srgb: true, aniso: o.anisotropy });
    this.mat = shader(frame, VERT, FRAG, {
      ...this.shared, uBase: { value: 0 }, uTop: { value: ROOT * REACH * 0.71 }, uGround: { value: frame.u.uRelief.value }, uTiles: { value: this.tiles.tex },
      uMat: { value: null }, uMatN: { value: null }, uMatAvg: { value: Array.from({ length: 10 }, () => new THREE.Vector3(0.1, 0.1, 0.1)) },
      uFine: { value: new THREE.Vector2() }, uDetail: { value: 0 }, uTurf: { value: 0.01 }, uCanopy: { value: 2500 },
    }, { defines: o.fire ? { FIRE: '' } : {} });
    this.geo = new THREE.InstancedBufferGeometry();
    const n = CELLS + 1, p = new Float32Array(n * n * 2), ix = new Uint16Array(CELLS * CELLS * 6);
    for (let j = 0, i = 0; j < n; j++) for (let k = 0; k < n; k++) { p[i++] = k / CELLS; p[i++] = j / CELLS; }
    for (let j = 0, i = 0; j < CELLS; j++) for (let k = 0; k < CELLS; k++) {
      const a = j * n + k, b = a + 1, c = a + n, d = c + 1;
      // alternate the diagonal: straight ridges stay straight
      if ((j + k) & 1) { ix[i++] = a; ix[i++] = c; ix[i++] = b; ix[i++] = b; ix[i++] = c; ix[i++] = d; } else { ix[i++] = a; ix[i++] = c; ix[i++] = d; ix[i++] = a; ix[i++] = d; ix[i++] = b; }
    }
    this.geo.setAttribute('position', new THREE.BufferAttribute(p, 2));
    this.geo.setIndex(new THREE.BufferAttribute(ix, 1));
    this.place = new THREE.InstancedBufferAttribute(new Float32Array(1024 * 4), 4).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute;
    this.where = new THREE.InstancedBufferAttribute(new Float32Array(1024 * 4), 4).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute;
    this.geo.setAttribute('aPlace', this.place); this.geo.setAttribute('aWhere', this.where);
    this.geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false; this.mesh.matrixAutoUpdate = false;
    this.bounds();
  }

  /** Lowest and highest ground in every square, from 960 m up. */
  private bounds() {
    const H = this.region.heights, w = 96, h = 64, lo = new Float32Array(w * h).fill(1e9), hi = new Float32Array(w * h).fill(-1e9);
    for (let j = 0; j < HZ; j++) for (let i = 0; i < HX; i++) {
      const v = H[j * HX + i], a = Math.min(w - 1, i >> 5), b = Math.min(h - 1, j >> 5), k = b * w + a;
      if (v < lo[k]) lo[k] = v;
      if (v > hi[k]) hi[k] = v;
    }
    this.lo.push(lo); this.hi.push(hi);
    for (let l = 1, a = w, b = h; l <= 5; l++) {
      const c = a >> 1, d = b >> 1, L = new Float32Array(c * d), U = new Float32Array(c * d), p = this.lo[l - 1], q = this.hi[l - 1];
      for (let j = 0; j < d; j++) for (let i = 0; i < c; i++) {
        const k = j * 2 * a + i * 2;
        L[j * c + i] = Math.min(p[k], p[k + 1], p[k + a], p[k + a + 1]); U[j * c + i] = Math.max(q[k], q[k + 1], q[k + a], q[k + a + 1]);
      }
      this.lo.push(L); this.hi.push(U); a = c; b = d;
    }
  }
  private range(x: number, z: number, s: number): [number, number] {
    const l = Math.max(0, Math.round(Math.log2(s / 960))), c = 960 * 2 ** l, w = 96 >> l, h = 64 >> l;
    const i = Math.min(w - 1, Math.max(0, Math.floor((x + WIDTH / 2) / c))), j = Math.min(h - 1, Math.max(0, Math.floor((z + DEPTH / 2) / c)));
    return [this.lo[l][j * w + i] - 6, this.hi[l][j * w + i] + 6];
  }

  /** Full-screen passes that prepare the slope map and the sky-openness map. Needs the renderer once. */
  prepare(r: THREE.WebGLRenderer) {
    this.normals = new THREE.WebGLRenderTarget(HX, HZ, { type: THREE.HalfFloatType, format: THREE.RGFormat, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false });
    this.normals.texture.anisotropy = this.o.anisotropy;
    pass(r, NORMAL_FRAG, { uHeights: this.shared.uHeights }, this.normals);
    this.shared.uNormals.value = this.normals.texture;
    this.mat.uniforms.uNormals.value = this.normals.texture;
    const mk = () => new THREE.WebGLRenderTarget(1536, 1024, { format: THREE.RGFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false });
    this.open = mk(); this.relief = mk();
    pass(r, RELIEF_FRAG, { uHeights: this.shared.uHeights, uTo: { value: new THREE.Vector3(0, 1, 0) }, uOpen: { value: null }, uMode: { value: 1 } }, this.open);
    this.sun(r, true);
  }

  /** Redraws the mountain shadows when the sun has moved. */
  sun(r: THREE.WebGLRenderer, force = false) {
    const s = this.frame.u.uSun.value as THREE.Vector3;
    if (!this.relief || !this.open || (!force && s.angleTo(this.lastSun) < 0.006)) return;
    this.lastSun.copy(s);
    pass(r, RELIEF_FRAG, { uHeights: this.shared.uHeights, uTo: { value: s }, uOpen: { value: this.open.texture }, uMode: { value: 0 } }, this.relief);
    this.frame.u.uRelief.value = this.relief.texture;
  }

  /** Ground colours of the whole region and the close-up materials; the finer colour tiles follow as the eye comes near. */
  async load(r: THREE.WebGLRenderer) {
    const u = this.mat.uniforms, b = this.o.base, aniso = this.o.anisotropy;
    const [t, info, col, nor] = await Promise.all([
      picture(`${b}region/ground.webp`, { srgb: true, aniso }),
      fetch(`${b}ground/mat.json`).then((x) => x.json() as Promise<{ avg: number[][] }>),
      this.o.detail ? cutLayers(`${b}ground/mat.webp`, 1024, 10) : null, this.o.detail ? cutLayers(`${b}ground/matn.webp`, 512, 10) : null,
    ]);
    u.uGround.value = t;
    if (!col || !nor) return;
    const a = new Stack(1024, 1024, 10, { srgb: true, aniso, repeat: true }), n = new Stack(512, 512, 10, { aniso, repeat: true });
    col.forEach((x, i) => { a.put(r, i, [x]); x.close(); });
    nor.forEach((x, i) => { n.put(r, i, [x]); x.close(); });
    a.shrink(r); n.shrink(r);
    this.mats = [a, n];
    u.uMat.value = a.tex; u.uMatN.value = n.tex; u.uDetail.value = 1;
    info.avg.forEach((v, i) => (u.uMatAvg.value as THREE.Vector3[])[i].fromArray(v));
  }
  private tile(cx: number, cz: number, wanted: boolean): number {
    const k = cz * TX + cx, t = this.tileOf.get(k);
    if (t) { if (wanted) t.used = this.stamp; return t.state === 'ready' ? t.layer : -1; }
    if (!wanted || this.busy >= 3) return -1;
    let layer = -1;
    if (this.tileOf.size < this.o.tileLayers) layer = this.tileOf.size;
    else {
      let old = -1, at = this.stamp - 30;
      for (const [q, v] of this.tileOf) if (v.state === 'ready' && v.used < at) { at = v.used; old = q; }
      if (old < 0) return -1;
      layer = this.tileOf.get(old)!.layer; this.tileOf.delete(old);
    }
    const e: { layer: number; state: 'loading' | 'ready'; used: number } = { layer, state: 'loading', used: this.stamp };
    this.tileOf.set(k, e);
    this.busy++;
    fetchBlob(`${this.o.base}region/c/${cx}_${cz}.webp`).then((x) => withSizes(x, 776, 776))
      .then((levels) => { this.arrived.push({ levels, e }); }, () => { this.tileOf.delete(k); }).finally(() => { this.busy--; });
    return -1;
  }
  private arrived: { levels: ImageBitmap[]; e: { layer: number; state: 'loading' | 'ready'; used: number } }[] = [];
  /** true while colour tiles are still on their way */
  get loading() { return this.busy > 0 || this.arrived.length > 0; }

  /** Copies at most one new colour tile per frame to the graphics card. */
  upload(r: THREE.WebGLRenderer) {
    const a = this.arrived.shift();
    if (!a) return;
    this.tiles.put(r, a.e.layer, a.levels);
    a.levels.forEach((x) => x.close());
    a.e.state = 'ready';
  }
  update(cam: THREE.PerspectiveCamera) {
    this.stamp++;
    const eye = this.frame.eye, u = this.mat.uniforms;
    u.uBase.value = eye.y;
    (u.uFine.value as THREE.Vector2).set(mod(eye.x, 1024), mod(eye.z, 1024));
    this.frustum.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse), cam.coordinateSystem, cam.reversedDepth);
    const out: Node[] = [];
    const reach = (l: number) => (ROOT / 2 ** (LEVELS - 1 - l)) * REACH;
    const near = (x: number, z: number, s: number, lo: number, hi: number) => {
      const dx = Math.max(x - eye.x, 0, eye.x - x - s), dz = Math.max(z - eye.z, 0, eye.z - z - s), dy = Math.max(lo - eye.y, 0, eye.y - hi);
      return Math.hypot(dx, dy, dz);
    };
    const visit = (x: number, z: number, s: number, l: number) => {
      const [lo, hi] = this.range(x + s / 2, z + s / 2, Math.max(s, 960));
      this.box.min.set(x - eye.x, lo - eye.y, z - eye.z); this.box.max.set(x + s - eye.x, hi - eye.y, z + s - eye.z);
      if (!this.frustum.intersectsBox(this.box)) return;
      if (l === 0 || near(x, z, s, lo, hi) > reach(l - 1)) { out.push({ x, z, s, l }); return; }
      const h = s / 2;
      visit(x, z, h, l - 1); visit(x + h, z, h, l - 1); visit(x, z + h, h, l - 1); visit(x + h, z + h, h, l - 1);
    };
    for (let j = 0; j < 2; j++) for (let i = 0; i < 3; i++) visit(-WIDTH / 2 + i * ROOT, -DEPTH / 2 + j * ROOT, ROOT, LEVELS - 1);
    // close patches first: what they hide need not be coloured
    const d = (n: Node) => Math.hypot(n.x + n.s / 2 - eye.x, n.z + n.s / 2 - eye.z);
    out.sort((a, b) => d(a) - d(b));
    const P = this.place.array as Float32Array, W = this.where.array as Float32Array, N = Math.min(1024, out.length);
    for (let i = 0; i < N; i++) {
      const n = out[i], cx = Math.floor((n.x + WIDTH / 2) / TILE), cz = Math.floor((n.z + DEPTH / 2) / TILE);
      const t = n.s <= TILE ? this.tile(Math.min(TX - 1, cx), Math.min(TZ - 1, cz), d(n) < 14000 + n.s) : -1;
      const r = reach(n.l);
      P[i * 4] = n.x - eye.x; P[i * 4 + 1] = n.z - eye.z; P[i * 4 + 2] = n.s; P[i * 4 + 3] = n.l === LEVELS - 1 ? 1e9 : r * 0.72;
      W[i * 4] = n.x; W[i * 4 + 1] = n.z; W[i * 4 + 2] = t; W[i * 4 + 3] = n.l === LEVELS - 1 ? 2e9 : r * 0.97;
    }
    this.place.clearUpdateRanges(); this.place.addUpdateRange(0, N * 4); this.place.needsUpdate = true;
    this.where.clearUpdateRanges(); this.where.addUpdateRange(0, N * 4); this.where.needsUpdate = true;
    this.geo.instanceCount = N;
    this.patches = N;
  }

  dispose() {
    for (const t of [this.heightTex, this.shoreTex, this.microTex]) t.dispose();
    this.tiles.dispose(); this.mats?.forEach((s) => s.dispose());
    for (const t of [this.normals, this.open, this.relief]) t?.dispose();
    (this.mat.uniforms.uGround.value as THREE.Texture | null)?.dispose();
    this.geo.dispose(); this.mat.dispose();
  }
}
const mod = (a: number, n: number) => a - Math.floor(a / n) * n;

/** Runs one full-screen shader into a target. */
export function pass(r: THREE.WebGLRenderer, frag: string, uniforms: Record<string, THREE.IUniform>, target: THREE.WebGLRenderTarget | null, layer = 0) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const m = new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: HEAD + FULL, fragmentShader: HEAD + frag, uniforms, depthTest: false, depthWrite: false });
  const q = new THREE.Mesh(g, m), s = new THREE.Scene(), before = r.getRenderTarget();
  q.frustumCulled = false; s.add(q);
  r.setRenderTarget(target, layer);
  r.render(s, new THREE.Camera());
  r.setRenderTarget(before);
  g.dispose(); m.dispose();
}
