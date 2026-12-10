import { describe, expect, it, vi } from 'vitest';
import { DullDetector } from '../src/presets/DullDetector';
import { PresetLibrary, batchFile, feedLibrary, isLibraryIndex } from '../src/presets/PresetLibrary';

const INDEX = { batches: [['a', 'b'], ['c', 'd'], ['e']] };
const FILES: Record<string, unknown> = {
  'presets/index.json': INDEX,
  'presets/batch-000.json': { a: { id: 'a' }, b: { id: 'b' } },
  'presets/batch-001.json': { c: { id: 'c' }, d: { id: 'd' } },
  'presets/batch-002.json': { e: { id: 'e' } },
};
function fakeFetch(files = FILES) {
  const calls: string[] = [];
  const fetchJson = async (url: string) => {
    calls.push(url);
    if (!(url in files)) throw new Error(`404 for ${url}`);
    return files[url];
  };
  return { calls, fetchJson };
}
const noShuffle = () => 0.999; // Fisher-Yates with j = i: order unchanged

describe('PresetLibrary', () => {
  it('names batch files', () => {
    expect(batchFile(7)).toBe('batch-007.json');
    expect(batchFile(123)).toBe('batch-123.json');
  });

  it('validates the index', () => {
    expect(isLibraryIndex(INDEX)).toBe(true);
    expect(isLibraryIndex({ batches: [['a', 3]] })).toBe(false);
    expect(isLibraryIndex(null)).toBe(false);
  });

  it('opens and counts presets', async () => {
    const lib = new PresetLibrary('presets/', fakeFetch().fetchJson, noShuffle);
    expect(await lib.open()).toBe(5);
    expect(lib.remaining).toBe(3);
  });

  it('rejects a malformed index', async () => {
    const { fetchJson } = fakeFetch({ 'presets/index.json': { nope: true } });
    await expect(new PresetLibrary('presets/', fetchJson).open()).rejects.toThrow(/malformed/);
  });

  it('hands out every batch exactly once, then null', async () => {
    const { calls, fetchJson } = fakeFetch();
    const lib = new PresetLibrary('presets/', fetchJson, noShuffle);
    await lib.open();
    const seen: string[] = [];
    for (let batch = await lib.loadNext(); batch; batch = await lib.loadNext()) seen.push(...Object.keys(batch));
    expect(seen.sort()).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(await lib.loadNext()).toBeNull();
    expect(calls.filter((c) => c.includes('batch-')).length).toBe(3);
  });

  it('shuffles the batch order with the rng', async () => {
    const first = async (rng: () => number) => {
      const lib = new PresetLibrary('presets/', fakeFetch().fetchJson, rng);
      await lib.open();
      return Object.keys((await lib.loadNext()) ?? {})[0];
    };
    expect(await first(noShuffle)).toBe('a');
    expect(await first(() => 0)).not.toBe('a');
  });

  it('loads the batches of named presets first, without repeating them later', async () => {
    const { calls, fetchJson } = fakeFetch();
    const lib = new PresetLibrary('presets/', fetchJson, noShuffle);
    await lib.open();
    const favs = await lib.loadFor(['d', 'unknown', 'c']);
    expect(Object.keys(favs).sort()).toEqual(['c', 'd']);
    expect(lib.remaining).toBe(2);
    expect(await lib.loadFor(['d'])).toEqual({}); // already fetched
    const rest: string[] = [];
    for (let batch = await lib.loadNext(); batch; batch = await lib.loadNext()) rest.push(...Object.keys(batch));
    expect(rest.sort()).toEqual(['a', 'b', 'e']);
    expect(calls.filter((c) => c === 'presets/batch-001.json').length).toBe(1);
  });
});

describe('feedLibrary', () => {
  it('feeds favourites first, then everything, waiting between batches', async () => {
    const added: string[][] = [];
    const sink = { addPresets: (p: Record<string, unknown>) => (added.push(Object.keys(p)), Object.keys(p).length) };
    const wait = vi.fn(async () => {});
    const lib = new PresetLibrary('presets/', fakeFetch().fetchJson, noShuffle);
    expect(await feedLibrary(sink, lib, ['e'], 5000, wait)).toBe(5);
    expect(added[0]).toEqual(['e']);
    expect(added.flat().sort()).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(wait).toHaveBeenCalledWith(5000);
  });

  it('never rejects: a missing library just adds nothing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const sink = { addPresets: () => 0 };
    const lib = new PresetLibrary('presets/', fakeFetch({}).fetchJson);
    expect(await feedLibrary(sink, lib, [], 0, async () => {})).toBe(0);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('keeps what it loaded when a later batch fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const files = { ...FILES };
    delete files['presets/batch-001.json'];
    const added: string[] = [];
    const sink = { addPresets: (p: Record<string, unknown>) => (added.push(...Object.keys(p)), Object.keys(p).length) };
    await feedLibrary(sink, new PresetLibrary('presets/', fakeFetch(files).fetchJson, noShuffle), [], 0, async () => {});
    expect(added).toEqual(['a', 'b']);
    warn.mockRestore();
  });
});

describe('DullDetector', () => {
  const run = (d: DullDetector, seconds: number, brightness: number, audible = true) => {
    let fired = 0;
    for (let i = 0; i < seconds * 72; i++) if (d.update(1 / 72, brightness, audible)) fired++;
    return fired;
  };

  it('fires once after 5 s of darkness with music playing', () => {
    const d = new DullDetector();
    expect(run(d, 4.5, 0.01)).toBe(0);
    expect(run(d, 1, 0.01)).toBe(1);
    expect(run(d, 30, 0.01)).toBe(0);
  });

  it('a bright moment restarts the clock', () => {
    const d = new DullDetector();
    run(d, 4, 0.01);
    run(d, 0.1, 0.5);
    expect(run(d, 4, 0.01)).toBe(0);
  });

  it('darkness in silence is fine', () => {
    expect(run(new DullDetector(), 60, 0, false)).toBe(0);
  });

  it('a normal picture never fires', () => {
    expect(run(new DullDetector(), 60, 0.2)).toBe(0);
  });

  it('a blank white picture also fires, but a vivid colour does not', () => {
    const white = new DullDetector();
    let fired = 0;
    for (let i = 0; i < 6 * 72; i++) if (white.update(1 / 72, 1, true, 0.98)) fired++;
    expect(fired).toBe(1);
    const magenta = new DullDetector();
    fired = 0;
    for (let i = 0; i < 60 * 72; i++) if (magenta.update(1 / 72, 1, true, 0.1)) fired++;
    expect(fired).toBe(0);
  });

  it('reset arms it again for the next preset', () => {
    const d = new DullDetector();
    expect(run(d, 6, 0)).toBe(1);
    d.reset();
    expect(run(d, 6, 0)).toBe(1);
  });
});
