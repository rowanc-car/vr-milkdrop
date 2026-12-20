/**
 * PURE: the ShapesLayer's fixed layout (the crystals' orbits and characters, the shard belts) and
 * deterministic per-shard attributes, plus the shard path in TS (mirrors SHARD_VERTEX_SHADER) so
 * the comfort bounds can be tested.
 *
 * Comfort bounds, all relative to VIEWER_CENTER (0, 1.6, 0):
 *  - Crystals: centres on circles of radius 6–12 m around the viewer at ≤ 6°/s, centres ≥ 0.5 m
 *    above the floor; morph and scale pulse together keep the surface within 1.6× the base radius,
 *    so it stays ≥ 4 m from the viewer.
 *  - Shards: centres ≥ 4.3 m from the viewer (every vertex ≥ 4 m), ≥ 0.3 m above the floor, at
 *    ≤ 6°/s around the viewer, including the beat swell (≤ 6% outward, purely radial).
 */

const DEG = Math.PI / 180;
const TAU = Math.PI * 2;

/** Eye height: VIEWER_CENTER.y in Layer.ts, repeated so this file stays free of three. */
export const VIEWER_Y = 1.6;

// ---------------------------------------------------------------- crystals

/** The most a crystal's morph pushes its surface out (× its base radius). Enforced in the shader. */
export const CRYSTAL_MAX_MORPH = 1.4;
/** The most a crystal's scale pulses with the music (× its base scale). Enforced by the layer. */
export const CRYSTAL_MAX_PULSE = 1.14;
/** Furthest a crystal's surface reaches from its centre, × its base scale (1.4 × 1.14 ≈ 1.6). */
export const CRYSTAL_MAX_EXTENT = CRYSTAL_MAX_MORPH * CRYSTAL_MAX_PULSE;
export const CRYSTAL_MIN_Y = 0.5; // m: crystal centres stay at least this far above the floor
export const MAX_ORBIT_SPEED = 6 * DEG; // rad/s around the viewer, for anything in this layer

/**
 * How a crystal morphs. Its surface is pushed along the normal by `amp × shape`, where shape mixes
 * three noise looks: smooth blobs, creased ridges and isolated spikes (weights sum to 1).
 */
export interface CrystalStyle {
  freq: number; // noise frequency over the unit sphere
  speed: number; // how fast the noise drifts
  twist: number; // rad of twist per unit height (helical features)
  stretch: number; // noise scale along the axis: < 1 makes vertical streaks for the twist to wind
  blob: number;
  ridge: number;
  spike: number;
  rest: number; // morph amplitude in silence
  bass: number; // extra amplitude at full bass
  beat: number; // extra amplitude on the beat
}

export interface Crystal {
  radius: number; // m, 6–12
  speed: number; // rad/s (signed), ≤ 6°/s
  tiltFrac: number; // -1..1 of the largest tilt that keeps the centre ≥ CRYSTAL_MIN_Y
  yaw: number; // rad, orientation of the tilt axis
  /** rad: starting direction around the viewer (0 = +x, 270° = straight ahead, −z), spread so the crystals start apart. */
  azimuth: number;
  baseScale: number; // m: base radius; radius - CRYSTAL_MAX_EXTENT × baseScale ≥ 4
  palette: number; // which of the mood's three colours lights it
  style: CrystalStyle;
}

export const CRYSTALS: readonly Crystal[] = [
  {
    // Urchin: a quick, high-frequency field of spikes that shoot out on the beat.
    radius: 7, speed: 4 * DEG, tiltFrac: 0.9, yaw: 0, azimuth: 250 * DEG, baseScale: 1.1, palette: 0,
    style: { freq: 2.6, speed: 0.35, twist: 0, stretch: 1, blob: 0.15, ridge: 0, spike: 0.85, rest: 0.1, bass: 0.14, beat: 0.16 },
  },
  {
    // Slow blob: big soft lobes, breathing with the bass.
    radius: 9, speed: -3.5 * DEG, tiltFrac: -0.7, yaw: 1.1, azimuth: 310 * DEG, baseScale: 1.0, palette: 1,
    style: { freq: 1.1, speed: 0.12, twist: 0, stretch: 1, blob: 1, ridge: 0, spike: 0, rest: 0.18, bass: 0.16, beat: 0.06 },
  },
  {
    // Helix: vertical creases wound into a twist.
    radius: 11, speed: 3 * DEG, tiltFrac: 0.5, yaw: 2.3, azimuth: 10 * DEG, baseScale: 1.4, palette: 2,
    style: { freq: 1.8, speed: 0.22, twist: 2.6, stretch: 0.3, blob: 0.3, ridge: 0.7, spike: 0, rest: 0.16, bass: 0.12, beat: 0.12 },
  },
  {
    // Crumpled: sharp ridges like folded foil.
    radius: 10, speed: -5 * DEG, tiltFrac: -0.9, yaw: 3.4, azimuth: 70 * DEG, baseScale: 0.9, palette: 0,
    style: { freq: 2.0, speed: 0.3, twist: 0.4, stretch: 1, blob: 0.2, ridge: 0.8, spike: 0, rest: 0.14, bass: 0.12, beat: 0.14 },
  },
  {
    // Star: a few broad spikes over a soft body, pulsing hardest on the beat.
    radius: 6, speed: 6 * DEG, tiltFrac: 0.6, yaw: 4.5, azimuth: 130 * DEG, baseScale: 0.8, palette: 1,
    style: { freq: 1.5, speed: 0.45, twist: 0, stretch: 1, blob: 0.4, ridge: 0, spike: 0.6, rest: 0.1, bass: 0.1, beat: 0.2 },
  },
  {
    // Twisted blob: slow lobes wound the other way.
    radius: 12, speed: -4.5 * DEG, tiltFrac: -0.4, yaw: 5.6, azimuth: 190 * DEG, baseScale: 1.2, palette: 2,
    style: { freq: 1.3, speed: 0.18, twist: -1.7, stretch: 0.5, blob: 0.7, ridge: 0.3, spike: 0, rest: 0.16, bass: 0.14, beat: 0.1 },
  },
];

/** The tilt of a crystal's orbit: the lowest point, VIEWER_Y − radius·sin(tilt), stays ≥ CRYSTAL_MIN_Y. */
export function crystalTilt(c: Crystal): number {
  return c.tiltFrac * Math.asin(Math.min(1, (VIEWER_Y - CRYSTAL_MIN_Y) / c.radius));
}

/**
 * Starting angle on the crystal's own circle. The layer turns the circle by `yaw` about Y, which
 * puts angle a at azimuth a − yaw (exactly so at zero tilt), so start at azimuth + yaw.
 */
export function crystalStartAngle(c: Crystal): number {
  return c.azimuth + c.yaw;
}

// ---------------------------------------------------------------- shards

export const SHARD_MIN_RADIUS = 4.5; // m, radius of a shard's circle about its belt's centre
export const SHARD_MAX_RADIUS = 10;
export const SHARD_MIN_SIZE = 0.06; // m, a shard's longest half-extent
export const SHARD_MAX_SIZE = 0.22;
/** Beat swell: every shard centre is scaled about the viewer by 1..SHARD_MAX_SWELL. */
export const SHARD_MAX_SWELL = 1.06;
/** Beat flare of each shard's own size (not its distance). */
export const SHARD_MAX_GROW = 1.15;
export const SHARD_MIN_Y = 0.3; // m: shard centres stay at least this far above the floor
/** m: no shard centre comes nearer the viewer; minus the largest grown shard (0.25 m) that is ≥ 4 m. */
export const SHARD_MIN_DIST = 4.3;
/** Fastest orbit, rad per unit of the layer's orbit phase (whose rate is within ±1 per second). */
export const SHARD_MAX_RATE = 4.5 * DEG;
export const SHARD_MAX_BOB = 0.12; // m, along the belt's normal
export const SHARD_MAX_BOB_RATE = 0.6; // rad/s: the bob moves ≤ 0.072 m/s, < 1°/s at 4.3 m
export const SHARD_MAX_TUMBLE = 1.8; // rad/s, a shard turning on its own axis

/** A ring of shards: a band of circles about a centre raised `height` above eye level, then tilted. */
export interface Belt {
  inner: number; // m, band of circle radii
  outer: number;
  height: number; // m above eye level (≥ 0), where the belt is centred
  yaw: number; // rad, orientation of the tilt axis
  tiltFrac: number; // -1..1 of the largest tilt the floor and nearness bounds allow
  dir: 1 | -1; // orbit direction
  thickness: number; // m, the most a shard sits off the belt's plane (before the bob)
}

/** Inner belt near eye level, then two raised halos crossing overhead. */
export const SHARD_BELTS: readonly Belt[] = [
  { inner: 4.5, outer: 6.0, height: 0.6, yaw: 0.3, tiltFrac: 1, dir: 1, thickness: 0.35 },
  { inner: 5.8, outer: 7.8, height: 2.2, yaw: 2.4, tiltFrac: -1, dir: -1, thickness: 0.5 },
  { inner: 7.6, outer: 10, height: 3.6, yaw: 4.4, tiltFrac: 0.9, dir: 1, thickness: 0.7 },
];

/**
 * Largest belt tilt that keeps every shard centre ≥ SHARD_MIN_Y above the floor and ≥ SHARD_MIN_DIST
 * from the viewer, whatever its radius in the band, offset, bob or the beat swell.
 * With reach = thickness + bob, a shard's height above eye level (before the swell) is at least
 * H − outer·sin(t) − reach, and its distance² at least H² + inner² − 2H(inner·sin(t) + reach).
 */
export function beltTilt(b: Belt): number {
  const reach = b.thickness + SHARD_MAX_BOB;
  // The swell scales about the viewer, so a centre below eye level may sit at most `drop` below it.
  const drop = (VIEWER_Y - SHARD_MIN_Y) / SHARD_MAX_SWELL;
  let s = (b.height + drop - reach) / b.outer;
  if (b.height > 0) {
    const h = b.height;
    s = Math.min(s, (h * h + b.inner * b.inner - SHARD_MIN_DIST ** 2 - 2 * h * reach) / (2 * h * b.inner));
  }
  return b.tiltFrac * Math.asin(Math.min(1, Math.max(0, s)));
}

/** Per-shard attributes, packed for InstancedBufferAttributes. */
export interface ShardSeeds {
  count: number;
  /** 4 per shard: circle radius (m), start angle (rad), rate (rad per unit phase, signed), offset off the plane (m). */
  orbit: Float32Array;
  /** 4 per shard: belt tilt (rad), belt yaw (rad), belt height above eye level (m), belt index. */
  plane: Float32Array;
  /** 4 per shard: tumble axis (unit x, y, z), tumble rate (rad/s, signed). */
  spin: Float32Array;
  /** 4 per shard: half-extents x, y, z (m; y is the longest, the shard's size), hue (0..1). */
  shape: Float32Array;
  /** 3 per shard: bob phase (rad), bob amplitude (m), bob rate (rad/s). */
  bob: Float32Array;
}

/**
 * `count` shards, dealt round the belts in turn (so drawing only the first n keeps all three belts),
 * evenly spread over each belt's area; inner shards orbit faster, like planets.
 */
export function makeShardSeeds(count: number, rng: () => number = Math.random): ShardSeeds {
  const s: ShardSeeds = {
    count,
    orbit: new Float32Array(count * 4),
    plane: new Float32Array(count * 4),
    spin: new Float32Array(count * 4),
    shape: new Float32Array(count * 4),
    bob: new Float32Array(count * 3),
  };
  const tilts = SHARD_BELTS.map(beltTilt);
  for (let i = 0; i < count; i++) {
    const b = i % SHARD_BELTS.length;
    const belt = SHARD_BELTS[b];
    const r2 = belt.inner ** 2 + (belt.outer ** 2 - belt.inner ** 2) * rng();
    const radius = Math.min(belt.outer, Math.max(belt.inner, Math.sqrt(r2)));
    const rate = belt.dir * SHARD_MAX_RATE * (SHARD_MIN_RADIUS / radius) ** 1.5 * (0.8 + 0.2 * rng());
    const offset = (rng() + rng() - 1) * belt.thickness; // most shards near the belt's plane
    s.orbit.set([radius, rng() * TAU, rate, offset], i * 4);
    s.plane.set([tilts[b], belt.yaw, belt.height, b], i * 4);

    const z = 2 * rng() - 1;
    const a = rng() * TAU;
    const xy = Math.sqrt(Math.max(0, 1 - z * z));
    const tumble = (0.4 + (SHARD_MAX_TUMBLE - 0.4) * rng()) * (rng() < 0.5 ? -1 : 1);
    s.spin.set([xy * Math.cos(a), xy * Math.sin(a), z, tumble], i * 4);

    // Mostly small ones; each a long or flat bipyramid.
    const size = Math.min(SHARD_MAX_SIZE, SHARD_MIN_SIZE + (SHARD_MAX_SIZE - SHARD_MIN_SIZE) * rng() ** 2);
    const hue = (b / SHARD_BELTS.length + 0.25 * rng()) % 1; // each belt leans to one part of the palette
    s.shape.set([size * (0.25 + 0.35 * rng()), size, size * (0.25 + 0.35 * rng()), hue], i * 4);

    s.bob.set([rng() * TAU, SHARD_MAX_BOB * (0.3 + 0.7 * rng()), SHARD_MAX_BOB_RATE * (0.4 + 0.6 * rng())], i * 3);
  }
  return s;
}

/**
 * Where shard `i`'s centre is, relative to VIEWER_CENTER: exactly what SHARD_VERTEX_SHADER computes.
 * `phase` is the layer's orbit phase, `swell` the beat swell (0..1). Writes x, y, z into `out`.
 */
export function shardCentre(
  s: ShardSeeds,
  i: number,
  phase: number,
  time: number,
  swell: number,
  out: { [k: number]: number },
): void {
  const radius = s.orbit[i * 4];
  const ang = s.orbit[i * 4 + 1] + phase * s.orbit[i * 4 + 2];
  const bob = s.bob[i * 3 + 1] * Math.sin(time * s.bob[i * 3 + 2] + s.bob[i * 3]);
  const lx = radius * Math.cos(ang);
  const ly = s.orbit[i * 4 + 3] + bob;
  const lz = radius * Math.sin(ang);
  // Tilt about X, then turn about Y, then raise.
  const ct = Math.cos(s.plane[i * 4]);
  const st = Math.sin(s.plane[i * 4]);
  const ty = ly * ct - lz * st;
  const tz = ly * st + lz * ct;
  const cy = Math.cos(s.plane[i * 4 + 1]);
  const sy = Math.sin(s.plane[i * 4 + 1]);
  const k = swellFactor(ang, time, swell);
  out[0] = (lx * cy + tz * sy) * k;
  out[1] = (ty + s.plane[i * 4 + 2]) * k;
  out[2] = (-lx * sy + tz * cy) * k;
}

/** 1..SHARD_MAX_SWELL: the beat's swell with a ripple running round each belt. Mirrors the GLSL. */
export function swellFactor(ang: number, time: number, swell: number): number {
  const sw = Math.min(1, Math.max(0, swell));
  return 1 + (SHARD_MAX_SWELL - 1) * sw * (0.75 + 0.25 * Math.sin(ang * 2 - time * 3));
}
