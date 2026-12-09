import { describe, expect, it } from 'vitest';
import { PalmUp } from '../src/input/palmUp';

describe('PalmUp', () => {
  it('starts false and becomes true only above 0.75', () => {
    const p = new PalmUp();
    expect(p.update(0)).toBe(false);
    expect(p.update(0.75)).toBe(false);
    expect(p.update(0.76)).toBe(true);
  });

  it('stays true inside the hysteresis band and turns off below 0.5', () => {
    const p = new PalmUp();
    p.update(0.9);
    expect(p.update(0.6)).toBe(true);
    expect(p.update(0.5)).toBe(true);
    expect(p.update(0.49)).toBe(false);
  });

  it('stays false inside the band when coming from below', () => {
    const p = new PalmUp();
    expect(p.update(0.7)).toBe(false);
    expect(p.update(0.6)).toBe(false);
  });

  it('palm down is false', () => {
    const p = new PalmUp();
    p.update(1);
    expect(p.update(-1)).toBe(false);
  });
});
