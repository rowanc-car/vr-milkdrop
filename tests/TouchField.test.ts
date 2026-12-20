import { describe, expect, it } from 'vitest';
import {
  AIM_RANGE,
  MAX_RIPPLES,
  POINT_REST,
  RIPPLE_LIFE,
  TouchField,
  beatSource,
} from '../src/interaction/TouchField';
import { SPARK_LIFE, SparkPool } from '../src/interaction/SparkPool';

describe('TouchField ripples', () => {
  it('starts with none', () => {
    const t = new TouchField();
    expect(t.activeRipples).toBe(0);
    for (let i = 0; i < MAX_RIPPLES; i++) expect(t.ripples[i * 4 + 3]).toBeLessThan(0);
  });

  it('stores a normalised origin, ages it and frees the slot after its life', () => {
    const t = new TouchField();
    t.addRipple(0, 3, 4, 0.5);
    expect(Array.from(t.ripples.slice(0, 4))).toEqual([0, 0.6000000238418579, 0.800000011920929, 0]);
    expect(t.rippleGain[0]).toBe(0.5);
    t.update(1);
    expect(t.ripples[3]).toBeCloseTo(1, 5);
    expect(t.activeRipples).toBe(1);
    t.update(RIPPLE_LIFE);
    expect(t.activeRipples).toBe(0);
  });

  it('reuses the oldest slot when all are busy', () => {
    const t = new TouchField();
    for (let i = 0; i < MAX_RIPPLES; i++) {
      t.addRipple(1, 0, 0);
      t.update(0.1);
    }
    t.addRipple(0, 1, 0); // slot 0 is the oldest
    expect(t.ripples[1]).toBe(1);
    expect(t.ripples[3]).toBe(0);
    expect(t.activeRipples).toBe(MAX_RIPPLES);
    expect(t.rippleCount).toBe(MAX_RIPPLES + 1);
  });

  it('ignores a zero or non-finite direction and clamps the gain', () => {
    const t = new TouchField();
    t.addRipple(0, 0, 0);
    t.addRipple(NaN, 1, 0);
    expect(t.activeRipples).toBe(0);
    t.addRipple(1, 0, 0, 7);
    expect(t.rippleGain[0]).toBe(1);
  });
});

describe('TouchField pointers', () => {
  it('aims at the point AIM_RANGE along the ray, seen from the centre', () => {
    const t = new TouchField();
    // Hand 0.5 m to the right of the centre, pointing straight ahead (-Z).
    t.setPointer(0, 0.5, 1.6, 0, 0, 0, -2, 0, 1.6, 0);
    const len = Math.hypot(0.5, AIM_RANGE);
    expect(t.pointers[0]).toBeCloseTo(0.5 / len, 5);
    expect(t.pointers[1]).toBeCloseTo(0, 5);
    expect(t.pointers[2]).toBeCloseTo(-AIM_RANGE / len, 5);
    expect(t.present[0]).toBe(1);
    expect(Array.from(t.origins.slice(0, 3))).toEqual([0.5, 1.600000023841858, 0]);
  });

  it('eases to the resting strength, to full on a squeeze, and back to zero when cleared', () => {
    const t = new TouchField();
    t.setPointer(1, 0, 1, 0, 0, 0, -1, 0, 1.6, 0);
    expect(t.pointers[7]).toBe(0);
    for (let i = 0; i < 100; i++) t.update(0.02);
    expect(t.pointers[7]).toBeCloseTo(POINT_REST, 3);
    t.setPointer(1, 0, 1, 0, 0, 0, -1, 0, 1.6, 0, 1);
    for (let i = 0; i < 100; i++) t.update(0.02);
    expect(t.pointers[7]).toBeCloseTo(1, 3);
    t.clearPointer(1);
    expect(t.present[1]).toBe(0);
    for (let i = 0; i < 200; i++) t.update(0.02);
    expect(t.pointers[7]).toBe(0);
  });

  it('ripples where a tracked pointer aims, and not from an untracked one', () => {
    const t = new TouchField();
    expect(t.rippleAtPointer(0)).toBe(false);
    t.setPointer(0, 0, 1.6, 0, 1, 0, 0, 0, 1.6, 0);
    expect(t.rippleAtPointer(0)).toBe(true);
    expect(t.ripples[0]).toBeCloseTo(1, 5);
    expect(t.rippleAtPointer(5)).toBe(false);
  });

  it('setAim (the mouse) pushes without a hand position', () => {
    const t = new TouchField();
    t.setAim(0, 0, 0, -3);
    expect(t.pointers[2]).toBe(-1);
    expect(t.present[0]).toBe(0);
    t.update(1);
    expect(t.pointers[3]).toBeGreaterThan(0.3);
  });

  it('a degenerate ray clears the pointer; bad indices are ignored', () => {
    const t = new TouchField();
    t.setPointer(0, 0, 1, 0, 0, 0, -1, 0, 1.6, 0);
    t.setPointer(0, 0, 1, 0, 0, 0, 0, 0, 1.6, 0);
    expect(t.present[0]).toBe(0);
    t.setPointer(9, 0, 1, 0, 0, 0, -1, 0, 1.6, 0);
    t.clearPointer(-1);
  });
});

describe('beatSource', () => {
  it('is a unit vector that stays above the horizon', () => {
    const out = [0, 0, 0];
    for (let t = 0; t < 600; t += 7.3) {
      beatSource(t, out);
      expect(Math.hypot(out[0], out[1], out[2])).toBeCloseTo(1, 6);
      expect(out[1]).toBeGreaterThan(0.05);
    }
  });
});

describe('SparkPool', () => {
  it('sparks move, slow down, and die after their life', () => {
    const p = new SparkPool(4);
    p.emit(0, 1, 0, 1, 0, 0, 0.5);
    expect(p.alive).toBe(1);
    p.update(0.1);
    expect(p.position[0]).toBeGreaterThan(0.05);
    expect(p.position[0]).toBeLessThan(0.1); // drag
    expect(p.life[0]).toBeCloseTo(1 - 0.1 / SPARK_LIFE, 5);
    for (let i = 0; i < 20; i++) p.update(0.1);
    expect(p.alive).toBe(0);
    const x = p.position[0];
    p.update(0.1);
    expect(p.position[0]).toBe(x); // dead sparks stay put
  });

  it('replaces the oldest when full, and ignores bad input', () => {
    const p = new SparkPool(2);
    p.emit(1, 0, 0, 0, 0, 0, 0);
    p.emit(2, 0, 0, 0, 0, 0, 0);
    p.emit(3, 0, 0, 0, 0, 0, 0);
    expect(p.position[0]).toBe(3);
    expect(p.position[3]).toBe(2);
    p.emit(NaN, 0, 0, 0, 0, 0, 0);
    expect(p.position[3]).toBe(2);
    new SparkPool(0).emit(1, 1, 1, 0, 0, 0, 0);
  });
});
