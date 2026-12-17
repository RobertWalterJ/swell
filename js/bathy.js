// Sea floor depth, shared by the waves (shoaling and breaking), the boat
// (running aground) and the shaders (sea floor, caustics, surf). Plain
// JavaScript with no three.js, so it can be tested headless. BATHY_GLSL must
// compute exactly what Bathymetry.depth() does.
//
// The floor is a flat bed at `base` metres, with an optional island: a dune
// top, a sandy beach, a shallow shelf about 60 m wide, then a drop-off.
// Depth is positive under water and negative on land (height above sea).

export const OPEN_OCEAN = 1e4; // "no floor": deep water

export class Bathymetry {
  constructor() {
    this.base = OPEN_OCEAN;
    this.island = false;
    this.cx = 0; this.cz = 0; this.R = 55;
    this._reach = 0;
  }

  set({ base, island, cx, cz, R }) {
    if (base !== undefined) this.base = base;
    if (island !== undefined) this.island = island;
    if (cx !== undefined) this.cx = cx;
    if (cz !== undefined) this.cz = cz;
    if (R !== undefined) this.R = R;
    // how far past the shoreline the island still lifts the floor
    const b = Math.min(this.base, 400);
    this._reach = this.R + 18 + (b <= 3.3 ? b / 0.055 : 60 + (b - 3.3) / 0.355);
  }

  depth(x, z) {
    if (!this.island) return this.base;
    const dx = x - this.cx, dz = z - this.cz;
    const r = Math.hypot(dx, dz);
    if (r > this._reach) return this.base;
    const th = Math.atan2(dz, dx);
    const rw = r + 9 * Math.sin(3 * th + 1.3) + 5 * Math.sin(5 * th + 0.4) + 3 * Math.sin(8 * th + 2.1);
    const s = rw - this.R;
    const u = (s - 60) / 15; // soft knee at the shelf edge
    const drop = 4.5 * (u > 20 ? u : Math.log(1 + Math.exp(u))) - 0.0814; // 0 at the shoreline
    const e = s < 0 ? 3.2 * (1 - Math.exp(s / 18)) : -0.055 * s - drop;
    return Math.min(this.base, -e);
  }
}

export const BATHY_GLSL = /* glsl */ `
uniform vec4 uBathy;    // island centre x, z, radius, base depth
uniform float uIsland;  // 1 with an island

float bathyDepth(vec2 p) {
  if (uIsland < 0.5) return uBathy.w;
  vec2 d = p - uBathy.xy;
  float r = length(d);
  float th = atan(d.y, d.x);
  float rw = r + 9.0 * sin(3.0 * th + 1.3) + 5.0 * sin(5.0 * th + 0.4) + 3.0 * sin(8.0 * th + 2.1);
  float s = rw - uBathy.z;
  float u = (s - 60.0) / 15.0; // soft knee at the shelf edge
  float drop = 4.5 * (u > 20.0 ? u : log(1.0 + exp(u))) - 0.0814; // 0 at the shoreline
  float e = s < 0.0 ? 3.2 * (1.0 - exp(s / 18.0)) : -0.055 * s - drop;
  return min(uBathy.w, -e);
}
`;
