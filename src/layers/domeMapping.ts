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

/**
 * Relief: each vertex of the sphere is pulled toward the viewer by the brightness of the image
 * there (read from DepthField's small, smoothed copy), so the picture becomes a landscape with
 * real stereo depth. uRelief = 0 gives the flat dome back.
 */
export const DOME_VERTEX_SHADER = /* glsl */ `
uniform sampler2D uDepth;
uniform float uNear;   // m: radius of the brightest parts
uniform float uFar;    // m: radius of the darkest parts
uniform float uRelief; // 0..1
varying vec2 vUv;
${IMAGE_COORDS_GLSL}
void main() {
  vUv = uv;
  float d = texture2D(uDepth, imageCoords(uv)).r;
  float radius = mix(uFar, mix(uFar, uNear, smoothstep(0.04, 0.85, d)), uRelief);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(normalize(position) * radius, 1.0);
}
`;

export const DOME_FRAGMENT_SHADER = /* glsl */ `
uniform sampler2D uPicture;
uniform sampler2D uDepth;
uniform float uBrightness;
uniform float uRelief;
uniform float uDepthTexel; // 1 / DepthField size
varying vec2 vUv;
${IMAGE_COORDS_GLSL}
void main() {
  vec2 st = imageCoords(vUv);
  // Butterchurn's output is already display-ready sRGB: pass it through, shaded only by the relief.
  vec3 color = texture2D(uPicture, st).rgb;

  // Light the landscape a little so its shape reads: peaks brighter, steep slopes darker.
  // (Steep slopes are also where the picture is stretched, so this hides the stretching.)
  float d = texture2D(uDepth, st).r;
  float e = uDepthTexel * 1.5;
  vec2 slope = vec2(
    texture2D(uDepth, st + vec2(e, 0.0)).r - texture2D(uDepth, st - vec2(e, 0.0)).r,
    texture2D(uDepth, st + vec2(0.0, e)).r - texture2D(uDepth, st - vec2(0.0, e)).r);
  float shade = (0.82 + 0.3 * smoothstep(0.04, 0.85, d)) * (1.0 - 0.4 * clamp(length(slope) * 4.0, 0.0, 1.0));

  gl_FragColor = vec4(color * mix(1.0, shade, uRelief) * uBrightness, 1.0);
}
`;
