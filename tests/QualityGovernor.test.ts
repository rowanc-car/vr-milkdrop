import { describe, expect, it } from 'vitest';
import { QualityGovernor } from '../src/config/QualityGovernor';

/** Run `seconds` at a steady frame rate; returns how many times the level stepped. */
function run(g: QualityGovernor, fps: number, seconds: number): number {
  let steps = 0;
  for (let i = 0; i < fps * seconds; i++) if (g.update(1 / fps)) steps++;
  return steps;
}

describe('QualityGovernor', () => {
  it('never steps at the target frame rate', () => {
    const g = new QualityGovernor(72, 3);
    expect(run(g, 72, 60)).toBe(0);
    expect(g.level).toBe(0);
  });

  it('tolerates a slightly low frame rate', () => {
    const g = new QualityGovernor(72, 3);
    expect(run(g, 65, 60)).toBe(0); // 90% of target
  });

  it('steps down when the frame rate stays low, one level at a time', () => {
    const g = new QualityGovernor(72, 3);
    expect(run(g, 45, 7)).toBe(0); // warm-up (4 s) + one slow window is not enough
    expect(run(g, 45, 2)).toBe(1); // second slow window in a row
    expect(g.level).toBe(1);
  });

  it('stops at the last level', () => {
    const g = new QualityGovernor(72, 2);
    run(g, 30, 120);
    expect(g.level).toBe(2);
    expect(run(g, 30, 30)).toBe(0);
  });

  it('ignores a single hitch', () => {
    const g = new QualityGovernor(72, 3);
    run(g, 72, 10);
    g.update(0.4); // a preset compiling
    expect(run(g, 72, 20)).toBe(0);
    expect(g.level).toBe(0);
  });

  it('does not step during warm-up', () => {
    const g = new QualityGovernor(72, 3);
    expect(run(g, 20, 3)).toBe(0);
  });

  it('recovers: a good window resets the count', () => {
    const g = new QualityGovernor(72, 3);
    run(g, 72, 4); // warm-up
    run(g, 45, 2); // one slow window
    run(g, 72, 2); // good window
    expect(run(g, 45, 2)).toBe(0); // slow again, but only one in a row
    expect(g.level).toBe(0);
  });
});
