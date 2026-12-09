import { describe, expect, it } from 'vitest';
import { makeParticleSeeds, PARTICLE_MAX_RADIUS, PARTICLE_MIN_RADIUS } from '../src/layers/particleSeeds';

/** Small deterministic LCG in [0, 1). */
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const KEYS = ['radius', 'theta', 'phi', 'speed', 'phase', 'hue'] as const;

describe('makeParticleSeeds', () => {
  it('returns Float32Arrays of the right length', () => {
    const s = makeParticleSeeds(500, lcg(1));
    for (const k of KEYS) {
      expect(s[k]).toBeInstanceOf(Float32Array);
      expect(s[k].length).toBe(500);
    }
    expect(makeParticleSeeds(0, lcg(1)).radius.length).toBe(0);
  });

  it('every value is in range', () => {
    const s = makeParticleSeeds(5000, lcg(42));
    for (let i = 0; i < 5000; i++) {
      expect(s.radius[i]).toBeGreaterThanOrEqual(3);
      expect(s.radius[i]).toBeLessThanOrEqual(30);
      expect(s.theta[i]).toBeGreaterThanOrEqual(0);
      expect(s.theta[i]).toBeLessThanOrEqual(2 * Math.PI + 1e-5);
      expect(s.phi[i]).toBeGreaterThanOrEqual(0);
      expect(s.phi[i]).toBeLessThanOrEqual(Math.PI + 1e-5);
      expect(s.speed[i]).toBeGreaterThanOrEqual(0.5);
      expect(s.speed[i]).toBeLessThanOrEqual(1.0);
      expect(s.phase[i]).toBeGreaterThanOrEqual(0);
      expect(s.phase[i]).toBeLessThanOrEqual(2 * Math.PI + 1e-5);
      expect(s.hue[i]).toBeGreaterThanOrEqual(0);
      expect(s.hue[i]).toBeLessThanOrEqual(1);
    }
  });

  it('radius extremes (rng 0 and ~1) stay within 3..30', () => {
    const lo = makeParticleSeeds(1, () => 0);
    const hi = makeParticleSeeds(1, () => 0.9999999);
    expect(lo.radius[0]).toBeCloseTo(PARTICLE_MIN_RADIUS, 4);
    expect(hi.radius[0]).toBeLessThanOrEqual(PARTICLE_MAX_RADIUS);
    expect(hi.radius[0]).toBeGreaterThan(29.9);
  });

  it('comfort: no particle comes within 2 m at the breathing low (x0.94) or pulse peak (x1.06)', () => {
    const s = makeParticleSeeds(20000, lcg(7));
    let min = Infinity;
    for (const r of s.radius) min = Math.min(min, r);
    expect(min).toBeGreaterThanOrEqual(3);
    expect(min * 0.94).toBeGreaterThan(2);
    expect(min * 1.06).toBeGreaterThan(2);
  });

  it('density per volume is roughly even', () => {
    const n = 40000;
    const s = makeParticleSeeds(n, lcg(3));
    // Fraction inside r should match (r^3 - 3^3) / (30^3 - 3^3).
    const r = 15;
    let inside = 0;
    for (const x of s.radius) if (x < r) inside++;
    const expected = (r ** 3 - 27) / (27000 - 27);
    expect(inside / n).toBeCloseTo(expected, 1);
  });

  it('is deterministic for the same rng', () => {
    const a = makeParticleSeeds(1000, lcg(99));
    const b = makeParticleSeeds(1000, lcg(99));
    for (const k of KEYS) expect(Array.from(a[k])).toEqual(Array.from(b[k]));
  });
});
