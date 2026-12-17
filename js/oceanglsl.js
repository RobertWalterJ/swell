import * as THREE from 'three';
import { BATHY_GLSL } from './bathy.js';

// GLSL and uniforms shared by everything that reads the ocean on the GPU:
// the water surface and the interaction (wake and foam) simulation. One
// definition means the folding test for whitecaps, the surface you see and
// the foam simulation all agree.

export const MAX_GERSTNER = 6;

export const OCEAN_GLSL = /* glsl */ `
uniform sampler2D uDisp0, uDisp1, uDisp2, uDeriv0, uDeriv1, uDeriv2;
uniform vec3 uCascL;   // patch sizes
uniform vec3 uCascN;   // grid sizes
uniform vec4 uGA[${MAX_GERSTNER}]; // dir.x, dir.z, k, amplitude
uniform vec4 uGB[${MAX_GERSTNER}]; // omega, Q, phase, unused
uniform float uGCount;
uniform float uOceanTime;

vec2 cuv(vec2 p, float L, float n) { return p / L + 0.5 / n; }

${BATHY_GLSL}

// Shallow water, as Ocean._shore() in ocean.js: per-wave shoaling Ks, then
// a depth-limited cap and a breaking amount.
float gKs[${MAX_GERSTNER}];
float shoaling(float kh) {
  if (kh > 3.0) return 1.0;
  float e = exp(-2.0 * kh);
  float t = (1.0 - e) / (1.0 + e);
  float s2 = 0.5 * (exp(2.0 * kh) - exp(-2.0 * kh));
  float n = 0.5 * (1.0 + 2.0 * kh / s2);
  return min(1.0 / sqrt(2.0 * n * t), 2.2);
}
// out: x fade of the spectrum, y height scale, z breaking 0..1, w horizontal fade
vec4 oceanShore(vec2 p, out float depth) {
  float d = bathyDepth(p);
  depth = d;
  if (d >= 200.0) {
    for (int i = 0; i < ${MAX_GERSTNER}; i++) gKs[i] = 1.0;
    return vec4(1.0, 1.0, 0.0, 1.0);
  }
  float dd = max(d, 0.01), H = 0.0;
  for (int i = 0; i < ${MAX_GERSTNER}; i++) {
    gKs[i] = 1.0;
    if (float(i) >= uGCount) continue;
    gKs[i] = shoaling(uGA[i].z * dd);
    float a = uGA[i].w * gKs[i];
    H += a * a;
  }
  float ratio = 2.83 * sqrt(H) / max(0.6 * max(d, 0.0), 1e-3);
  return vec4(clamp(d / 4.0, 0.0, 1.0), ratio > 1.0 ? 1.0 / ratio : 1.0,
              smoothstep(0.7, 1.1, ratio), clamp(d, 0.0, 1.0));
}

// Displacement (dx, h, dz) of the surface point resting at p.
// f1, f2 fade the two smaller cascades with distance.
vec3 oceanDisp(vec2 p, float f1, float f2) {
  float depth;
  vec4 sh = oceanShore(p, depth);
  vec3 d = texture2D(uDisp0, cuv(p, uCascL.x, uCascN.x)).xyz;
  d += texture2D(uDisp1, cuv(p, uCascL.y, uCascN.y)).xyz * f1;
  d += texture2D(uDisp2, cuv(p, uCascL.z, uCascN.z)).xyz * f2;
  d *= sh.x;
  for (int i = 0; i < ${MAX_GERSTNER}; i++) {
    if (float(i) >= uGCount) break;
    vec4 a = uGA[i], b = uGB[i];
    float th = a.z * dot(a.xy, p) - b.x * uOceanTime + b.z;
    float c = cos(th), s = sin(th);
    float amp = a.w * gKs[i] * sh.y;
    float q0 = b.y * amp, qmax = 0.95 / (a.z * uGCount);
    float qa = (q0 + (qmax - q0) * sh.z * 0.85) * sh.w;
    float la = sh.z * amp * 1.1 * sh.w;
    float hx = qa * c + la * s;
    d += vec3(hx * a.x, amp * s, hx * a.y);
  }
  return d;
}

// Slopes and horizontal-displacement derivatives, all cascades plus swell.
// out: slope = (dh/dx, dh/dz); jac = (dDx/dx, dDz/dz, dDx/dz)
// In shallow water the shoaling factors are treated as locally constant.
void oceanDeriv(vec2 p, float f1, float f2, out vec2 slope, out vec3 jac) {
  float depth;
  vec4 sh = oceanShore(p, depth);
  vec2 u0 = cuv(p, uCascL.x, uCascN.x), u1 = cuv(p, uCascL.y, uCascN.y), u2 = cuv(p, uCascL.z, uCascN.z);
  vec4 a0 = texture2D(uDeriv0, u0), a1 = texture2D(uDeriv1, u1) * f1, a2 = texture2D(uDeriv2, u2) * f2;
  slope = (a0.xy + a1.xy + a2.xy) * sh.x;
  float xz = texture2D(uDisp0, u0).w + texture2D(uDisp1, u1).w * f1 + texture2D(uDisp2, u2).w * f2;
  jac = vec3(a0.z + a1.z + a2.z, a0.w + a1.w + a2.w, xz) * sh.x;
  for (int i = 0; i < ${MAX_GERSTNER}; i++) {
    if (float(i) >= uGCount) break;
    vec4 a = uGA[i], b = uGB[i];
    float th = a.z * dot(a.xy, p) - b.x * uOceanTime + b.z;
    float c = cos(th), s = sin(th);
    float amp = a.w * gKs[i] * sh.y;
    float q0 = b.y * amp, qmax = 0.95 / (a.z * uGCount);
    float qa = (q0 + (qmax - q0) * sh.z * 0.85) * sh.w;
    float la = sh.z * amp * 1.1 * sh.w;
    slope += a.xy * a.z * amp * c;
    float q = a.z * (la * c - qa * s);
    jac += vec3(q * a.x * a.x, q * a.y * a.y, q * a.x * a.y);
  }
}

// Jacobian of the horizontal mapping: below 1 the surface is being squeezed,
// near or below 0 it folds over. This is where whitecaps break.
float oceanJacobian(vec3 j) {
  return (1.0 + j.x) * (1.0 + j.y) - j.z * j.z;
}
`;

export function makeOceanUniforms(oceanTex) {
  const it = oceanTex.items;
  return {
    uDisp0: { value: it[0].dispTex }, uDisp1: { value: it[1].dispTex }, uDisp2: { value: it[2].dispTex },
    uDeriv0: { value: it[0].derivTex }, uDeriv1: { value: it[1].derivTex }, uDeriv2: { value: it[2].derivTex },
    uCascL: { value: new THREE.Vector3(it[0].c.L, it[1].c.L, it[2].c.L) },
    uCascN: { value: new THREE.Vector3(it[0].c.n, it[1].c.n, it[2].c.n) },
    uGA: { value: Array.from({ length: MAX_GERSTNER }, () => new THREE.Vector4()) },
    uGB: { value: Array.from({ length: MAX_GERSTNER }, () => new THREE.Vector4()) },
    uGCount: { value: 0 },
    uOceanTime: { value: 0 },
    uBathy: { value: new THREE.Vector4(0, 0, 55, 1e4) },
    uIsland: { value: 0 },
  };
}

export function syncOceanUniforms(u, ocean) {
  u.uOceanTime.value = ocean.time;
  const bt = ocean.bathy;
  if (bt) { u.uBathy.value.set(bt.cx, bt.cz, bt.R, Math.min(bt.base, 1e4)); u.uIsland.value = bt.island ? 1 : 0; }
  const g = ocean.gerstner;
  u.uGCount.value = g.length;
  g.forEach((w, i) => {
    u.uGA.value[i].set(w.dx, w.dz, w.k, w.A);
    u.uGB.value[i].set(w.w, w.Q, w.ph, 0);
  });
}
