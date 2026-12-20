import { TOUCH_GLSL } from '../interaction/TouchField';
import { PICTURE_GLSL } from './domeMapping';
import { PALETTE_GLSL } from './particleShaders';

/** Metres per fractal unit in the sponge: its tunnels are 2/3 of a unit (6 m) wide. */
export const SPONGE_UNIT = 9;
/** The Mandelbulb: metres per fractal unit, and where its centre is relative to the viewer. */
export const BULB_UNIT = 4;
export const BULB_OFFSET = [0, 0.3, -9.5] as const;
/** The bulb fits inside this many fractal units of its centre. */
export const BULB_BOUND = 1.25;

const f = (x: number): string => x.toFixed(3);

/** A full-screen pass: the vertex shader only hands on the pixel's place on the screen. */
export const WORLD_MARCH_VERTEX = /* glsl */ `
varying vec2 vNdc;
void main() {
  vNdc = position.xy;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

/**
 * The fractal worlds, drawn by sphere tracing: for every pixel a ray leaves the eye and steps
 * forward by the distance to the nearest surface until it lands. Because the rays start at the
 * viewer's real eye positions, the result is true geometry: it has stereo depth and holds still
 * as the head moves.
 *
 * Output: rgb = colour (display-ready, like the MilkDrop picture), a = distance along the ray in
 * metres (negative = nothing there, show what is behind).
 *
 * Mode 1, the sponge: an endless Menger sponge. The viewer glides down the middle of one of its
 * square tunnels (uTravel), whose walls are 3 m away and only ever recede into finer lattices.
 * Mode 2, the bulb: a Mandelbulb (the Mandelbrot set's 3D cousin) about 10 m across, turning
 * slowly 9.5 m in front of the viewer; its nearest point is more than 4 m away.
 */
export const WORLD_MARCH_FRAGMENT = /* glsl */ `
uniform mat4 uInvProj;   // this eye's inverse projection
uniform mat4 uCam;       // this eye's world matrix
uniform vec3 uCentre;    // the viewer's centre
uniform int uMode;
uniform float uTravel;   // m glided down the tunnel
uniform float uTime;
uniform float uPulse;    // beat envelope
uniform float uBass;
uniform float uPower;    // the bulb's exponent
uniform float uSpin;     // the bulb's turn (rad)
uniform float uPictureMix;
varying vec2 vNdc;

${PALETTE_GLSL}
${PICTURE_GLSL}
${TOUCH_GLSL}

// Distance (in fractal units) to the sponge. level = which scale of lattice is nearest.
float sponge(vec3 p, out float level) {
  float d = -1000.0;
  float s = 1.0;
  level = 0.0;
  for (int m = 0; m < 4; m++) {
    vec3 a = mod(p * s, 2.0) - 1.0;
    s *= 3.0;
    vec3 r = abs(1.0 - 3.0 * abs(a));
    float c = (min(max(r.x, r.y), min(max(r.y, r.z), max(r.z, r.x))) - 1.0) / s;
    if (c > d) { d = c; level = float(m); }
  }
  return d;
}

// Distance (in fractal units) to the Mandelbulb. trap = how close the orbit came to the centre.
float bulb(vec3 p, out float trap) {
  vec3 z = p;
  float dr = 1.0;
  float r = length(z);
  trap = r;
  for (int i = 0; i < 6; i++) {
    if (r > 2.0) break;
    float th = acos(clamp(z.y / max(r, 1e-6), -1.0, 1.0)) * uPower;
    float ph = atan(z.z, z.x) * uPower;
    dr = pow(r, uPower - 1.0) * uPower * dr + 1.0;
    z = pow(r, uPower) * vec3(sin(th) * cos(ph), cos(th), sin(th) * sin(ph)) + p;
    r = length(z);
    trap = min(trap, r);
  }
  return 0.5 * log(max(r, 1e-6)) * r / dr;
}

vec3 spin(vec3 p) {
  float c = cos(uSpin), s = sin(uSpin);
  return vec3(p.x * c - p.z * s, p.y, p.x * s + p.z * c);
}

void main() {
  vec4 v = uInvProj * vec4(vNdc, 1.0, 1.0);
  vec3 rd = normalize(mat3(uCam) * (v.xyz / v.w));
  vec3 ro = uCam[3].xyz;
  // Hands light up what they point at; beat ripples sweep light across the view.
  float touch = pointerAt(rd) + 0.5 * max(rippleAt(rd), 0.0);

  if (uMode == 1) {
    vec3 o = (ro - uCentre) / ${f(SPONGE_UNIT)} + vec3(0.0, 0.0, -uTravel / ${f(SPONGE_UNIT)}); // tunnels run along even coordinates
    float t = 0.0;
    float level = 0.0;
    float steps = 0.0;
    bool hit = false;
    for (int i = 0; i < 72; i++) {
      float d = sponge(o + rd * t, level);
      if (d < 0.0006 * t + 0.0004) { hit = true; break; }
      t += d;
      steps += 1.0;
      if (t > 9.0) break; // 81 m
    }
    vec3 col = vec3(0.0);
    if (hit) {
      vec3 p = o + rd * t;
      float e = 0.0008 * t + 0.0005;
      float l;
      float d0 = sponge(p, l);
      vec3 n = normalize(vec3(sponge(p + vec3(e, 0.0, 0.0), l), sponge(p + vec3(0.0, e, 0.0), l), sponge(p + vec3(0.0, 0.0, e), l)) - d0);
      float facing = max(dot(n, -rd), 0.0);
      // Finer lattices glow hotter; the colour drifts down the tunnel and with time.
      vec3 base = paletteColor(level * 0.23 + p.z * 0.06 + uTime * 0.015);
      vec3 glow = base * (0.45 + 0.4 * level) * (0.35 + 0.65 * facing);
      // Rays that graze an edge take many steps: use that to make the lattice's edges glow.
      glow += (base + 0.1) * 0.9 * pow(steps / 72.0, 1.5);
      vec3 mirror = pictureAt(reflect(rd, n)) * 0.28 * uPictureMix;
      float ao = 1.0 - 0.6 * steps / 72.0;
      // A band of light runs down the tunnel on every beat.
      float band = uPulse * (0.5 + 0.5 * sin(p.z * 3.0 + uTime * 2.0));
      col = (glow + mirror) * ao * ao * (1.0 + 1.2 * band + 0.5 * uBass + 1.5 * touch);
      col *= exp(-t * 0.2); // the far end fades into the dark
    }
    // A soft shoulder instead of a hard clip, so bright presets glow without burning out flat.
    gl_FragColor = vec4(1.0 - exp(-col * 1.5), hit ? t * ${f(SPONGE_UNIT)} : 5000.0);
    return;
  }

  // The bulb: skip every ray that misses the ball it fits in.
  vec3 o = (ro - uCentre - vec3(${BULB_OFFSET.map(f).join(', ')})) / ${f(BULB_UNIT)};
  float b = dot(o, rd);
  float disc = b * b - dot(o, o) + ${f(BULB_BOUND * BULB_BOUND)};
  if (disc < 0.0 || -b + sqrt(disc) < 0.0) { gl_FragColor = vec4(0.0, 0.0, 0.0, -1.0); return; }
  float t = max(-b - sqrt(disc), 0.0);
  float tEnd = -b + sqrt(disc);
  float trap = 0.0;
  float steps = 0.0;
  bool hit = false;
  for (int i = 0; i < 56; i++) {
    float d = bulb(spin(o + rd * t), trap);
    if (d < 0.0012 * t + 0.0006) { hit = true; break; }
    t += d;
    steps += 1.0;
    if (t > tEnd) break;
  }
  if (!hit) { gl_FragColor = vec4(0.0, 0.0, 0.0, -1.0); return; }
  vec3 p = o + rd * t;
  float e = 0.0015 * t + 0.001;
  float tr;
  float d0 = bulb(spin(p), tr);
  vec3 n = normalize(vec3(bulb(spin(p + vec3(e, 0.0, 0.0)), tr), bulb(spin(p + vec3(0.0, e, 0.0)), tr), bulb(spin(p + vec3(0.0, 0.0, e)), tr)) - d0);
  float facing = max(dot(n, -rd), 0.0);
  float sky = 0.5 + 0.5 * n.y;
  vec3 base = paletteColor(trap * 1.7 + uTime * 0.02);
  base = mix(base, base * base * 1.6, 0.4) + 0.05; // a little more colour: the bulb is the subject
  float ao = 1.0 - steps / 56.0;
  vec3 col = base * (0.2 + 0.5 * sky + 0.4 * facing) + pictureAt(reflect(rd, n)) * 0.3 * uPictureMix;
  col += base * pow(1.0 - facing, 3.0) * (0.3 + 0.9 * uPulse); // the rim flares on the beat
  col *= ao * ao * (1.0 + 0.4 * uBass + 1.5 * touch);
  gl_FragColor = vec4(1.0 - exp(-col * 1.6), t * ${f(BULB_UNIT)});
}
`;

/**
 * Puts the traced picture on the screen for one eye, with its true depth, so the dust, sparks and
 * crystals pass in front of and behind the fractal correctly.
 */
export const WORLD_SHOW_VERTEX = /* glsl */ `
varying vec2 vUv;
varying vec3 vRay;
varying vec2 vDepthTerms;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  vec4 v = inverse(projectionMatrix) * vec4(position.xy, 1.0, 1.0);
  vRay = v.xyz / v.w;
  vDepthTerms = vec2(projectionMatrix[2][2], projectionMatrix[3][2]);
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

export const WORLD_SHOW_FRAGMENT = /* glsl */ `
uniform sampler2D uWorld;
uniform float uEye;  // which half of the picture is this eye's
uniform vec2 uScale; // share of that half that holds this frame's picture
varying vec2 vUv;
varying vec3 vRay;
varying vec2 vDepthTerms;
void main() {
  // Stay half a texel inside the picture so the stretch never reads the other eye or stale pixels.
  vec2 uv = clamp(vUv * uScale, vec2(0.001), uScale - 0.001);
  vec4 w = texture2D(uWorld, vec2((uv.x + uEye) * 0.5, uv.y));
  if (w.a <= 0.0) discard;
  float depth = w.a * -normalize(vRay).z; // metres in front of the eye
  float ndc = (vDepthTerms.y - vDepthTerms.x * depth) / depth;
  gl_FragDepth = clamp(ndc * 0.5 + 0.5, 0.0, 0.99999);
  gl_FragColor = vec4(w.rgb, 1.0);
}
`;
