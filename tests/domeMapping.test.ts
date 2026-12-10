import { describe, expect, it } from 'vitest';
import { IMAGE_COORDS_GLSL, mirrorRow, mirrorTile } from '../src/layers/domeMapping';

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

  it('the GLSL uses the same formulas', () => {
    expect(IMAGE_COORDS_GLSL).toContain('uv.x * uTiles.x * 0.5');
    expect(IMAGE_COORDS_GLSL).toContain('(uv.y - 0.5) * uTiles.y * 0.5 + 0.75');
    expect(IMAGE_COORDS_GLSL).toContain('abs(fract(t) * 2.0 - 1.0)');
  });
});

describe('mirrorRow', () => {
  it('matches mirrorTile for 3 tiles', () => {
    for (let i = 0; i <= 50; i++) expect(mirrorRow(i / 50, 3)).toBeCloseTo(mirrorTile(i / 50, 3), 6);
  });

  it('always shows the middle of the image at the horizon, whatever the tile count', () => {
    for (const tiles of [2, 3, 3.556, 4]) expect(mirrorRow(0.5, tiles)).toBeCloseTo(0.5, 6);
  });

  it('is continuous and stays in 0..1 for a fractional count', () => {
    let prev = mirrorRow(0, 3.556);
    for (let i = 1; i <= 2000; i++) {
      const x = mirrorRow(i / 2000, 3.556);
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(1);
      expect(Math.abs(x - prev)).toBeLessThan(0.01);
      prev = x;
    }
  });
});
