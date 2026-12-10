import { describe, expect, it } from 'vitest';
import { DOME_FRAGMENT_SHADER, DOME_VERTEX_SHADER, mirrorTile } from '../src/layers/domeMapping';

const EPS = 1e-6;

describe('mirrorTile', () => {
  for (const tiles of [4, 6, 8]) {
    it(`${tiles} tiles: continuous at every tile boundary and across the u = 0/1 seam`, () => {
      for (let i = 0; i <= tiles; i++) {
        const t = i / tiles;
        const left = mirrorTile(Math.max(0, t - EPS), tiles);
        const right = mirrorTile(Math.min(1, t + EPS), tiles);
        expect(Math.abs(left - right)).toBeLessThan(1e-4);
      }
      expect(mirrorTile(0, tiles)).toBeCloseTo(mirrorTile(1, tiles), 6);
    });

    it(`${tiles} tiles: neighbours are mirror images`, () => {
      for (let i = 1; i < tiles; i++) {
        const boundary = i / tiles;
        expect(mirrorTile(boundary - 0.03, tiles)).toBeCloseTo(mirrorTile(boundary + 0.03, tiles), 6);
      }
    });

    it(`${tiles} tiles: each tile spans the whole image`, () => {
      const a = mirrorTile(0, tiles);
      const b = mirrorTile(1 / tiles, tiles);
      expect(Math.abs(a - b)).toBeCloseTo(1, 6);
    });
  }

  it('half as many tiles top to bottom need no wrap but stay in 0..1', () => {
    for (let i = 0; i <= 100; i++) {
      const x = mirrorTile(i / 100, 3);
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(1);
    }
  });

  it('both shaders use the same formula', () => {
    const formula = 'abs(fract(uv * uTiles * 0.5) * 2.0 - 1.0)';
    expect(DOME_VERTEX_SHADER).toContain(formula);
    expect(DOME_FRAGMENT_SHADER).toContain(formula);
  });
});
