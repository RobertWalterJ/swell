import * as THREE from 'three';

// An original Great Lakes bulk freighter (a "laker"), built from simple
// faceted shapes in the same flat-shaded low-poly look as the Kenney models.
// Laker layout: pilothouse right at the bow, engine house and funnel at the
// stern, a long flat deck of hatch covers between, and a self-unloading boom.
// Local frame: +x forward, +y up, z across; waterline at y = 0.

export const LAKER = { L: 190, B: 22, draft: 7.5, freeboard: 4.5, speed: 5.5 };

const COL = {
  hull: 0xb5432f, bottom: 0x2e2f36, deck: 0x7f8a78, hatch: 0x4f7363, white: 0xe9e4d8,
  black: 0x24262c, glass: 0x1d2b33, boom: 0xe0a83a, band: 0xd8d2c4,
};
const mats = {};
const mat = (k) => (mats[k] ||= new THREE.MeshStandardMaterial({ color: COL[k], roughness: 0.85, flatShading: true }));

function plan(L, B) {
  const s = new THREE.Shape(), h = B / 2, bow = L / 2, st = -L / 2;
  s.moveTo(st + 9, -h);
  s.lineTo(bow - 16, -h);
  s.quadraticCurveTo(bow, -h, bow, 0);
  s.quadraticCurveTo(bow, h, bow - 16, h);
  s.lineTo(st + 9, h);
  s.quadraticCurveTo(st, h, st, 0);
  s.quadraticCurveTo(st, -h, st + 9, -h);
  return s;
}
// Extrude the deck outline upwards from y0 to y1 (shape y becomes world z).
function slab(shape, y0, y1, capMat, sideMat) {
  const g = new THREE.ExtrudeGeometry(shape, { depth: y1 - y0, bevelEnabled: false, curveSegments: 4 });
  g.rotateX(-Math.PI / 2);
  g.translate(0, y0, 0);
  return new THREE.Mesh(g, [capMat, sideMat]);
}
function box(g, w, h, d, x, y, z, m) {
  const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(m));
  o.position.set(x, y + h / 2, z);
  g.add(o);
  return o;
}
// A deckhouse tier with a band of windows on its front and sides.
function house(g, len, wid, h, x, y, front = true) {
  box(g, len, h, wid, x, y, 0, 'white');
  const wy = y + h * 0.45, wh = h * 0.32;
  box(g, len * 0.86, wh, wid + 0.12, x, wy, 0, 'glass');
  if (front) box(g, 0.12, wh, wid * 0.86, x + len / 2 + 0.01, wy, 0, 'glass');
}

export function buildLaker() {
  const { L, B, draft, freeboard: F } = LAKER;
  const g = new THREE.Group();
  const bow = L / 2, st = -L / 2;
  g.add(slab(plan(L, B), -draft, 0.6, mat('bottom'), mat('bottom')));
  g.add(slab(plan(L, B), 0.6, F, mat('deck'), mat('hull')));
  // pale sheer strake along the top of the hull
  g.add(slab(plan(L + 0.1, B + 0.1), F - 0.5, F - 0.2, mat('band'), mat('band')));
  // raised forecastle at the bow
  const fc = new THREE.Shape();
  fc.moveTo(bow - 30, -B / 2); fc.lineTo(bow - 16, -B / 2);
  fc.quadraticCurveTo(bow, -B / 2, bow, 0); fc.quadraticCurveTo(bow, B / 2, bow - 16, B / 2);
  fc.lineTo(bow - 30, B / 2); fc.lineTo(bow - 30, -B / 2);
  g.add(slab(fc, F, F + 2.4, mat('deck'), mat('hull')));
  // forward pilothouse: two tiers and a bridge with wings
  const fx = bow - 21, fy = F + 2.4;
  house(g, 14, B - 3, 2.8, fx, fy);
  house(g, 11, B - 6, 2.6, fx, fy + 2.8);
  house(g, 7, 12, 2.6, fx + 1, fy + 5.4);
  box(g, 4, 0.35, B + 1, fx + 2.5, fy + 5.4, 0, 'white'); // bridge wings
  box(g, 0.4, 9, 0.4, fx + 1, fy + 8, 0, 'black'); // mast
  box(g, 0.6, 0.5, 4, fx + 1, fy + 12, 0, 'black'); // radar
  box(g, 0.3, 8, 0.3, bow - 3, F + 2.4, 0, 'black'); // bow mast
  // anchors on the bow flare
  for (const s of [-1, 1]) box(g, 2.2, 1.6, 0.4, bow - 10, F - 2.2, s * (B / 2 + 0.1), 'black');
  // hatch covers down the deck
  const h0 = bow - 34, h1 = st + 32, n = 19, pitch = (h0 - h1) / n;
  for (let i = 0; i < n; i++) box(g, pitch * 0.62, 0.7, B - 7, h0 - pitch * (i + 0.5), F, 0, 'hatch');
  // stern: engine house, two tiers and the funnel
  const ax = st + 15;
  house(g, 24, B - 1, 3, ax, F, false);
  house(g, 18, B - 4, 3, ax - 1, F + 3);
  house(g, 9, 12, 2.6, ax + 3, F + 6);
  const fun = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.6, 7, 6), mat('black'));
  fun.position.set(ax - 6, F + 9.5, 0);
  g.add(fun);
  const bnd = new THREE.Mesh(new THREE.CylinderGeometry(2.32, 2.45, 1.2, 6), mat('hull'));
  bnd.position.set(ax - 6, F + 10.5, 0);
  g.add(bnd);
  // self-unloading boom lying fore and aft on its saddles
  const bx0 = ax + 12, bLen = 78;
  box(g, bLen, 1.6, 1.8, bx0 + bLen / 2, F + 2.6, 0, 'boom');
  box(g, 3, 4.2, 6, bx0 + 1, F, 0, 'boom'); // slewing base
  for (const k of [0.45, 0.85]) box(g, 0.8, 2.6, 4, bx0 + bLen * k, F, 0, 'black');
  return g;
}

// Steams along a straight lane that passes the focus point, and floats on
// the water the boat sails on: heave, pitch and roll from four samples,
// smoothed heavily because she is 190 m long.
export class Laker {
  constructor(scene, ocean) {
    this.ocean = ocean;
    this.group = buildLaker();
    this.group.visible = false;
    scene.add(this.group);
    this.start = new THREE.Vector2();
    this.dir = new THREE.Vector2(1, 0);
    this.s = 0;
    this.lane = 2600;
    this.heave = 0; this.pitch = 0; this.roll = 0;
    this._q = new THREE.Quaternion(); this._e = new THREE.Euler(0, 0, 0, 'YZX');
  }
  get pos() { return this.start.clone().addScaledVector(this.dir, this.s); }
  // A new lane crossing in front of the focus, closest approach `pass` metres,
  // starting `lead` metres before that point.
  route(fx, fz, viewX, viewZ, pass = 320, lead = 700) {
    const v = new THREE.Vector2(viewX, viewZ);
    if (v.lengthSq() < 1e-6) v.set(1, 0);
    v.normalize();
    // cross the view: heading perpendicular, alternating sides each pass
    this.side = -(this.side || 1);
    this.dir.set(-v.y, v.x).multiplyScalar(this.side);
    const cpa = new THREE.Vector2(fx, fz).addScaledVector(v, pass);
    this.start.copy(cpa).addScaledVector(this.dir, -lead);
    this.s = 0;
    this.lane = lead * 2 + 1200;
  }
  update(dt, focus, view) {
    if (!this.group.visible) return;
    this.s += LAKER.speed * dt;
    if (this.s > this.lane) this.route(focus.x, focus.z, view.x, view.z, 320, 1400);
    const p = this.pos, d = this.dir, { L, B } = LAKER;
    const h = (a, b) => this.ocean.heightAt(p.x + d.x * a - d.y * b, p.y + d.y * a + d.x * b);
    const hb = h(L * 0.4, 0), hs = h(-L * 0.4, 0), hp = h(0, B / 2), hst = h(0, -B / 2);
    const k = 1 - Math.exp(-dt * 0.7);
    this.heave += (0.25 * (hb + hs + hp + hst) * 0.6 - this.heave) * k;
    this.pitch += (Math.atan2(hb - hs, L * 0.8) * 0.5 - this.pitch) * k;
    this.roll += (Math.atan2(hst - hp, B) * 0.4 - this.roll) * k;
    this.group.position.set(p.x, this.heave, p.y);
    this._e.set(this.roll, -Math.atan2(d.y, d.x), this.pitch, 'YZX');
    this.group.quaternion.setFromEuler(this._e);
  }
}
