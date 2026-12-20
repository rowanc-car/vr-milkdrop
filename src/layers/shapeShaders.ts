import { PICTURE_GLSL } from './domeMapping';
import { PALETTE_GLSL } from './particleShaders';
import { CRYSTAL_MAX_MORPH, SHARD_MAX_GROW, SHARD_MAX_SWELL } from './shapeSeeds';

const f = (x: number): string => x.toFixed(4); // a TS number as a GLSL float literal

/**
 * 3D simplex noise, after Ian McEwan / Ashima Arts and Stefan Gustavson's webgl-noise
 * (https://github.com/stegu/webgl-noise). Copyright (C) 2011 Ashima Arts, distributed under the
 * MIT License. The 2020 revision: continuous everywhere (so coincident vertices stay together),
 * output about -1..1, no textures or sine hashes (so it holds up at large inputs).
 */
const NOISE_GLSL = /* glsl */ `
vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 mod289(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 permute(vec4 x) { return mod289(((x * 34.0) + 10.0) * x); }
vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }

float snoise(vec3 v) {
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;
  i = mod289(i);
  vec4 p = permute(permute(permute(
      i.z + vec4(0.0, i1.z, i2.z, 1.0))
    + i.y + vec4(0.0, i1.y, i2.y, 1.0))
    + i.x + vec4(0.0, i1.x, i2.x, 1.0));
  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x;
  p1 *= norm.y;
  p2 *= norm.z;
  p3 *= norm.w;
  vec4 m = max(0.5 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  m = m * m;
  return 105.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}
`;

/**
 * Flat facet normal from screen-space derivatives of the world position, turned toward the viewer,
 * so the facets show (and shift as the surface morphs). `view` points from the eye to the surface.
 */
const FACET_GLSL = /* glsl */ `
vec3 facetNormal(vec3 worldPos, vec3 view) {
  vec3 n = normalize(cross(dFdx(worldPos), dFdy(worldPos)));
  return dot(n, view) > 0.0 ? -n : n;
}
`;

/**
 * Crystals: a sphere morphed along its normals by moving noise. The amount is a resting level
 * plus bass plus the beat, capped so the surface never passes CRYSTAL_MAX_MORPH × the base radius.
 * Each crystal's character comes from its uniforms (see CrystalStyle in shapeSeeds.ts).
 * The geometry is a unit icosphere: the original position is the normal, and the displacement is
 * a pure function of it, so vertices shared by neighbouring faces move together (no cracks).
 */
export const CRYSTAL_VERTEX_SHADER = /* glsl */ `
uniform float uTime;
uniform float uBass;
uniform float uPulse;
uniform vec4 uStyle; // noise frequency, drift speed, twist (rad per unit height), stretch along the axis
uniform vec3 uMix;   // weights of blobs, ridges, spikes (sum 1)
uniform vec3 uAmp;   // amplitude at rest, per unit bass, per unit beat
uniform float uSeed;
varying vec3 vWorldPos;
varying float vCrest; // 0..1: how far out the surface is pushed here (the tips glow)

${NOISE_GLSL}

void main() {
  vec3 n = normalize(position);
  // Twist the noise about the axis, more with height, swaying slowly: helical features.
  float tw = uStyle.z * (n.y + 0.3 * sin(uTime * 0.23 + uSeed));
  float c = cos(tw);
  float s = sin(tw);
  vec3 q = vec3(c * n.x - s * n.z, n.y * uStyle.w, s * n.x + c * n.z) * uStyle.x;
  float t = uTime * uStyle.y;
  // Two octaves drifting different ways, so the shapes evolve rather than slide.
  float base = 0.7 * snoise(q + vec3(0.0, t, uSeed))
             + 0.3 * snoise(q * 2.1 + vec3(-0.8 * t, uSeed + 3.0, 0.5 * t));
  float nz = clamp(base * 1.5, -1.0, 1.0);
  float blob = 0.35 + 0.65 * nz;       // -0.3..1: soft lobes
  float ridge = 1.0 - abs(nz);
  ridge = ridge * ridge * ridge;       // 0..1: sharp creases
  float spike = max(nz, 0.0);
  spike = spike * spike * spike;       // 0..1: isolated points
  float shape = dot(uMix, vec3(blob, ridge, spike)); // -0.3..1

  float amp = clamp(uAmp.x + uAmp.y * uBass + uAmp.z * uPulse, 0.0, ${f(CRYSTAL_MAX_MORPH - 1)});
  float r = 1.0 + amp * shape;         // 0.88..${f(CRYSTAL_MAX_MORPH)}
  vCrest = max(shape, 0.0) * amp / ${f(CRYSTAL_MAX_MORPH - 1)};

  vec4 world = modelMatrix * vec4(n * r, 1.0);
  vWorldPos = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

/**
 * Glass: a Fresnel mix of the mirrored world and the world seen through the crystal, the latter
 * looked up once per colour channel with slightly different indices (rainbow fringes), plus a rim
 * of the mood's colour that flares on the beat. Without a picture it is the coloured glow alone.
 * Output is clamped to 1. Four picture lookups per fragment; crystals cover little of the screen.
 */
export const CRYSTAL_FRAGMENT_SHADER = /* glsl */ `
uniform vec3 uColor;
uniform float uIntensity; // 0.6..1.8
uniform float uPictureMix; // 0 = plain glow (no picture available), 1 = glass
varying vec3 vWorldPos;
varying float vCrest;

${PICTURE_GLSL}
${FACET_GLSL}

// Through a glass ball: bend in at this facet, cross, bend out at the far side, whose normal is
// this one mirrored across the path (as in a sphere, so there is no total internal reflection).
vec3 throughGlass(vec3 view, vec3 n, float eta) {
  vec3 d = refract(view, n, eta);
  vec3 nOut = n - 2.0 * dot(n, d) * d;
  vec3 e = refract(d, -nOut, 1.0 / eta);
  return dot(e, e) > 0.5 ? e : d;
}

void main() {
  vec3 view = normalize(vWorldPos - cameraPosition);
  vec3 n = facetNormal(vWorldPos, view);
  float edge = 1.0 - clamp(-dot(view, n), 0.0, 1.0);
  float rim = edge * edge;
  vec3 glow = uColor * (0.08 + 0.9 * rim + 0.7 * vCrest) * uIntensity;
  vec3 col = glow;
  if (uPictureMix > 0.0) {
    float fresnel = 0.1 + 0.9 * rim * edge;
    vec3 mirror = pictureAt(reflect(view, n));
    vec3 through = vec3(
      pictureAt(throughGlass(view, n, 0.65)).r,
      pictureAt(throughGlass(view, n, 0.665)).g,
      pictureAt(throughGlass(view, n, 0.68)).b);
    vec3 tint = mix(vec3(1.0), uColor, 0.35) * 1.1;
    vec3 glass = mix(through * tint, mirror, fresnel);
    col = mix(glow, glass + 0.6 * glow, uPictureMix);
  }
  gl_FragColor = vec4(min(col, vec3(1.0)), 1.0);
}
`;

/**
 * Shards: one instanced mesh. All motion is here; JS only sets uniforms. The centre's path must
 * match shardCentre() in shapeSeeds.ts (the tests check its comfort bounds there): a circle about
 * the belt's centre, bobbing along the belt's normal, tilted, turned, raised, then swelled about
 * the viewer by at most SHARD_MAX_SWELL (1.06×) on the beat (purely outward: no sideways motion).
 */
export const SHARD_VERTEX_SHADER = /* glsl */ `
uniform float uTime;
uniform float uPulse;      // 0..1, beat envelope
uniform float uSwell;      // 0..1, beat envelope with a softened attack
uniform float uOrbitPhase; // integrated orbit rate, |rate| <= 1 per second
uniform float uHueShift;

attribute vec4 aOrbit; // circle radius, start angle, rate per unit phase, offset off the plane
attribute vec4 aPlane; // belt tilt, belt yaw, belt height above eye level, belt index
attribute vec4 aSpin;  // tumble axis (unit), tumble rate
attribute vec4 aShape; // half-extents x, y, z, hue
attribute vec3 aBob;   // phase, amplitude, rate

varying vec3 vWorldPos;
varying vec3 vColor;

${PALETTE_GLSL}

vec3 rotateAbout(vec3 v, vec3 k, float a) {
  float c = cos(a);
  return v * c + cross(k, v) * sin(a) + k * dot(k, v) * (1.0 - c);
}

void main() {
  float ang = aOrbit.y + uOrbitPhase * aOrbit.z;
  float bob = aBob.y * sin(uTime * aBob.z + aBob.x);
  vec3 l = vec3(aOrbit.x * cos(ang), aOrbit.w + bob, aOrbit.x * sin(ang));
  float ct = cos(aPlane.x);
  float st = sin(aPlane.x);
  float ty = l.y * ct - l.z * st;
  float tz = l.y * st + l.z * ct;
  float cy = cos(aPlane.y);
  float sy = sin(aPlane.y);
  float k = 1.0 + ${f(SHARD_MAX_SWELL - 1)} * clamp(uSwell, 0.0, 1.0) * (0.75 + 0.25 * sin(ang * 2.0 - uTime * 3.0));
  vec3 centre = vec3(l.x * cy + tz * sy, ty + aPlane.z, -l.x * sy + tz * cy) * k;

  // The shard: a stretched bipyramid tumbling on its own axis, a little bigger on the beat.
  vec3 v = position * aShape.xyz * (1.0 + ${f(SHARD_MAX_GROW - 1)} * clamp(uPulse, 0.0, 1.0));
  v = rotateAbout(v, aSpin.xyz, aSpin.w * uTime + aBob.x);

  vec4 world = modelMatrix * vec4(centre + v, 1.0);
  vWorldPos = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
  vColor = paletteColor(aShape.w + uHueShift);
}
`;

/** Mirror facets (no refraction) with the bright parts of the picture glinting, plus a palette rim. */
export const SHARD_FRAGMENT_SHADER = /* glsl */ `
uniform float uIntensity;  // 0.5..1.9, flares on the beat
uniform float uPictureMix; // 0 = plain glow (no picture available), 1 = mirror
varying vec3 vWorldPos;
varying vec3 vColor;

${PICTURE_GLSL}
${FACET_GLSL}

void main() {
  vec3 view = normalize(vWorldPos - cameraPosition);
  vec3 n = facetNormal(vWorldPos, view);
  float edge = 1.0 - clamp(-dot(view, n), 0.0, 1.0);
  // A floor of palette light, so facets mirroring a dark sky still read against the picture.
  vec3 glow = vColor * (0.3 + 0.7 * edge * edge) * uIntensity;
  vec3 col = glow;
  if (uPictureMix > 0.0) {
    vec3 mirror = pictureAt(reflect(view, n));
    col = mix(glow, mirror * (0.6 + 0.6 * mirror) + 0.8 * glow, uPictureMix);
  }
  gl_FragColor = vec4(min(col, vec3(1.0)), 1.0);
}
`;
