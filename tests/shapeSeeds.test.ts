import { IcosahedronGeometry, InstancedBufferGeometry, Scene, type Mesh } from 'three';
import { describe, expect, it } from 'vitest';
import type { AudioSnapshot } from '../src/audio/types';
import { DEFAULT_QUALITY } from '../src/config/quality';
import { VIEWER_CENTER, type LayerContext } from '../src/layers/Layer';
import { ShapesLayer } from '../src/layers/ShapesLayer';
import { createMood } from '../src/presets/PresetMood';
import {
  beltTilt,
  CRYSTAL_MAX_EXTENT,
  CRYSTAL_MAX_MORPH,
  CRYSTAL_MAX_PULSE,
  CRYSTAL_MIN_Y,
  CRYSTALS,
  crystalStartAngle,
  crystalTilt,
  makeShardSeeds,
  MAX_ORBIT_SPEED,
  shardCentre,
  SHARD_BELTS,
  SHARD_MAX_GROW,
  SHARD_MAX_RADIUS,
  SHARD_MAX_SIZE,
  SHARD_MAX_SWELL,
  SHARD_MIN_DIST,
  SHARD_MIN_RADIUS,
  SHARD_MIN_SIZE,
  SHARD_MIN_Y,
  swellFactor,
  VIEWER_Y,
} from '../src/layers/shapeSeeds';

/** Small deterministic LCG in [0, 1). */
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const DEG = Math.PI / 180;
const KEYS = ['orbit', 'plane', 'spin', 'shape', 'bob'] as const;
const WIDTH = { orbit: 4, plane: 4, spin: 4, shape: 4, bob: 3 } as const;

/** Every combination that can put a shard centre at an extreme: around the whole circle, bob at both ends, with and without the swell. */
function* extremes(s: ReturnType<typeof makeShardSeeds>, i: number): Generator<[number, number, number]> {
  const out = [0, 0, 0];
  const rate = s.orbit[i * 4 + 2];
  const bobRate = s.bob[i * 3 + 2];
  const bobPhase = s.bob[i * 3];
  for (let a = 0; a < 360; a += 2) {
    // phase such that the angle on the circle is `a` degrees
    const phase = (a * DEG - s.orbit[i * 4 + 1]) / rate;
    for (const bobSin of [-1, 1]) {
      const time = ((bobSin > 0 ? Math.PI / 2 : -Math.PI / 2) - bobPhase) / bobRate;
      for (const swell of [0, 1]) {
        shardCentre(s, i, phase, time, swell, out);
        yield [out[0], out[1], out[2]];
      }
    }
  }
}

describe('makeShardSeeds', () => {
  it('returns Float32Arrays of the right length', () => {
    const s = makeShardSeeds(240, lcg(1));
    expect(s.count).toBe(240);
    for (const k of KEYS) {
      expect(s[k]).toBeInstanceOf(Float32Array);
      expect(s[k].length).toBe(240 * WIDTH[k]);
    }
    const none = makeShardSeeds(0, lcg(1));
    expect(none.count).toBe(0);
    for (const k of KEYS) expect(none[k].length).toBe(0);
  });

  it('every value is in range', () => {
    const n = 3000;
    const s = makeShardSeeds(n, lcg(42));
    for (let i = 0; i < n; i++) {
      const belt = s.plane[i * 4 + 3];
      expect(Number.isInteger(belt)).toBe(true);
      expect(belt).toBeGreaterThanOrEqual(0);
      expect(belt).toBeLessThan(SHARD_BELTS.length);
      const b = SHARD_BELTS[belt];

      const radius = s.orbit[i * 4];
      expect(radius).toBeGreaterThanOrEqual(SHARD_MIN_RADIUS - 1e-5);
      expect(radius).toBeLessThanOrEqual(SHARD_MAX_RADIUS + 1e-5);
      expect(radius).toBeGreaterThanOrEqual(b.inner - 1e-5);
      expect(radius).toBeLessThanOrEqual(b.outer + 1e-5);
      expect(Math.abs(s.orbit[i * 4 + 3])).toBeLessThanOrEqual(b.thickness + 1e-5);
      expect(Math.sign(s.orbit[i * 4 + 2])).toBe(b.dir);

      const [sx, sy, sz, hue] = s.shape.subarray(i * 4, i * 4 + 4);
      expect(sy).toBeGreaterThanOrEqual(SHARD_MIN_SIZE - 1e-6);
      expect(sy).toBeLessThanOrEqual(SHARD_MAX_SIZE + 1e-6);
      expect(sx).toBeGreaterThan(0);
      expect(sx).toBeLessThanOrEqual(sy);
      expect(sz).toBeGreaterThan(0);
      expect(sz).toBeLessThanOrEqual(sy);
      expect(hue).toBeGreaterThanOrEqual(0);
      expect(hue).toBeLessThan(1);

      const [ax, ay, az, tumble] = s.spin.subarray(i * 4, i * 4 + 4);
      expect(Math.hypot(ax, ay, az)).toBeCloseTo(1, 4);
      expect(Math.abs(tumble)).toBeGreaterThan(0.3);
      expect(Math.abs(tumble)).toBeLessThanOrEqual(1.8 + 1e-5);
    }
  });

  it('deals the shards round the belts, so drawing only the first n keeps every belt', () => {
    const s = makeShardSeeds(30, lcg(5));
    for (let i = 0; i < 30; i++) expect(s.plane[i * 4 + 3]).toBe(i % SHARD_BELTS.length);
  });

  it('is deterministic for the same rng', () => {
    const a = makeShardSeeds(500, lcg(99));
    const b = makeShardSeeds(500, lcg(99));
    for (const k of KEYS) expect(Array.from(a[k])).toEqual(Array.from(b[k]));
    const c = makeShardSeeds(500, lcg(100));
    expect(Array.from(c.orbit)).not.toEqual(Array.from(a.orbit));
  });

  it('extreme rng values (0 and ~1) stay in range', () => {
    for (const v of [0, 0.9999999]) {
      const s = makeShardSeeds(6, () => v);
      for (let i = 0; i < 6; i++) {
        expect(s.orbit[i * 4]).toBeGreaterThanOrEqual(SHARD_MIN_RADIUS - 1e-5);
        expect(s.orbit[i * 4]).toBeLessThanOrEqual(SHARD_MAX_RADIUS + 1e-5);
        expect(s.shape[i * 4 + 1]).toBeLessThanOrEqual(SHARD_MAX_SIZE + 1e-6);
        expect(s.shape[i * 4 + 1]).toBeGreaterThanOrEqual(SHARD_MIN_SIZE - 1e-6);
      }
    }
  });
});

describe('shard comfort bounds', () => {
  const s = makeShardSeeds(600, lcg(7));

  it('keeps every shard centre at least 0.3 m above the floor, whatever the angle, bob or swell', () => {
    let lowest = Infinity;
    for (let i = 0; i < s.count; i++) {
      for (const [, y] of extremes(s, i)) lowest = Math.min(lowest, VIEWER_Y + y);
    }
    expect(lowest).toBeGreaterThanOrEqual(SHARD_MIN_Y);
  });

  it('keeps every shard (centre plus its largest half-extent, grown) at least 4 m from the viewer', () => {
    let nearest = Infinity;
    for (let i = 0; i < s.count; i++) {
      for (const [x, y, z] of extremes(s, i)) nearest = Math.min(nearest, Math.hypot(x, y, z));
    }
    expect(nearest).toBeGreaterThanOrEqual(SHARD_MIN_DIST);
    expect(nearest - SHARD_MAX_SIZE * SHARD_MAX_GROW).toBeGreaterThanOrEqual(4);
  });

  it('moves no shard faster than 6°/s around the viewer, at the fastest orbit phase rate', () => {
    const a = [0, 0, 0];
    const b = [0, 0, 0];
    const dt = 0.01;
    let fastest = 0;
    const rng = lcg(11);
    for (let i = 0; i < s.count; i++) {
      for (let n = 0; n < 40; n++) {
        const phase = rng() * 2000 - 1000;
        const time = rng() * 1000;
        const swell = rng();
        for (const dir of [-1, 1]) {
          shardCentre(s, i, phase, time, swell, a);
          shardCentre(s, i, phase + dir * dt, time + dt, swell, b);
          const cos = (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (Math.hypot(a[0], a[1], a[2]) * Math.hypot(b[0], b[1], b[2]));
          fastest = Math.max(fastest, Math.acos(Math.min(1, cos)) / dt);
        }
      }
    }
    expect(fastest).toBeLessThanOrEqual(MAX_ORBIT_SPEED);
  });

  it('the swell is purely outward and at most 6%', () => {
    for (let n = 0; n < 1000; n++) {
      const k = swellFactor(n * 0.37, n * 0.11, (n % 11) / 10);
      expect(k).toBeGreaterThanOrEqual(1);
      expect(k).toBeLessThanOrEqual(SHARD_MAX_SWELL + 1e-12);
    }
    // Same direction from the viewer with and without the swell.
    const a = [0, 0, 0];
    const b = [0, 0, 0];
    shardCentre(s, 3, 12.5, 4.2, 0, a);
    shardCentre(s, 3, 12.5, 4.2, 1, b);
    const ka = Math.hypot(b[0], b[1], b[2]) / Math.hypot(a[0], a[1], a[2]);
    for (let c = 0; c < 3; c++) expect(b[c]).toBeCloseTo(a[c] * ka, 5);
  });

  it('every belt is tilted (so the belts cross) but within its bound', () => {
    for (const b of SHARD_BELTS) {
      expect(b.height).toBeGreaterThanOrEqual(0);
      expect(Math.abs(beltTilt(b))).toBeGreaterThan(5 * DEG);
    }
  });
});

describe('crystal layout', () => {
  it('VIEWER_Y matches VIEWER_CENTER', () => {
    expect(VIEWER_Y).toBe(VIEWER_CENTER.y);
  });

  it('orbits are 6–12 m at ≤ 6°/s, centres ≥ 0.5 m above the floor', () => {
    for (const c of CRYSTALS) {
      expect(c.radius).toBeGreaterThanOrEqual(6);
      expect(c.radius).toBeLessThanOrEqual(12);
      expect(Math.abs(c.speed)).toBeLessThanOrEqual(MAX_ORBIT_SPEED + 1e-12);
      expect(VIEWER_Y - c.radius * Math.abs(Math.sin(crystalTilt(c)))).toBeGreaterThanOrEqual(CRYSTAL_MIN_Y - 1e-9);
    }
  });

  it('a fully morphed, fully pulsed crystal stays ≥ 4 m from the viewer and within ~1.6× its base radius', () => {
    expect(CRYSTAL_MAX_EXTENT).toBeLessThanOrEqual(1.6);
    for (const c of CRYSTALS) {
      expect(c.radius - CRYSTAL_MAX_EXTENT * c.baseScale).toBeGreaterThanOrEqual(4);
    }
  });

  it('each style mixes to weights summing to 1 and its amplitudes fit inside the morph cap', () => {
    for (const { style: st } of CRYSTALS) {
      expect(st.blob + st.ridge + st.spike).toBeCloseTo(1, 9);
      for (const w of [st.blob, st.ridge, st.spike, st.rest, st.bass, st.beat]) expect(w).toBeGreaterThanOrEqual(0);
      expect(st.rest + st.bass + st.beat).toBeLessThanOrEqual(CRYSTAL_MAX_MORPH - 1 + 1e-9);
    }
  });

  it('crystals start spread round the viewer, not bunched', () => {
    // Same placement as ShapesLayer.place(): circle in XZ, tilted about X, turned about Y.
    const azimuths = CRYSTALS.map((c) => {
      const a = crystalStartAngle(c);
      const cx = c.radius * Math.cos(a);
      const z = c.radius * Math.sin(a) * Math.cos(crystalTilt(c));
      return Math.atan2(-cx * Math.sin(c.yaw) + z * Math.cos(c.yaw), cx * Math.cos(c.yaw) + z * Math.sin(c.yaw));
    });
    for (let i = 0; i < azimuths.length; i++) {
      for (let j = i + 1; j < azimuths.length; j++) {
        const d = Math.abs(((azimuths[i] - azimuths[j] + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
        expect(d).toBeGreaterThan(40 * DEG);
      }
    }
  });

  it('each crystal has its own character', () => {
    const keys = new Set(CRYSTALS.map(({ style: st }) => [st.freq, st.twist, st.blob, st.ridge, st.spike].join()));
    expect(keys.size).toBe(CRYSTALS.length);
  });
});

describe('ShapesLayer (no GPU: init only builds three objects)', () => {
  async function makeLayer() {
    const scene = new Scene();
    const ctx = { scene, mood: createMood(), quality: { ...DEFAULT_QUALITY } } as unknown as LayerContext;
    const layer = new ShapesLayer();
    await layer.init(ctx);
    return { layer, scene };
  }
  const audio = (beat: boolean): AudioSnapshot => ({
    bass: 1, mid: 1, treble: 1, volume: 1, beat, time: 0, waveform: new Uint8Array(0),
  });

  it('setDetail draws that share of the shards, clamped to 0..1', async () => {
    const { layer, scene } = await makeLayer();
    const shards = scene.children.find((o) => (o as Mesh).geometry instanceof InstancedBufferGeometry) as Mesh<InstancedBufferGeometry>;
    expect(shards.geometry.instanceCount).toBe(240);
    layer.setDetail(0.5);
    expect(shards.geometry.instanceCount).toBe(120);
    layer.setDetail(0);
    expect(shards.geometry.instanceCount).toBe(0);
    layer.setDetail(7);
    expect(shards.geometry.instanceCount).toBe(240);
    layer.setDetail(Number.NaN);
    expect(shards.geometry.instanceCount).toBe(240);
    layer.dispose();
  });

  it('with the music at full tilt, crystals stay ≥ 4 m away, ≥ 0.5 m up and pulse ≤ 14%', async () => {
    const { layer, scene } = await makeLayer();
    const crystals = scene.children.filter((o) => (o as Mesh).geometry instanceof IcosahedronGeometry) as Mesh[];
    expect(crystals.length).toBe(CRYSTALS.length);
    let nearest = Infinity;
    for (let f = 0; f < 3000; f++) {
      layer.update(0.05, audio(f % 9 === 0));
      for (const [i, m] of crystals.entries()) {
        expect(m.scale.x).toBeLessThanOrEqual(CRYSTALS[i].baseScale * CRYSTAL_MAX_PULSE + 1e-9);
        expect(m.position.y).toBeGreaterThanOrEqual(CRYSTAL_MIN_Y - 1e-9);
        nearest = Math.min(nearest, m.position.distanceTo(VIEWER_CENTER) - m.scale.x * CRYSTAL_MAX_MORPH);
      }
    }
    expect(nearest).toBeGreaterThanOrEqual(4);
    layer.dispose();
    expect(scene.children.length).toBe(0);
  });
});
