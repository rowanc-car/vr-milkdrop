import { PALETTE_GLSL } from './particleShaders';

/**
 * Each instance is one ribbon: a ring around the viewer whose shape is the audio waveform,
 * repeated and mirrored `sym` times so it blooms symmetrically all round (the kaleidoscope).
 * Ghost copies read older waveforms and sit further out and dimmer: MilkDrop's echo trails, in 3D.
 *
 * The preset mood sets the colours, which way the trails drift (in or out), how long they last,
 * the spin, the wobble, and whether the waveform reads as in/out or up/down.
 *
 * Comfort: the nearest ring is 5 m; inward trails reach 3.9 m at most and the waveform displaces
 * by at most 0.5 m; rings turn at ≤ 2.3°/s (|d(uSpinPhase)/dt| ≤ 1).
 */
export const RIBBON_VERTEX_SHADER = /* glsl */ `
uniform sampler2D uWave;   // rows of past waveforms, newest at row uHead
uniform float uHead;
uniform float uRows;
uniform float uGhosts;
uniform float uTime;
uniform float uBass;
uniform float uPulse;
uniform float uHueShift;
uniform float uSpinPhase; // integrated spin, in units of each ring's base rate
uniform float uFlow;      // -1..1
uniform float uTrail;     // 0..1
uniform float uWobble;    // 0..1
uniform float uRadial;    // 0..1

attribute vec4 ring;   // radius (m), tilt about X (rad), yaw about Y (rad), symmetry count
attribute float ghost; // 0 = live ribbon, 1.. = older copies
attribute float hue;   // offset into the palette
attribute float spin;  // rad/s, signed
attribute float height; // m above eye level

varying float vSide;
varying vec3 vColor;

${PALETTE_GLSL}

void main() {
  float a = uv.x;                 // 0..1 around the ring
  float side = uv.y * 2.0 - 1.0;  // -1..1 across the ribbon
  vSide = side;

  float m = abs(fract(a * ring.w) * 2.0 - 1.0); // mirrored repeat: continuous everywhere
  float row = mod(uHead - ghost + uRows, uRows);
  float w = texture2D(uWave, vec2(m * 0.98 + 0.01, (row + 0.5) / uRows)).r - 0.502; // ≈ -0.5..0.5

  float th = a * 6.2831853 + uSpinPhase * spin;
  // Trails sit further out when the preset flows outward, closer in when it flows inward.
  float spread = ghost * (0.025 + 0.055 * uFlow); // -0.03..0.08 per ghost
  float r = ring.x * (1.0 + spread + 0.03 * uPulse) + w * mix(0.3, 1.0, uRadial); // ≤ ±0.5 m
  float lift = w * 1.2 * (0.5 + uBass) * mix(1.0, 0.35, uRadial)
    + uWobble * 0.3 * sin(a * 31.4159 + uTime * 1.5 + ring.z);
  float halfWidth = 0.03 * (1.0 + 1.5 * uBass) * (1.0 + ghost * 0.15);
  vec3 p = vec3(r * cos(th), lift + side * halfWidth, r * sin(th));

  float cx = cos(ring.y), sx = sin(ring.y);
  p = vec3(p.x, p.y * cx - p.z * sx, p.y * sx + p.z * cx);
  float cy = cos(ring.z), sy = sin(ring.z);
  p = vec3(p.x * cy + p.z * sy, p.y + height, -p.x * sy + p.z * cy);

  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);

  float fade = 1.0 - ghost / uGhosts;
  // Short-trail presets (low decay) drop the ghosts quickly; long-trail presets keep them.
  float brightness = (0.3 + 0.35 * uBass + 0.5 * uPulse) * pow(fade, mix(5.0, 1.2, uTrail));
  vColor = paletteColor(hue + a * 0.5 + ghost * 0.03 + uHueShift) * brightness;
}
`;

export const RIBBON_FRAGMENT_SHADER = /* glsl */ `
varying float vSide;
varying vec3 vColor;
void main() {
  // Soft edges across the ribbon. AdditiveBlending adds vColor * alpha.
  gl_FragColor = vec4(vColor, 1.0 - vSide * vSide);
}
`;
