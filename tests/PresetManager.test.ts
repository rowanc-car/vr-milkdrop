import { afterEach, describe, expect, it, vi } from 'vitest';
import { PresetManager } from '../src/presets/PresetManager';

const presets = { a: { id: 'a' }, b: { id: 'b' }, c: { id: 'c' }, d: { id: 'd' } };
// rng that always returns 0: Fisher-Yates swaps i with 0 each step.
const zeroRng = () => 0;
// Reference shuffle with zeroRng over ['a','b','c','d']:
// i=3 swap(3,0) -> d b c a; i=2 swap(2,0) -> c b d a; i=1 swap(1,0) -> b c d a
const ORDER = ['b', 'c', 'd', 'a'];

function make(opts: { interval?: number; blend?: number; bad?: string[] } = {}) {
  const calls: Array<{ name: string; blend: number }> = [];
  const bad = new Set(opts.bad ?? []);
  const load = (preset: unknown, blend: number) => {
    const id = (preset as { id: string }).id;
    if (bad.has(id)) throw new Error(`bad preset ${id}`);
    calls.push({ name: id, blend });
  };
  const pm = new PresetManager(presets, load, { interval: opts.interval, blend: opts.blend, rng: zeroRng });
  return { pm, calls };
}

afterEach(() => vi.restoreAllMocks());

describe('PresetManager', () => {
  it('shuffles once with rng (Fisher-Yates) and start() loads the first with blend 0', () => {
    const { pm, calls } = make();
    expect(pm.order).toEqual(ORDER);
    pm.start();
    expect(calls).toEqual([{ name: 'b', blend: 0 }]);
    expect(pm.currentName).toBe('b');
  });

  it('uses defaults interval 30 and blend 2.5', () => {
    const { pm, calls } = make();
    pm.start();
    pm.update(29.9);
    expect(calls).toHaveLength(1);
    pm.update(0.2);
    expect(calls[1]).toEqual({ name: 'c', blend: 2.5 });
  });

  it('auto-advances when the timer passes the interval', () => {
    const { pm, calls } = make({ interval: 10, blend: 1 });
    pm.start();
    for (let i = 0; i < 99; i++) pm.update(0.1); // 9.9 s
    expect(calls).toHaveLength(1);
    pm.update(0.2);
    expect(calls).toHaveLength(2);
    expect(pm.currentName).toBe('c');
    // timer reset: another 9.9 s doesn't advance
    for (let i = 0; i < 99; i++) pm.update(0.1);
    expect(calls).toHaveLength(2);
  });

  it('next/prev change preset and reset the timer', () => {
    const { pm, calls } = make({ interval: 10, blend: 1 });
    pm.start();
    pm.update(9);
    pm.next();
    expect(pm.currentName).toBe('c');
    pm.update(9); // only 9 s since next()
    expect(pm.currentName).toBe('c');
    pm.prev();
    expect(pm.currentName).toBe('b');
    pm.update(9);
    expect(pm.currentName).toBe('b');
    expect(calls.map((c) => c.name)).toEqual(['b', 'c', 'b']);
    expect(calls[1].blend).toBe(1);
  });

  it('wraps around at both ends of the list', () => {
    const { pm } = make();
    pm.start();
    pm.next(); pm.next(); pm.next();
    expect(pm.currentName).toBe('a');
    pm.next();
    expect(pm.currentName).toBe('b');
    pm.prev();
    expect(pm.currentName).toBe('a');
  });

  it('skips a throwing preset, warns, and remembers it as bad', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { pm, calls } = make({ bad: ['c'] });
    pm.start();
    pm.next();
    expect(pm.currentName).toBe('d');
    expect(warn).toHaveBeenCalledTimes(1);
    // Going round again skips 'c' without trying it.
    pm.next(); pm.next(); pm.next();
    expect(pm.currentName).toBe('d');
    expect(warn).toHaveBeenCalledTimes(1);
    expect(calls.map((c) => c.name)).toEqual(['b', 'd', 'a', 'b', 'd']);
  });

  it('prev also skips bad presets', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { pm } = make({ bad: ['a'] });
    pm.start();
    pm.prev();
    expect(pm.currentName).toBe('d');
  });

  it('start skips a bad first preset', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { pm, calls } = make({ bad: ['b'] });
    pm.start();
    expect(pm.currentName).toBe('c');
    expect(calls).toEqual([{ name: 'c', blend: 0 }]);
  });

  it('gives up after 10 attempts per call', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const many: Record<string, unknown> = {};
    for (let i = 0; i < 20; i++) many[`p${i}`] = { id: `p${i}` };
    const load = vi.fn(() => { throw new Error('nope'); });
    const pm = new PresetManager(many, load, { rng: zeroRng });
    pm.start();
    expect(load).toHaveBeenCalledTimes(10);
    expect(warn.mock.calls.length).toBeGreaterThanOrEqual(10);
  });

  it('does nothing with no presets', () => {
    const load = vi.fn();
    const pm = new PresetManager({}, load);
    pm.start();
    pm.next();
    pm.update(100);
    expect(load).not.toHaveBeenCalled();
    expect(pm.currentName).toBeUndefined();
  });

  describe('pool', () => {
    // ORDER = b c d a
    it('only visits pool members when cycling forwards and backwards', () => {
      const { pm } = make();
      pm.start(); // b
      pm.setPool(['a', 'c']);
      pm.next();
      expect(pm.currentName).toBe('c');
      pm.next();
      expect(pm.currentName).toBe('a');
      pm.next();
      expect(pm.currentName).toBe('c');
      pm.prev();
      expect(pm.currentName).toBe('a');
    });

    it('does not jump when the current preset leaves the pool; the next advance picks a member', () => {
      const { pm, calls } = make();
      pm.start(); // b
      pm.setPool(['d']);
      expect(pm.currentName).toBe('b');
      expect(calls).toHaveLength(1);
      pm.next();
      expect(pm.currentName).toBe('d');
      pm.next();
      expect(pm.currentName).toBe('d'); // single-member pool reloads itself
    });

    it('auto-advance respects the pool', () => {
      const { pm } = make({ interval: 1 });
      pm.start();
      pm.setPool(['a']);
      pm.update(1.1);
      expect(pm.currentName).toBe('a');
    });

    it('null, an empty pool, or a pool with no known presets means all presets', () => {
      for (const pool of [null, [], ['zzz']]) {
        const { pm } = make();
        pm.start();
        pm.setPool(['a']);
        pm.setPool(pool);
        pm.next();
        expect(pm.currentName).toBe('c');
      }
    });

    it('ignores unknown names inside the pool', () => {
      const { pm } = make();
      pm.start();
      pm.setPool(['zzz', 'd']);
      pm.next();
      expect(pm.currentName).toBe('d');
    });

    it('bad presets in the pool are still skipped', () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const { pm } = make({ bad: ['c'] });
      pm.start();
      pm.setPool(['c', 'a']);
      pm.next();
      expect(pm.currentName).toBe('a');
      pm.next();
      expect(pm.currentName).toBe('a');
    });
  });
});
