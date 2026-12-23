/** The shape and colour of one flame on an upright card, for the shaders of the opening flight and of the 3D views. */
export const FLAME = /* glsl */ `
float fh(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float fn(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(fh(i), fh(i + vec2(1, 0)), f.x), mix(fh(i + vec2(0, 1)), fh(i + vec2(1, 1)), f.x), f.y);
}
/** uv: across and up the card, 0 to 1. Colour comes back multiplied by alpha: part light, part solid. */
vec4 flame(vec2 uv, float seed, float time) {
  float y = uv.y, x = (uv.x - 0.5) * 2.0, t = time * (0.85 + seed * 0.4) + seed * 31.0;
  float n = fn(vec2(x * 1.9 + seed * 7.0, y * 2.3 - t * 1.7)) * 0.6 + fn(vec2(x * 4.6 - seed * 3.0, y * 5.2 - t * 3.1)) * 0.4;
  x += (n - 0.5) * 1.15 * y;
  float w = mix(0.62, 0.03, pow(y, 0.78)) * (0.72 + n * 0.62);
  float body = smoothstep(w, w * 0.18, abs(x)) * smoothstep(0.0, 0.10, y);
  float heat = clamp(body * (1.18 - y * 0.95) * (0.62 + n * 0.72), 0.0, 1.0);
  vec3 c = mix(vec3(0.86, 0.10, 0.01), vec3(1.0, 0.42, 0.05), smoothstep(0.08, 0.42, heat));
  c = mix(c, vec3(1.0, 0.78, 0.30), smoothstep(0.40, 0.72, heat));
  c = mix(c, vec3(1.0, 0.97, 0.82), smoothstep(0.74, 1.0, heat));
  float a = smoothstep(0.02, 0.30, heat);
  return vec4(c * a, a * 0.62);
}
`;
