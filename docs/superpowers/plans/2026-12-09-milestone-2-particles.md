# Milestone 2 — 3D particles and glowing shapes: Implementation Plan

Spec: `docs/superpowers/specs/2026-12-09-vr-milkdrop-visualizer-design.md`
Builds on milestone 1 (commit `b340f43`). Read `src/main.ts`, `src/layers/Layer.ts`,
`src/layers/DomeLayer.ts` and `src/config/quality.ts` first, and follow their patterns.

**Outcome:** between the viewer and the dome, a cloud of soft glowing particles and a handful
of glowing 3D shapes react to the music. Bass makes them breathe and swell, treble makes
the particles sparkle, and each beat gives a quick outward pulse and flash. It must stay
comfortable in VR and be cheap enough for the Quest 3.

## Comfort and performance rules (hard requirements)

- Nothing closer than **2 m** to the viewer's head at any point, including at the peak of the beat pulse.
- No fast whole-scene motion, which causes VR sickness. The particle field swirls at **≤ 8°/s** around the vertical axis.
  The beat pulse moves things radially by **≤ 6%** of their radius.
- Both layers use **additive blending**, `transparent: true`, `depthWrite: false`, and draw after the dome (`renderOrder` 0 and 1).
- All per-particle motion runs in the vertex shader. JavaScript updates only uniforms each frame; no per-frame buffer uploads.
- Particle count comes from `Quality` (see below).

## Shared change: viewer centre

The VR reference space is `local-floor`, so the head is about 1.6 m above the origin. In desktop preview the camera sits at the origin.
- Add `export const VIEWER_CENTER = new Vector3(0, 1.6, 0)` in `src/layers/Layer.ts`.
  In `main.ts`, set the desktop camera position to it. DomeLayer and the new layers centre their objects on it.
- `DesktopLook` must keep working: it only rotates the camera, so check it doesn't reset position.

## New / changed files

```
src/audio/BeatEnvelope.ts        PURE: beat → 1, exponential decay (tested)
src/layers/particleSeeds.ts      PURE: deterministic per-particle attributes (tested)
src/layers/ParticleLayer.ts      THREE.Points + ShaderMaterial
src/layers/particleShaders.ts    GLSL strings for the particles
src/layers/ShapesLayer.ts        6 glowing shapes
src/layers/shapeShaders.ts       GLSL fresnel-rim glow
src/config/quality.ts            + particles field
src/main.ts                      create and register the two new layers after the dome
tests/BeatEnvelope.test.ts, tests/particleSeeds.test.ts, tests/quality.test.ts (extend)
```

## Unit details

### `BeatEnvelope` (pure)
- `constructor(decayRate = 8)` (per second). `update(dt, beat: boolean): number`: on a beat, value = 1.
  Otherwise value *= `exp(-decayRate*dt)`. Returns a value in 0..1.
- Tests: starts at 0. A beat gives 1. It decays to under 0.1 within 0.3 s at the default rate, and
  the decay is frame-rate independent (72 vs 30 fps give the same value at the same elapsed time).

### `particleSeeds` (pure)
- `makeParticleSeeds(count, rng = Math.random)` returns `{ radius: Float32Array, theta, phi, speed, phase, hue }` (each `Float32Array(count)`).
  - `radius` from 3 to 30 m, distributed so density per volume is roughly even (`r = cbrt(lerp(3³, 30³, u))`).
  - `theta` 0..2π, `phi` = acos(1 − 2u) (uniform on the sphere), `speed` 0.5..1.0 (a multiplier on the swirl rate),
    `phase` 0..2π, `hue` 0..1.
- Tests (fixed rng): the right lengths, every value in range, every radius ≥ 3 (so radius × 0.94 at
  the lowest breathing point and × 1.06 at the pulse peak never brings a particle within 2 m), and determinism for the same rng.

### `quality.ts`
- Add `particles: number`, default **20000**, URL param `particles` (an integer clamped to 0–100000, invalid values give the default).
  0 disables the particle layer. Extend the tests.

### `ParticleLayer`
- `BufferGeometry` with a `position` attribute (zeros, needed by three; set a large `boundingSphere` or `frustumCulled = false`)
  plus the seed attributes. `Points` centred on `VIEWER_CENTER`.
- Uniforms: `uTime`, `uBass`, `uMid`, `uTreble`, `uPulse` (BeatEnvelope), `uPixelScale`
  (`renderer.getDrawingBufferSize().y / 2 / tan(fov/2)`; recompute it on resize. A sensible constant such as 700 is fine in XR), `uHueShift`.
- The vertex shader for each particle:
  - Swirl: `theta' = theta + uTime * speed * radians(8.0)`.
  - Radius: `r' = radius * (1.0 + 0.04 * uBass * sin(phase + uTime) + 0.06 * uPulse)`, clamped to at most 1.06× and at least 0.94×.
  - Gentle bob: `phi' = phi + 0.05 * sin(uTime * 0.3 + phase)`.
  - Size: `base 0.08 m * (1 + 1.5 * uTreble * twinkle)`, where `twinkle = 0.5 + 0.5 * sin(uTime * 9.0 + phase * 7.0)`.
    `gl_PointSize = size * uPixelScale / -mvPosition.z`, clamped to [1, 48].
  - Colour: an HSV → RGB of `fract(hue + uHueShift)`, saturation 0.7, value `0.35 + 0.65 * (0.4 * uMid + 0.6 * uPulse)`.
- Fragment shader: a soft round sprite, `alpha = smoothstep(0.5, 0.0, length(gl_PointCoord - 0.5))`. Output `color * alpha` (additive).
- `update`: advance the uniforms. `uHueShift += dt * 0.02` (a slow colour drift).

### `ShapesLayer`
- 6 meshes: 2 × `IcosahedronGeometry(1, 1)`, 2 × `OctahedronGeometry(1, 0)`, and 2 × `TorusKnotGeometry(0.6, 0.18, 96, 12)`.
  Each one orbits `VIEWER_CENTER` on its own tilted circle, radius 6–12 m (fixed per shape), at 3–6°/s, and its height stays above the floor (y ≥ 0.5).
- Material: one `ShaderMaterial` per shape with fresnel rim glow, `rim = pow(1 - abs(dot(normal, viewDir)), 2.0)`.
  Colour = the shape's hue × (`0.15 + rim`) × `uIntensity`.
  `uIntensity = 0.6 + 0.8 * uPulse + 0.4 * uBass`. Additive, `side: DoubleSide`.
- Scale: `baseScale (0.8–1.4) * (1 + 0.25 * uBass + 0.15 * uPulse)`. Self-rotation speed: `0.2 + 0.8 * mid` rad/s.
- Hues: spread evenly and drifting slowly, like the particles.

### `main.ts`
- After the dome: if `quality.particles > 0`, init a ParticleLayer and push it; then init a ShapesLayer and push it.
  The existing render loop already calls `update` on every layer.
- Both layers own their own `BeatEnvelope` (they're cheap, and this avoids coupling).

## Done when

1. `npm test` passes, including the new tests. `npm run build` passes with 0 TypeScript errors.
2. No per-frame allocations in either layer's `update` (no `new` in the hot path).
3. Comfort rules hold by construction (radius minimum 3 m, pulse ≤ 6%, swirl ≤ 8°/s, shapes ≥ 6 m).
4. The lead's visual check in headless Chromium (desktop preview with `?audio=/dev/test-track.wav`) shows particles and shapes in front of the dome, and they visibly respond to the kick.
