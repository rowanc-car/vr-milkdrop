import { describe, expect, it, vi } from 'vitest';
import { Favourites, type StorageLike } from '../src/presets/Favourites';

function fakeStorage(init: Record<string, string> = {}): StorageLike & { data: Record<string, string> } {
  const data = { ...init };
  return {
    data,
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => {
      data[k] = v;
    },
  };
}

describe('Favourites', () => {
  it('starts empty', () => {
    const f = new Favourites(fakeStorage());
    expect(f.list()).toEqual([]);
    expect(f.has('x')).toBe(false);
  });

  it('toggle on and off returns the new state', () => {
    const f = new Favourites(fakeStorage());
    expect(f.toggle('a')).toBe(true);
    expect(f.has('a')).toBe(true);
    expect(f.toggle('b')).toBe(true);
    expect(f.list()).toEqual(['a', 'b']);
    expect(f.toggle('a')).toBe(false);
    expect(f.has('a')).toBe(false);
    expect(f.list()).toEqual(['b']);
  });

  it('round-trips through storage as a JSON array under the default key', () => {
    const s = fakeStorage();
    const f = new Favourites(s);
    f.toggle('one');
    f.toggle('two');
    expect(JSON.parse(s.data['vrmd.favourites'])).toEqual(['one', 'two']);
    const g = new Favourites(s);
    expect(g.list()).toEqual(['one', 'two']);
  });

  it('uses a custom key', () => {
    const s = fakeStorage();
    new Favourites(s, 'k').toggle('z');
    expect(s.data.k).toBe('["z"]');
  });

  it('list returns a copy', () => {
    const f = new Favourites(fakeStorage());
    f.toggle('a');
    f.list().push('hacked');
    expect(f.list()).toEqual(['a']);
  });

  it('treats corrupt or non-array data as empty without throwing', () => {
    for (const bad of ['{not json', '{"a":1}', '42', 'null']) {
      const f = new Favourites(fakeStorage({ 'vrmd.favourites': bad }));
      expect(f.list()).toEqual([]);
    }
    const mixed = new Favourites(fakeStorage({ 'vrmd.favourites': '["a", 3, "a", null, "b"]' }));
    expect(mixed.list()).toEqual(['a', 'b']);
  });

  it('a throwing setItem (quota/private mode) is warned, not thrown', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const f = new Favourites({ getItem: () => null, setItem: () => { throw new Error('quota'); } });
    expect(f.toggle('a')).toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});
