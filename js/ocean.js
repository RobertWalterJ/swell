// Spectral ocean: JONSWAP wind sea + a narrow swell, evolved with deep-water
// dispersion and summed by inverse FFT on the CPU (in two cascades).
// Running it on the CPU keeps the visual surface and the boat physics on
// exactly the same water.

import { FFT2D } from './fft.js';
import { OPEN_OCEAN } from './bathy.js';

const G = 9.81;

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a, b, v) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };
// Linear shoaling coefficient: how much a wave grows as it slows in water
// of relative depth kh (1 in deep water, dipping to 0.91, then rising).
// Capped where the linear theory stops being useful.
export function shoaling(kh) {
  if (kh > 3) return 1;
  const e = Math.exp(-2 * kh);
  const t = (1 - e) / (1 + e);
  const sh2 = Math.sinh(2 * kh);
  const n = 0.5 * (1 + (2 * kh) / sh2);
  return Math.min(1 / Math.sqrt(2 * n * t), 2.2);
}

// Deterministic Gaussian random numbers, so a sea state is repeatable.
function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function gaussPair(rand) {
  const u = Math.max(rand(), 1e-9), v = rand();
  const r = Math.sqrt(-2 * Math.log(u));
  return [r * Math.cos(2 * Math.PI * v), r * Math.sin(2 * Math.PI * v)];
}

// JONSWAP frequency spectrum S(w), m^2 s.
function jonswap(w, alpha, wp, gamma) {
  if (w <= 0) return 0;
  const sigma = w <= wp ? 0.07 : 0.09;
  const r = Math.exp(-((w - wp) ** 2) / (2 * sigma * sigma * wp * wp));
  return (alpha * G * G) / w ** 5 * Math.exp(-1.25 * (wp / w) ** 4) * gamma ** r;
}

// Directional spreading cos^{2s}((theta - theta0) / 2), normalised to 1.
function spreadNorm(s) {
  let sum = 0;
  const N = 720;
  for (let i = 0; i < N; i++) {
    const th = -Math.PI + (2 * Math.PI * (i + 0.5)) / N;
    sum += Math.abs(Math.cos(th / 2)) ** (2 * s);
  }
  return 1 / (sum * ((2 * Math.PI) / N));
}
function angleDiff(a, b) {
  let d = a - b;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return d;
}

// Spectrum in wavenumber space S(kx, kz), m^4.
export function makeSpectrum(p) {
  const U = Math.max(p.windSpeed, 0.5);
  // Fetch-limited JONSWAP, clamped at a fully developed sea.
  const F = Math.min(p.fetch, (2.2e4 * U * U) / G);
  const alpha = 0.076 * Math.pow((U * U) / (F * G), 0.22);
  const wp = 22 * Math.pow((G * G) / (U * F), 1 / 3);
  const windNorm = spreadNorm(p.windSpread);

  // Swell: narrow JONSWAP peak scaled to the requested significant height.
  const swp = (2 * Math.PI) / Math.max(p.swellPeriod, 2);
  let m0 = 0;
  for (let w = 0.01; w < 6; w += 0.002) m0 += jonswap(w, 1, swp, 8) * 0.002;
  const swellAlpha = p.swellHeight > 0 ? (p.swellHeight * p.swellHeight) / 16 / m0 : 0;
  const swellNorm = spreadNorm(p.swellSpread);

  return function (kx, kz) {
    const k = Math.hypot(kx, kz);
    if (k < 1e-6) return 0;
    const w = Math.sqrt(G * k);
    const dwdk = G / (2 * w);
    const th = Math.atan2(kz, kx);
    let s =
      jonswap(w, alpha, wp, 3.3) * windNorm *
      Math.abs(Math.cos(angleDiff(th, p.windDir) / 2)) ** (2 * p.windSpread);
    if (swellAlpha > 0) {
      s += jonswap(w, swellAlpha, swp, 8) * swellNorm *
        Math.abs(Math.cos(angleDiff(th, p.swellDir) / 2)) ** (2 * p.swellSpread);
    }
    // S(w, theta) -> S(k, theta) -> S(kx, kz); damp capillary-scale ripples.
    return (s * dwdk) / k * Math.exp(-(k * k) * 0.0004);
  };
}

export class Cascade {
  constructor(n, L, kMin, kMax, seed) {
    this.n = n; this.L = L; this.kMin = kMin; this.kMax = kMax;
    this.fft = new FFT2D(n);
    const N = n * n;
    this.kx = new Float32Array(N); this.kz = new Float32Array(N);
    this.k = new Float32Array(N); this.w = new Float32Array(N);
    this.h0r = new Float32Array(N); this.h0i = new Float32Array(N);
    this.hmr = new Float32Array(N); this.hmi = new Float32Array(N);
    this.xi = new Float32Array(N * 2); // fixed random draws
    const rand = mulberry32(seed);
    for (let i = 0; i < N; i++) {
      const [a, b] = gaussPair(rand);
      this.xi[i * 2] = a; this.xi[i * 2 + 1] = b;
    }
    this.re = [0, 1, 2, 3].map(() => new Float32Array(N));
    this.im = [0, 1, 2, 3].map(() => new Float32Array(N));
    this.disp = new Float32Array(N * 4);  // dx, h, dz, dDx/dz
    this.prev = new Float32Array(N * 4);  // last frame's disp, for velocity
    this.deriv = new Float32Array(N * 4); // slope x, slope z, dDx/dx, dDz/dz
    const dk = (2 * Math.PI) / L;
    for (let j = 0; j < n; j++) {
      const mz = j < n / 2 ? j : j - n;
      for (let i = 0; i < n; i++) {
        const mx = i < n / 2 ? i : i - n;
        const idx = j * n + i;
        this.kx[idx] = mx * dk; this.kz[idx] = mz * dk;
        this.k[idx] = Math.hypot(mx, mz) * dk;
        this.w[idx] = Math.sqrt(G * this.k[idx]);
      }
    }
  }

  setSpectrum(S) {
    const n = this.n, dk = (2 * Math.PI) / this.L;
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const idx = j * n + i;
        const k = this.k[idx];
        // Nyquist row/column would break the real-field packing: leave empty.
        const nyq = i === n / 2 || j === n / 2;
        let amp = 0;
        if (!nyq && k >= this.kMin && k < this.kMax) {
          amp = Math.sqrt((S(this.kx[idx], this.kz[idx]) * dk * dk) / 2) / Math.SQRT2;
        }
        this.h0r[idx] = this.xi[idx * 2] * amp;
        this.h0i[idx] = this.xi[idx * 2 + 1] * amp;
      }
    }
    // conj(h0(-k))
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const idx = j * n + i;
        const m = ((n - j) % n) * n + ((n - i) % n);
        this.hmr[idx] = this.h0r[m];
        this.hmi[idx] = -this.h0i[m];
      }
    }
  }

  update(t, chop) {
    const n = this.n, N = n * n;
    this.prev.set(this.disp);
    const [r0, r1, r2, r3] = this.re, [i0, i1, i2, i3] = this.im;
    for (let idx = 0; idx < N; idx++) {
      const k = this.k[idx];
      if (k === 0) {
        r0[idx] = i0[idx] = r1[idx] = i1[idx] = r2[idx] = i2[idx] = r3[idx] = i3[idx] = 0;
        continue;
      }
      const wt = this.w[idx] * t, c = Math.cos(wt), s = Math.sin(wt);
      const a = this.h0r[idx], b = this.h0i[idx], p = this.hmr[idx], q = this.hmi[idx];
      const hr = a * c - b * s + p * c + q * s;
      const hi = a * s + b * c + q * c - p * s;
      const kx = this.kx[idx], kz = this.kz[idx];
      const ux = kx / k, uz = kz / k;
      // Dx = -i ux h, Dz = -i uz h, packed as Dx + i Dz
      const dxr = ux * hi, dxi = -ux * hr, dzr = uz * hi, dzi = -uz * hr;
      r0[idx] = dxr - dzi; i0[idx] = dxi + dzr;
      // H + i Dxz, Dxz = kx kz / k h
      const fxz = kx * uz;
      r1[idx] = hr - fxz * hi; i1[idx] = hi + fxz * hr;
      // Sx = i kx h, Sz = i kz h
      const sxr = -kx * hi, sxi = kx * hr, szr = -kz * hi, szi = kz * hr;
      r2[idx] = sxr - szi; i2[idx] = sxi + szr;
      // Dxx = kx^2/k h, Dzz = kz^2/k h
      const fxx = kx * ux, fzz = kz * uz;
      r3[idx] = fxx * hr - fzz * hi; i3[idx] = fxx * hi + fzz * hr;
    }
    for (let f = 0; f < 4; f++) this.fft.inverse(this.re[f], this.im[f]);

    // Tessendorf's D points so that a positive scale flattens crests; flip it
    // so that more chop gives sharper crests and broader troughs.
    const lam = -chop;
    const D = this.disp, V = this.deriv;
    for (let idx = 0; idx < N; idx++) {
      const o = idx * 4;
      D[o] = lam * r0[idx]; D[o + 1] = r1[idx]; D[o + 2] = lam * i0[idx]; D[o + 3] = lam * i1[idx];
      V[o] = r2[idx]; V[o + 1] = i2[idx]; V[o + 2] = lam * r3[idx]; V[o + 3] = lam * i3[idx];
    }
    // Whitecaps are not decided here: the folding test needs every cascade
    // and the rolling swell added together, so it runs on the GPU.
  }

  // Bilinear sample of the displacement field (dx, h, dz) at a grid-space point.
  sample(x, z, out, D = this.disp) {
    const n = this.n, s = n / this.L;
    const u = x * s, v = z * s;
    const i0 = Math.floor(u), j0 = Math.floor(v);
    const fu = u - i0, fv = v - j0;
    const a = ((i0 % n) + n) % n, b = ((j0 % n) + n) % n;
    const a1 = (a + 1) % n, b1 = (b + 1) % n;
    const w00 = (1 - fu) * (1 - fv), w10 = fu * (1 - fv), w01 = (1 - fu) * fv, w11 = fu * fv;
    const o00 = (b * n + a) * 4, o10 = (b * n + a1) * 4, o01 = (b1 * n + a) * 4, o11 = (b1 * n + a1) * 4;
    for (let c = 0; c < 3; c++) {
      out[c] += D[o00 + c] * w00 + D[o10 + c] * w10 + D[o01 + c] * w01 + D[o11 + c] * w11;
    }
  }
}

export class Ocean {
  // opts.big: grid size of the largest cascade (128, or 64 on phones)
  constructor(params, opts = {}) {
    this.params = { ...params };
    // Three cascades with non-overlapping wavenumber bands, so no energy is
    // counted twice. Each band keeps its shortest wave at 8 or more texels so
    // it is drawn smoothly, not aliased. Patch sizes are non-commensurate to
    // hide tiling. The smallest cascade is mostly surface detail (normals).
    this.cascades = [
      new Cascade(opts.big || 128, 517, 0, 0.2, 1337),     // swell and wind sea, 31 m and up
      new Cascade(64, 61, 0.2, 0.8, 7331),     // 8 to 31 m
      new Cascade(64, 13.7, 0.8, 30, 4242),    // chop and ripples, 0.2 to 8 m
    ];
    this.gerstner = [];
    this.time = 0;
    this._tmp = [0, 0, 0];
    this.bathy = null; // a Bathymetry, for shallow water
    this._sh = [1, 1, 0, 1];
    this._ks = new Float64Array(8).fill(1);
    this.rebuild();
  }

  set(params) {
    Object.assign(this.params, params);
    this.rebuild();
  }

  rebuild() {
    const S = makeSpectrum(this.params);
    for (const c of this.cascades) c.setSpectrum(S);
  }

  update(dt) {
    this.time += dt;
    this.lastDt = dt;
    this.frames = (this.frames || 0) + 1;
    for (const c of this.cascades) c.update(this.time, this.params.chop);
  }

  // Art-directed rolling swell: a handful of long-crested Gerstner waves on
  // top of the spectrum, the way stylised game oceans get their big hills.
  // Steepness is shared out so the crests sharpen but never loop over.
  setRolling({ height, length, dir, sharp }) {
    const rel = [1.0, 0.77, 0.61, 1.29, 0.5, 0.88];
    const ang = [0, 13, -17, -7, 26, -30];
    const wgt = [1.0, 0.55, 0.38, 0.5, 0.22, 0.32];
    const wsum = wgt.reduce((a, b) => a + b, 0);
    const phase = [0, 1.7, 4.1, 2.9, 5.3, 0.8];
    this.gerstner = [];
    if (height <= 0.01) return;
    rel.forEach((r, i) => {
      const lambda = length * r;
      const k = (2 * Math.PI) / lambda;
      const a = dir + (ang[i] * Math.PI) / 180;
      const A = (height / 2) * (wgt[i] / wsum) * 1.7;
      const Q = Math.min(sharp / (k * A * rel.length), 1 / (k * A));
      this.gerstner.push({ dx: Math.cos(a), dz: Math.sin(a), k, A, w: Math.sqrt(G * k), Q, ph: phase[i] });
    });
  }

  // Shallow water. Over a floor, each rolling wave grows as it slows
  // (linear shoaling, Ks), until the sea's significant height passes 0.6 times
  // the depth (the surf-zone limit): there it breaks, its height capped by the depth, its crest pitched
  // forward and sharpened. The spectrum's waves simply fade out over the
  // last few metres. Fills this._sh = [fft, scale, breaking, horizFade] and
  // this._ks (per-wave Ks). Mirrored by oceanShore() in oceanglsl.js.
  _shore(x, z) {
    const sh = this._sh, ks = this._ks;
    const d = this.bathy ? this.bathy.depth(x, z) : OPEN_OCEAN;
    const g = this.gerstner;
    if (d >= 200) {
      sh[0] = 1; sh[1] = 1; sh[2] = 0; sh[3] = 1;
      for (let i = 0; i < g.length; i++) ks[i] = 1;
      return d;
    }
    const dd = Math.max(d, 0.01);
    let H = 0;
    for (let i = 0; i < g.length; i++) {
      ks[i] = shoaling(g[i].k * dd);
      const a = g[i].A * ks[i];
      H += a * a;
    }
    // significant height of the rolling waves against the surf-zone limit
    const ratio = (2.83 * Math.sqrt(H)) / Math.max(0.6 * Math.max(d, 0), 1e-3);
    sh[0] = clamp01(d / 4);
    sh[1] = ratio > 1 ? 1 / ratio : 1;
    sh[2] = smooth(0.7, 1.1, ratio);
    sh[3] = clamp01(d);
    return d;
  }

  _addGerstner(x, z, t, out) {
    const g = this.gerstner, n = g.length;
    if (!n) return;
    const sh = this._sh, ks = this._ks, br = sh[2];
    for (let i = 0; i < n; i++) {
      const w = g[i];
      const th = w.k * (w.dx * x + w.dz * z) - w.w * t + w.ph;
      const c = Math.cos(th), s = Math.sin(th);
      const a = w.A * ks[i] * sh[1];
      const q0 = w.Q * a, qmax = 0.95 / (w.k * n);
      const qa = (q0 + (qmax - q0) * br * 0.85) * sh[3];
      const la = br * a * 1.1 * sh[3];
      const hx = qa * c + la * s;
      out[0] += hx * w.dx;
      out[1] += a * s;
      out[2] += hx * w.dz;
    }
  }

  // Total displacement of the surface point that rests at (x, z) in flat water.
  displacement(x, z, out) {
    out[0] = out[1] = out[2] = 0;
    this._shore(x, z);
    for (const c of this.cascades) c.sample(x, z, out);
    const f = this._sh[0];
    out[0] *= f; out[1] *= f; out[2] *= f;
    this._addGerstner(x, z, this.time, out);
    return out;
  }

  displacementPrev(x, z, out) {
    out[0] = out[1] = out[2] = 0;
    this._shore(x, z);
    for (const c of this.cascades) c.sample(x, z, out, c.prev);
    const f = this._sh[0];
    out[0] *= f; out[1] *= f; out[2] *= f;
    this._addGerstner(x, z, this.time - (this.lastDt || 0), out);
    return out;
  }

  // Rest point (in flat-water coordinates) of the surface particle that sits
  // over world point (x, z) after the waves' sideways displacement.
  restPoint(x, z, out) {
    const d = this._tmp;
    let px = x, pz = z;
    for (let it = 0; it < 4; it++) {
      this.displacement(px, pz, d);
      px = x - d[0]; pz = z - d[2];
    }
    out[0] = px; out[1] = pz;
    return out;
  }

  // Height of the surface over (x, z) and the velocity of the water particle
  // there: out = [height, vx, vy, vz].
  surfaceAt(x, z, out) {
    const r = this.restPoint(x, z, this._rp || (this._rp = [0, 0]));
    const a = this.displacement(r[0], r[1], this._a || (this._a = [0, 0, 0]));
    const b = this.displacementPrev(r[0], r[1], this._b || (this._b = [0, 0, 0]));
    const inv = this.frames > 1 && this.lastDt > 0 ? 1 / this.lastDt : 0;
    out[0] = a[1];
    out[1] = (a[0] - b[0]) * inv; out[2] = (a[1] - b[1]) * inv; out[3] = (a[2] - b[2]) * inv;
    return out;
  }

  // Water height directly above or below world point (x, z). Choppy waves
  // move surface points sideways, so find the rest point whose displaced
  // position lands on (x, z) by fixed-point iteration.
  heightAt(x, z) {
    const d = this._tmp;
    let px = x, pz = z;
    for (let it = 0; it < 4; it++) {
      this.displacement(px, pz, d);
      px = x - d[0]; pz = z - d[2];
    }
    this.displacement(px, pz, d);
    return d[1];
  }
}
