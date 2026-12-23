// Shaders for the opening flight: one ground shader for the globe and the hills, one for the sky.
// The air is single scattering of sunlight (Rayleigh for clean air, Mie for haze), marched along each
// view ray, so the thin blue rim from orbit and the haze between the hills come from the same model.

const AIR = /* glsl */ `
#define RG 6371.0
#define RT 6455.0
const vec3 CE = vec3(0.0, -6371.0, 0.0);
uniform vec3 uSun;
uniform vec3 uBR;     // Rayleigh scattering at sea level, per km
uniform float uBM;    // haze, per km
uniform float uHR;    // scale heights, km
uniform float uHM;
uniform float uSunI;
uniform float uNear;  // 1 when the camera is inside the air: samples crowd toward it

float grain(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
vec2 sphereHit(vec3 o, vec3 d, float r) {
  float b = dot(o, d), c = dot(o, o) - r * r, h = b * b - c;
  if (h < 0.0) return vec2(1.0, -1.0);
  h = sqrt(h);
  return vec2(-b - h, -b + h);
}
// air mass toward the sun (Chapman function, Schueler's approximation)
float chap(float x, float c) { float k = sqrt(1.5707963 * x); return k / ((k - 1.0) * c + 1.0); }
float towardSun(float r, float c, float H) {
  if (c >= 0.0) return H * exp((RG - r) / H) * chap(r / H, c);
  float r0 = r * sqrt(max(0.0, 1.0 - c * c));
  if (r0 < RG - 2.0) return 1e5; // the planet is in the way
  return 2.0 * H * exp((RG - r0) / H) * chap(r0 / H, 0.0) - H * exp((RG - r) / H) * chap(r / H, -c);
}
void air(vec3 from, vec3 rd, float tEnd, out vec3 light, out vec3 through) {
  light = vec3(0.0); through = vec3(1.0);
  vec3 o = from - CE;
  vec2 hit = sphereHit(o, rd, RT);
  float t0 = max(hit.x, 0.0), t1 = min(hit.y, tEnd);
  if (t1 <= t0) return;
  float span = t1 - t0, oR = 0.0, oM = 0.0, prev = 0.0;
  vec3 sR = vec3(0.0), sM = vec3(0.0);
#ifdef IN_VERTEX
  float jit = 0.0;
#else
  float jit = (grain(gl_FragCoord.xy) - 0.5) * uNear;
#endif
  for (int i = 0; i < STEPS; i++) {
    float u1 = float(i + 1) / float(STEPS);
    u1 = mix(u1, u1 * u1, uNear);
    float seg = (u1 - prev) * span;
    vec3 p = o + rd * (t0 + (prev + u1) * 0.5 * span + seg * jit * 0.35);
    prev = u1;
    float r = length(p), h = max(r - RG, 0.0);
    float dR = exp(-h / uHR) * seg, dM = exp(-h / uHM) * seg, c = dot(p, uSun) / r;
    vec3 tau = uBR * (oR + dR * 0.5 + towardSun(r, c, uHR)) + uBM * 1.1 * (oM + dM * 0.5 + towardSun(r, c, uHM));
    vec3 at = exp(-tau);
    sR += dR * at; sM += dM * at; oR += dR; oM += dM;
  }
  float mu = dot(rd, uSun), g = 0.72, g2 = g * g;
  float pR = 0.0596831 * (1.0 + mu * mu);
  float pM = 0.1193662 * ((1.0 - g2) * (1.0 + mu * mu)) / ((2.0 + g2) * pow(1.0 + g2 - 2.0 * g * mu, 1.5));
  light = uSunI * (sR * uBR * pR + sM * uBM * pM);
  through = exp(-(uBR * oR + uBM * 1.1 * oM));
}
vec3 shoulder(vec3 x) { x = max(x, 0.0); return mix(x, 0.72 + 0.28 * (1.0 - exp((0.72 - x) / 0.28)), step(0.72, x)); }
`;

const NOISE = /* glsl */ `
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}`;

// HILLS: the fine mesh around the study area. Air and mist change slowly across it, so they are worked out
// at its points instead of at every pixel, which more than halves the cost of the close views.
export const GROUND_VERT = /* glsl */ `
attribute vec2 geo; // degrees east and north of the study area's centre
varying vec2 vGeo;
varying vec3 vPos;
varying vec3 vN;
#ifdef HILLS
#define IN_VERTEX
uniform float uMist, uShade, uTime;
varying vec3 vGlow, vThrough;
varying float vMist, vShade;
${AIR}
${NOISE}
#endif
void main() {
  vGeo = geo; vPos = position; vN = normal;
#ifdef HILLS
  vec3 ray = position - cameraPosition;
  float dist = length(ray);
  air(cameraPosition, ray / dist, dist, vGlow, vThrough);
  // mist lying in the low ground, only seen from close by
  float m = smoothstep(1.75, 0.55, position.y) * smoothstep(3.0, 26.0, dist);
  m *= 0.45 + 0.75 * vnoise(position.xz * 0.16 + 3.0) * (0.6 + 0.6 * vnoise(position.xz * 0.45));
  vMist = clamp(m * uMist, 0.0, 0.85);
  // shadows of small clouds drifting with the wind
  vec2 cs = position.xz * 0.21 + vec2(uTime * 0.012, -uTime * 0.013);
  float cd = vnoise(cs) * 0.62 + vnoise(cs * 2.3 + 9.0) * 0.38;
  vShade = 1.0 - uShade * smoothstep(0.52, 0.72, cd);
#endif
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
}`;

export const GROUND_FRAG = /* glsl */ `
precision highp sampler2D;
uniform sampler2D tGlobe, tHemi, tR15, tR4, tWide, tMid, tNear, tSpot, tIr, tClouds, tCloudsG, tLights;
uniform vec4 uOnA;   // how far each picture has faded in: hemi, r15, r4, wide
uniform vec4 uOnB;   // mid, near, spot, clouds
uniform float uIrOn;
uniform float uVeil; // how much of the air in front of the ground is shown
uniform vec2 uOrigin;
uniform vec4 uSpot;  // close-up box: centre offset (deg), half size, unused
uniform mat2 uAoiM;
uniform vec2 uAoiC;
uniform float uAoi, uAoiDim;
uniform vec3 uAoiCol;
uniform float uSweep;
uniform sampler2D tCells;
uniform float uScan, uScanOn;
uniform vec3 uPick; // the square being read: column, row, strength
uniform float uHigh; // 1 while the whole-globe pictures can be seen
uniform sampler2D tFire; // smoke, distance along it, light of the flames, burnt (earth/fire.ts)
uniform mat2 uMapM;
uniform vec2 uMapC;
uniform float uClose, uSmoke; // the last view: fine ground, and the shadow of the smoke
uniform float uCloudAmt, uRelief, uExposure, uSat, uNight, uPx;
varying vec2 vGeo;
varying vec3 vPos;
varying vec3 vN;
#ifdef HILLS
uniform float uTime;
varying vec3 vGlow, vThrough;
varying float vMist, vShade;
#endif
${AIR}
${NOISE}
vec2 inBox(vec2 g, float h) { return g / (2.0 * h) + 0.5; }
float cover(vec2 g, float h, float f) { vec2 a = abs(g) / h; return smoothstep(0.0, f, 1.0 - max(a.x, a.y)); }
void main() {
  vec2 g = vGeo, ug = vec2((g.x + uOrigin.x + 180.0) / 360.0, (g.y + uOrigin.y + 90.0) / 180.0);
  // pictures from coarse to fine; each fades out before its own edge
  vec3 c = vec3(0.0);
  if (uHigh > 0.5) {
    c = texture2D(tGlobe, ug).rgb;
    c = mix(c, texture2D(tHemi, inBox(g, 60.0)).rgb, cover(g, 60.0, 0.16) * uOnA.x);
  }
  if (uOnA.y > 0.0) c = mix(c, texture2D(tR15, inBox(g, 15.0)).rgb, mix(1.0, cover(g, 15.0, 0.22) * uOnA.y, uHigh));
  c = mix(c, texture2D(tR4, inBox(g, 4.5)).rgb, cover(g, 4.5, 0.22) * uOnA.z);
  if (uOnA.w > 0.0) c = mix(c, texture2D(tWide, inBox(g, 0.9)).rgb, cover(g, 0.9, 0.24) * uOnA.w);
  if (uOnB.x > 0.0) c = mix(c, texture2D(tMid, inBox(g, 0.178)).rgb, cover(g, 0.178, 0.2) * uOnB.x);
  if (uOnB.y > 0.0) c = mix(c, texture2D(tNear, inBox(g, 0.09)).rgb, cover(g, 0.09, 0.16) * uOnB.y);
  vec2 sp = g - uSpot.xy;
  float inSpot = cover(sp, uSpot.z, 0.14);
  // the close-up has quieter colours than the pictures around it: lead those over to it
  if (uClose > 0.0) c = mix(c, (c + max(c.g - max(c.r, c.b), 0.0) * vec3(0.42, -0.14, 0.03)) * vec3(0.98, 0.95, 0.96), uClose);
  if (uOnB.z > 0.0) c = mix(c, texture2D(tSpot, inBox(sp, uSpot.z)).rgb, inSpot * uOnB.z);
  float fine = 1.0;
  vec4 fm = vec4(0.0);
#ifdef HILLS
  if (uClose > 0.0) {
    // the photo has one pixel for every 10 m: leaves, grass and ash are drawn into it from here on
    vec2 at = vPos.xz, mu = uMapM * (at - uMapC) + 0.5;
    if (max(abs(mu.x - 0.5), abs(mu.y - 0.5)) < 0.495) fm = texture2D(tFire, mu);
    float foot = max(length(dFdx(at)), length(dFdy(at))), near = uClose * (1.0 - smoothstep(0.0030, 0.0075, foot));
    float lum = dot(c, vec3(0.3, 0.6, 0.1)), leafy = smoothstep(-0.004, 0.007, c.g - c.r) * (1.0 - smoothstep(0.05, 0.15, lum));
    float grit = vnoise(at * 230.0) * 0.48 + vnoise(at * 560.0) * 0.32 + vnoise(at * 1250.0) * 0.20;
    float tuft = vnoise(at * 118.0) * 0.6 + vnoise(at * 118.0 + 40.0) * 0.4;
    fine = mix(1.0, mix(0.62 + grit * 0.78, (0.34 + tuft * 0.62) * (0.70 + grit * 0.6), leafy), near);
    c *= fine;
    vec3 ash = mix(vec3(0.020, 0.018, 0.017), vec3(0.115, 0.108, 0.104), smoothstep(0.52, 0.80, vnoise(at * 64.0) * 0.6 + grit * 0.5)) * (0.7 + grit * 0.6);
    c = mix(c, ash, smoothstep(0.30, 0.75, fm.a + (grit - 0.5) * 0.7 * step(0.02, fm.a)) * 0.80 * uClose);
    // the smoke's own shadow lies a little away from the sun
    c *= 1.0 - 0.46 * uSmoke * texture2D(tFire, uMapM * (at + normalize(uSun.xz) * 0.095 - uMapC) + 0.5).r;
  }
#endif

  vec3 up = normalize(vPos - CE), n = normalize(vN);
  vec3 toCam = cameraPosition - vPos;
  float dist = length(toCam);
  vec3 rd = -toCam / dist;
  float sunUp = dot(up, uSun);
  float lit = max(sunUp, 0.0);
  float slope = clamp(max(dot(n, uSun), 0.0) / max(lit, 0.25), 0.5, 1.4);
  float light = (0.05 + 1.02 * pow(lit, 0.8)) * mix(1.0, slope, uRelief);

  vec3 col = c * light * uExposure;
  if (uCloudAmt > 0.001) {
    vec2 off = vec2(0.13, -0.10);
    float k = cover(g, 60.0, 0.16) * uOnB.w;
    float cl = mix(texture2D(tCloudsG, ug).r, texture2D(tClouds, inBox(g, 60.0)).r, k) * uCloudAmt;
    float sh = mix(texture2D(tCloudsG, ug + off / vec2(360.0, 180.0)).r, texture2D(tClouds, inBox(g + off, 60.0)).r, k) * uCloudAmt;
    // sun glint on open water
    vec3 s = sqrt(c);
    float water = smoothstep(0.07, 0.2, s.b - s.r), hn = max(dot(up, normalize(uSun - rd)), 0.0);
    col += vec3(1.0, 0.95, 0.86) * water * lit * (1.0 - cl) * (pow(hn, 420.0) * 0.55 + pow(hn, 48.0) * 0.10) * uCloudAmt;
    col *= 1.0 - 0.42 * sh * (1.0 - cl);
    col = mix(col, vec3(0.93, 0.96, 1.0) * (0.03 + 0.95 * pow(lit, 0.7)), cl);
    // night side: city lights
    if (uNight > 0.0) {
      float dark = 1.0 - smoothstep(-0.10, 0.10, sunUp);
      col += (vec3(1.0, 0.72, 0.38) * pow(texture2D(tLights, inBox(g, 40.0)).r * cover(g, 40.0, 0.2), 1.15) * 1.7 + c * vec3(0.012, 0.017, 0.03)) * dark * (1.0 - cl * 0.7) * uNight;
    }
  }

#ifdef HILLS
  col *= mix(vec3(1.0), vec3(0.74, 0.86, 1.0), 1.0 - vShade) * vShade;
  col = mix(col, vec3(0.80, 0.87, 0.93), vMist);
  vec3 glow = vGlow, through = vThrough;
#else
  vec3 glow, through;
  air(cameraPosition, rd, dist, glow, through);
#endif
  // close by the air is held back so colours stay true; far away it takes over and the plains melt into the sky
  float veil = mix(uVeil, 1.0, uNear * smoothstep(22.0, 120.0, dist));
  col = shoulder(col * mix(vec3(1.0), through, veil) + glow * veil);

  // study area: a line of constant width that lies on the ground, and quieter ground outside it
  vec2 q = uAoiM * (g - uAoiC);
  float d = (max(abs(q.x), abs(q.y)) - 1.0) * 3.2;
  float w = max(fwidth(d), 1e-5);
  col *= 1.0 - uAoiDim * 0.34 * smoothstep(0.0, 0.25, d) * smoothstep(60.0, 12.0, dist);
  if (uAoi > 0.0) {
    // from high up a plain line marks it; close by the glowing border takes over (survey.ts)
    float line = (1.0 - smoothstep(uPx * 0.5, uPx * 0.5 + 1.0, abs(d) / w)) * step(abs(d), 1.2);
    col = mix(col, uAoiCol, line * uAoi);
  }
  if (uScanOn > 0.0 && d < 0.0) {
    // the scan: a bright front crosses the square, the 100 m cells light up behind it, and the risky ones stay lit a while
    vec2 cell = vec2(q.x * 0.5 + 0.5, 0.5 - q.y * 0.5) * 64.0;
    vec4 r = texture2D(tCells, (floor(cell) + 0.5) / 64.0);
    float s = q.x * 0.5 + 0.5, past = uScan - s;
    float wake = past > 0.0 ? exp(-past * 5.5) : 0.0, stay = past > 0.0 ? exp(-past * 1.1) : exp(-(past + 1.6) * 1.1);
    vec2 fw = max(fwidth(cell), vec2(1e-4)), e = abs(fract(cell - 0.5) - 0.5) / fw;
    float grid = (1.0 - smoothstep(0.4, 1.3, min(e.x, e.y))) * smoothstep(0.55, 0.18, max(fw.x, fw.y));
    float k = r.a * (wake * 0.55 + (0.22 + stay * 0.45) * smoothstep(0.35, 0.5, r.a)) * uScanOn;
    col = mix(col, r.rgb * (0.55 + 0.75 * dot(col, vec3(0.3, 0.6, 0.1)) + 0.25), clamp(k, 0.0, 0.8));
    col += vec3(0.80, 1.0, 0.88) * grid * wake * 0.13 * uScanOn;
    float front = past / max(fwidth(s), 1e-5);
    col += vec3(0.85, 1.0, 0.93) * ((1.0 - smoothstep(0.6, 2.2, abs(front))) * 0.85 + (past > 0.0 ? exp(-past * 60.0) * 0.25 : 0.0)) * uScanOn;
  }
  if (uPick.z > 0.0 && d < 0.0) {
    // cross hairs that follow the ground, and the square itself
    vec2 cell = vec2(q.x * 0.5 + 0.5, 0.5 - q.y * 0.5) * 64.0, a = abs(cell - uPick.xy), fw = max(fwidth(cell), vec2(1e-4));
    vec2 hair = (1.0 - smoothstep(vec2(0.35), vec2(1.35), a / fw)) * exp(-a.yx * 0.075);
    float box = max(a.x, a.y), inside = 1.0 - smoothstep(0.5, 0.5 + max(fw.x, fw.y), box);
    col += vec3(1.0, 0.98, 0.92) * max(hair.x, hair.y) * 0.62 * uPick.z;
    col = mix(col, vec3(1.0, 0.98, 0.92), inside * 0.72 * uPick.z);
    col += vec3(1.0, 0.85, 0.55) * exp(-box * box * 0.35) * 0.22 * uPick.z;
  }

  // infrared: a line sweeps along the satellite's track and leaves the heat view behind it
  if (uSweep > -1.35) {
    float a = dot(sp, vec2(-0.21, -0.978)) / uSpot.z;
    float e = max(fwidth(a), 1e-5);
    float seen = 1.0 - smoothstep(-e, e, a - uSweep);
    float lum = dot(col, vec3(0.25, 0.6, 0.15));
    vec3 ir = mix(vec3(0.42, 0.52, 0.64) * lum * 0.62, texture2D(tIr, inBox(sp, uSpot.z)).rgb * mix(1.0, fine, 0.75), inSpot * uIrOn);
#ifdef HILLS
    if (fm.b > 0.004) {
      // embers on the ground between the flames, and the light they throw
      vec2 at = vPos.xz;
      float rag = vnoise(at * 92.0) * 0.6 + vnoise(at * 260.0) * 0.4, hot = smoothstep(0.40, 0.78, fm.b + (rag - 0.5) * 0.6);
      float crack = pow(1.0 - abs(vnoise(at * 170.0 + vec2(0.0, uTime * 0.3)) * 2.0 - 1.0), 4.0);
      ir += vec3(2.0, 0.46, 0.06) * hot * (0.22 + crack * 1.2) + vec3(1.0, 0.27, 0.04) * fm.b * (0.10 + 0.55 * fm.b) * fine;
    }
#endif
    col = mix(col, ir, seen);
    float edge = (uSweep - a) / e;
    col += vec3(0.85, 0.93, 1.0) * ((1.0 - smoothstep(uPx * 0.7, uPx * 0.7 + 1.2, abs(edge))) * 0.8 + step(0.0, edge) * exp(-(uSweep - a) * 16.0) * 0.16);
  }
  col += (grain(gl_FragCoord.xy + 17.0) - 0.5) / 255.0;
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`;

export const SKY_VERT = /* glsl */ `
varying vec3 vPos;
void main() { vPos = position; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`;

export const SKY_FRAG = /* glsl */ `
varying vec3 vPos;
${AIR}
void main() {
  vec3 light, through;
  air(cameraPosition, normalize(vPos - cameraPosition), 1e9, light, through);
  vec3 col = shoulder(light) + (grain(gl_FragCoord.xy) - 0.5) / 255.0;
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`;

export const STAR_VERT = /* glsl */ `
attribute float mag;
varying float vMag;
uniform float uDpr;
void main() { vMag = mag; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); gl_PointSize = (0.9 + mag * 1.5) * uDpr; }`;

export const STAR_FRAG = /* glsl */ `
varying float vMag;
uniform float uAlpha;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  gl_FragColor = vec4(vec3(0.88, 0.93, 1.0), (1.0 - smoothstep(0.35, 1.0, d)) * (0.18 + 0.72 * vMag) * uAlpha);
}`;
