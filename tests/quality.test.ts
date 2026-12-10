import { describe, expect, it } from 'vitest';
import { DEFAULT_QUALITY, parseQuality } from '../src/config/quality';

describe('parseQuality', () => {
  it('defaults', () => {
    expect(parseQuality('')).toEqual({ domeSize: 1024, domeEvery: 1, framebufferScale: 1.0, hud: true, particles: 20000, ribbons: true, mesh: 48, tiles: 6, relief: true, mood: true, auto: true, doubles: true });
    expect(parseQuality('?audio=/dev/x.wav')).toEqual(DEFAULT_QUALITY);
  });

  it('accepts with or without leading ?', () => {
    expect(parseQuality('dome=512').domeSize).toBe(512);
    expect(parseQuality('?dome=512').domeSize).toBe(512);
  });

  it('dome', () => {
    expect(parseQuality('?dome=512').domeSize).toBe(512);
    expect(parseQuality('?dome=1024').domeSize).toBe(1024);
    expect(parseQuality('?dome=2048').domeSize).toBe(2048);
    expect(parseQuality('?dome=777').domeSize).toBe(1024);
    expect(parseQuality('?dome=abc').domeSize).toBe(1024);
  });

  it('domeEvery', () => {
    expect(parseQuality('?domeEvery=2').domeEvery).toBe(2);
    expect(parseQuality('?domeEvery=1').domeEvery).toBe(1);
    expect(parseQuality('?domeEvery=3').domeEvery).toBe(1);
    expect(parseQuality('?domeEvery=').domeEvery).toBe(1);
  });

  it('scale, clamped to 0.5..1.5', () => {
    expect(parseQuality('?scale=0.8').framebufferScale).toBe(0.8);
    expect(parseQuality('?scale=0.1').framebufferScale).toBe(0.5);
    expect(parseQuality('?scale=9').framebufferScale).toBe(1.5);
    expect(parseQuality('?scale=nope').framebufferScale).toBe(1.0);
    expect(parseQuality('?scale=').framebufferScale).toBe(1.0);
    expect(parseQuality('?scale=Infinity').framebufferScale).toBe(1.0);
  });

  it('hud', () => {
    expect(parseQuality('?hud=0').hud).toBe(false);
    expect(parseQuality('?hud=1').hud).toBe(true);
    expect(parseQuality('?hud=maybe').hud).toBe(true);
  });

  it('particles, integer clamped to 0..100000', () => {
    expect(parseQuality('?particles=5000').particles).toBe(5000);
    expect(parseQuality('?particles=0').particles).toBe(0);
    expect(parseQuality('?particles=100000').particles).toBe(100000);
    expect(parseQuality('?particles=250000').particles).toBe(100000);
    expect(parseQuality('?particles=-5').particles).toBe(0);
    expect(parseQuality('?particles=1.5').particles).toBe(20000);
    expect(parseQuality('?particles=lots').particles).toBe(20000);
    expect(parseQuality('?particles=').particles).toBe(20000);
    expect(parseQuality('?particles=1e3').particles).toBe(20000);
  });

  it('combined', () => {
    expect(parseQuality('?dome=2048&domeEvery=2&scale=1.2&hud=0&particles=5000')).toEqual({
      domeSize: 2048, domeEvery: 2, framebufferScale: 1.2, hud: false, particles: 5000, ribbons: true, mesh: 48, tiles: 6, relief: true, mood: true, auto: true, doubles: true,
    });
  });

  it('ribbons can be turned off', () => {
    expect(parseQuality('?ribbons=0').ribbons).toBe(false);
    expect(parseQuality('?ribbons=1').ribbons).toBe(true);
    expect(parseQuality('?ribbons=maybe').ribbons).toBe(true);
  });

  it('mesh accepts the supported grid sizes only', () => {
    expect(parseQuality('?mesh=96').mesh).toBe(96);
    expect(parseQuality('?mesh=50').mesh).toBe(48);
  });
});
