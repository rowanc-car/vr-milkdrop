import { describe, expect, it } from 'vitest';
import { PinchSwipe } from '../src/input/pinchSwipe';

describe('PinchSwipe', () => {
  it('small moves do not fire', () => {
    const s = new PinchSwipe();
    s.start(0.1);
    expect(s.move(0.2)).toBeNull();
    expect(s.move(0.0)).toBeNull();
    expect(s.move(0.25)).toBeNull(); // exactly 0.15
  });

  it('crossing the threshold fires once, in the right direction', () => {
    const s = new PinchSwipe();
    s.start(0);
    expect(s.move(0.16)).toBe('right');
    expect(s.move(0.3)).toBeNull();
    const t = new PinchSwipe();
    t.start(0.5);
    expect(t.move(0.3)).toBe('left');
  });

  it('moving back does not fire a second time', () => {
    const s = new PinchSwipe();
    s.start(0);
    expect(s.move(0.2)).toBe('right');
    expect(s.move(0)).toBeNull();
    expect(s.move(-0.2)).toBeNull();
  });

  it('end resets; a new pinch can fire again', () => {
    const s = new PinchSwipe();
    s.start(0);
    expect(s.move(0.2)).toBe('right');
    s.end();
    expect(s.isActive).toBe(false);
    expect(s.move(1)).toBeNull(); // not pinching
    s.start(0.2);
    expect(s.move(0.0)).toBe('left');
  });

  it('does nothing before start', () => {
    expect(new PinchSwipe().move(5)).toBeNull();
  });
});
