import * as THREE from 'three';
import { OCEAN_GLSL } from './oceanglsl.js';

// Interaction layer around the boat, after the "dynamic waves" and foam
// simulations in Crest and Atlas. A grid that follows the boat holds:
//   r, g  wake wave height now and one step ago (2D wave equation)
//   b     foam, built up where the ocean folds or the hull churns the water,
//         then fading over a few seconds so whitecaps leave streaks.
// The hull pushes the water aside as it moves, so the bow wave, the V of the
// wake and the stern wash all come out of the simulation.

const RES = 512;
const SIZE = 256; // metres across; 0.5 m texels
const STEP = 1 / 60;

export class Interaction {
  constructor(renderer, oceanUniforms) {
    this.renderer = renderer;
    const ok = renderer.capabilities.isWebGL2 &&
      (renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float'));
    this.enabled = ok;
    this.origin = new THREE.Vector2();
    this.acc = 0;
    const opts = {
      type: THREE.HalfFloatType, format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
      wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping,
      depthBuffer: false, stencilBuffer: false,
    };
    this.rt = [new THREE.WebGLRenderTarget(RES, RES, opts), new THREE.WebGLRenderTarget(RES, RES, opts)];
    this.cur = 0;
    this.uniforms = {
      ...oceanUniforms,
      uPrev: { value: null },
      uShift: { value: new THREE.Vector2() },
      uOrigin: { value: new THREE.Vector2() },
      uSize: { value: SIZE },
      uRes: { value: RES },
      uDt: { value: STEP },
      uC: { value: 2.6 },
      uFoamThr: { value: 0.86 },
      uFoamLife: { value: 3.0 },
      uBoatPos: { value: new THREE.Vector2(1e6, 1e6) },
      uBoatFwd: { value: new THREE.Vector2(1, 0) },
      uBoatVel: { value: new THREE.Vector2() },
      uBoatHalf: { value: new THREE.Vector2(4.3, 1.35) },
      uBoatDraft: { value: 0.5 },
      uBoatHeave: { value: 0 },
    };
    this.mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: /* glsl */ `
        ${OCEAN_GLSL}
        uniform sampler2D uPrev;
        uniform vec2 uShift, uOrigin, uBoatPos, uBoatFwd, uBoatVel, uBoatHalf;
        uniform float uSize, uRes, uDt, uC, uFoamThr, uFoamLife, uBoatDraft, uBoatHeave;
        varying vec2 vUv;

        vec4 old(vec2 uv) {
          uv += uShift;
          if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return vec4(0.0);
          return texture2D(uPrev, uv);
        }

        void main() {
          float tx = 1.0 / uRes, dx = uSize / uRes;
          vec4 o = old(vUv);
          float h = o.r, hp = o.g, foam = o.b, wake = o.a;
          vec4 ol = old(vUv - vec2(tx, 0.0)), orr = old(vUv + vec2(tx, 0.0));
          vec4 od = old(vUv - vec2(0.0, tx)), ou = old(vUv + vec2(0.0, tx));
          float hl = ol.r, hr = orr.r, hd = od.r, hu = ou.r;
          // the wake slowly spreads sideways as it ages
          wake = mix(wake, 0.25 * (ol.a + orr.a + od.a + ou.a), 0.06);

          // Wave equation, lightly damped.
          float lap = (hl + hr + hd + hu - 4.0 * h) / (dx * dx);
          float hn = h + (h - hp) * 0.992 + uC * uC * uDt * uDt * lap;

          // The hull: an ellipse in the boat's frame that pushes water down
          // and aside. Moving, it sheds a bow wave and a wake.
          vec2 p = uOrigin + (vUv - 0.5) * uSize;
          vec2 rel = p - uBoatPos;
          vec2 right = vec2(-uBoatFwd.y, uBoatFwd.x);
          vec2 lp = vec2(dot(rel, uBoatFwd), dot(rel, right));
          // fuller aft, fine forward
          float hx = lp.x > 0.0 ? uBoatHalf.x : uBoatHalf.x * 1.05;
          float wx = uBoatHalf.y * (lp.x > 0.0 ? sqrt(max(0.0, 1.0 - pow(lp.x / hx, 2.0))) : 0.85 + 0.15 * sqrt(max(0.0, 1.0 - pow(lp.x / hx, 2.0))));
          float e = pow(lp.x / hx, 2.0) + pow(lp.y / max(wx, 0.05), 2.0);
          float speed = length(uBoatVel);
          // Only motion makes waves: a boat at rest leaves the water calm.
          float push = smoothstep(0.2, 2.0, speed) + clamp(abs(uBoatHeave) * 0.6, 0.0, 1.0);
          if (e < 1.0) {
            float target = -min(uBoatDraft, 0.8) * (1.0 - e) * 0.75 * min(push, 1.0) - clamp(uBoatHeave, -1.0, 1.0) * 0.1;
            hn = mix(hn, target, 0.35);
          }

          // Fade out at the border so nothing reflects back.
          vec2 b = min(vUv, 1.0 - vUv);
          hn *= smoothstep(0.0, 0.06, min(b.x, b.y));

          // Foam source 1: the open ocean folding over (all cascades + swell).
          vec2 slope; vec3 j;
          oceanDeriv(p, 1.0, 1.0, slope, j);
          float J = oceanJacobian(j);
          float fresh = clamp((uFoamThr - J) * 3.5, 0.0, 1.0);

          // Foam source 2: steep wake waves breaking.
          vec2 g = vec2(hr - hl, hu - hd) / (2.0 * dx);
          // (not under or right beside the hull, where the push itself is steep)
          float breakW = smoothstep(0.3, 0.6, length(g)) * smoothstep(1.6, 2.6, e);

          // Foam source 3: water churned along the hull and behind the transom.
          float churn = 0.0, side = 0.0;
          if (e < 1.7) side = smoothstep(1.7, 1.0, e) * smoothstep(0.8, 3.5, speed) * 0.7;
          float aft = -lp.x - hx;
          if (aft > -1.0 && aft < 5.0 && abs(lp.y) < uBoatHalf.y * (0.8 + 0.08 * aft)) churn += smoothstep(0.2, 2.0, speed) * (1.0 - max(aft, 0.0) / 5.0);

          // Whitecaps (b) fade in seconds; the wake (a) lingers as a long trail.
          float edge = smoothstep(0.0, 0.04, min(b.x, b.y));
          foam = max(foam - uDt / uFoamLife, max(fresh, side)) * edge;
          wake = max(wake - uDt / 22.0, 0.0);
          wake = min(wake + (churn * 4.0 + breakW * 0.8) * uDt, 1.0) * edge;

          gl_FragColor = vec4(hn, h, foam, wake);
        }`,
    });
    this.scene = new THREE.Scene();
    this.cam = new THREE.Camera();
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat);
    quad.frustumCulled = false;
    this.scene.add(quad);
    // clear both targets
    const keepC = renderer.getClearColor(new THREE.Color()), keepA = renderer.getClearAlpha();
    renderer.setClearColor(0x000000, 0);
    for (const t of this.rt) { renderer.setRenderTarget(t); renderer.clear(); }
    renderer.setRenderTarget(null);
    renderer.setClearColor(keepC, keepA);
    this.texture = this.rt[0].texture;
  }

  // centre: rest-space point to centre the grid on. boat: rest-space boat state.
  update(dt, centre, boat, foamThr, foamLife) {
    if (!this.enabled) return;
    const u = this.uniforms;
    u.uFoamThr.value = foamThr;
    u.uFoamLife.value = foamLife;
    u.uBoatPos.value.set(boat.x, boat.z);
    u.uBoatFwd.value.set(boat.fx, boat.fz);
    u.uBoatVel.value.set(boat.vx, boat.vz);
    u.uBoatDraft.value = boat.draft;
    u.uBoatHalf.value.set(boat.halfL, boat.halfB);
    u.uBoatHeave.value = boat.heave;
    this.acc = Math.min(this.acc + dt, STEP * 3);
    const r = this.renderer;
    const prevTarget = r.getRenderTarget();
    while (this.acc >= STEP) {
      this.acc -= STEP;
      // follow the centre in whole texels so the grid never smears
      const texel = SIZE / RES;
      const nx = Math.round(centre.x / texel) * texel, nz = Math.round(centre.z / texel) * texel;
      u.uShift.value.set((nx - this.origin.x) / SIZE, (nz - this.origin.y) / SIZE);
      this.origin.set(nx, nz);
      u.uOrigin.value.copy(this.origin);
      u.uPrev.value = this.rt[this.cur].texture;
      this.cur ^= 1;
      r.setRenderTarget(this.rt[this.cur]);
      r.render(this.scene, this.cam);
    }
    r.setRenderTarget(prevTarget);
    this.texture = this.rt[this.cur].texture;
  }
}

export const SIM_SIZE = SIZE;
export const SIM_RES = RES;
