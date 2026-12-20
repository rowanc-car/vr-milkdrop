/**
 * How the square MilkDrop image is laid over the sphere around the viewer, and how it becomes relief.
 *
 * The image is repeated `tiles` times around the horizon and `tiles / 2` times from floor to
 * zenith, each copy the mirror of its neighbours (a kaleidoscope), so there are no seams and each
 * copy is square at the horizon. More tiles = a sharper picture: 6 gives ~17 pixels per degree
 * from a 1024 px image, close to what the headset can show.
 *
 * The GLSL and TS versions of the mirror formula must stay identical.
 */
import { TOUCH_GLSL } from '../interaction/TouchField';

export function mirrorTile(t: number, tiles: number): number {
  const x = (t * tiles) / 2;
  return Math.abs((x - Math.floor(x)) * 2 - 1);
}

/**
 * Top-to-bottom version. The tile count may be fractional (a 16:9 video needs 3.56 of them), so
 * the pattern is anchored at the horizon (v = 0.5), which always shows the middle row of the image.
 * Identical to mirrorTile when there are 3 tiles.
 */
export function mirrorRow(v: number, tiles: number): number {
  const x = ((v - 0.5) * tiles) / 2 + 0.75;
  return Math.abs((x - Math.floor(x)) * 2 - 1);
}

/** GLSL: sphere uv → image coordinates (v flipped: the texture is uploaded with flipY = false). */
export const IMAGE_COORDS_GLSL = /* glsl */ `
uniform vec2 uTiles; // copies around (even), copies top to bottom (may be fractional)
vec2 imageCoords(vec2 uv) {
  vec2 t = vec2(uv.x * uTiles.x * 0.5, (uv.y - 0.5) * uTiles.y * 0.5 + 0.75);
  vec2 m = abs(fract(t) * 2.0 - 1.0);
  return vec2(m.x, 1.0 - m.y);
}
`;

/**
 * GLSL for the other layers: the picture's colour in a given direction from the viewer, so
 * particles and crystals can show the same imagery as the landscape behind them.
 * Matches three's SphereGeometry uv layout (the dome mesh is not rotated).
 */
export const PICTURE_GLSL = /* glsl */ `
uniform sampler2D uPicture;
${IMAGE_COORDS_GLSL}
vec3 pictureAt(vec3 dir) {
  float u = fract(atan(dir.z, -dir.x) / 6.2831853);
  float v = 1.0 - acos(clamp(dir.y, -1.0, 1.0)) / 3.14159265;
  return texture2D(uPicture, imageCoords(vec2(u, v))).rgb;
}
`;

/** Nothing on the landscape comes closer than this (m), whatever is pushing it. */
export const DOME_MIN_RADIUS = 3.4;
const RIPPLE_METRES = 0.7; // how far a ripple's crest rises toward the viewer
const POINT_METRES = 2.6; // how far the landscape swells where a hand points and squeezes

/**
 * Relief: each vertex of the sphere is pulled toward the viewer by the brightness of the image
 * there (read from DepthField's small, smoothed copy), so the picture becomes a landscape with
 * real stereo depth. On top of that the whole surface heaves slowly in broad lobes (uSwell), beat
 * and touch ripples run across it, and it swells toward a pointing hand (see TouchField).
 * uRelief = 0 gives the flat dome back.
 *
 * The lighting is worked out here too, per vertex, from the shape actually drawn: slopes facing
 * away darken and a soft light from above picks out one side of each hill. Shading is what makes
 * the far parts read as solid, where the two eyes see almost the same thing.
 */
export const DOME_VERTEX_SHADER = /* glsl */ `
uniform sampler2D uDepth;
uniform float uNear;       // m: radius of the brightest parts
uniform float uFar;        // m: radius of the darkest parts
uniform float uRelief;     // 0..1
uniform float uReliefGain; // about 0.8..1.1: the relief breathes with the bass
uniform float uSwell;      // m: amplitude of the slow lobes
uniform float uTime;
varying vec2 vUv;
varying float vShade;
varying float vGlow;
${IMAGE_COORDS_GLSL}
${TOUCH_GLSL}

// Same layout as three's SphereGeometry (and pictureAt).
vec3 dirAt(vec2 uv) {
  float phi = uv.x * 6.2831853;
  float th = (1.0 - uv.y) * 3.14159265;
  return vec3(-cos(phi) * sin(th), cos(th), sin(phi) * sin(th));
}

float radiusAt(vec2 uv, vec3 dir, out float height) {
  // Curved so that mid-bright areas stay back and only the brightest peaks come close.
  height = pow(smoothstep(0.04, 0.85, texture2D(uDepth, imageCoords(uv)).r), 1.3);
  float lobes = sin(dir.x * 2.1 + uTime * 0.21) * sin(dir.y * 2.6 - uTime * 0.17) * sin(dir.z * 2.3 + uTime * 0.13);
  float r = uFar - (uFar - uNear) * min(height * uReliefGain, 1.1)
    - uSwell * lobes
    - ${RIPPLE_METRES.toFixed(2)} * rippleAt(dir)
    - ${POINT_METRES.toFixed(2)} * pointerAt(dir);
  return mix(uFar, max(r, ${DOME_MIN_RADIUS.toFixed(2)}), uRelief);
}

void main() {
  vUv = uv;
  vec3 dir = dirAt(uv);
  float h, unused;
  vec3 p = dir * radiusAt(uv, dir, h);

  // Two neighbours about 1.4° away give the slope of the surface as drawn.
  vec2 uvA = uv + vec2(0.004, 0.0);
  vec2 uvB = uv + vec2(0.0, 0.008);
  vec3 dirA = dirAt(uvA);
  vec3 dirB = dirAt(uvB);
  vec3 n = cross(dirA * radiusAt(uvA, dirA, unused) - p, dirB * radiusAt(uvB, dirB, unused) - p);
  float len = length(n);
  n = len > 1e-7 ? n / len : -dir; // the poles
  if (dot(n, dir) > 0.0) n = -n;   // face inward
  float facing = dot(n, -dir);     // 1 where the surface squarely faces the viewer
  // n + dir is zero on the flat sphere, so the light only shows where there is shape.
  float lit = dot(n + dir, vec3(0.37, 0.86, 0.34));
  // Capped a little above 1: bright presets must not burn out.
  vShade = min((0.8 + 0.35 * h) * mix(0.5, 1.0, smoothstep(0.3, 0.97, facing)) * (1.0 + 0.4 * lit), 1.15);
  vGlow = 0.4 * pointerAt(dir) + 0.3 * max(rippleAt(dir), 0.0);

  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}
`;

export const DOME_FRAGMENT_SHADER = /* glsl */ `
uniform sampler2D uPicture;
uniform float uBrightness;
uniform float uRelief;
varying vec2 vUv;
varying float vShade;
varying float vGlow;
${IMAGE_COORDS_GLSL}
void main() {
  // Butterchurn's output is already display-ready sRGB: pass it through, shaded only by the relief.
  vec3 color = texture2D(uPicture, imageCoords(vUv)).rgb;
  color *= mix(1.0, vShade, uRelief);
  // Where a hand points, and on a ripple's crest, the picture lights up a little.
  color += (color * 0.6 + 0.05) * vGlow * uRelief;
  gl_FragColor = vec4(color * uBrightness, 1.0);
}
`;
