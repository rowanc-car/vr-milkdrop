import { describe, expect, it } from 'vitest';
import { extractPalette } from '../src/presets/palette';
import { DEFAULT_PALETTE, createMood, easeMood, moodFromFrame } from '../src/presets/PresetMood';

describe('moodFromFrame', () => {
  it('maps zoom to flow, in or out, and clamps', () => {
    expect(moodFromFrame({ zoom: 1.05 }, createMood()).flow).toBeCloseTo(0.5);
    expect(moodFromFrame({ zoom: 0.97 }, createMood()).flow).toBeCloseTo(-0.3);
    expect(moodFromFrame({ zoom: 3 }, createMood()).flow).toBe(1);
    expect(moodFromFrame({ zoom: 0.1 }, createMood()).flow).toBe(-1);
  });

  it('treats a full turn of rotation as none', () => {
    expect(moodFromFrame({ rot: -2 * Math.PI }, createMood()).swirl).toBeCloseTo(0, 5);
    expect(moodFromFrame({ rot: 0.02 }, createMood()).swirl).toBeCloseTo(0.2);
    expect(moodFromFrame({ rot: -1 }, createMood()).swirl).toBe(-1);
  });

  it('maps decay to trail length', () => {
    expect(moodFromFrame({ decay: 0.5 }, createMood()).trail).toBe(0);
    expect(moodFromFrame({ decay: 0.95 }, createMood()).trail).toBeCloseTo(0.5);
    expect(moodFromFrame({ decay: 1 }, createMood()).trail).toBeCloseTo(1, 10);
  });

  it('maps warp and wave mode', () => {
    expect(moodFromFrame({ warp: 0.1 }, createMood()).wobble).toBeCloseTo(0.2);
    expect(moodFromFrame({ warp: 5 }, createMood()).wobble).toBe(1);
    expect(moodFromFrame({ wave_mode: 0 }, createMood()).radial).toBe(1);
    expect(moodFromFrame({ wave_mode: 7 }, createMood()).radial).toBe(0);
    expect(moodFromFrame({ wave_mode: 3 }, createMood()).radial).toBe(0.5);
  });

  it('stays in bounds for missing or broken values', () => {
    for (const frame of [undefined, {}, { zoom: NaN, rot: Infinity, warp: -Infinity, decay: NaN, wave_mode: NaN }]) {
      const m = moodFromFrame(frame, createMood());
      for (const v of [m.flow, m.swirl]) {
        expect(v).toBeGreaterThanOrEqual(-1);
        expect(v).toBeLessThanOrEqual(1);
      }
      for (const v of [m.trail, m.wobble, m.radial]) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
    }
  });

  it('leaves the palette alone', () => {
    const m = createMood();
    m.palette.fill(0.25);
    moodFromFrame({ zoom: 1.1 }, m);
    expect([...m.palette].every((v) => v === 0.25)).toBe(true);
  });
});

describe('easeMood', () => {
  it('converges on the target, the same at any frame rate', () => {
    const target = createMood();
    target.flow = -1;
    target.palette.fill(1);
    const a = createMood();
    const b = createMood();
    for (let i = 0; i < 72; i++) easeMood(a, target, 1 / 72);
    for (let i = 0; i < 30; i++) easeMood(b, target, 1 / 30);
    expect(a.flow).toBeCloseTo(b.flow, 4);
    expect(a.palette[0]).toBeCloseTo(b.palette[0], 4);
    for (let i = 0; i < 72 * 20; i++) easeMood(a, target, 1 / 72);
    expect(a.flow).toBeCloseTo(-1, 3);
    expect(a.palette[4]).toBeCloseTo(1, 3);
  });
});

describe('extractPalette', () => {
  const image = (pixels: Array<[number, number, number, number]>) => {
    const out: number[] = [];
    for (const [r, g, b, count] of pixels) for (let i = 0; i < count; i++) out.push(r, g, b, 255);
    return out;
  };

  it('finds the dominant colours, strongest first', () => {
    const p = extractPalette(image([[255, 0, 0, 40], [0, 0, 255, 20], [0, 255, 0, 4]]), new Float32Array(9));
    expect([...p.subarray(0, 3)]).toEqual([1, 0, 0]);
    expect([...p.subarray(3, 6)]).toEqual([0, 0, 1]);
    expect([...p.subarray(6, 9)]).toEqual([0, 1, 0]);
  });

  it('a small vivid area beats a large grey one', () => {
    const p = extractPalette(image([[120, 120, 120, 60], [255, 128, 0, 4]]), new Float32Array(9));
    expect(p[0]).toBeGreaterThan(0.9);
    expect(p[2]).toBeLessThan(0.1);
  });

  it('lifts dark colours so they stay visible', () => {
    const p = extractPalette(image([[60, 0, 30, 64]]), new Float32Array(9));
    expect(Math.max(p[0], p[1], p[2])).toBeCloseTo(0.7, 5);
    expect(p[1]).toBe(0);
  });

  it('makes pastel colours more vivid, keeping their hue', () => {
    const p = extractPalette(image([[230, 180, 200, 64]]), new Float32Array(9));
    expect(p[0]).toBeGreaterThan(p[2]);
    expect(p[2]).toBeGreaterThan(p[1]);
    expect(p[0] - p[1]).toBeGreaterThan(0.3); // was 0.2 in the source pixel
  });

  it('repeats colours when the image has fewer than three hues', () => {
    const p = extractPalette(image([[0, 255, 255, 64]]), new Float32Array(9));
    expect([...p]).toEqual([0, 1, 1, 0, 1, 1, 0, 1, 1]);
  });

  it('falls back to the default palette for grey or black images', () => {
    const fallback = [...Float32Array.from(DEFAULT_PALETTE)];
    expect([...extractPalette(image([[0, 0, 0, 64]]), new Float32Array(9))]).toEqual(fallback);
    expect([...extractPalette(image([[200, 200, 200, 64]]), new Float32Array(9))]).toEqual(fallback);
  });
});
