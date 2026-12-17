import * as THREE from 'three';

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

// Displacement (dx, h, dz) of the surface point resting at p.
// f1, f2 fade the two smaller cascades with distance.
vec3 oceanDisp(vec2 p, float f1, float f2) {
  vec3 d = texture2D(uDisp0, cuv(p, uCascL.x, uCascN.x)).xyz;
  d += texture2D(uDisp1, cuv(p, uCascL.y, uCascN.y)).xyz * f1;
  d += texture2D(uDisp2, cuv(p, uCascL.z, uCascN.z)).xyz * f2;
  for (int i = 0; i < ${MAX_GERSTNER}; i++) {
    if (float(i) >= uGCount) break;
    vec4 a = uGA[i], b = uGB[i];
    float th = a.z * dot(a.xy, p) - b.x * uOceanTime + b.z;
    float c = cos(th), s = sin(th);
    d += vec3(b.y * a.w * a.x * c, a.w * s, b.y * a.w * a.y * c);
  }
  return d;
}

// Slopes and horizontal-displacement derivatives, all cascades plus swell.
// out: slope = (dh/dx, dh/dz); jac = (dDx/dx, dDz/dz, dDx/dz)
void oceanDeriv(vec2 p, float f1, float f2, out vec2 slope, out vec3 jac) {
  vec2 u0 = cuv(p, uCascL.x, uCascN.x), u1 = cuv(p, uCascL.y, uCascN.y), u2 = cuv(p, uCascL.z, uCascN.z);
  vec4 a0 = texture2D(uDeriv0, u0), a1 = texture2D(uDeriv1, u1) * f1, a2 = texture2D(uDeriv2, u2) * f2;
  slope = a0.xy + a1.xy + a2.xy;
  float xz = texture2D(uDisp0, u0).w + texture2D(uDisp1, u1).w * f1 + texture2D(uDisp2, u2).w * f2;
  jac = vec3(a0.z + a1.z + a2.z, a0.w + a1.w + a2.w, xz);
  for (int i = 0; i < ${MAX_GERSTNER}; i++) {
    if (float(i) >= uGCount) break;
    vec4 a = uGA[i], b = uGB[i];
    float th = a.z * dot(a.xy, p) - b.x * uOceanTime + b.z;
    float c = cos(th), s = sin(th);
    float ka = a.z * a.w;
    slope += a.xy * ka * c;
    float q = -b.y * ka * s;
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
  };
}

export function syncOceanUniforms(u, ocean) {
  u.uOceanTime.value = ocean.time;
  const g = ocean.gerstner;
  u.uGCount.value = g.length;
  g.forEach((w, i) => {
    u.uGA.value[i].set(w.dx, w.dz, w.k, w.A);
    u.uGB.value[i].set(w.w, w.Q, w.ph, 0);
  });
}
