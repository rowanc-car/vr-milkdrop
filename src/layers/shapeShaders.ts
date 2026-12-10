import { PICTURE_GLSL } from './domeMapping';

/**
 * Crystals: solid shapes that mirror the MilkDrop world around them, with a rim of the mood's
 * colour that flares on the beat. Solid (not additive) so they keep their form on bright presets.
 */
export const SHAPE_VERTEX_SHADER = /* glsl */ `
varying vec3 vWorldNormal;
varying vec3 vWorldPos;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorldPos = world.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal); // uniform scale only
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

export const SHAPE_FRAGMENT_SHADER = /* glsl */ `
uniform vec3 uColor;
uniform float uIntensity;
uniform float uPictureMix; // 0 = plain glow (no picture available), 1 = mirror
varying vec3 vWorldNormal;
varying vec3 vWorldPos;

${PICTURE_GLSL}

void main() {
  vec3 n = normalize(vWorldNormal);
  vec3 view = normalize(vWorldPos - cameraPosition);
  if (dot(n, view) > 0.0) n = -n; // double-sided
  float rim = pow(1.0 - abs(dot(n, view)), 2.0);
  vec3 mirror = pictureAt(reflect(view, n)) * 0.85;
  vec3 glow = uColor * (0.12 + rim) * uIntensity;
  gl_FragColor = vec4(mirror * uPictureMix + glow, 1.0);
}
`;
