import * as THREE from 'three';
import { SKY_GLSL } from './sky.js';
import { OCEAN_GLSL } from './oceanglsl.js';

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

export function makeWaterMaterial(skyUniforms, oceanUniforms, sim) {
  const uniforms = {
    ...skyUniforms,
    ...oceanUniforms,
    uSim: { value: sim.texture },
    uSimOrigin: { value: sim.origin },
    uSimSize: { value: sim.uniforms.uSize.value },
    uSimOn: { value: sim.enabled ? 1 : 0 },
    uHs: { value: 1.5 },
    uFog: { value: 0.00035 },
    uFoamAmount: { value: 1.0 },
    uFoamThr: { value: 0.86 },
    // hull footprint, so the sea is not drawn inside the boat
    uHullPos: { value: new THREE.Vector2(1e6, 1e6) },
    uHullFwd: { value: new THREE.Vector2(1, 0) },
    uHullHalf: { value: new THREE.Vector2(4, 1.3) },
    uHullDeck: { value: 0 },
    // what lies under the surface: an opaque pass rendered just before
    uSceneColor: { value: null },
    uSceneDepth: { value: null },
    uResolution: { value: new THREE.Vector2(1, 1) },
    uNear: { value: 0.3 },
    uFar: { value: 20000 },
    uAbsorb: { value: new THREE.Vector3(0.2, 0.035, 0.02) },
    uRefract: { value: 0.035 },
  };
  return new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      ${OCEAN_GLSL}
      uniform sampler2D uSim;
      uniform vec2 uSimOrigin;
      uniform float uSimSize, uSimOn;
      varying vec3 vWorld;
      varying vec2 vRest;
      varying float vHeight;
      varying float vViewZ;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        float dist = length(w.xz - cameraPosition.xz);
        float f1 = 1.0 - smoothstep(150.0, 900.0, dist);
        float f2 = 1.0 - smoothstep(25.0, 120.0, dist);
        vec3 d = oceanDisp(w.xz, f1, f2);
        vec2 su = (w.xz - uSimOrigin) / uSimSize + 0.5;
        if (uSimOn > 0.5 && all(greaterThan(su, vec2(0.0))) && all(lessThan(su, vec2(1.0)))) d.y += texture2D(uSim, su).r;
        vRest = w.xz;
        vHeight = d.y;
        w.xyz += d;
        vWorld = w.xyz;
        vec4 v = viewMatrix * w;
        vViewZ = -v.z;
        gl_Position = projectionMatrix * v;
      }`,
    fragmentShader: /* glsl */ `
      ${SKY_GLSL}
      ${OCEAN_GLSL}
      uniform sampler2D uSim;
      uniform vec2 uSimOrigin;
      uniform float uSimSize, uSimOn, uHs, uFog, uFoamAmount, uFoamThr, uHullDeck;
      uniform vec2 uHullPos, uHullFwd, uHullHalf;
      uniform sampler2D uSceneColor, uSceneDepth;
      uniform vec2 uResolution;
      uniform float uNear, uFar, uRefract;
      uniform vec3 uAbsorb;
      varying float vViewZ;
      varying vec3 vWorld;
      varying vec2 vRest;
      varying float vHeight;

      float eyeDepth(vec2 uv) {
        float z = texture2D(uSceneDepth, uv).r * 2.0 - 1.0;
        return 2.0 * uNear * uFar / (uFar + uNear - z * (uFar - uNear));
      }

      void main() {
        // Inside the hull and below its deck: nothing to draw.
        vec2 hr = vWorld.xz - uHullPos;
        vec2 hl = vec2(dot(hr, uHullFwd), dot(hr, vec2(-uHullFwd.y, uHullFwd.x))) / uHullHalf;
        if (dot(hl, hl) < 0.9 && vWorld.y < uHullDeck) discard;
        vec3 toCam = cameraPosition - vWorld;
        float dist = length(toCam);
        vec3 V = toCam / dist;
        float f1 = 1.0 - smoothstep(300.0, 1500.0, dist);
        float f2 = 1.0 - smoothstep(40.0, 260.0, dist);

        vec2 slope; vec3 jac;
        oceanDeriv(vRest, f1, f2, slope, jac);
        float J = oceanJacobian(jac);
        float bdepth;
        vec4 shore = oceanShore(vRest, bdepth);

        // Interaction layer: wake waves and persistent foam near the boat.
        vec2 su = (vRest - uSimOrigin) / uSimSize + 0.5;
        vec2 eb = min(su, 1.0 - su);
        float inSim = uSimOn * smoothstep(0.0, 0.08, min(eb.x, eb.y));
        float simFoam = 0.0, simWake = 0.0;
        if (inSim > 0.0) {
          float t = 1.0 / 512.0, dx = uSimSize / 512.0;
          vec4 c = texture2D(uSim, su);
          float hl = texture2D(uSim, su - vec2(t, 0.0)).r, hr = texture2D(uSim, su + vec2(t, 0.0)).r;
          float hd = texture2D(uSim, su - vec2(0.0, t)).r, hu = texture2D(uSim, su + vec2(0.0, t)).r;
          slope += vec2(hr - hl, hu - hd) / (2.0 * dx) * inSim;
          simFoam = c.b; simWake = c.a * inSim;
        }

        float jx = max(1.0 + jac.x, 0.25), jz = max(1.0 + jac.y, 0.25);
        vec3 N = normalize(vec3(-slope.x / jx, 1.0, -slope.y / jz));
        N = normalize(mix(N, vec3(0.0, 1.0, 0.0), smoothstep(800.0, 6000.0, dist) * 0.5));
        float nv = dot(N, V);
        if (nv < 0.02) { N = normalize(N + V * (0.02 - nv)); nv = 0.02; }

        vec3 L = uSunDir;
        float sunUp = smoothstep(-0.06, 0.08, L.y);
        vec3 amb = skyColor(vec3(0.0, 1.0, 0.0)) * 0.9 + skyColor(normalize(vec3(V.x, 0.15, V.z))) * 0.3;

        float fres = 0.02 + 0.98 * pow(1.0 - nv, 5.0);
        vec3 R = reflect(-V, N); R.y = abs(R.y);
        vec3 refl = skyColor(R);

        vec3 deep = vec3(0.003, 0.016, 0.032);
        vec3 scatter = vec3(0.01, 0.19, 0.17);
        float crest = clamp(vHeight / max(uHs * 0.45, 0.15), 0.0, 2.0);
        float back = pow(max(dot(L, -V), 0.0), 4.0) * pow(0.5 - 0.5 * dot(L, N), 3.0);
        vec3 body = deep * amb
          + scatter * uSunColor * sunUp * (2.2 * crest * back + 0.18 * nv * nv)
          + scatter * amb * 0.35 * (0.3 + crest)
          + deep * uSunColor * max(dot(N, L), 0.0) * 0.6;
        // Transparency: look through the surface at what the opaque pass saw
        // (sea floor, the hull below the waterline), bent by the waves, and
        // dimmed by the water in between, red first (Beer-Lambert). With
        // nothing near enough underneath, this fades to the body colour.
        vec2 suv = gl_FragCoord.xy / uResolution;
        float thick0 = eyeDepth(suv) - vViewZ;
        vec2 ruv = suv + N.xz * uRefract * clamp(thick0 * 0.25, 0.0, 1.0);
        float zr = eyeDepth(ruv);
        if (zr < vViewZ) { ruv = suv; zr = eyeDepth(suv); }
        float thick = max(zr - vViewZ, 0.0);
        vec3 T = exp(-uAbsorb * thick);
        vec3 behind = texture2D(uSceneColor, ruv).rgb;
        vec3 under = behind * T + body * (1.0 - T);
        vec3 col = mix(under, refl, fres);

        float shin = mix(1400.0, 90.0, smoothstep(30.0, 2500.0, dist));
        vec3 H = normalize(L + V);
        col += uSunColor * sunUp * pow(max(dot(N, H), 0.0), shin) * shin * 0.012 * (0.4 + fres);

        // Whitecaps: instantaneous where the whole surface folds; near the
        // boat the simulation carries them on as fading streaks, plus the wake.
        float instant = clamp((uFoamThr - J) * 3.5, 0.0, 1.0);
        float foam = mix(instant, max(instant, simFoam), inSim) * uFoamAmount;
        // Surf: breaking crests turn to whitewater that runs up the beach,
        // and a band of swash foam laps at the waterline.
        float crestUp = vHeight / max(0.25 * max(bdepth, 0.4), 0.12);
        float surf = smoothstep(0.25, 1.0, shore.z) * smoothstep(0.3, 1.1, crestUp) * 0.85;
        surf = max(surf, (1.0 - smoothstep(0.05, 0.5, bdepth)) * 0.7);
        foam = max(foam, surf * (0.6 + 0.5 * uFoamAmount));
        float n1 = fbm(vRest * 0.35 + vec2(uTime * 0.04, 0.0));
        float n2 = fbm(vRest * 1.9 - vec2(0.0, uTime * 0.07));
        float n3 = vnoise(vRest * 6.0);
        float tex = n1 * 0.45 + n2 * 0.4 + n3 * 0.15;
        float mask = smoothstep(0.25, 0.7, foam * 1.3 - (1.0 - tex) * 0.8);
        float lace = smoothstep(0.55, 0.75, tex) * clamp(foam * 1.5, 0.0, 1.0) * 0.35;
        vec3 foamCol = amb * 0.85 + uSunColor * max(dot(N, L), 0.0) * 0.75 * sunUp;
        // Wake: dense white at the stern, breaking into lace as it ages.
        float wt = n2 * 0.6 + n3 * 0.4;
        float wmask = smoothstep(0.9, 1.05, simWake * 0.8 + wt * 0.45) + smoothstep(0.66, 0.8, wt) * clamp(simWake * 2.0, 0.0, 1.0) * 0.45;
        col = mix(col, foamCol, clamp(mask * 0.95 + lace + wmask * 0.9, 0.0, 1.0));

        float fogF = 1.0 - exp(-dist * uFog);
        col = mix(col, skyColor(normalize(vec3(-V.x, 0.0, -V.z) + vec3(0.0, 0.005, 0.0))), fogF);

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}
