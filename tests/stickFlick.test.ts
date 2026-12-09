import { describe, expect, it } from 'vitest';
import { StickFlick } from '../src/input/stickFlick';

describe('StickFlick', () => {
  it('a single flick fires once', () => {
    const f = new StickFlick();
    expect(f.update(0)).toBeNull();
    expect(f.update(0.5)).toBeNull();
    expect(f.update(0.8)).toBe('right');
    expect(f.update(0.1)).toBeNull();
  });

  it('holding does not repeat', () => {
    const f = new StickFlick();
    expect(f.update(-0.9)).toBe('left');
    for (let i = 0; i < 50; i++) expect(f.update(-1)).toBeNull();
  });

  it('re-arming requires returning below 0.3', () => {
    const f = new StickFlick();
    expect(f.update(0.9)).toBe('right');
    expect(f.update(0.4)).toBeNull(); // still in the band, not re-armed
    expect(f.update(0.9)).toBeNull();
    expect(f.update(0.29)).toBeNull(); // re-arms
    expect(f.update(0.9)).toBe('right');
  });

  it('exactly 0.7 does not fire', () => {
    expect(new StickFlick().update(0.7)).toBeNull();
  });

  it('quick left then right works after re-arming', () => {
    const f = new StickFlick();
    expect(f.update(-0.95)).toBe('left');
    expect(f.update(0)).toBeNull();
    expect(f.update(0.95)).toBe('right');
  });

  it('going straight from full left to full right without centring does not fire', () => {
    const f = new StickFlick();
    expect(f.update(-1)).toBe('left');
    expect(f.update(1)).toBeNull();
  });
});
