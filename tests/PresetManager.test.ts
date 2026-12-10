import { afterEach, describe, expect, it, vi } from 'vitest';
import { PresetManager } from '../src/presets/PresetManager';

const presets = { a: { id: 'a' }, b: { id: 'b' }, c: { id: 'c' }, d: { id: 'd' } };
// rng that always returns 0: Fisher-Yates swaps i with 0 each step.
const zeroRng = () => 0;
// Reference shuffle with zeroRng over ['a','b','c','d']:
// i=3 swap(3,0) -> d b c a; i=2 swap(2,0) -> c b d a; i=1 swap(1,0) -> b c d a
const ORDER = ['b', 'c', 'd', 'a'];

function make(opts: { interval?: number; blend?: number; bad?: string[]; rng?: () => number } = {}) {
  const calls: Array<{ name: string; blend: number }> = [];
  const bad = new Set(opts.bad ?? []);
  const load = (preset: unknown, blend: number) => {
    const id = (preset as { id: string }).id;
    if (bad.has(id)) throw new Error(`bad preset ${id}`);
    calls.push({ name: id, blend });
  };
  const pm = new PresetManager(presets, load, { interval: opts.interval, blend: opts.blend, rng: opts.rng ?? zeroRng });
  return { pm, calls };
}

/** Presets shaped like the test ones, for addPresets(). */
function extra(...ids: string[]): Record<string, unknown> {
  return Object.fromEntries(ids.map((id) => [id, { id }]));
}

/**
 * rng that returns 0 (so the constructor's shuffle gives ORDER) until `script(values)` is called,
 * after which it replays `values` in a loop.
 */
function laterRng(): (() => number) & { script(values: number[]): void } {
  let values = [0];
  let i = 0;
  return Object.assign(() => values[i++ % values.length], {
    script(v: number[]) {
      values = v;
      i = 0;
    },
  });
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

  describe('addPresets', () => {
    // ORDER = b c d a
    it('adds only names it does not know yet and returns how many', () => {
      const { pm } = make();
      pm.start();
      expect(pm.addPresets({ ...extra('e', 'f'), a: { id: 'a-from-another-pack' } })).toBe(2);
      expect(pm.addPresets(extra('e', 'g'))).toBe(1);
      expect(pm.addPresets({})).toBe(0);
      expect(pm.order).toHaveLength(7);
      expect(new Set(pm.order).size).toBe(7);
      expect([...pm.order].sort()).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g']);
    });

    it('keeps the first copy of a name that is already known', () => {
      const { pm, calls } = make();
      pm.start();
      pm.addPresets({ c: { id: 'c-from-another-pack' } });
      pm.next();
      expect(calls.at(-1)?.name).toBe('c');
    });

    it('does not change or reload the current preset', () => {
      const rng = laterRng();
      const { pm, calls } = make({ rng });
      rng.script([0, 0.5, 0.99]);
      pm.start();
      pm.next(); // c
      pm.addPresets(extra('e', 'f', 'g', 'h'));
      expect(pm.currentName).toBe('c');
      expect(calls.map((c) => c.name)).toEqual(['b', 'c']);
    });

    it('inserts only after the current position, using the rng', () => {
      const { pm } = make();
      pm.start();
      pm.next(); // c, position 1
      pm.addPresets(extra('e', 'f'));
      // rng 0 puts each new name straight after the current one.
      expect(pm.order).toEqual(['b', 'c', 'f', 'e', 'd', 'a']);

      const rng = laterRng();
      const late = make({ rng });
      rng.script([0.999]);
      late.pm.start();
      late.pm.next(); // c
      late.pm.addPresets(extra('e', 'f'));
      // rng → 1 puts each one at the very end.
      expect(late.pm.order).toEqual(['b', 'c', 'd', 'a', 'e', 'f']);
    });

    it('never moves the presets up to and including the current one', () => {
      const rng = laterRng();
      const { pm } = make({ rng });
      rng.script([0.1, 0.7, 0.3, 0.9, 0.5, 0]);
      pm.start();
      pm.next();
      pm.next(); // d, position 2
      pm.addPresets(extra('e', 'f', 'g', 'h', 'i', 'j'));
      expect(pm.order.slice(0, 3)).toEqual(['b', 'c', 'd']);
      expect(pm.currentName).toBe('d');
    });

    it('new presets are reached by next() before the order wraps round', () => {
      const rng = laterRng();
      const { pm } = make({ rng });
      rng.script([0.4, 0.8]);
      pm.start(); // b
      pm.addPresets(extra('e', 'f'));
      const seen: string[] = [];
      for (let i = 0; i < pm.order.length - 1; i++) {
        pm.next();
        seen.push(pm.currentName ?? '');
      }
      expect(seen.sort()).toEqual(['a', 'c', 'd', 'e', 'f']);
      pm.next();
      expect(pm.currentName).toBe('b'); // then it wraps
    });

    it('can add before start(); start() then begins at the front of the new order', () => {
      const { pm, calls } = make();
      expect(pm.addPresets(extra('e'))).toBe(1);
      expect(pm.order[0]).toBe('e');
      pm.start();
      expect(calls).toEqual([{ name: 'e', blend: 0 }]);
    });

    it('works on an empty manager', () => {
      const calls: string[] = [];
      const pm = new PresetManager({}, (p) => calls.push((p as { id: string }).id), { rng: zeroRng });
      pm.start();
      expect(pm.addPresets(extra('e', 'f'))).toBe(2);
      pm.next();
      expect(calls).toHaveLength(1);
      expect(['e', 'f']).toContain(pm.currentName);
    });

    describe('with a pool', () => {
      it('new presets outside the pool are not visited', () => {
        const { pm } = make();
        pm.start(); // b
        pm.setPool(['c']);
        pm.addPresets(extra('e', 'f'));
        pm.next();
        expect(pm.currentName).toBe('c');
        pm.next();
        expect(pm.currentName).toBe('c');
      });

      it('a pool name that arrives in a later pack joins the pool', () => {
        const { pm } = make();
        pm.start(); // b
        pm.setPool(['e', 'c']); // 'e' unknown for now
        pm.next();
        expect(pm.currentName).toBe('c');
        pm.addPresets(extra('e')); // rng 0: b c e d a
        pm.next();
        expect(pm.currentName).toBe('e');
        pm.next();
        expect(pm.currentName).toBe('c');
      });

      it('a pool of only not-yet-known names means all presets until they arrive', () => {
        const { pm } = make();
        pm.start(); // b
        pm.setPool(['e']);
        pm.next();
        expect(pm.currentName).toBe('c'); // behaves like no pool
        pm.addPresets(extra('e', 'f'));
        pm.next();
        expect(pm.currentName).toBe('e');
        pm.next();
        expect(pm.currentName).toBe('e');
      });

      it('clearing the pool after adding visits everything', () => {
        const { pm } = make();
        pm.start();
        pm.setPool(['c']);
        pm.addPresets(extra('e'));
        pm.setPool(null);
        const seen = new Set<string>();
        for (let i = 0; i < pm.order.length; i++) {
          pm.next();
          seen.add(pm.currentName ?? '');
        }
        expect([...seen].sort()).toEqual(['a', 'b', 'c', 'd', 'e']);
      });
    });
  });
});

describe('markBad', () => {
  it('skips marked presets, including ones added later', () => {
    const loaded: unknown[] = [];
    const m = new PresetManager({ a: 'A', b: 'B', c: 'C' }, (p) => loaded.push(p), { rng: () => 0.999 });
    m.markBad(['b', 'z']);
    m.addPresets({ z: 'Z' });
    expect(m.size).toBe(4);
    m.start();
    for (let i = 0; i < 8; i++) m.next();
    expect(loaded).not.toContain('B');
    expect(loaded).not.toContain('Z');
    expect(loaded).toContain('A');
    expect(loaded).toContain('C');
  });
});

describe('beat-landed changes', () => {
  const make = () => {
    const loaded: unknown[] = [];
    const m = new PresetManager({ a: 'A', b: 'B', c: 'C' }, (p) => loaded.push(p), { interval: 10, beatWait: 4, rng: () => 0.999 });
    m.start();
    return { m, loaded };
  };

  it('without beat information it changes exactly at the interval', () => {
    const { m, loaded } = make();
    for (let i = 0; i < 99; i++) m.update(0.1);
    expect(loaded.length).toBe(1);
    m.update(0.2);
    expect(loaded.length).toBe(2);
  });

  it('waits past the interval for a beat', () => {
    const { m, loaded } = make();
    for (let i = 0; i < 115; i++) m.update(0.1, false); // 11.5 s, no beat
    expect(loaded.length).toBe(1);
    m.update(0.1, true);
    expect(loaded.length).toBe(2);
  });

  it('a beat before the interval does nothing', () => {
    const { m, loaded } = make();
    for (let i = 0; i < 50; i++) m.update(0.1, true);
    expect(loaded.length).toBe(1);
  });

  it('gives up waiting after beatWait', () => {
    const { m, loaded } = make();
    for (let i = 0; i < 141; i++) m.update(0.1, false); // 14.1 s
    expect(loaded.length).toBe(2);
  });
});

describe('double presets', () => {
  it('are off by default: hold is always 0', () => {
    const holds: number[] = [];
    const m = new PresetManager({ a: 1, b: 2, c: 3 }, (_p, _b, hold) => holds.push(hold));
    m.start();
    for (let i = 0; i < 6; i++) m.next();
    expect(holds.every((h) => h === 0)).toBe(true);
    expect(m.double).toBe(false);
  });

  it('never the first preset, never twice in a row, and hold stays between 0.35 and 0.65', () => {
    const holds: number[] = [];
    const m = new PresetManager({ a: 1, b: 2, c: 3, d: 4 }, (_p, _b, hold) => holds.push(hold), { doubleChance: 1 });
    m.start();
    expect(holds[0]).toBe(0);
    for (let i = 0; i < 20; i++) m.next();
    for (let i = 1; i < holds.length; i++) {
      if (holds[i] > 0) {
        expect(holds[i]).toBeGreaterThanOrEqual(0.35);
        expect(holds[i]).toBeLessThanOrEqual(0.65);
        expect(holds[i - 1]).toBe(0);
      }
    }
    expect(holds.filter((h) => h > 0).length).toBe(10); // every other change
  });

  it('setDoubleChance(0) turns them off again', () => {
    const holds: number[] = [];
    const m = new PresetManager({ a: 1, b: 2, c: 3 }, (_p, _b, hold) => holds.push(hold), { doubleChance: 1 });
    m.start();
    m.setDoubleChance(0);
    for (let i = 0; i < 6; i++) m.next();
    expect(holds.every((h) => h === 0)).toBe(true);
  });
});
