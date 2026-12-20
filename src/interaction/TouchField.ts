/**
 * PURE: what the viewer and the music do to the surroundings, in a form the shaders can read.
 *
 * - Ripples: rings that spread over the landscape from a point, started by beats and by a trigger
 *   pull or pinch.
 * - Pointers: where each hand or controller is aiming. The landscape swells toward the viewer
 *   there and the dust gathers and glows.
 *
 * Directions are unit vectors from the viewer's centre. The arrays are handed to the shaders as
 * they are (live), so every layer sees the same state.
 */
export const MAX_RIPPLES = 6;
export const MAX_POINTERS = 2;
/** A ripple's ring grows this fast across the sphere (rad/s): pole to pole in about 4 s. */
export const RIPPLE_SPEED = 0.8;
/** Half-width of the ring (rad). */
export const RIPPLE_WIDTH = 0.16;
/** The ring's height falls to 1/e in this many seconds. */
export const RIPPLE_FADE = 1.8;
/** Seconds after which a ripple has crossed the sphere and its slot is free. */
export const RIPPLE_LIFE = (Math.PI + 3 * RIPPLE_WIDTH) / RIPPLE_SPEED;
/** How far ahead of the hand the aimed point is taken to be (m): about where the landscape is. */
export const AIM_RANGE = 10;
/** Pointing alone raises the landscape this much of the full push; squeezing gives the rest. */
export const POINT_REST = 0.35;
const POINTER_EASE = 0.12; // s

export class TouchField {
  /** Per ripple: origin direction (xyz) and age in seconds (w); age < 0 = unused. */
  readonly ripples = new Float32Array(MAX_RIPPLES * 4);
  /** Per ripple: height 0..1 at birth. */
  readonly rippleGain = new Float32Array(MAX_RIPPLES);
  /** Per pointer: aimed direction (xyz) and eased strength 0..1 (w). */
  readonly pointers = new Float32Array(MAX_POINTERS * 4);
  /** Per pointer: world position of the hand or controller (m). */
  readonly origins = new Float32Array(MAX_POINTERS * 3);
  /** Per pointer: 1 while a hand or controller is tracked there. */
  readonly present = new Uint8Array(MAX_POINTERS);
  private readonly target = new Float32Array(MAX_POINTERS);
  /** Ripples started since the app began (for tests and the debug hook). */
  rippleCount = 0;

  constructor() {
    for (let i = 0; i < MAX_RIPPLES; i++) this.ripples[i * 4 + 3] = -1;
    for (let i = 0; i < MAX_POINTERS; i++) this.pointers[i * 4 + 1] = 1; // any unit vector
  }

  /** Start a ripple at direction (x, y, z), which need not be normalised. Reuses the oldest slot. */
  addRipple(x: number, y: number, z: number, gain = 1): void {
    const len = Math.hypot(x, y, z);
    if (!(len > 1e-6) || !Number.isFinite(len)) return;
    let slot = 0;
    let oldest = -1;
    for (let i = 0; i < MAX_RIPPLES; i++) {
      const age = this.ripples[i * 4 + 3];
      if (age < 0) {
        slot = i;
        break;
      }
      if (age > oldest) {
        oldest = age;
        slot = i;
      }
    }
    this.ripples.set([x / len, y / len, z / len, 0], slot * 4);
    this.rippleGain[slot] = Math.min(1, Math.max(0, gain));
    this.rippleCount++;
  }

  /** Number of ripples still travelling. */
  get activeRipples(): number {
    let n = 0;
    for (let i = 0; i < MAX_RIPPLES; i++) if (this.ripples[i * 4 + 3] >= 0) n++;
    return n;
  }

  /**
   * A hand or controller at `origin` pointing along `dir` (both world space; dir need not be
   * normalised), around a viewer at `centre`. `squeeze` 0..1 is how hard the trigger or grip is held.
   */
  setPointer(
    i: number,
    ox: number, oy: number, oz: number,
    dx: number, dy: number, dz: number,
    cx: number, cy: number, cz: number,
    squeeze = 0,
  ): void {
    if (i < 0 || i >= MAX_POINTERS) return;
    const dl = Math.hypot(dx, dy, dz);
    if (!(dl > 1e-6) || !Number.isFinite(dl + ox + oy + oz)) return this.clearPointer(i);
    // The point AIM_RANGE along the ray, seen from the viewer's centre.
    this.setAim(
      i,
      ox - cx + (dx / dl) * AIM_RANGE,
      oy - cy + (dy / dl) * AIM_RANGE,
      oz - cz + (dz / dl) * AIM_RANGE,
      squeeze,
    );
    if (this.target[i] === 0) return;
    this.origins.set([ox, oy, oz], i * 3);
    this.present[i] = 1;
  }

  /**
   * Aim pointer `i` along a direction from the viewer's centre, with no hand position behind it
   * (the mouse in the desktop preview).
   */
  setAim(i: number, x: number, y: number, z: number, squeeze = 0): void {
    if (i < 0 || i >= MAX_POINTERS) return;
    const len = Math.hypot(x, y, z);
    if (!(len > 1e-6) || !Number.isFinite(len)) return this.clearPointer(i);
    this.pointers[i * 4] = x / len;
    this.pointers[i * 4 + 1] = y / len;
    this.pointers[i * 4 + 2] = z / len;
    this.target[i] = POINT_REST + (1 - POINT_REST) * Math.min(1, Math.max(0, squeeze));
  }

  /** No hand there any more: its influence fades out where it last pointed. */
  clearPointer(i: number): void {
    if (i < 0 || i >= MAX_POINTERS) return;
    this.present[i] = 0;
    this.target[i] = 0;
  }

  /** Start a ripple where pointer `i` is aiming. Returns false if it isn't tracked. */
  rippleAtPointer(i: number, gain = 1): boolean {
    if (i < 0 || i >= MAX_POINTERS || !this.present[i]) return false;
    this.addRipple(this.pointers[i * 4], this.pointers[i * 4 + 1], this.pointers[i * 4 + 2], gain);
    return true;
  }

  /** Age the ripples and ease the pointers' strengths. */
  update(dt: number): void {
    if (!(dt > 0)) return;
    for (let i = 0; i < MAX_RIPPLES; i++) {
      const a = i * 4 + 3;
      if (this.ripples[a] < 0) continue;
      this.ripples[a] += dt;
      if (this.ripples[a] > RIPPLE_LIFE) this.ripples[a] = -1;
    }
    const k = 1 - Math.exp(-dt / POINTER_EASE);
    for (let i = 0; i < MAX_POINTERS; i++) {
      const w = i * 4 + 3;
      this.pointers[w] += (this.target[i] - this.pointers[w]) * k;
      if (this.pointers[w] < 1e-4) this.pointers[w] = 0;
    }
  }
}

/**
 * Where the beat ripples come from: a point that wanders slowly round the sky, so successive
 * beats send out trains of rings from (nearly) the same place, like drops in a pond.
 */
export function beatSource(time: number, out: Float32Array | number[]): void {
  const azimuth = time * 0.11;
  const elevation = 0.45 + 0.35 * Math.sin(time * 0.07); // 6°..46° above the horizon
  const c = Math.cos(elevation);
  out[0] = c * Math.cos(azimuth);
  out[1] = Math.sin(elevation);
  out[2] = c * Math.sin(azimuth);
}

/** GLSL shared by every layer that reacts to touch. Uniforms: uRipples, uRippleGain, uPointers. */
export const TOUCH_GLSL = /* glsl */ `
uniform vec4 uRipples[${MAX_RIPPLES}];   // xyz: origin direction, w: age (s), negative = unused
uniform float uRippleGain[${MAX_RIPPLES}];
uniform vec4 uPointers[${MAX_POINTERS}]; // xyz: aimed direction, w: strength 0..1

// Signed height (about -1..1) of the ripples passing through direction dir.
float rippleAt(vec3 dir) {
  float h = 0.0;
  for (int i = 0; i < ${MAX_RIPPLES}; i++) {
    float age = uRipples[i].w;
    float x = (acos(clamp(dot(dir, uRipples[i].xyz), -1.0, 1.0)) - age * ${RIPPLE_SPEED.toFixed(3)}) / ${RIPPLE_WIDTH.toFixed(3)};
    h += step(0.0, age) * uRippleGain[i] * exp(-age / ${RIPPLE_FADE.toFixed(3)}) * exp(-x * x) * cos(x * 2.6);
  }
  return h;
}

// 0..1: how directly a hand is pointing at direction dir (a soft spot about 20° across).
float pointerAt(vec3 dir) {
  float p = 0.0;
  for (int i = 0; i < ${MAX_POINTERS}; i++) {
    float c = dot(dir, uPointers[i].xyz);
    p += uPointers[i].w * smoothstep(0.94, 1.0, c) ;
  }
  return min(p, 1.0);
}
`;

/** The uniforms TOUCH_GLSL needs, bound live to a field. */
export function touchUniforms(touch: TouchField): Record<string, { value: Float32Array }> {
  return {
    uRipples: { value: touch.ripples },
    uRippleGain: { value: touch.rippleGain },
    uPointers: { value: touch.pointers },
  };
}
