import { describe, expect, it } from 'vitest';
import { BeatEnvelope } from '../src/audio/BeatEnvelope';

function run(env: BeatEnvelope, fps: number, seconds: number): number {
  const dt = 1 / fps;
  let v = env.update(dt, true);
  const frames = Math.round(seconds * fps);
  for (let i = 0; i < frames; i++) v = env.update(dt, false);
  return v;
}

describe('BeatEnvelope', () => {
  it('starts at 0', () => {
    const env = new BeatEnvelope();
    expect(env.value).toBe(0);
    expect(env.update(1 / 72, false)).toBe(0);
  });

  it('a beat gives 1', () => {
    const env = new BeatEnvelope();
    expect(env.update(1 / 72, true)).toBe(1);
  });

  it('decays to under 0.1 within 0.3 s at the default rate', () => {
    const v = run(new BeatEnvelope(), 72, 0.3);
    expect(v).toBeLessThan(0.1);
    expect(v).toBeGreaterThan(0);
  });

  it('is frame-rate independent', () => {
    // Times that are whole frames at both 72 and 30 fps.
    for (const t of [1 / 6, 1 / 3, 0.5, 1]) {
      expect(run(new BeatEnvelope(), 72, t)).toBeCloseTo(run(new BeatEnvelope(), 30, t), 9);
    }
  });

  it('stays in 0..1 and re-triggers', () => {
    const env = new BeatEnvelope(3);
    for (let i = 0; i < 200; i++) {
      const v = env.update(1 / 60, i % 17 === 0);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
    expect(env.update(1 / 60, true)).toBe(1);
  });
});
