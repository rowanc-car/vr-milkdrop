import {
  CustomBlending,
  HalfFloatType,
  LinearFilter,
  Mesh,
  OneMinusSrcAlphaFactor,
  OrthographicCamera,
  PlaneGeometry,
  RGBAFormat,
  Scene,
  ShaderMaterial,
  SrcAlphaFactor,
  WebGLRenderTarget,
  type Texture,
  type WebGLRenderer,
} from 'three';

export const DEPTH_FIELD_SIZE = 128;
const SMOOTH_SECONDS = 0.18; // how quickly the relief follows the picture

/**
 * A small, blurred, time-smoothed brightness map of the MilkDrop image. The dome uses it as a
 * height map. Small + smoothed means the landscape moves like liquid instead of flickering with
 * every pixel, and each frame costs one tiny extra draw.
 */
export class DepthField {
  private readonly target: WebGLRenderTarget;
  private readonly scene = new Scene();
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly material: ShaderMaterial;

  /** `source` is the shared picture uniform (see LayerContext.picture). */
  constructor(source: { value: Texture }) {
    // Half-float: with 8 bits the slow blend below would stall in visible steps.
    this.target = new WebGLRenderTarget(DEPTH_FIELD_SIZE, DEPTH_FIELD_SIZE, {
      type: HalfFloatType,
      format: RGBAFormat,
      minFilter: LinearFilter,
      magFilter: LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
      generateMipmaps: false,
    });
    this.material = new ShaderMaterial({
      uniforms: { map: source, uBlend: { value: 1 }, uTexel: { value: 1 / DEPTH_FIELD_SIZE } },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D map;
        uniform float uBlend;
        uniform float uTexel;
        varying vec2 vUv;
        void main() {
          // 12 taps over about four texels: a cheap, wide blur of the full-size image. Wider than
          // a texel on purpose: the dome has about one vertex per two texels, and detail finer
          // than the mesh can carry turns the landscape into splinters.
          vec3 c = vec3(0.0);
          for (int i = 0; i < 12; i++) {
            float a = float(i) * 2.3999632; // golden angle: an even spiral
            float r = 2.2 * sqrt((float(i) + 0.5) / 12.0);
            c += texture2D(map, vUv + vec2(cos(a), sin(a)) * r * uTexel).rgb;
          }
          c /= 12.0;
          float lum = max(dot(c, vec3(0.299, 0.587, 0.114)), 0.6 * max(c.r, max(c.g, c.b)));
          // Alpha-blend over what is already there: an exponential moving average in time.
          gl_FragColor = vec4(vec3(lum), uBlend);
        }
      `,
      blending: CustomBlending,
      blendSrc: SrcAlphaFactor,
      blendDst: OneMinusSrcAlphaFactor,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    const quad = new Mesh(new PlaneGeometry(2, 2), this.material);
    quad.frustumCulled = false;
    this.scene.add(quad);
  }

  get texture(): Texture {
    return this.target.texture;
  }

  /** Blend the current image into the field. Safe to call inside an XR frame. */
  update(renderer: WebGLRenderer, dt: number): void {
    this.material.uniforms.uBlend.value = 1 - Math.exp(-dt / SMOOTH_SECONDS);
    // Render with the plain camera into our own target, then put everything back as it was
    // (during a VR session the current target is the headset's framebuffer).
    const previousTarget = renderer.getRenderTarget();
    const xrEnabled = renderer.xr.enabled;
    const autoClear = renderer.autoClear;
    renderer.xr.enabled = false;
    renderer.autoClear = false; // keep the previous frame to blend over
    renderer.setRenderTarget(this.target);
    renderer.render(this.scene, this.camera);
    renderer.setRenderTarget(previousTarget);
    renderer.autoClear = autoClear;
    renderer.xr.enabled = xrEnabled;
  }

  dispose(): void {
    this.target.dispose();
    this.material.dispose();
    (this.scene.children[0] as Mesh).geometry.dispose();
  }
}
