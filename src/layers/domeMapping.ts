/**
 * Four-quadrant mirrored horizontal mapping for the dome sphere.
 * x = abs(fract(u * 2) * 2 - 1), y = v. Continuous everywhere, including the u=0/1 seam.
 * The GLSL and TS versions must stay identical.
 */
export function mirrorU(u: number): number {
  const f = u * 2 - Math.floor(u * 2);
  return Math.abs(f * 2 - 1);
}

export const DOME_VERTEX_SHADER = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const DOME_FRAGMENT_SHADER = /* glsl */ `
uniform sampler2D map;
varying vec2 vUv;
void main() {
  vec2 st = vec2(abs(fract(vUv.x * 2.0) * 2.0 - 1.0), vUv.y);
  gl_FragColor = texture2D(map, st);
  #include <colorspace_fragment>
}
`;
