import { describe, expect, it } from 'vitest';
import { FeatureExtractor } from '../src/audio/FeatureExtractor';

const SR = 48000;
const FFT = 2048;
const BINS = FFT / 2;
const binHz = SR / FFT;

/** Build a spectrum with `level` (0..1) in every bin whose centre is within [lo, hi) Hz. */
function spectrum(bands: Array<[lo: number, hi: number, level: number]>): Uint8Array {
  const out = new Uint8Array(BINS);
  for (let i = 0; i < BINS; i++) {
    const hz = i * binHz;
    for (const [lo, hi, level] of bands) {
      if (hz >= lo && hz < hi) out[i] = Math.round(level * 255);
    }
  }
  return out;
}

const silence = new Uint8Array(BINS);
const bass = (level: number) => spectrum([[20, 250, level]]);

/** Feed `frames` frames of `freq` at fixed dt; returns last snapshot and beat count. */
function run(fx: FeatureExtractor, freq: Uint8Array, frames: number, dt: number, t0: number) {
  let t = t0;
  let beats = 0;
  let snap = fx.process(freq, dt, t);
  if (snap.beat) beats++;
  for (let i = 1; i < frames; i++) {
    t += dt;
    snap = fx.process(freq, dt, t);
    if (snap.beat) beats++;
  }
  return { snap, beats, t };
}

describe('FeatureExtractor', () => {
  it('silence gives all zeros and no beat', () => {
    const fx = new FeatureExtractor(SR, FFT);
    const { snap, beats } = run(fx, silence, 200, 1 / 72, 0);
    expect(snap.bass).toBe(0);
    expect(snap.mid).toBe(0);
    expect(snap.treble).toBe(0);
    expect(snap.volume).toBe(0);
    expect(snap.beat).toBe(false);
    expect(beats).toBe(0);
  });

  it('passes time through', () => {
    const fx = new FeatureExtractor(SR, FFT);
    expect(fx.process(silence, 1 / 72, 12.5).time).toBe(12.5);
  });

  it('a constant bass tone beats once at its onset, then never again', () => {
    const fx = new FeatureExtractor(SR, FFT);
    // Onset from silence is one beat (rising edge), even while the rolling average lags.
    const warm = run(fx, bass(0.6), 216, 1 / 72, 0); // 3 s
    expect(warm.beats).toBe(1);
    const { snap, beats } = run(fx, bass(0.6), 720, 1 / 72, warm.t + 1 / 72); // 10 s more
    // Part absolute level (0.4 × 0.6), part relative to its own recent range.
    expect(snap.bass).toBeGreaterThanOrEqual(0.24);
    expect(snap.bass).toBeLessThanOrEqual(1);
    expect(snap.mid).toBe(0);
    expect(snap.treble).toBe(0);
    expect(beats).toBe(0);
  });

  it('a bass spike after quiet gives exactly one beat; a second within 0.25 s gives none', () => {
    const fx = new FeatureExtractor(SR, FFT);
    const dt = 1 / 72;
    let { t } = run(fx, bass(0.05), 144, dt, 0); // 2 s of quiet
    // Spike for 3 frames
    let spike = run(fx, bass(0.8), 3, dt, t + dt);
    expect(spike.beats).toBe(1);
    t = spike.t;
    // Quiet for ~0.1 s, then spike again — still within 0.25 s of the first beat
    const gap = run(fx, bass(0.05), 7, dt, t + dt);
    t = gap.t;
    spike = run(fx, bass(0.8), 3, dt, t + dt);
    expect(gap.beats).toBe(0);
    expect(spike.beats).toBe(0);
  });

  it('a 120 BPM kick pattern beats on every kick', () => {
    const fx = new FeatureExtractor(SR, FFT);
    const dt = 1 / 72;
    let t = 0;
    let beats = 0;
    for (let i = 0; i < 72 * 4; i++, t += dt) {
      const phase = t % 0.5; // kick every 0.5 s, loud for 0.1 s then quiet
      if (fx.process(bass(phase < 0.1 ? 0.8 : 0.1), dt, t).beat) beats++;
    }
    expect(beats).toBe(8);
  });

  it('finds kicks over a loud, sustained bass line (bytes are dB-scaled)', () => {
    // On the dB-scaled bytes a kick over a loud floor is a small step: 0.8 → 0.9.
    const fx = new FeatureExtractor(SR, FFT);
    const dt = 1 / 72;
    let t = 0;
    let beats = 0;
    for (let i = 0; i < 72 * 6; i++, t += dt) {
      const phase = t % 0.5;
      const beat = fx.process(bass(phase < 0.1 ? 0.9 : 0.8), dt, t).beat;
      if (t >= 2 && beat) beats++; // after the average has settled
    }
    expect(beats).toBe(8);
  });

  it('levels use the band\'s own recent range, so a narrow loud band still moves', () => {
    const fx = new FeatureExtractor(SR, FFT);
    const dt = 1 / 72;
    let t = 0;
    let lo = 1;
    let hi = 0;
    for (let i = 0; i < 72 * 20; i++, t += dt) {
      const level = t % 1 < 0.5 ? 0.85 : 0.72; // raw swing of only 0.13
      const b = fx.process(bass(level), dt, t).bass;
      if (t > 15) {
        lo = Math.min(lo, b);
        hi = Math.max(hi, b);
      }
    }
    expect(hi - lo).toBeGreaterThan(0.25);
  });

  it('smoothing converges to the same value at 72 fps and 30 fps', () => {
    const a = new FeatureExtractor(SR, FFT);
    const b = new FeatureExtractor(SR, FFT);
    const ra = run(a, bass(0.5), 72 * 2, 1 / 72, 0);
    const rb = run(b, bass(0.5), 30 * 2, 1 / 30, 0);
    expect(ra.snap.bass).toBeCloseTo(rb.snap.bass, 3);
    // Partial convergence after the same elapsed time also matches (frame-rate independent).
    const c = new FeatureExtractor(SR, FFT);
    const d = new FeatureExtractor(SR, FFT);
    const rc = run(c, bass(0.5), 3, 1 / 72, 0); // 1/24 s
    const rd = run(d, bass(0.5), 1, 1 / 24, 0); // 1/24 s
    expect(rc.snap.bass).toBeCloseTo(rd.snap.bass, 6);
  });

  it('release is slower than attack', () => {
    const fx = new FeatureExtractor(SR, FFT);
    const up = fx.process(bass(1), 0.05, 0).bass;
    run(fx, bass(1), 100, 1 / 72, 0.05);
    const down = 1 - fx.process(silence, 0.05, 2).bass;
    expect(up).toBeGreaterThan(down);
  });

  it('treble-only input leaves bass ≈ 0', () => {
    const fx = new FeatureExtractor(SR, FFT);
    const { snap, beats } = run(fx, spectrum([[2000, 16000, 0.7]]), 300, 1 / 72, 0);
    expect(snap.bass).toBeCloseTo(0, 5);
    expect(snap.mid).toBeCloseTo(0, 5);
    expect(snap.treble).toBeGreaterThan(0.5);
    expect(snap.volume).toBeGreaterThan(0);
    expect(beats).toBe(0);
  });
});
