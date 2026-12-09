/**
 * PURE: a MilkDrop preset's character, boiled down to what the 3D layers can use.
 * Motion comes from the preset's per-frame equation outputs; colour from the dome image.
 *
 * Every field is bounded here, so the layers' comfort limits hold whatever a preset asks for.
 */
export interface Mood {
  /** Three RGB colours (0..1), 9 floats. */
  palette: Float32Array;
  /** -1 = flowing inward, +1 = outward (the preset's zoom). */
  flow: number;
  /** -1..1: spin direction and strength (the preset's rotation). */
  swirl: number;
  /** 0 = trails vanish at once, 1 = trails linger (the preset's decay). */
  trail: number;
  /** 0..1: how wobbly (the preset's warp). */
  wobble: number;
  /** 0 = waveform drawn as up/down lines, 1 = as an in/out circle (the preset's wave mode). */
  radial: number;
}

/** The per-frame preset values we read. Any may be missing or non-finite. */
export interface PresetFrame {
  zoom?: number;
  rot?: number;
  warp?: number;
  decay?: number;
  wave_mode?: number;
}

export const DEFAULT_PALETTE: readonly number[] = [0.55, 0.35, 1.0, 0.2, 0.85, 1.0, 1.0, 0.45, 0.75];

export function createMood(): Mood {
  return { palette: Float32Array.from(DEFAULT_PALETTE), flow: 0.3, swirl: 0.3, trail: 0.6, wobble: 0.1, radial: 0.5 };
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const num = (v: number | undefined, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback;

/** Map one frame of preset values onto the motion fields of `out` (palette is left alone). */
export function moodFromFrame(frame: PresetFrame | undefined, out: Mood): Mood {
  const zoom = num(frame?.zoom, 1);
  // Some presets hold rot at a multiple of 2π, which is no rotation at all.
  let rot = num(frame?.rot, 0) % (2 * Math.PI);
  if (rot > Math.PI) rot -= 2 * Math.PI;
  if (rot < -Math.PI) rot += 2 * Math.PI;
  const mode = Math.round(num(frame?.wave_mode, 2));

  out.flow = clamp((zoom - 1) * 10, -1, 1); // typical zoom 0.97..1.1
  out.swirl = clamp(rot * 10, -1, 1); // typical rot ±0.04 rad/frame
  out.trail = clamp((num(frame?.decay, 0.96) - 0.9) / 0.1, 0, 1);
  out.wobble = clamp(num(frame?.warp, 0) * 2, 0, 1);
  // Wave modes 0-1 are circles, 6-7 are straight lines, the rest sit in between.
  out.radial = mode <= 1 ? 1 : mode >= 6 ? 0 : 0.5;
  return out;
}

/** Ease `current` toward `target`, frame-rate independent. Preset changes blend over ~`seconds`. */
export function easeMood(current: Mood, target: Mood, dt: number, seconds = 1.5): void {
  const k = 1 - Math.exp(-dt / seconds);
  current.flow += (target.flow - current.flow) * k;
  current.swirl += (target.swirl - current.swirl) * k;
  current.trail += (target.trail - current.trail) * k;
  current.wobble += (target.wobble - current.wobble) * k;
  current.radial += (target.radial - current.radial) * k;
  for (let i = 0; i < 9; i++) current.palette[i] += (target.palette[i] - current.palette[i]) * k;
}
