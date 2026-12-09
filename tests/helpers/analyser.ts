/**
 * Offline stand-in for AnalyserNode.getByteFrequencyData (smoothingTimeConstant 0):
 * Blackman window → FFT → magnitude / N → dB → byte on the minDb..maxDb scale.
 */
export class OfflineAnalyser {
  private readonly window: Float32Array;
  private readonly re: Float32Array;
  private readonly im: Float32Array;

  constructor(
    private readonly samples: Float32Array,
    readonly fftSize: number,
    private readonly minDb: number,
    private readonly maxDb: number,
  ) {
    this.window = new Float32Array(fftSize);
    for (let i = 0; i < fftSize; i++) {
      const x = i / fftSize;
      this.window[i] = 0.42 - 0.5 * Math.cos(2 * Math.PI * x) + 0.08 * Math.cos(4 * Math.PI * x);
    }
    this.re = new Float32Array(fftSize);
    this.im = new Float32Array(fftSize);
  }

  /** Spectrum of the fftSize samples ending at `endSample` (like the analyser's "most recent" block). */
  read(endSample: number, out: Uint8Array): void {
    const n = this.fftSize;
    const start = Math.floor(endSample) - n;
    for (let i = 0; i < n; i++) {
      const s = start + i;
      this.re[i] = s >= 0 && s < this.samples.length ? this.samples[s] * this.window[i] : 0;
      this.im[i] = 0;
    }
    fft(this.re, this.im);
    const scale = 255 / (this.maxDb - this.minDb);
    for (let k = 0; k < n / 2; k++) {
      const mag = Math.hypot(this.re[k], this.im[k]) / n;
      const db = mag > 0 ? 20 * Math.log10(mag) : -Infinity;
      out[k] = Math.max(0, Math.min(255, Math.floor(scale * (db - this.minDb))));
    }
  }
}

/** In-place radix-2 FFT. */
function fft(re: Float32Array, im: Float32Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const wr = Math.cos(ang * k);
        const wi = Math.sin(ang * k);
        const a = i + k;
        const b = a + len / 2;
        const xr = re[b] * wr - im[b] * wi;
        const xi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - xr;
        im[b] = im[a] - xi;
        re[a] += xr;
        im[a] += xi;
      }
    }
  }
}
