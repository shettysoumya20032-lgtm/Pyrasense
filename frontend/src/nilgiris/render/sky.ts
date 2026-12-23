// The sky: photographs taken at different hours, turned so that their sun stands where the real sun is, and blended in between.
import * as THREE from 'three';
import { shader, type Frame } from './frame';

export const SKY = /* glsl */ `
uniform sampler2D uSkyA;
uniform sampler2D uSkyB;
uniform vec4 uSkyKA;   // darkest and brightest log2 value, turn, strength
uniform vec4 uSkyKB;
uniform vec4 uSkyWarp; // height scale and sun height of each picture
uniform float uSkyMix;
vec3 onePic(sampler2D m, vec4 k, float ratio, float at, float az, float el) {
  float e = el < at ? el * ratio : ratio * at + (el - at) * (90.0 - ratio * at) / max(90.0 - at, 1.0);
  // soft cubic filter: the pictures have fewer pixels per degree than the screen
  vec2 s = vec2(textureSize(m, 0)), p = vec2(az - k.z, 1.0 - e / 90.0) * s - 0.5, f = fract(p);
  p = floor(p);
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f)), w1 = 1.0 + f * f * (-2.5 + 1.5 * f), w2 = f * (0.5 + f * (2.0 - 1.5 * f)), w3 = f * f * (-0.5 + 0.5 * f), g = w1 + w2;
  vec2 a = (p - 0.5) / s, b = (p + 0.5 + w2 / g) / s, c = (p + 2.5) / s;
  a.y = max(a.y, 0.5 / s.y); c.y = min(c.y, 1.0 - 0.5 / s.y); b.y = min(b.y, 1.0 - 0.5 / s.y);
  vec3 t = textureLod(m, vec2(b.x, a.y), 0.0).rgb * g.x * w0.y + textureLod(m, vec2(a.x, b.y), 0.0).rgb * w0.x * g.y + textureLod(m, b, 0.0).rgb * g.x * g.y
    + textureLod(m, vec2(c.x, b.y), 0.0).rgb * w3.x * g.y + textureLod(m, vec2(b.x, c.y), 0.0).rgb * g.x * w3.y;
  float n = g.x * w0.y + w0.x * g.y + g.x * g.y + w3.x * g.y + g.x * w3.y;
  return exp2(mix(vec3(k.x), vec3(k.y), clamp(t / n, 0.0, 1.0))) * k.w;
}
vec3 skyAt(vec3 v) {
  float az = atan(v.z, v.x) * 0.15915494, el = max(degrees(asin(clamp(v.y, -1.0, 1.0))), 0.0);
  vec3 c = vec3(0.0);
  if (uSkyMix < 1.0) c += onePic(uSkyA, uSkyKA, uSkyWarp.x, uSkyWarp.y, az, el) * (1.0 - uSkyMix);
  if (uSkyMix > 0.0) c += onePic(uSkyB, uSkyKB, uSkyWarp.z, uSkyWarp.w, az, el) * uSkyMix;
  return c;
}
`;

const VERT = /* glsl */ `
in vec3 position;
uniform mat4 uInvView;
uniform mat4 projectionMatrix;
out vec3 vDir;
void main() {
  vec4 p = vec4(position.xy, 1.0, 1.0);
  vDir = mat3(uInvView) * vec3((p.x + projectionMatrix[2][0]) / projectionMatrix[0][0], (p.y + projectionMatrix[2][1]) / projectionMatrix[1][1], -1.0);
  gl_Position = p.xyww;
}`;

const FRAG = /* glsl */ `
in vec3 vDir;
out vec4 o;
uniform vec3 uEye;
uniform vec3 uSun;
uniform vec4 uHaze;
uniform vec3 uHazeRGB;
uniform sampler2D uRing;
uniform vec4 uDisc;
${SKY}
void main() {
  vec3 v = normalize(vDir);
  vec3 c = skyAt(v);
  float m = dot(v, uSun);
  if (uDisc.w > 0.5) {
    // the sun is half a degree wide; its glare is added later by the lens bloom
    float r = uDisc.w > 1.5 ? 0.0052 : 0.0047, a = acos(clamp(m, -1.0, 1.0));
    float d = 1.0 - smoothstep(r * 0.88, r * 1.1, a);
    float clear = smoothstep(-0.004, 0.004, v.y);
    c += uDisc.rgb * d * clear * (uDisc.w > 1.5 ? 16.0 : 90.0);
    c += uDisc.rgb * exp(-a * 34.0) * (uDisc.w > 1.5 ? 0.25 : 0.5) * clear;
  }
  // haze thickens towards the horizon and below it, so the ground's far edge never shows a seam
  vec3 h = texture(uRing, vec2(atan(v.z, v.x) * 0.15915494, 0.5)).rgb;
  float up = max(v.y, 0.0008), od = uHaze.x * uHaze.y * exp(-uEye.y / uHaze.y) / up;
  vec3 T = v.y <= 0.0 ? vec3(0.0) : exp(-od * uHazeRGB * 0.22) * (1.0 - exp(-v.y * v.y / 0.0016));
  c = mix(h, c, T);
  o = vec4(c, 1.0);
}`;

export class Sky {
  readonly mesh: THREE.Mesh;
  private inv = { value: new THREE.Matrix4() };
  constructor(frame: Frame) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.mesh = new THREE.Mesh(g, shader(frame, VERT, FRAG, { uInvView: this.inv }, { depthTest: true, depthWrite: false, depthFunc: THREE.LessEqualDepth }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 50;
  }
  update(cam: THREE.Camera) { this.inv.value.copy(cam.matrixWorld); }
  dispose() { this.mesh.geometry.dispose(); (this.mesh.material as THREE.Material).dispose(); }
}
