import { HSV2RGB_GLSL } from './particleShaders';

/**
 * Each instance is one ribbon: a ring around the viewer whose shape is the audio waveform,
 * repeated and mirrored `sym` times so it blooms symmetrically all round (the kaleidoscope).
 * Ghost copies read older waveforms and sit further out and dimmer: MilkDrop's echo trails, in 3D.
 *
 * Comfort: the nearest ring is 4.5 m, displaced by at most 0.5 m; rings turn at ≤ 2.3°/s.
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

attribute vec4 ring;   // radius (m), tilt about X (rad), yaw about Y (rad), symmetry count
attribute float ghost; // 0 = live ribbon, 1.. = older copies
attribute float hue;
attribute float spin;  // rad/s, signed

varying float vSide;
varying vec3 vColor;

${HSV2RGB_GLSL}

void main() {
  float a = uv.x;                 // 0..1 around the ring
  float side = uv.y * 2.0 - 1.0;  // -1..1 across the ribbon
  vSide = side;

  float m = abs(fract(a * ring.w) * 2.0 - 1.0); // mirrored repeat: continuous everywhere
  float row = mod(uHead - ghost + uRows, uRows);
  float w = texture2D(uWave, vec2(m * 0.98 + 0.01, (row + 0.5) / uRows)).r - 0.502; // ≈ -0.5..0.5

  float th = a * 6.2831853 + uTime * spin;
  float r = ring.x * (1.0 + ghost * 0.07 + 0.03 * uPulse) + w; // waveform pushes ±0.5 m radially
  float lift = w * 1.2 * (0.5 + uBass);                        // and up/down
  float halfWidth = 0.05 * (1.0 + 2.0 * uBass) * (1.0 + ghost * 0.15);
  vec3 p = vec3(r * cos(th), lift + side * halfWidth, r * sin(th));

  float cx = cos(ring.y), sx = sin(ring.y);
  p = vec3(p.x, p.y * cx - p.z * sx, p.y * sx + p.z * cx);
  float cy = cos(ring.z), sy = sin(ring.z);
  p = vec3(p.x * cy + p.z * sy, p.y, -p.x * sy + p.z * cy);

  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);

  float fade = 1.0 - ghost / uGhosts;
  float brightness = (0.45 + 0.5 * uBass + 0.6 * uPulse) * fade * fade;
  vColor = hsv2rgb(vec3(fract(hue + a * 0.25 + ghost * 0.02 + uHueShift), 0.75, 1.0)) * brightness;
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
