import { describe, expect, it } from 'vitest';
import { downsampleWaveform } from '../src/audio/waveform';
import { WaveHistory } from '../src/layers/WaveHistory';

describe('downsampleWaveform', () => {
  it('averages blocks', () => {
    const out = new Uint8Array(2);
    downsampleWaveform(Uint8Array.from([100, 200, 0, 50]), out);
    expect([...out]).toEqual([150, 25]);
  });

  it('fills with silence when the source is too short', () => {
    const out = new Uint8Array(4).fill(7);
    downsampleWaveform(new Uint8Array(2), out);
    expect([...out]).toEqual([128, 128, 128, 128]);
  });
});

describe('WaveHistory', () => {
  const wave = (v: number) => new Uint8Array(4).fill(v);
  const row = (h: WaveHistory, r: number) => [...h.data.subarray(r * h.width, (r + 1) * h.width)];

  it('starts silent', () => {
    const h = new WaveHistory(4, 3, 30);
    expect([...h.data].every((b) => b === 128)).toBe(true);
  });

  it('captures at its own rate, not the frame rate', () => {
    const h = new WaveHistory(4, 8, 30);
    let changes = 0;
    for (let i = 0; i < 90; i++) if (h.push(1 / 90, wave(i))) changes++; // 1 s at 90 fps
    expect(changes).toBeGreaterThanOrEqual(29);
    expect(changes).toBeLessThanOrEqual(31);
  });

  it('moves head to the newest row and keeps older rows', () => {
    const h = new WaveHistory(4, 3, 30);
    expect(h.push(1 / 60, wave(1))).toBe(false); // not due yet
    expect(h.push(1 / 60, wave(2))).toBe(true);
    const first = h.head;
    expect(row(h, first)).toEqual([2, 2, 2, 2]);
    h.push(1 / 30, wave(9));
    expect(h.head).toBe((first + 1) % 3);
    expect(row(h, h.head)).toEqual([9, 9, 9, 9]);
    expect(row(h, first)).toEqual([2, 2, 2, 2]);
  });

  it('a long pause fills at most the whole history', () => {
    const h = new WaveHistory(4, 3, 30);
    expect(h.push(10, wave(5))).toBe(true);
    expect([...h.data].every((b) => b === 5)).toBe(true);
  });
});
