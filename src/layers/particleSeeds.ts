/** PURE: deterministic per-particle attributes for ParticleLayer. */

export const PARTICLE_MIN_RADIUS = 3; // m; × 0.94 (lowest breathing point) stays > 2 m
export const PARTICLE_MAX_RADIUS = 15; // m; the landscape's far side (anything beyond is hidden)

export interface ParticleSeeds {
  radius: Float32Array; // m, 3..15, even density per volume
  theta: Float32Array; // 0..2π around the vertical axis
  phi: Float32Array; // 0..π from +Y, uniform on the sphere
  speed: Float32Array; // 0.5..1.0, multiplier on the swirl rate
  phase: Float32Array; // 0..2π
  hue: Float32Array; // 0..1
}

const R3_MIN = PARTICLE_MIN_RADIUS ** 3;
const R3_MAX = PARTICLE_MAX_RADIUS ** 3;
const TAU = Math.PI * 2;

export function makeParticleSeeds(count: number, rng: () => number = Math.random): ParticleSeeds {
  const s: ParticleSeeds = {
    radius: new Float32Array(count),
    theta: new Float32Array(count),
    phi: new Float32Array(count),
    speed: new Float32Array(count),
    phase: new Float32Array(count),
    hue: new Float32Array(count),
  };
  for (let i = 0; i < count; i++) {
    const r = Math.cbrt(R3_MIN + (R3_MAX - R3_MIN) * rng());
    // Guard against float32 rounding pushing a value just outside 3..15.
    s.radius[i] = Math.min(PARTICLE_MAX_RADIUS, Math.max(PARTICLE_MIN_RADIUS, r));
    s.theta[i] = rng() * TAU;
    s.phi[i] = Math.acos(1 - 2 * rng());
    s.speed[i] = 0.5 + 0.5 * rng();
    s.phase[i] = rng() * TAU;
    s.hue[i] = rng();
  }
  return s;
}
