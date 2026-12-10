import { describe, expect, it, vi } from 'vitest';
import { AllowList, memoryStorage, readItem, writeItem } from '../src/stream/allowList';
import { fakeStorage } from './helpers/fakePeer';

describe('AllowList', () => {
  it('starts empty', () => {
    const list = new AllowList(fakeStorage());
    expect(list.list()).toEqual([]);
    expect(list.has('a')).toBe(false);
  });

  it('remembers ids across instances, as a JSON array', () => {
    const s = fakeStorage();
    const list = new AllowList(s);
    list.add('a');
    list.add('b');
    list.add('a');
    expect(list.list()).toEqual(['b', 'a']);
    expect(JSON.parse(s.data['vrmd.stream.allowed'])).toEqual(['b', 'a']);
    const again = new AllowList(s);
    expect(again.has('a')).toBe(true);
    expect(again.has('b')).toBe(true);
    expect(again.has('c')).toBe(false);
  });

  it('clear forgets everyone, persistently', () => {
    const s = fakeStorage();
    const list = new AllowList(s);
    list.add('a');
    list.clear();
    expect(list.has('a')).toBe(false);
    expect(new AllowList(s).list()).toEqual([]);
  });

  it('keeps only the 20 most recent', () => {
    const list = new AllowList(fakeStorage());
    for (let i = 0; i < 25; i++) list.add(`id${i}`);
    expect(list.list()).toHaveLength(20);
    expect(list.has('id4')).toBe(false);
    expect(list.has('id5')).toBe(true);
    expect(list.has('id24')).toBe(true);
  });

  it('reads corrupt storage as empty, and ignores non-strings', () => {
    expect(new AllowList(fakeStorage({ 'vrmd.stream.allowed': '{nope' })).list()).toEqual([]);
    expect(new AllowList(fakeStorage({ 'vrmd.stream.allowed': '{"a":1}' })).list()).toEqual([]);
    expect(new AllowList(fakeStorage({ 'vrmd.stream.allowed': '["a",2,null,"a","b"]' })).list()).toEqual(['a', 'b']);
  });

  it('keeps working in memory when storage throws', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('full');
      },
    };
    const list = new AllowList(broken);
    list.add('a');
    expect(list.has('a')).toBe(true);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('can use a custom key', () => {
    const s = fakeStorage();
    new AllowList(s, 'other').add('x');
    expect(s.data.other).toBe('["x"]');
  });
});

describe('storage helpers', () => {
  it('memoryStorage round-trips', () => {
    const m = memoryStorage();
    expect(m.getItem('k')).toBeNull();
    m.setItem('k', 'v');
    expect(m.getItem('k')).toBe('v');
  });

  it('readItem / writeItem swallow storage errors', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const broken = {
      getItem: (): string | null => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('full');
      },
    };
    expect(readItem(broken, 'k')).toBeNull();
    expect(() => writeItem(broken, 'k', 'v')).not.toThrow();
    warn.mockRestore();
  });
});
