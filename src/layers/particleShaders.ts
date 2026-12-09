/** HSV (all 0..1) → RGB. Shared by the particle and shape shaders. */
export const HSV2RGB_GLSL = /* glsl */ `
vec3 hsv2rgb(vec3 c) {
  vec4 K = vec4(1.0, 2.0 / 3.0, 1.0 / 3.0, 3.0);
  vec3 p = abs(fract(c.xxx + K.xyz) * 6.0 - K.www);
  return c.z * mix(K.xxx, clamp(p - K.xxx, 0.0, 1.0), c.y);
}
`;

/**
 * All per-particle motion lives here; JS only updates uniforms.
 * Comfort: swirl ≤ 8°/s (speed ≤ 1), radius factor clamped to 0.94..1.06.
 */
export const PARTICLE_VERTEX_SHADER = /* glsl */ `
uniform float uTime;
uniform float uBass;
uniform float uMid;
uniform float uTreble;
uniform float uPulse;
uniform float uPixelScale;
uniform float uHueShift;

attribute float radius;
attribute float theta;
attribute float phi;
attribute float speed;
attribute float phase;
attribute float hue;

varying vec3 vColor;

${HSV2RGB_GLSL}

void main() {
  float th = theta + uTime * speed * radians(8.0);
  float k = clamp(1.0 + 0.04 * uBass * sin(phase + uTime) + 0.06 * uPulse, 0.94, 1.06);
  float r = radius * k;
  float ph = phi + 0.05 * sin(uTime * 0.3 + phase);

  vec3 p = vec3(r * sin(ph) * cos(th), r * cos(ph), r * sin(ph) * sin(th));
  vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mvPosition;

  float twinkle = 0.5 + 0.5 * sin(uTime * 9.0 + phase * 7.0);
  float size = 0.08 * (1.0 + 1.5 * uTreble * twinkle);
  gl_PointSize = clamp(size * uPixelScale / max(-mvPosition.z, 0.001), 1.0, 48.0);

  float value = 0.35 + 0.65 * (0.4 * uMid + 0.6 * uPulse);
  vColor = hsv2rgb(vec3(fract(hue + uHueShift), 0.7, value));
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
