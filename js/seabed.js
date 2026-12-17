import * as THREE from 'three';
import { SKY_GLSL } from './sky.js';
import { makeWaterGeometry } from './water.js';

// A sandy sea floor for shallow water, so the sea has something to be clear
// over. It is lit by sunlight that has already lost colour on its way down
// (red first, then green), and patterned with caustics: the bright, moving
// web that wave-focused sunlight throws on the bottom.

export const ABSORB_GLSL = /* glsl */ `
uniform vec3 uAbsorb; // absorption per metre, r g b
`;

export function makeSeabed(skyUniforms) {
  const uniforms = {
    ...skyUniforms,
    uAbsorb: { value: new THREE.Vector3(0.2, 0.035, 0.02) },
    uFloor: { value: 8 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      ${SKY_GLSL}
      uniform float uFloor;
      varying vec3 vWorld;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        // gentle dunes and hollows
        float d = (fbm(w.xz * 0.012) - 0.5) * 0.35 * uFloor + (vnoise(w.xz * 0.08) - 0.5) * 0.6;
        w.y = -uFloor + d;
        vWorld = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      ${SKY_GLSL}
      ${ABSORB_GLSL}
      varying vec3 vWorld;

      vec2 hash22(vec2 p) {
        vec3 a = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
        a += dot(a, a.yzx + 33.33);
        return fract((a.xx + a.yz) * a.zy);
      }
      // Distance to the nearest cell edge of an animated Voronoi pattern.
      float cellEdge(vec2 p, float t) {
        vec2 i = floor(p), f = fract(p);
        float d1 = 8.0, d2 = 8.0;
        for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
          vec2 g = vec2(float(x), float(y));
          vec2 h = hash22(i + g);
          vec2 o = 0.5 + 0.45 * sin(t + 6.2831 * h);
          float d = length(g + o - f);
          if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
        }
        return d2 - d1;
      }
      float caustics(vec2 p, float t) {
        float a = cellEdge(p * 0.55, t * 0.9);
        float b = cellEdge(p * 0.55 * 1.37 + 3.1, -t * 0.7);
        float e = min(a, b);
        return pow(1.0 - smoothstep(0.0, 0.22, e), 3.0);
      }

      void main() {
        vec2 p = vWorld.xz;
        float depth = max(-vWorld.y, 0.1);
        vec3 n = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
        if (n.y < 0.0) n = -n;

        // sand, wind ripples, scattered weed and rock
        vec3 sand = vec3(0.62, 0.52, 0.34);
        float ripple = sin(dot(p, vec2(0.83, 0.55)) * 3.2 + fbm(p * 0.25) * 7.0);
        sand *= 0.92 + 0.08 * ripple;
        sand *= 0.85 + 0.3 * vnoise(p * 1.7);
        float patchN = fbm(p * 0.04 + 7.0);
        vec3 weed = vec3(0.12, 0.2, 0.09) * (0.7 + 0.6 * vnoise(p * 3.0));
        vec3 col = mix(sand, weed, smoothstep(0.6, 0.68, patchN));
        float rock = smoothstep(0.72, 0.76, fbm(p * 0.09 - 3.0));
        col = mix(col, vec3(0.22, 0.21, 0.2) * (0.6 + 0.8 * vnoise(p * 4.0)), rock);

        // sunlight loses colour on its way down; skylight too
        vec3 L = uSunDir;
        float sunUp = smoothstep(-0.05, 0.1, L.y);
        vec3 down = exp(-uAbsorb * depth / max(L.y, 0.2));
        vec3 sky = exp(-uAbsorb * depth * 1.2);
        vec3 light = uSunColor * max(dot(n, L), 0.0) * down * sunUp
                   + skyColor(vec3(0.0, 1.0, 0.0)) * 0.55 * sky;
        float c = caustics(p, uTime * 1.3);
        light += uSunColor * down * sunUp * c * 1.6 * (0.4 + 0.6 * exp(-depth * 0.04));
        gl_FragColor = vec4(col * light, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(makeWaterGeometry(200, 2500, 0.6), mat);
  mesh.frustumCulled = false;
  return mesh;
}
