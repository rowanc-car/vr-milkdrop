import { HSV2RGB_GLSL } from './particleShaders';

/** Fresnel rim glow: bright at silhouettes, faint face-on. */
export const SHAPE_VERTEX_SHADER = /* glsl */ `
varying vec3 vNormal;
varying vec3 vViewDir;
void main() {
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  vNormal = normalize(normalMatrix * normal);
  vViewDir = normalize(-mvPosition.xyz);
  gl_Position = projectionMatrix * mvPosition;
}
`;

export const SHAPE_FRAGMENT_SHADER = /* glsl */ `
uniform float uHue;
uniform float uIntensity;
varying vec3 vNormal;
varying vec3 vViewDir;

${HSV2RGB_GLSL}

void main() {
  float rim = pow(1.0 - abs(dot(normalize(vNormal), normalize(vViewDir))), 2.0);
  vec3 color = hsv2rgb(vec3(fract(uHue), 0.7, 1.0)) * (0.15 + rim) * uIntensity;
  gl_FragColor = vec4(color, 1.0);
}
`;
