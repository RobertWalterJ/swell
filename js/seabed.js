import * as THREE from 'three';
import { SKY_GLSL } from './sky.js';
import { makeWaterGeometry } from './water.js';
import { BATHY_GLSL } from './bathy.js';

// A sandy sea floor for shallow water, so the sea has something to be clear
// over. It is lit by sunlight that has already lost colour on its way down
// (red first, then green), and patterned with caustics: the bright, moving
// web that wave-focused sunlight throws on the bottom.

export const ABSORB_GLSL = /* glsl */ `
uniform vec3 uAbsorb; // absorption per metre, r g b
`;

export function makeSeabed(skyUniforms, oceanUniforms, caustics) {
  const uniforms = {
    ...skyUniforms,
    uBathy: oceanUniforms.uBathy,
    uIsland: oceanUniforms.uIsland,
    uAbsorb: { value: new THREE.Vector3(0.2, 0.035, 0.02) },
    uCaustic: { value: caustics.texture },
    uCauCentre: { value: caustics.centre },
    uCauSize: { value: caustics.size },
    uCauOn: { value: 1 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      ${SKY_GLSL}
      ${BATHY_GLSL}
      varying vec3 vWorld;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        float depth = bathyDepth(w.xz);
        // gentle dunes and hollows, flattening out toward the beach
        float amp = clamp(depth / 6.0, 0.12, 1.0);
        float d = ((fbm(w.xz * 0.012) - 0.5) * 0.35 * min(abs(depth), 20.0) + (vnoise(w.xz * 0.08) - 0.5) * 0.6) * amp;
        w.y = -depth + d;
        vWorld = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      ${SKY_GLSL}
      ${ABSORB_GLSL}
      uniform sampler2D uCaustic;
      uniform vec2 uCauCentre;
      uniform float uCauSize, uCauOn;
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
        float depth = -vWorld.y;
        vec3 n = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
        if (n.y < 0.0) n = -n;

        float h = vWorld.y;
        // Stylized like the Kenney models: flat colour bands with crisp
        // edges and only broad, gentle variation (no photo grain).
        float broad = vnoise(p * 0.18);
        vec3 dryS = mix(vec3(0.60, 0.47, 0.30), vec3(0.65, 0.52, 0.34), broad);
        vec3 wetS = vec3(0.44, 0.33, 0.21);
        vec3 bedS = mix(vec3(0.62, 0.52, 0.36), vec3(0.68, 0.57, 0.40), broad);
        // soft ripple stripes on the bed, two tones not grain
        float ripple = sin(dot(p, vec2(0.83, 0.55)) * 2.4 + fbm(p * 0.12) * 6.0);
        bedS *= 0.95 + 0.05 * step(0.3, ripple);
        vec3 col = mix(bedS, wetS, smoothstep(-0.9, -0.6, h));
        col = mix(col, dryS, smoothstep(0.42, 0.5, h + (broad - 0.5) * 0.25));
        // scattered weed and rock patches on the sea floor, flat toned
        float under = 1.0 - smoothstep(-1.5, -0.6, h);
        float patchN = fbm(p * 0.04 + 7.0);
        col = mix(col, vec3(0.28, 0.48, 0.30), smoothstep(0.62, 0.64, patchN) * under);
        float rock = smoothstep(0.73, 0.75, fbm(p * 0.09 - 3.0)) * under;
        col = mix(col, vec3(0.42, 0.42, 0.46), rock);
        // grass caps on the dune tops, Kenney leaf green, hard edge
        vec3 grass = mix(vec3(0.12, 0.36, 0.17), vec3(0.16, 0.42, 0.20), step(0.5, vnoise(p * 0.5)));
        col = mix(col, grass, smoothstep(2.45, 2.55, h + (fbm(p * 0.15) - 0.5) * 1.0));
        vec3 nTex = vec3(0.0, 0.0, 1.0);
        // the sand's own bumps, for lighting (top-down tangent frame)
        n = normalize(n + vec3(nTex.x, 0.0, nTex.y) * 0.6 * (1.0 - rock));

        // Sunlight bends down into the water, losing colour on the way
        // (red first); skylight too.
        vec3 L = uSunDir;
        vec3 Lw = -refract(-L, vec3(0.0, 1.0, 0.0), 1.0 / 1.333);
        float sunUp = smoothstep(-0.05, 0.1, L.y);
        vec3 Ld = depth > 0.15 ? Lw : L;
        float dw = max(depth, 0.0);
        vec3 down = exp(-uAbsorb * dw / max(Lw.y, 0.2));
        vec3 sky = exp(-uAbsorb * dw * 1.2);
        // Caustics: the light map traced through the actual waves, or a
        // drawn stand-in outside it (with the same average brightness).
        vec2 cu = (p - uCauCentre) / uCauSize + 0.5;
        vec2 eb = min(cu, 1.0 - cu);
        float inMap = uCauOn * smoothstep(0.0, 0.12, min(eb.x, eb.y));
        float fake = 0.6 + caustics(p, uTime * 1.3) * 1.4 * (0.4 + 0.6 * exp(-depth * 0.04));
        float real = texture2D(uCaustic, cu).r;
        float I = mix(fake, real, inMap);
        I = mix(1.0, I, smoothstep(0.0, 0.3, depth));
        vec3 light = uSunColor * max(dot(n, Ld), 0.0) * down * sunUp * I
                   + skyColor(vec3(0.0, 1.0, 0.0)) * 0.55 * sky;
        gl_FragColor = vec4(col * light, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(makeWaterGeometry(320, 2500, 0.5), mat);
  mesh.frustumCulled = false;
  return mesh;
}
