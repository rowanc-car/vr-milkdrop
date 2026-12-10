import { afterEach, describe, expect, it, vi } from 'vitest';
import { EXTRA_PACKS, loadExtraPresets, presetsOf, type PresetPack } from '../src/presets/extraPresets';

/** A sink that records every batch it is given and counts all names as new. */
function sink() {
  const batches: string[][] = [];
  return {
    batches,
    addPresets(presets: Record<string, unknown>) {
      batches.push(Object.keys(presets));
      return Object.keys(presets).length;
    },
  };
}

/** A module shaped like a butterchurn-presets UMD pack: a class with a static getPresets(). */
function packModule(...names: string[]) {
  return class {
    static getPresets() {
      return Object.fromEntries(names.map((n) => [n, { name: n }]));
    }
  };
}

afterEach(() => vi.restoreAllMocks());

describe('presetsOf', () => {
  it('reads a bare pack and one wrapped in { default }', () => {
    expect(Object.keys(presetsOf(packModule('a', 'b')))).toEqual(['a', 'b']);
    expect(Object.keys(presetsOf({ default: packModule('c') }))).toEqual(['c']);
  });

  it('throws on something that is not a pack', () => {
    for (const bad of [undefined, null, {}, { default: {} }, 42]) {
      expect(() => presetsOf(bad)).toThrow(/getPresets/);
    }
  });
});

describe('loadExtraPresets', () => {
  it('loads packs in order, one at a time, and returns the total added', async () => {
    const s = sink();
    const started: string[] = [];
    let releaseFirst!: () => void;
    const packs: PresetPack[] = [
      {
        name: 'one',
        load: () => {
          started.push('one');
          return new Promise((resolve) => (releaseFirst = () => resolve({ default: packModule('a', 'b') })));
        },
      },
      {
        name: 'two',
        load: async () => {
          started.push('two');
          return packModule('c');
        },
      },
    ];
    const done = loadExtraPresets(s, packs, 0);
    await Promise.resolve();
    expect(started).toEqual(['one']); // the second waits for the first
    releaseFirst();
    await expect(done).resolves.toBe(3);
    expect(started).toEqual(['one', 'two']);
    expect(s.batches).toEqual([['a', 'b'], ['c']]);
  });

  it('warns about a failing pack and carries on with the rest; never rejects', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const s = sink();
    const packs: PresetPack[] = [
      { name: 'network', load: () => Promise.reject(new Error('offline')) },
      { name: 'shape', load: async () => ({ nothing: true }) },
      { name: 'good', load: async () => packModule('z') },
    ];
    await expect(loadExtraPresets(s, packs, 0)).resolves.toBe(1);
    expect(s.batches).toEqual([['z']]);
    expect(warn).toHaveBeenCalledTimes(2);
    expect(String(warn.mock.calls[0][0])).toContain('network');
    expect(String(warn.mock.calls[1][0])).toContain('shape');
  });

  it('a sink that throws is caught too', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const bad = {
      addPresets: () => {
        throw new Error('boom');
      },
    };
    await expect(loadExtraPresets(bad, [{ name: 'x', load: async () => packModule('a') }], 0)).resolves.toBe(0);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('waits before starting, so it stays out of the first frames', async () => {
    vi.useFakeTimers();
    try {
      const load = vi.fn(async () => packModule('a'));
      const done = loadExtraPresets(sink(), [{ name: 'x', load }], 1000);
      await vi.advanceTimersByTimeAsync(999);
      expect(load).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      await expect(done).resolves.toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('the real packs in butterchurn-presets load and hold presets', async () => {
    const s = sink();
    const added = await loadExtraPresets(s, EXTRA_PACKS, 0);
    expect(s.batches).toHaveLength(3);
    for (const batch of s.batches) expect(batch.length).toBeGreaterThan(50);
    expect(added).toBeGreaterThan(300);
  });
});
