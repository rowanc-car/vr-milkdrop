import { describe, expect, it } from 'vitest';
import { Playlist } from '../src/audio/Playlist';

describe('Playlist', () => {
  it('empty list', () => {
    const p = new Playlist<string>([]);
    expect(p.isEmpty).toBe(true);
    expect(p.current()).toBeUndefined();
    expect(p.next()).toBeUndefined();
    expect(p.prev()).toBeUndefined();
    expect(p.index).toBe(0);
  });

  it('current starts at the first track', () => {
    const p = new Playlist(['a', 'b', 'c']);
    expect(p.isEmpty).toBe(false);
    expect(p.index).toBe(0);
    expect(p.current()).toBe('a');
  });

  it('next advances and returns undefined at the end without wrapping', () => {
    const p = new Playlist(['a', 'b']);
    expect(p.next()).toBe('b');
    expect(p.index).toBe(1);
    expect(p.next()).toBeUndefined();
    expect(p.index).toBe(1);
    expect(p.current()).toBe('b');
  });

  it('prev is clamped at 0', () => {
    const p = new Playlist(['a', 'b']);
    p.next();
    expect(p.prev()).toBe('a');
    expect(p.prev()).toBe('a');
    expect(p.index).toBe(0);
  });

  it('remove before the current track keeps the same current track', () => {
    const p = new Playlist(['a', 'b', 'c']);
    p.next(); // b
    p.remove(0);
    expect(p.current()).toBe('b');
    expect(p.index).toBe(0);
  });

  it('remove after the current track keeps the index', () => {
    const p = new Playlist(['a', 'b', 'c']);
    p.remove(2);
    expect(p.current()).toBe('a');
    expect(p.next()).toBe('b');
    expect(p.next()).toBeUndefined();
  });

  it('removing the current track makes the following track current', () => {
    const p = new Playlist(['a', 'b', 'c']);
    p.next(); // b
    p.remove(1);
    expect(p.current()).toBe('c');
    expect(p.index).toBe(1);
  });

  it('removing the current last track leaves nothing current', () => {
    const p = new Playlist(['a', 'b']);
    p.next(); // b
    p.remove(1);
    expect(p.current()).toBeUndefined();
    expect(p.isEmpty).toBe(false);
  });

  it('removing the only track empties the list', () => {
    const p = new Playlist(['a']);
    p.remove(0);
    expect(p.isEmpty).toBe(true);
    expect(p.current()).toBeUndefined();
  });

  it('remove ignores out-of-range indices', () => {
    const p = new Playlist(['a']);
    p.remove(5);
    p.remove(-1);
    expect(p.current()).toBe('a');
  });

  it('does not share the input array', () => {
    const src = ['a', 'b'];
    const p = new Playlist(src);
    p.remove(0);
    expect(src).toEqual(['a', 'b']);
  });

  it('restart goes back to the first track', () => {
    const p = new Playlist(['a', 'b', 'c']);
    p.next();
    p.next();
    p.restart();
    expect(p.index).toBe(0);
    expect(p.current()).toBe('a');
  });
});
