// Rigid-body boat floating on the spectral ocean. Plain JavaScript (no
// three.js) so it can be tested headless.
//
// Forces follow Jacques Kerner's model for Just Cause 3: the hull is a
// triangle mesh, each triangle is clipped at the water surface, and every
// submerged piece contributes hydrostatic pressure (buoyancy) plus pressure
// and friction drag from its velocity relative to the moving water.
//
// Body axes: +x forward, +y up, +z starboard. The waterline is y = 0 in the
// hull's design coordinates.

const RHO = 1025, G = 9.81, RHO_AIR = 1.225;

// Hull specifications. Design coordinates: metres, waterline at y = 0.
export const SPECS = {
  sloop: {
    length: 8.6, beam: 2.7, depth: 0.42, sheer: 0.78, sheerRise: 0.32,
    keel: { x: [-0.55, 0.45], y: [-1.55, -0.5], t: 0.06 },
    comY: -1.0, sailArea: 34, ce: [0.25, 4.2], rudder: { x: -4.4, y: -0.6, area: 0.45 },
    helm: [-3.4, 0],
    roll: 0.95, yaw: 5.0, pitch: 5.2,
  },
  // Sized to Kenney's CC0 pirate ship model at 1.5 m per model unit.
  galleon: {
    length: 16.5, beam: 6.2, depth: 1.5, sheer: 2.1, sheerRise: 1.4,
    keel: { x: [-6.5, 5.5], y: [-2.1, -1.2], t: 0.25 },
    comY: -1.5, sailArea: 320, ce: [0.4, 8.0], rudder: { x: -8.4, y: -1.2, area: 2.2 },
    helm: [-5.4, 0], // where the helmsman stands, in the drawn ship's frame
    roll: 4.0, yaw: 22, pitch: 23,
  },
};
export let HULL = SPECS.sloop;

// Hull lines: half-beam, canoe-body depth and sheer height at station s
// (0 = transom, 1 = stem).
export function hullLines(s, H = HULL) {
  const B = H.beam / 2;
  const t = (s - 0.42) / (s < 0.42 ? 0.62 : 0.58);
  const b = B * Math.sqrt(Math.max(0, 1 - t * t));
  const u = (s - 0.45) / (s < 0.45 ? 0.75 : 0.6);
  const d = H.depth * (0.14 + 0.86 * Math.sqrt(Math.max(0, 1 - u * u)));
  const sheer = H.sheer + H.sheerRise * s * s - 0.08 * H.sheer * Math.sin(Math.PI * s);
  return { x: -H.length / 2 + s * H.length, b, d, sheer };
}

// Half-section points from keel (centreline) to sheer, starboard side.
export function sectionPoints(s, below, above, H = HULL) {
  const { x, b, d, sheer } = hullLines(s, H);
  const pts = [];
  const e = 2.6; // superellipse exponent: firm bilge
  for (let i = 0; i <= below; i++) {
    const th = (i / below) * (Math.PI / 2);
    const c = Math.cos(th), sn = Math.sin(th);
    pts.push([x, -d * Math.pow(c, 2 / e), b * Math.pow(sn, 2 / e)]);
  }
  for (let i = 1; i <= above; i++) {
    const f = i / above;
    pts.push([x, sheer * f, b * (1 + 0.06 * f)]); // slight flare
  }
  return pts;
}

// Closed triangle mesh of the hull (topsides, deck, transom) plus the keel.
export function buildHullMesh(stations, below, above, H = HULL) {
  const verts = [], tris = [];
  const grid = [];
  for (let i = 0; i <= stations; i++) {
    const s = i / stations;
    const half = sectionPoints(s, below, above, H);
    // port sheer -> keel -> starboard sheer
    const row = [];
    for (let j = half.length - 1; j >= 1; j--) row.push([half[j][0], half[j][1], -half[j][2]]);
    for (let j = 0; j < half.length; j++) row.push(half[j]);
    grid.push(row.map((p) => { verts.push(p); return verts.length - 1; }));
  }
  const cols = grid[0].length;
  for (let i = 0; i < stations; i++) {
    for (let j = 0; j < cols - 1; j++) {
      const a = grid[i][j], b = grid[i][j + 1], c = grid[i + 1][j], d = grid[i + 1][j + 1];
      tris.push([a, c, b], [b, c, d]);
    }
    // deck strip between port and starboard sheer
    tris.push([grid[i][0], grid[i][cols - 1], grid[i + 1][0]]);
    tris.push([grid[i][cols - 1], grid[i + 1][cols - 1], grid[i + 1][0]]);
  }
  // transom: fan from its centre
  const tc = verts.length;
  const lt = hullLines(0, H);
  verts.push([lt.x, (lt.sheer - lt.d) / 2, 0]);
  for (let j = 0; j < cols - 1; j++) tris.push([tc, grid[0][j], grid[0][j + 1]]);
  tris.push([tc, grid[0][cols - 1], grid[0][0]]);

  const hullTriCount = tris.length;
  // keel fin as a thin closed box
  const k0 = verts.length;
  const kx = H.keel.x, ky = H.keel.y, kz = [-H.keel.t, H.keel.t];
  for (const x of kx) for (const y of ky) for (const z of kz) verts.push([x, y, z]);
  const box = [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]];
  for (const [a, b, c, d] of box) tris.push([k0 + a, k0 + b, k0 + c], [k0 + a, k0 + c, k0 + d]);

  // Orient every triangle outward from an interior reference point.
  const out = [];
  tris.forEach((t, idx) => {
    const [p, q, r] = t.map((i) => verts[i]);
    const ux = q[0] - p[0], uy = q[1] - p[1], uz = q[2] - p[2];
    const vx = r[0] - p[0], vy = r[1] - p[1], vz = r[2] - p[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-9) return; // degenerate (at the stem)
    nx /= len; ny /= len; nz /= len;
    const cx = (p[0] + q[0] + r[0]) / 3, cy = (p[1] + q[1] + r[1]) / 3, cz = (p[2] + q[2] + r[2]) / 3;
    const ref = idx < hullTriCount
      ? [Math.min(Math.max(cx, -H.length / 2 + 0.07 * H.length), H.length / 2 - 0.1 * H.length), 0.2 * H.sheer, 0]
      : [(kx[0] + kx[1]) / 2, (ky[0] + ky[1]) / 2, 0];
    if (nx * (cx - ref[0]) + ny * (cy - ref[1]) + nz * (cz - ref[2]) < 0) {
      out.push([t[0], t[2], t[1]]);
    } else out.push(t);
  });
  return { verts, tris: out };
}

function quatToMat(q, m) {
  const [w, x, y, z] = q;
  m[0] = 1 - 2 * (y * y + z * z); m[1] = 2 * (x * y - w * z); m[2] = 2 * (x * z + w * y);
  m[3] = 2 * (x * y + w * z); m[4] = 1 - 2 * (x * x + z * z); m[5] = 2 * (y * z - w * x);
  m[6] = 2 * (x * z - w * y); m[7] = 2 * (y * z + w * x); m[8] = 1 - 2 * (x * x + y * y);
  return m;
}

export class BoatPhysics {
  constructor(ocean, spec = SPECS.sloop) {
    this.ocean = ocean;
    this.spec = spec;
    HULL = spec;
    const mesh = buildHullMesh(12, 4, 2, spec);
    this.tris = mesh.tris;
    this.nv = mesh.verts.length;

    // Position the centre of mass low (ballast keel), then find mass and
    // trim from the design waterline in still water.
    this.comY = spec.comY;
    const flat = { surfaceAt: (x, z, o) => { o[0] = 0; o[1] = o[2] = o[3] = 0; return o; } };
    this.local = new Float32Array(this.nv * 3);
    mesh.verts.forEach((p, i) => { this.local[i * 3] = p[0]; this.local[i * 3 + 1] = p[1] - this.comY; this.local[i * 3 + 2] = p[2]; });
    this.pos = [0, this.comY, 0];
    this.q = [1, 0, 0, 0];
    this.vel = [0, 0, 0];
    this.omega = [0, 0, 0];
    this.R = new Float32Array(9);
    this.world = new Float32Array(this.nv * 3);
    this.surf = new Float32Array(this.nv * 4);
    this.mass = 1; this.inertia = [1, 1, 1];
    const f = this._forces(flat, true);
    this.mass = f.buoyancy / G;
    const cbx = f.tbz / f.buoyancy; // centre of buoyancy along x (from pitch torque)
    for (let i = 0; i < this.nv; i++) this.local[i * 3] -= cbx;
    this.cbx = cbx;
    const m = this.mass;
    this.inertia = [m * spec.roll, m * spec.yaw, m * spec.pitch]; // roll, yaw, pitch

    // Controls and rig
    this.rudder = 0;          // -1..1 (positive turns to starboard)
    this.sailPower = 1;       // 0..1 sheet / reef
    // Game drive: extra push along the bow, applied at the centre of mass so
    // it adds speed without adding heel or weather helm. 1 is real physics.
    this.drive = 1;
    this.sailArea = spec.sailArea;
    this.ceLocal = [spec.ce[0] - cbx, spec.ce[1] - this.comY, 0];
    this.rudderLocal = [spec.rudder.x - cbx, spec.rudder.y - this.comY, 0];
    this.rudderArea = spec.rudder.area;
    this.wind = [0, 0, 0];    // true wind velocity, m/s
    this.telemetry = { speed: 0, heel: 0, pitch: 0, awa: 0, aws: 0, boom: 0, submerged: 0 };
  }

  _forces(ocean, init = false) {
    const R = quatToMat(this.q, this.R);
    const P = this.pos, L = this.local, W = this.world, S = this.surf;
    for (let i = 0; i < this.nv; i++) {
      const x = L[i * 3], y = L[i * 3 + 1], z = L[i * 3 + 2];
      const wx = R[0] * x + R[1] * y + R[2] * z + P[0];
      const wy = R[3] * x + R[4] * y + R[5] * z + P[1];
      const wz = R[6] * x + R[7] * y + R[8] * z + P[2];
      W[i * 3] = wx; W[i * 3 + 1] = wy; W[i * 3 + 2] = wz;
      const o = ocean.surfaceAt(wx, wz, this._s || (this._s = [0, 0, 0, 0]));
      S[i * 4] = o[0] - wy; S[i * 4 + 1] = o[1]; S[i * 4 + 2] = o[2]; S[i * 4 + 3] = o[3];
    }
    const F = [0, 0, 0], T = [0, 0, 0];
    let buoyancy = 0, tbz = 0, wetArea = 0;
    const V = this.vel, Om = this.omega;
    const pts = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];

    const addTri = (a, b, c, nx, ny, nz, wvx, wvy, wvz) => {
      // a, b, c: [x, y, z, depth]
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
      const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      const area = 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
      if (area < 1e-7) return;
      const cx = (a[0] + b[0] + c[0]) / 3, cy = (a[1] + b[1] + c[1]) / 3, cz = (a[2] + b[2] + c[2]) / 3;
      const depth = (a[3] + b[3] + c[3]) / 3;
      // Hydrostatic pressure pushes inward along the normal.
      const p = RHO * G * depth * area;
      let fx = -p * nx, fy = -p * ny, fz = -p * nz;
      buoyancy += fy;
      wetArea += area;
      const rx = cx - P[0], ry = cy - P[1], rz = cz - P[2];
      if (!init) {
        // Velocity of this patch relative to the moving water.
        const px = V[0] + Om[1] * rz - Om[2] * ry - wvx;
        const py = V[1] + Om[2] * rx - Om[0] * rz - wvy;
        const pz = V[2] + Om[0] * ry - Om[1] * rx - wvz;
        const sp = Math.hypot(px, py, pz);
        if (sp > 1e-4) {
          const cs = (px * nx + py * ny + pz * nz) / sp;
          // Pressure drag on faces pushing into the water, suction behind.
          const k = cs > 0
            ? -(60 * sp + 260 * sp * sp) * area * cs * cs
            : (30 * sp + 110 * sp * sp) * area * cs * cs;
          fx += k * nx; fy += k * ny; fz += k * nz;
          // Skin friction on the tangential flow.
          const vn = sp * cs;
          const tx = px - vn * nx, ty = py - vn * ny, tz = pz - vn * nz;
          const tl = Math.hypot(tx, ty, tz);
          const fr = -0.5 * RHO * 0.004 * area * tl;
          fx += fr * tx; fy += fr * ty; fz += fr * tz;
        }
      }
      F[0] += fx; F[1] += fy; F[2] += fz;
      T[0] += ry * fz - rz * fy; T[1] += rz * fx - rx * fz; T[2] += rx * fy - ry * fx;
      if (init) tbz += rx * fy; // moment arm along x for buoyancy
    };

    const lerp = (o, p, q, t) => {
      o[0] = p[0] + (q[0] - p[0]) * t; o[1] = p[1] + (q[1] - p[1]) * t;
      o[2] = p[2] + (q[2] - p[2]) * t; o[3] = 0;
      return o;
    };

    for (const t of this.tris) {
      const ia = t[0], ib = t[1], ic = t[2];
      const da = S[ia * 4], db = S[ib * 4], dc = S[ic * 4];
      if (da <= 0 && db <= 0 && dc <= 0) continue;
      // world normal
      const A = [W[ia * 3], W[ia * 3 + 1], W[ia * 3 + 2], da];
      const B = [W[ib * 3], W[ib * 3 + 1], W[ib * 3 + 2], db];
      const C = [W[ic * 3], W[ic * 3 + 1], W[ic * 3 + 2], dc];
      const ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2];
      const vx = C[0] - A[0], vy = C[1] - A[1], vz = C[2] - A[2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const nl = Math.hypot(nx, ny, nz);
      if (nl < 1e-12) continue;
      nx /= nl; ny /= nl; nz /= nl;
      const wvx = (S[ia * 4 + 1] + S[ib * 4 + 1] + S[ic * 4 + 1]) / 3;
      const wvy = (S[ia * 4 + 2] + S[ib * 4 + 2] + S[ic * 4 + 2]) / 3;
      const wvz = (S[ia * 4 + 3] + S[ib * 4 + 3] + S[ic * 4 + 3]) / 3;
      const v = [A, B, C];
      const wet = v.filter((p) => p[3] > 0).length;
      if (wet === 3) { addTri(A, B, C, nx, ny, nz, wvx, wvy, wvz); continue; }
      // rotate so the odd vertex is first
      let k = 0;
      if (wet === 1) k = v.findIndex((p) => p[3] > 0);
      else k = v.findIndex((p) => p[3] <= 0);
      const p0 = v[k], p1 = v[(k + 1) % 3], p2 = v[(k + 2) % 3];
      const m1 = lerp(pts[0], p0, p1, p0[3] / (p0[3] - p1[3]));
      const m2 = lerp(pts[1], p0, p2, p0[3] / (p0[3] - p2[3]));
      if (wet === 1) addTri(p0, m1, m2, nx, ny, nz, wvx, wvy, wvz);
      else {
        addTri(m1, p1, p2, nx, ny, nz, wvx, wvy, wvz);
        addTri(m1, p2, m2, nx, ny, nz, wvx, wvy, wvz);
      }
    }
    return { F, T, buoyancy, tbz, wetArea };
  }

  step(dt) {
    const ocean = this.ocean;
    const { F, T, wetArea } = this._forces(ocean);
    const R = this.R, m = this.mass;
    F[1] -= m * G;
    this._ground(F, T);

    // Body axes in world space
    const fwd = [R[0], R[3], R[6]], up = [R[1], R[4], R[7]];
    const hf = Math.hypot(fwd[0], fwd[2]) || 1;
    const fx = fwd[0] / hf, fz = fwd[2] / hf;

    // Sail: lift and drag from the apparent wind, auto-trimmed.
    const ax = this.wind[0] - this.vel[0], az = this.wind[2] - this.vel[2];
    const aws = Math.hypot(ax, az);
    let awa = 0, boom = 0;
    if (aws > 0.05) {
      const fromX = -ax / aws, fromZ = -az / aws;
      awa = Math.acos(Math.max(-1, Math.min(1, fromX * fx + fromZ * fz)));
      const side = Math.sign(fromX * fz - fromZ * fx) || 1; // +1: wind from port
      const deg = (awa * 180) / Math.PI;
      let cl;
      if (deg < 25) cl = 0.25 * (deg / 25);
      else if (deg < 45) cl = 0.25 + 1.05 * ((deg - 25) / 20);
      else if (deg < 100) cl = 1.3 - 0.3 * ((deg - 45) / 55);
      else cl = 1.0 - 0.8 * ((deg - 100) / 80);
      const cd = 0.12 + 1.1 * Math.pow(awa / Math.PI, 2);
      // Sails twist off and spill wind as the boat heels past about 30 degrees.
      const spill = Math.min(1, Math.max(0, (up[1] - 0.6) / 0.27));
      const qA = 0.5 * RHO_AIR * aws * aws * this.sailArea * this.sailPower * Math.pow(Math.max(up[1], 0), 1.5) * spill;
      // lift perpendicular to the apparent wind, toward the bow
      let lx = -az / aws, lz = ax / aws;
      if (lx * fx + lz * fz < 0) { lx = -lx; lz = -lz; }
      const sx = qA * (cl * lx + cd * (ax / aws)), sz = qA * (cl * lz + cd * (az / aws));
      const ce = this.ceLocal;
      const rx = R[0] * ce[0] + R[1] * ce[1] + R[2] * ce[2];
      const ry = R[3] * ce[0] + R[4] * ce[1] + R[5] * ce[2];
      const rz = R[6] * ce[0] + R[7] * ce[1] + R[8] * ce[2];
      F[0] += sx; F[2] += sz;
      const fp = sx * fx + sz * fz;
      if (fp > 0 && this.drive !== 1) { F[0] += (this.drive - 1) * fp * fx; F[2] += (this.drive - 1) * fp * fz; }
      T[0] += ry * sz; T[1] += rz * sx - rx * sz; T[2] += -ry * sx;
      boom = side * Math.min(awa * 0.5, 1.4) * (0.6 + 0.4 * this.sailPower);
    }

    // Rudder: a small foil at the stern.
    {
      const rl = this.rudderLocal;
      const rx = R[0] * rl[0] + R[1] * rl[1] + R[2] * rl[2];
      const ry = R[3] * rl[0] + R[4] * rl[1] + R[5] * rl[2];
      const rz = R[6] * rl[0] + R[7] * rl[1] + R[8] * rl[2];
      const wx = this.pos[0] + rx, wy = this.pos[1] + ry, wz = this.pos[2] + rz;
      const depth = ocean.heightAt(wx, wz) - wy;
      if (depth > 0) {
        const Om = this.omega, V = this.vel;
        const px = V[0] + Om[1] * rz - Om[2] * ry, py = V[1] + Om[2] * rx - Om[0] * rz, pz = V[2] + Om[0] * ry - Om[1] * rx;
        const d = this.rudder * 0.6;
        // blade normal in body space (sin d, 0, cos d) -> world
        const bx = Math.sin(d), bz = Math.cos(d);
        const nx = R[0] * bx + R[2] * bz, ny = R[3] * bx + R[5] * bz, nz = R[6] * bx + R[8] * bz;
        const sp = Math.hypot(px, py, pz);
        if (sp > 1e-3) {
          const sinA = (px * nx + py * ny + pz * nz) / sp;
          const cn = Math.max(-1.3, Math.min(1.3, 2 * Math.PI * sinA));
          const f = -0.5 * RHO * this.rudderArea * cn * sp * sp * Math.min(depth / 0.4, 1);
          const gx = f * nx, gy = f * ny, gz = f * nz;
          F[0] += gx; F[1] += gy; F[2] += gz;
          T[0] += ry * gz - rz * gy; T[1] += rz * gx - rx * gz; T[2] += rx * gy - ry * gx;
        }
      }
    }

    // Linear motion
    for (let i = 0; i < 3; i++) {
      this.vel[i] += (F[i] / m) * dt;
      this.pos[i] += this.vel[i] * dt;
    }
    // Angular motion in body space: w' = I^-1 (t - w x Iw)
    const tb = [R[0] * T[0] + R[3] * T[1] + R[6] * T[2], R[1] * T[0] + R[4] * T[1] + R[7] * T[2], R[2] * T[0] + R[5] * T[1] + R[8] * T[2]];
    const O = this.omega;
    const ob = [R[0] * O[0] + R[3] * O[1] + R[6] * O[2], R[1] * O[0] + R[4] * O[1] + R[7] * O[2], R[2] * O[0] + R[5] * O[1] + R[8] * O[2]];
    const I = this.inertia;
    const Iw = [I[0] * ob[0], I[1] * ob[1], I[2] * ob[2]];
    const gyro = [ob[1] * Iw[2] - ob[2] * Iw[1], ob[2] * Iw[0] - ob[0] * Iw[2], ob[0] * Iw[1] - ob[1] * Iw[0]];
    for (let i = 0; i < 3; i++) ob[i] += ((tb[i] - gyro[i]) / I[i]) * dt;
    // a little added damping for stability in heavy seas
    const damp = Math.exp(-0.15 * dt);
    for (let i = 0; i < 3; i++) ob[i] *= damp;
    O[0] = R[0] * ob[0] + R[1] * ob[1] + R[2] * ob[2];
    O[1] = R[3] * ob[0] + R[4] * ob[1] + R[5] * ob[2];
    O[2] = R[6] * ob[0] + R[7] * ob[1] + R[8] * ob[2];
    // integrate orientation
    const q = this.q;
    const [w, x, y, z] = q;
    const h = 0.5 * dt;
    q[0] = w + h * (-O[0] * x - O[1] * y - O[2] * z);
    q[1] = x + h * (O[0] * w + O[1] * z - O[2] * y);
    q[2] = y + h * (O[1] * w + O[2] * x - O[0] * z);
    q[3] = z + h * (O[2] * w + O[0] * y - O[1] * x);
    const ql = Math.hypot(q[0], q[1], q[2], q[3]);
    for (let i = 0; i < 4; i++) q[i] /= ql;

    const t = this.telemetry;
    t.speed = this.vel[0] * fx + this.vel[2] * fz;
    t.heel = Math.atan2(up[2] * fx - up[0] * fz, up[1]); // + = heeled to starboard // + = heeled to starboard
    t.pitch = Math.asin(Math.max(-1, Math.min(1, fwd[1])));
    t.awa = awa; t.aws = aws; t.boom = boom; t.wetArea = wetArea;
    t.heading = Math.atan2(fz, fx);
  }

  // Running aground: any hull point below the sea floor (ocean.bathy) is
  // pushed back up by a stiff, damped spring, and drags on the sand.
  _ground(F, T) {
    const bt = this.ocean.bathy;
    this.telemetry.aground = false;
    if (!bt || (!bt.island && bt.base > 40)) return;
    const W = this.world, P = this.pos, V = this.vel, Om = this.omega, m = this.mass;
    const k = m * G * 0.6, c = m * 1.5;
    for (let i = 0; i < this.nv; i++) {
      const wx = W[i * 3], wy = W[i * 3 + 1], wz = W[i * 3 + 2];
      const pen = -bt.depth(wx, wz) - wy;
      if (pen <= 0) continue;
      const rx = wx - P[0], ry = wy - P[1], rz = wz - P[2];
      const vx = V[0] + Om[1] * rz - Om[2] * ry;
      const vy = V[1] + Om[2] * rx - Om[0] * rz;
      const vz = V[2] + Om[0] * ry - Om[1] * rx;
      const fn = Math.max(k * Math.min(pen, 1.5) - c * vy, 0);
      const vt = Math.hypot(vx, vz);
      const fx = (-0.6 * fn * vx) / (vt + 0.15), fz = (-0.6 * fn * vz) / (vt + 0.15);
      F[0] += fx; F[1] += fn; F[2] += fz;
      T[0] += ry * fz - rz * fn; T[1] += rz * fx - rx * fz; T[2] += rx * fn - ry * fx;
      this.telemetry.aground = true;
    }
  }

  update(dt) {
    const n = Math.max(1, Math.ceil(dt / (1 / 120)));
    for (let i = 0; i < n; i++) this.step(dt / n);
  }
}
