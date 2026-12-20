/** HSV (all 0..1) → RGB. Shared by the particle and shape shaders. */
export const HSV2RGB_GLSL = /* glsl */ `
vec3 hsv2rgb(vec3 c) {
  vec4 K = vec4(1.0, 2.0 / 3.0, 1.0 / 3.0, 3.0);
  vec3 p = abs(fract(c.xxx + K.xyz) * 6.0 - K.www);
  return c.z * mix(K.xxx, clamp(p - K.xxx, 0.0, 1.0), c.y);
}
`;

import { PICTURE_GLSL } from './domeMapping';
import { TOUCH_GLSL } from '../interaction/TouchField';
import { PARTICLE_MAX_RADIUS, PARTICLE_MIN_RADIUS } from './particleSeeds';

const R_MIN = PARTICLE_MIN_RADIUS.toFixed(1);
const R_MAX = PARTICLE_MAX_RADIUS.toFixed(1);
const R_SPAN = (PARTICLE_MAX_RADIUS - PARTICLE_MIN_RADIUS).toFixed(1);

/** The preset mood's three colours, cycled smoothly by a float. Shared by every 3D layer's shader. */
export const PALETTE_GLSL = /* glsl */ `
uniform vec3 uPalette[3];
vec3 paletteColor(float t) {
  float x = fract(t) * 3.0;
  vec3 a = x < 1.0 ? uPalette[0] : x < 2.0 ? uPalette[1] : uPalette[2];
  vec3 b = x < 1.0 ? uPalette[1] : x < 2.0 ? uPalette[2] : uPalette[0];
  return mix(a, b, smoothstep(0.0, 1.0, fract(x)));
}
`;

/**
 * All per-particle motion lives here; JS only updates uniforms.
 * Comfort: swirl ≤ 8°/s (speed ≤ 1, |d(uSwirlPhase)/dt| ≤ 1), radius ≥ 3 m with its factor clamped
 * to 0.94..1.06, and the in/out drift (uFlowPhase) is limited to 0.6 m/s by the layer. A pointing
 * hand draws the dust in its beam toward the viewer, but never closer than 2.8 m.
 */
export const PARTICLE_VERTEX_SHADER = /* glsl */ `
uniform float uTime;
uniform float uBass;
uniform float uMid;
uniform float uTreble;
uniform float uPulse;
uniform float uPixelScale;
uniform float uHueShift;
uniform float uSwirlPhase; // integrated swirl, in units of the base rate
uniform float uFlowPhase;  // metres drifted outward (wraps over the shell)
uniform float uWobble;
uniform float uPictureMix; // 0 = palette colours only, 1 = the picture's colour behind the particle

attribute float radius;
attribute float theta;
attribute float phi;
attribute float speed;
attribute float phase;
attribute float hue;

varying vec3 vColor;

${PALETTE_GLSL}
${PICTURE_GLSL}
${TOUCH_GLSL}

void main() {
  float th = theta + uSwirlPhase * speed * radians(8.0);
  // Drift in or out with the preset's zoom, wrapping within the 3..30 m shell.
  float r0 = ${R_MIN} + mod(radius - ${R_MIN} + uFlowPhase, ${R_SPAN});
  float edgeFade = smoothstep(${R_MIN}, ${R_MIN} + 1.5, r0) * (1.0 - smoothstep(${R_MAX} - 2.0, ${R_MAX}, r0)); // hide the wrap
  float k = clamp(1.0 + 0.04 * uBass * sin(phase + uTime) + 0.06 * uPulse, 0.94, 1.06);
  float r = r0 * k;
  float ph = phi + (0.05 + 0.1 * uWobble) * sin(uTime * 0.3 + phase);

  vec3 dir = vec3(sin(ph) * cos(th), cos(ph), sin(ph) * sin(th));
  // Touch: dust in a pointing hand's beam gathers toward the viewer and glows; ripples lift it.
  float beam = pointerAt(dir);
  float wave = rippleAt(dir);
  r = max(2.8, r * (1.0 - 0.3 * beam) - 0.4 * wave);
  vec3 p = dir * r;
  vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mvPosition;

  float twinkle = 0.5 + 0.5 * sin(uTime * 9.0 + phase * 7.0);
  float size = 0.08 * (1.0 + 1.5 * uTreble * twinkle) * (1.0 + beam + 0.6 * max(wave, 0.0));
  gl_PointSize = clamp(size * uPixelScale / max(-mvPosition.z, 0.001), 1.0, 48.0);

  float value = 0.35 + 0.65 * (0.4 * uMid + 0.6 * uPulse);
  // Dust lifted off the picture: mostly the colour of the image in this direction, lifted so dark
  // areas still sparkle, tinted by the palette.
  vec3 pic = pictureAt(dir);
  vec3 dust = pic * 1.4 + 0.25 * paletteColor(hue + uHueShift);
  vColor = mix(paletteColor(hue + uHueShift), dust, uPictureMix) * value * edgeFade * (1.0 + 1.5 * beam + max(wave, 0.0));
}
`;

export const PARTICLE_FRAGMENT_SHADER = /* glsl */ `
varying vec3 vColor;
void main() {
  // == smoothstep(0.5, 0.0, d), written with edge0 < edge1 (reversed edges are undefined in GLSL).
  float alpha = 1.0 - smoothstep(0.0, 0.5, length(gl_PointCoord - 0.5));
  // AdditiveBlending is SRC_ALPHA, ONE: this adds exactly vColor * alpha.
  gl_FragColor = vec4(vColor, alpha);
}
`;
