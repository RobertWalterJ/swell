import * as THREE from 'three';

// One sky function, shared by the sky dome and the water's reflections, so
// what the sea reflects always matches what is overhead.
export const SKY_GLSL = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uTime;
uniform float uCloud;
uniform vec2 uCloudWind;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1, 0)), u.x),
             mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { s += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; }
  return s;
}

vec3 skyColor(vec3 d) {
  float day = smoothstep(-0.12, 0.3, uSunDir.y);
  vec3 zenith = mix(vec3(0.010, 0.016, 0.045), vec3(0.07, 0.20, 0.52), day);
  vec3 horizon = mix(vec3(0.06, 0.06, 0.09), vec3(0.55, 0.68, 0.82), day);
  float sunAmt = max(dot(d, uSunDir), 0.0);
  float golden = (1.0 - smoothstep(0.0, 0.4, uSunDir.y)) * smoothstep(-0.15, 0.0, uSunDir.y);
  horizon = mix(horizon, vec3(1.0, 0.48, 0.22), golden * (0.35 + 0.65 * pow(sunAmt, 3.0)));
  float h = max(d.y, 0.0);
  vec3 col = mix(horizon, zenith, pow(h, 0.5));
  col += uSunColor * pow(sunAmt, 10.0) * 0.12;
  col += uSunColor * pow(sunAmt, 200.0) * 0.6;

  // Clouds on a flat layer overhead.
  if (d.y > 0.0 && uCloud > 0.0) {
    vec2 uv = d.xz / (d.y + 0.12) * 0.9 + uCloudWind * uTime;
    float n = fbm(uv * 0.6) * 0.65 + fbm(uv * 2.1) * 0.35;
    float cov = smoothstep(1.0 - uCloud, 1.0 - uCloud + 0.35, n);
    float fade = smoothstep(0.0, 0.18, d.y);
    vec3 lit = mix(vec3(0.35, 0.36, 0.42), vec3(1.0), day) * (0.55 + 0.45 * day);
    lit = mix(lit, lit * vec3(1.0, 0.72, 0.55), golden);
    vec3 cloud = lit * (0.75 + 0.25 * n) + uSunColor * pow(sunAmt, 6.0) * 0.4;
    col = mix(col, cloud, cov * fade * 0.92);
  }
  if (d.y < 0.0) col = horizon * mix(1.0, 0.75, clamp(-d.y * 3.0, 0.0, 1.0));
  return col;
}
`;

export function makeSkyUniforms() {
  return {
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uSunColor: { value: new THREE.Color(1, 1, 1) },
    uTime: { value: 0 },
    uCloud: { value: 0.45 },
    uCloudWind: { value: new THREE.Vector2(0.004, 0.002) },
  };
}

export function makeSkyDome(uniforms) {
  const mat = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position = p.xyww;
      }`,
    fragmentShader: /* glsl */ `
      ${SKY_GLSL}
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        vec3 col = skyColor(d);
        float disk = smoothstep(0.99955, 0.99975, dot(d, uSunDir));
        col += uSunColor * disk * 12.0 * smoothstep(-0.02, 0.02, d.y);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1000, 48, 24), mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;
  return mesh;
}

// Sun direction and colour from elevation and azimuth in degrees.
export function sunFrom(elevDeg, azDeg, outDir, outColor) {
  const e = THREE.MathUtils.degToRad(elevDeg), a = THREE.MathUtils.degToRad(azDeg);
  outDir.set(Math.cos(e) * Math.cos(a), Math.sin(e), Math.cos(e) * Math.sin(a));
  const warm = 1 - THREE.MathUtils.smoothstep(elevDeg, 0, 25);
  const night = THREE.MathUtils.smoothstep(elevDeg, -6, 2);
  outColor.setRGB(1.0, 0.93 - 0.45 * warm, 0.85 - 0.65 * warm).multiplyScalar(2.6 * night + 0.05);
}
