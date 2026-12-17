import * as THREE from 'three';
import { SKY_GLSL } from './sky.js';

// A square grid that is dense under the camera and stretches to the horizon.
export function makeWaterGeometry(cells = 320, radius = 6000, inner = 0.3) {
  const half = cells / 2;
  const c = (inner * half) / radius; // linear share sets spacing at the centre
  const map = (u) => Math.sign(u) * radius * (c * Math.abs(u) + (1 - c) * Math.abs(u) ** 4);
  const pos = new Float32Array((cells + 1) * (cells + 1) * 3);
  let p = 0;
  for (let j = 0; j <= cells; j++) {
    const z = map(j / half - 1);
    for (let i = 0; i <= cells; i++) {
      pos[p++] = map(i / half - 1); pos[p++] = 0; pos[p++] = z;
    }
  }
  const idx = new Uint32Array(cells * cells * 6);
  let q = 0;
  for (let j = 0; j < cells; j++) {
    for (let i = 0; i < cells; i++) {
      const a = j * (cells + 1) + i, b = a + 1, d = a + cells + 1, e = d + 1;
      idx[q++] = a; idx[q++] = d; idx[q++] = b;
      idx[q++] = b; idx[q++] = d; idx[q++] = e;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), radius * 2);
  return g;
}

function makeTex(n, data, type) {
  const t = new THREE.DataTexture(data, n, n, THREE.RGBAFormat, type);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}

// Bridges the CPU ocean to GPU textures, using full floats where the device
// can filter them and half floats elsewhere.
export class OceanTextures {
  constructor(renderer, ocean) {
    this.ocean = ocean;
    this.useFloat = renderer.extensions.has('OES_texture_float_linear');
    this.items = ocean.cascades.map((c) => {
      const N = c.n * c.n * 4;
      const disp = this.useFloat ? c.disp : new Uint16Array(N);
      const deriv = this.useFloat ? c.deriv : new Uint16Array(N);
      const type = this.useFloat ? THREE.FloatType : THREE.HalfFloatType;
      return { c, dispTex: makeTex(c.n, disp, type), derivTex: makeTex(c.n, deriv, type) };
    });
  }
  update() {
    for (const it of this.items) {
      if (!this.useFloat) {
        const a = it.dispTex.image.data, b = it.derivTex.image.data;
        const da = it.c.disp, db = it.c.deriv, toHalf = THREE.DataUtils.toHalfFloat;
        for (let i = 0; i < a.length; i++) { a[i] = toHalf(da[i]); b[i] = toHalf(db[i]); }
      }
      it.dispTex.needsUpdate = true;
      it.derivTex.needsUpdate = true;
    }
  }
}

export function makeWaterMaterial(skyUniforms, oceanTex) {
  const [A, B] = oceanTex.items;
  const uniforms = {
    ...skyUniforms,
    uDispA: { value: A.dispTex }, uDerivA: { value: A.derivTex },
    uDispB: { value: B.dispTex }, uDerivB: { value: B.derivTex },
    uLA: { value: A.c.L }, uLB: { value: B.c.L },
    uNA: { value: A.c.n }, uNB: { value: B.c.n },
    uHs: { value: 1.5 },
    uFog: { value: 0.00035 },
    uFoamAmount: { value: 1.0 },
    uFoamB: { value: 0.3 },
  };
  return new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      uniform sampler2D uDispA, uDispB;
      uniform float uLA, uLB, uNA, uNB;
      varying vec3 vWorld;
      varying vec2 vRest;
      varying float vHeight;
      varying float vFadeB;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        float dist = length(w.xz - cameraPosition.xz);
        float fadeB = 1.0 - smoothstep(80.0, 400.0, dist);
        vec3 d = texture2D(uDispA, w.xz / uLA + 0.5 / uNA).xyz;
        d += texture2D(uDispB, w.xz / uLB + 0.5 / uNB).xyz * fadeB;
        vRest = w.xz;
        vHeight = d.y;
        vFadeB = fadeB;
        w.xyz += d;
        vWorld = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      ${SKY_GLSL}
      uniform sampler2D uDispA, uDispB, uDerivA, uDerivB;
      uniform float uLA, uLB, uNA, uNB, uHs, uFog, uFoamAmount, uFoamB;
      varying vec3 vWorld;
      varying vec2 vRest;
      varying float vHeight;
      varying float vFadeB;

      void main() {
        vec2 uvA = vRest / uLA + 0.5 / uNA, uvB = vRest / uLB + 0.5 / uNB;
        vec3 toCam = cameraPosition - vWorld;
        float dist = length(toCam);
        vec3 V = toCam / dist;
        float fB = 1.0 - smoothstep(120.0, 700.0, dist);

        vec4 dA = texture2D(uDerivA, uvA);
        vec4 dB = texture2D(uDerivB, uvB) * fB;
        float sx = dA.x + dB.x, sz = dA.y + dB.y;
        float jx = max(1.0 + dA.z + dB.z, 0.25), jz = max(1.0 + dA.w + dB.w, 0.25);
        vec3 N = normalize(vec3(-sx / jx, 1.0, -sz / jz));
        N = normalize(mix(N, vec3(0.0, 1.0, 0.0), smoothstep(600.0, 5000.0, dist) * 0.6));
        float nv = dot(N, V);
        if (nv < 0.02) { N = normalize(N + V * (0.02 - nv)); nv = 0.02; }

        vec3 L = uSunDir;
        float sunUp = smoothstep(-0.06, 0.08, L.y);
        vec3 amb = skyColor(vec3(0.0, 1.0, 0.0)) * 0.9 + skyColor(normalize(vec3(V.x, 0.15, V.z))) * 0.3;

        // Reflection
        float fres = 0.02 + 0.98 * pow(1.0 - nv, 5.0);
        vec3 R = reflect(-V, N); R.y = abs(R.y);
        vec3 refl = skyColor(R);

        // Body colour and light scattered through thin crests.
        vec3 deep = vec3(0.003, 0.016, 0.032);
        vec3 scatter = vec3(0.01, 0.19, 0.17);
        float crest = clamp(vHeight / max(uHs * 0.45, 0.15), 0.0, 2.0);
        float back = pow(max(dot(L, -V), 0.0), 4.0) * pow(0.5 - 0.5 * dot(L, N), 3.0);
        vec3 body = deep * amb
          + scatter * uSunColor * sunUp * (2.2 * crest * back + 0.18 * nv * nv)
          + scatter * amb * 0.35 * (0.3 + crest)
          + deep * uSunColor * max(dot(N, L), 0.0) * 0.6;

        vec3 col = mix(body, refl, fres);

        // Sun glint, broadening with distance.
        float shin = mix(1400.0, 90.0, smoothstep(30.0, 2500.0, dist));
        vec3 H = normalize(L + V);
        col += uSunColor * sunUp * pow(max(dot(N, H), 0.0), shin) * shin * 0.012 * (0.4 + fres);

        // Whitecaps: foam built up where crests fold, broken up with noise.
        float foam = (texture2D(uDispA, uvA).w + texture2D(uDispB, uvB).w * uFoamB * vFadeB) * uFoamAmount;
        float n1 = fbm(vRest * 0.45 + vec2(uTime * 0.05, 0.0));
        float n2 = fbm(vRest * 2.3 - vec2(0.0, uTime * 0.08));
        float tex = n1 * 0.55 + n2 * 0.45;
        float mask = smoothstep(0.2, 0.75, foam * 1.4 - (1.0 - tex) * 0.75);
        float haze = clamp(foam, 0.0, 1.0) * 0.25 * smoothstep(0.35, 0.7, tex);
        vec3 foamCol = amb * 0.85 + uSunColor * max(dot(N, L), 0.0) * 0.75 * sunUp;
        col = mix(col, foamCol, clamp(mask * 0.95 + haze, 0.0, 1.0));

        // Haze toward the horizon.
        float fogF = 1.0 - exp(-dist * uFog);
        col = mix(col, skyColor(normalize(vec3(-V.x, 0.0, -V.z) + vec3(0.0, 0.005, 0.0))), fogF);

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}
