import { describe, expect, it } from 'vitest';
import { MusicQueue, isMusicFile, musicFiles, trackFolder, trackTitle } from '../src/stream/musicQueue';

const f = (path: string) => ({ name: path.split('/').pop()!, webkitRelativePath: path });

describe('music files', () => {
  it('keeps audio files and drops the rest', () => {
    expect(isMusicFile(f('M/a.mp3'))).toBe(true);
    expect(isMusicFile(f('M/a.FLAC'))).toBe(true);
    expect(isMusicFile(f('M/cover.jpg'))).toBe(false);
    expect(isMusicFile(f('M/.hidden.mp3'))).toBe(false);
    expect(isMusicFile(f('M/noextension'))).toBe(false);
  });

  it('sorts by folder then track number, numerically', () => {
    const picked = [f('M/B/10 z.mp3'), f('M/B/2 y.mp3'), f('M/A/1 x.flac'), f('M/B/folder.jpg')];
    expect(musicFiles(picked).map((x) => x.webkitRelativePath)).toEqual(['M/A/1 x.flac', 'M/B/2 y.mp3', 'M/B/10 z.mp3']);
  });

  it('names tracks and folders', () => {
    expect(trackTitle(f('M/Artist/Album/01 Song.name.mp3'))).toBe('01 Song.name');
    expect(trackFolder(f('M/Artist/Album/01 Song.mp3'))).toBe('Artist / Album');
    expect(trackFolder(f('M/loose.mp3'))).toBe('');
    expect(trackFolder({ name: 'x.mp3' })).toBe('');
  });
});

describe('MusicQueue', () => {
  it('is empty until told otherwise', () => {
    const q = new MusicQueue();
    expect(q.current).toBe(-1);
    expect(q.next()).toBe(-1);
    expect(q.prev()).toBe(-1);
  });

  it('plays in order and wraps both ways', () => {
    const q = new MusicQueue();
    q.setCount(3);
    expect([q.current, q.next(), q.next(), q.next()]).toEqual([0, 1, 2, 0]);
    expect(q.prev()).toBe(2);
  });

  it('jumps to a chosen track and carries on from it', () => {
    const q = new MusicQueue();
    q.setCount(5);
    expect(q.jump(3)).toBe(3);
    expect(q.next()).toBe(4);
    expect(q.jump(99)).toBe(4); // out of range: no change
  });

  it('shuffle plays every track once per round, keeping the current track', () => {
    let s = 7;
    const rng = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    const q = new MusicQueue(rng);
    q.setCount(8);
    q.jump(5);
    q.setShuffle(true);
    expect(q.current).toBe(5);
    const round = [q.current];
    for (let i = 0; i < 7; i++) round.push(q.next());
    expect([...round].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    const last = round[7];
    expect(q.next()).not.toBe(last); // new round never repeats the track just played
  });

  it('turning shuffle off continues in folder order from the current track', () => {
    const q = new MusicQueue(() => 0.3);
    q.setCount(6);
    q.setShuffle(true);
    q.next();
    const here = q.current;
    q.setShuffle(false);
    expect(q.current).toBe(here);
    expect(q.next()).toBe((here + 1) % 6);
  });

  it('a jump while shuffling plays that track next', () => {
    const q = new MusicQueue(() => 0.5);
    q.setCount(6);
    q.setShuffle(true);
    expect(q.jump(4)).toBe(4);
  });
});
