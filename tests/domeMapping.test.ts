import { describe, expect, it } from 'vitest';
import { DOME_FRAGMENT_SHADER, mirrorU } from '../src/layers/domeMapping';

const EPS = 1e-6;

describe('mirrorU', () => {
  it('is continuous at 0, 0.25, 0.5, 0.75 and 1', () => {
    for (const u of [0, 0.25, 0.5, 0.75, 1]) {
      const left = mirrorU(Math.max(0, u - EPS));
      const right = mirrorU(Math.min(1, u + EPS));
      expect(Math.abs(left - right)).toBeLessThan(1e-4);
      expect(Math.abs(mirrorU(u) - left)).toBeLessThan(1e-4);
    }
  });

  it('wraps seamlessly: u=0 and u=1 map to the same x', () => {
    expect(mirrorU(0)).toBeCloseTo(mirrorU(1), 6);
  });

  it('produces four mirrored quadrants', () => {
    expect(mirrorU(0)).toBeCloseTo(1, 6);
    expect(mirrorU(0.25)).toBeCloseTo(0, 6);
    expect(mirrorU(0.5)).toBeCloseTo(1, 6);
    expect(mirrorU(0.75)).toBeCloseTo(0, 6);
    // mirror symmetry around each quadrant boundary
    for (const c of [0.25, 0.5, 0.75]) {
      expect(mirrorU(c - 0.1)).toBeCloseTo(mirrorU(c + 0.1), 6);
    }
  });

  it('stays in 0..1', () => {
    for (let i = 0; i <= 100; i++) {
      const x = mirrorU(i / 100);
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(1);
    }
  });

  it('the GLSL fragment uses the same formula', () => {
    expect(DOME_FRAGMENT_SHADER).toContain('abs(fract(vUv.x * 2.0) * 2.0 - 1.0)');
  });
});
