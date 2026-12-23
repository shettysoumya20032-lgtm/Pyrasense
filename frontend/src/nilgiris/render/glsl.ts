// Shader code shared by everything in the Nilgiris view, so the ground, plants and animals sit in the same light.
// Positions are always relative to the eye: the region is 92 km wide and plain 32-bit coordinates would shake up close.

export const HEAD = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler2DArray;
precision highp sampler2DShadow;
`;

/** Light, haze and shade. Needs the uniforms of Frame. */
export const LIGHT = /* glsl */ `
uniform vec3 uEye;        // eye position in the region, metres
uniform vec3 uSun;        // towards the sun, or the moon at night
uniform vec3 uSunCol;     // what a white wall facing it would show
uniform vec3 uSH[9];      // light from the sky and ground
uniform vec4 uHaze;       // density at sea level, height scale, forward glow, sky mix
uniform vec3 uHazeRGB;
uniform sampler2D uRing;  // colour of the sky just above the horizon, all round
uniform sampler2D uRelief; // r: sun reaches this place past the mountains, g: share of open sky
uniform vec4 uReliefBox;  // west, north, 1/width, 1/height
uniform sampler2DShadow uShA;
uniform sampler2DShadow uShB;
uniform mat4 uShMA;
uniform mat4 uShMB;
uniform vec4 uShK;        // texel sizes, on/off, fade distance
uniform sampler2D uCloudMap;
uniform vec4 uCloud;      // drift, cover, strength
uniform float uTime;
uniform float uStep;      // number of the picture, 0 to 63

vec3 sky(vec3 n) {
  vec3 c = uSH[0] * 0.886227 + uSH[1] * 1.023328 * n.y + uSH[2] * 1.023328 * n.z + uSH[3] * 1.023328 * n.x
    + uSH[4] * 0.858086 * n.x * n.y + uSH[5] * 0.858086 * n.y * n.z + uSH[6] * (0.743125 * n.z * n.z - 0.247708)
    + uSH[7] * 0.858086 * n.x * n.z + uSH[8] * 0.429043 * (n.x * n.x - n.y * n.y);
  return max(c, vec3(0.0));
}
vec3 horizon(vec3 v) { return texture(uRing, vec2(atan(v.z, v.x) * 0.15915494, 0.5)).rgb; }

vec3 hazeT(vec3 rel, float d) {
  float k = rel.y / (d * uHaze.y), e = k * d;
  float od = uHaze.x * exp(-uEye.y / uHaze.y) * (abs(e) < 0.001 ? d : (1.0 - exp(-e)) / k);
  return exp(-od * uHazeRGB);
}
vec3 haze(vec3 c, vec3 rel) {
  float d = max(length(rel), 0.001);
  vec3 v = rel / d, T = hazeT(rel, d);
  float m = max(dot(v, uSun), 0.0);
  vec3 s = horizon(v) + uSunCol * uHaze.z * pow(m, 12.0);
  return c * T + s * (1.0 - T);
}

float cloudShade(vec2 p) {
  float n = texture(uCloudMap, (p + uCloud.xy) / 14000.0).r * 0.65 + texture(uCloudMap, (p + uCloud.xy * 1.3) / 5200.0).r * 0.35;
  return 1.0 - uCloud.w * smoothstep(uCloud.z, uCloud.z + 0.16, n);
}
vec2 relief(vec2 p) { return texture(uRelief, (p - uReliefBox.xy) * uReliefBox.zw).rg; }

float tap(sampler2DShadow m, vec3 q, float t) {
  float s = 0.0;
  s += texture(m, q + vec3(-0.9, -0.4, 0.0) * t);
  s += texture(m, q + vec3(0.4, -0.9, 0.0) * t);
  s += texture(m, q + vec3(0.9, 0.4, 0.0) * t);
  s += texture(m, q + vec3(-0.4, 0.9, 0.0) * t);
  return s * 0.25;
}
/** Shadow of plants and animals, near the eye only. */
float castShade(vec3 rel, vec3 n) {
  if (uShK.z < 0.5) return 1.0;
  float slope = 1.0 - clamp(dot(n, uSun), 0.0, 1.0);
  vec3 a = (uShMA * vec4(rel + n * uShK.x * (0.6 + 2.2 * slope), 1.0)).xyz;
  vec3 b = (uShMB * vec4(rel + n * uShK.y * (0.6 + 2.2 * slope), 1.0)).xyz;
  vec2 ea = abs(a.xy - 0.5) * 2.0, eb = abs(b.xy - 0.5) * 2.0;
  float ka = smoothstep(0.98, 0.86, max(ea.x, ea.y)), kb = smoothstep(0.99, 0.8, max(eb.x, eb.y));
  float t = 1.0 / float(textureSize(uShA, 0).x);
  float s = 1.0;
  if (kb > 0.0 && ka < 1.0) s = mix(1.0, tap(uShB, vec3(b.xy, clamp(b.z, 0.0, 1.0)), t), kb);
  if (ka > 0.0) s = mix(s, tap(uShA, vec3(a.xy, clamp(a.z, 0.0, 1.0)), t * 1.3), ka);
  return s;
}
/** Highlight of a rough surface (GGX). */
float glint(vec3 n, vec3 v, vec3 l, float rough, float f0) {
  vec3 h = normalize(v + l);
  float a = rough * rough, a2 = a * a, nh = max(dot(n, h), 0.0), nv = max(dot(n, v), 0.02), nl = max(dot(n, l), 0.0);
  float d = nh * nh * (a2 - 1.0) + 1.0, k = a * 0.5;
  return (a2 / (3.14159 * d * d)) * (f0 + (1.0 - f0) * pow(1.0 - max(dot(v, h), 0.0), 5.0)) / (4.0 * (nl * (1.0 - k) + k) * (nv * (1.0 - k) + k)) * nl * 3.14159;
}
float hash12(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
`;

/** Bone lookup for animals: three texels per bone, one row per animal. */
export const SKIN = /* glsl */ `
uniform sampler2D uBones;
in vec4 position;
in vec4 normal;
in vec4 skinIndex;
in vec4 skinWeight;
in float aSlot;
in vec4 aTint;
uniform vec3 uMin;
uniform float uExt;
mat4x3 bone(float i, int row) {
  int c = int(i + 0.5) * 3;
  vec4 a = texelFetch(uBones, ivec2(c, row), 0), b = texelFetch(uBones, ivec2(c + 1, row), 0), d = texelFetch(uBones, ivec2(c + 2, row), 0);
  return mat4x3(a.x, b.x, d.x, a.y, b.y, d.y, a.z, b.z, d.z, a.w, b.w, d.w);
}
void skin(out vec3 rel, out vec3 nor, out vec3 bind) {
  int row = int(aSlot + 0.5);
  vec4 w = skinWeight / max(dot(skinWeight, vec4(1.0)), 0.001);
  mat4x3 m = bone(skinIndex.x, row) * w.x + bone(skinIndex.y, row) * w.y;
  if (w.z > 0.0) m += bone(skinIndex.z, row) * w.z;
  if (w.w > 0.0) m += bone(skinIndex.w, row) * w.w;
  bind = uMin + position.xyz * uExt;
  rel = m * vec4(bind, 1.0);
  nor = normalize(mat3(m) * normal.xyz);
}
`;

/** Surface detail from a picture without stored tangents. */
export const BUMP = /* glsl */ `
vec3 bump(vec3 n, vec3 p, vec2 uv, vec3 t) {
  vec3 px = dFdx(p), py = dFdy(p);
  vec2 ux = dFdx(uv), uy = dFdy(uv);
  vec3 a = cross(py, n), b = cross(n, px);
  vec3 T = a * ux.x + b * uy.x, B = a * ux.y + b * uy.y;
  float k = inversesqrt(max(max(dot(T, T), dot(B, B)), 1e-20));
  return normalize(T * k * t.x + B * k * t.y + n * t.z);
}
`;
