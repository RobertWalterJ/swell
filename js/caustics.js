import * as THREE from 'three';
import { OCEAN_GLSL } from './oceanglsl.js';

// Real caustics, after Evan Wallace's WebGL Water (MIT,
// github.com/evanw/webgl-water). A fine grid of the water surface is drawn
// from above; every vertex sends a ray of sunlight through the wavy surface
// (Snell's law) down to the sea floor and is placed where it lands. Where
// the waves bunch rays together, the little triangles shrink, and the light
// they carry gets brighter by the ratio of areas. The result is a light map
// of the floor around the camera's focus; the floor multiplies sunlight by
// it. Outside the map the floor falls back to a cheaper drawn pattern.

const RES_HI = 512;  // light map texels
const SIZE = 64;     // metres of floor the map covers
const GRID_HI = 320; // surface grid cells along a side (phones use less)
const MARGIN = 20;   // extra surface around the map, for slanted rays

export class Caustics {
  constructor(renderer, oceanUniforms, sunDir, lite = false) {
    const RES = lite ? 256 : RES_HI, GRID = lite ? 200 : GRID_HI;
    this.res = RES; this.grid = GRID;
    this.renderer = renderer;
    this.size = SIZE;
    this.centre = new THREE.Vector2();
    this.rt = new THREE.WebGLRenderTarget(RES, RES, {
      type: THREE.HalfFloatType, depthBuffer: false,
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
    });
    this.texture = this.rt.texture;

    const g = new THREE.PlaneGeometry(1, 1, GRID, GRID);
    g.rotateX(-Math.PI / 2);
    this.uniforms = {
      ...oceanUniforms,
      uSun: { value: sunDir },
      uMapCentre: { value: this.centre },
      uGridCentre: { value: new THREE.Vector2() },
      uMapSize: { value: SIZE },
      uGridSize: { value: SIZE + 2 * MARGIN },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      side: THREE.DoubleSide,
      depthTest: false, depthWrite: false,
      transparent: true,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      vertexShader: /* glsl */ `
        ${OCEAN_GLSL}
        uniform vec3 uSun;
        uniform vec2 uMapCentre, uGridCentre;
        uniform float uMapSize, uGridSize;
        varying vec2 vOld, vNew;
        varying float vLit, vContrast;
        const float ETA = 1.0 / 1.333;
        void main() {
          vec2 p = uGridCentre + position.xz * uGridSize;
          float depth = bathyDepth(p);
          // The finest ripples only make caustics in the first metre or two;
          // deeper down their light smears out, so leave them out there.
          float f2 = 1.0 / (1.0 + max(depth, 0.0) * 0.35);
          vec3 d = oceanDisp(p, 1.0, f2);
          vec2 slope; vec3 jac;
          oceanDeriv(p, 1.0, f2, slope, jac);
          float jx = max(1.0 + jac.x, 0.25), jz = max(1.0 + jac.y, 0.25);
          vec3 N = normalize(vec3(-slope.x / jx, 1.0, -slope.y / jz));
          vec3 I = -normalize(uSun);
          vec3 r = refract(I, N, ETA);
          vec3 r0 = refract(I, vec3(0.0, 1.0, 0.0), ETA);
          // where the ray from this bit of surface reaches the floor...
          vec3 s = vec3(p.x, 0.0, p.y) + d;
          float floorY = -max(depth, 0.0);
          vec3 hit = s + r * ((s.y - floorY) / max(-r.y, 0.05));
          // ...and where it would land if the sea were flat
          vec3 hit0 = vec3(p.x, 0.0, p.y) + r0 * (-floorY / max(-r0.y, 0.05));
          vOld = hit0.xz;
          vNew = hit.xz;
          vLit = smoothstep(0.05, 0.4, depth);
          // The sun is a disc, not a point: the deeper the floor, the more
          // each bright line blurs, so contrast falls with depth.
          vContrast = 1.0 / (1.0 + max(depth, 0.0) * 0.12);
          gl_Position = vec4((hit.xz - uMapCentre) / (0.5 * uMapSize), 0.0, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vOld, vNew;
        varying float vLit, vContrast;
        void main() {
          float oldArea = length(dFdx(vOld)) * length(dFdy(vOld));
          float newArea = length(dFdx(vNew)) * length(dFdy(vNew));
          float k = min(oldArea / max(newArea, 1e-7), 6.0);
          // Each triangle adds its light; flat water adds up to exactly 1.
          // Blend toward that even light by vContrast (weighted per triangle,
          // so overlapping folds still sum correctly).
          float lit = mix(1.0, k, vContrast) * vLit + (1.0 - vLit);
          gl_FragColor = vec4(vec3(lit), 1.0);
        }`,
    });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.scene = new THREE.Scene();
    this.scene.add(this.mesh);
    this.camera = new THREE.Camera();
  }

  // focus: world x, z to centre the map on; floorDepth: typical depth there
  update(focusX, focusZ, floorDepth) {
    const texel = SIZE / this.res;
    this.centre.set(Math.round(focusX / texel) * texel, Math.round(focusZ / texel) * texel);
    // Sunlight slants under water, so the surface that lights this patch of
    // floor sits up-sun of it. Shift the grid to match.
    const L = this.uniforms.uSun.value;
    const sinT = Math.hypot(L.x, L.z) / 1.333;
    const tanT = sinT / Math.sqrt(Math.max(1 - sinT * sinT, 1e-3));
    const h = Math.hypot(L.x, L.z) || 1;
    const off = Math.min(floorDepth, 25) * tanT;
    const gridStep = (SIZE + 2 * MARGIN) / this.grid;
    this.uniforms.uGridCentre.value.set(
      Math.round((this.centre.x + (L.x / h) * off) / gridStep) * gridStep,
      Math.round((this.centre.y + (L.z / h) * off) / gridStep) * gridStep,
    );
    const r = this.renderer;
    const prev = r.getRenderTarget();
    const cc = r.getClearColor(new THREE.Color()), ca = r.getClearAlpha();
    r.setRenderTarget(this.rt);
    r.setClearColor(0x000000, 1);
    r.clear(true, false, false);
    r.render(this.scene, this.camera);
    r.setRenderTarget(prev);
    r.setClearColor(cc, ca);
  }
}
