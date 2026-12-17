// In-place radix-2 FFT on separate real/imaginary Float32Arrays.
// The ocean uses the unnormalised inverse transform (sign +1), as in
// Tessendorf's "Simulating Ocean Water": h(x) = sum_k h~(k) e^{i k.x}.

export class FFT2D {
  constructor(n) {
    if (n & (n - 1)) throw new Error('FFT size must be a power of two');
    this.n = n;
    const bits = Math.log2(n);
    this.rev = new Uint32Array(n);
    for (let i = 0; i < n; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
      this.rev[i] = r;
    }
    // Twiddles for the inverse transform: e^{+2 pi i k / n}
    this.cos = new Float32Array(n / 2);
    this.sin = new Float32Array(n / 2);
    for (let k = 0; k < n / 2; k++) {
      this.cos[k] = Math.cos((2 * Math.PI * k) / n);
      this.sin[k] = Math.sin((2 * Math.PI * k) / n);
    }
    this.colRe = new Float32Array(n);
    this.colIm = new Float32Array(n);
  }

  // 1D inverse FFT of a strided line held in (re, im) starting at offset.
  _line(re, im, off, stride) {
    const n = this.n, rev = this.rev, C = this.cos, S = this.sin;
    for (let i = 0; i < n; i++) {
      const j = rev[i];
      if (j > i) {
        const a = off + i * stride, b = off + j * stride;
        let t = re[a]; re[a] = re[b]; re[b] = t;
        t = im[a]; im[a] = im[b]; im[b] = t;
      }
    }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1, step = n / size;
      for (let start = 0; start < n; start += size) {
        for (let k = 0; k < half; k++) {
          const wr = C[k * step], wi = S[k * step];
          const a = off + (start + k) * stride;
          const b = off + (start + k + half) * stride;
          const xr = re[b] * wr - im[b] * wi;
          const xi = re[b] * wi + im[b] * wr;
          re[b] = re[a] - xr; im[b] = im[a] - xi;
          re[a] += xr; im[a] += xi;
        }
      }
    }
  }

  inverse(re, im) {
    const n = this.n;
    for (let row = 0; row < n; row++) this._line(re, im, row * n, 1);
    for (let col = 0; col < n; col++) this._line(re, im, col, n);
  }
}
