import {
  AlwaysDepth,
  BufferAttribute,
  BufferGeometry,
  HalfFloatType,
  LinearFilter,
  Matrix4,
  Mesh,
  OrthographicCamera,
  RGBAFormat,
  Scene,
  ShaderMaterial,
  Vector2,
  WebGLRenderTarget,
  type Camera,
  type PerspectiveCamera,
  type WebGLRenderer,
} from 'three';
import { BeatEnvelope } from '../audio/BeatEnvelope';
import type { AudioSnapshot } from '../audio/types';
import { TouchField, touchUniforms } from '../interaction/TouchField';
import { VIEWER_CENTER, type Layer, type LayerContext } from './Layer';
import {
  WORLD_MARCH_FRAGMENT,
  WORLD_MARCH_VERTEX,
  WORLD_SHOW_FRAGMENT,
  WORLD_SHOW_VERTEX,
} from './worldShaders';

/** 'landscape' is the MilkDrop relief (this layer rests); the others are traced fractals. */
export const WORLDS = ['landscape', 'sponge', 'bulb'] as const;
export type World = (typeof WORLDS)[number];

export function nextWorld(w: World): World {
  return WORLDS[(WORLDS.indexOf(w) + 1) % WORLDS.length];
}

/**
 * Pixels traced per eye at full detail. Tracing is the dearest thing the app does, so it is done
 * at well under the headset's own resolution and stretched; the fractals are soft-edged and glowing,
 * which hides it. The bulb costs more per ray and covers less of the view, so it gets fewer pixels.
 */
const EYE_SIZE: Record<Exclude<World, 'landscape'>, readonly [number, number]> = {
  sponge: [768, 832],
  bulb: [640, 704],
};
const MAX_W = 768;
const MAX_H = 832;
/** Glide down the sponge's tunnel at this speed (m/s): slow and perfectly steady, for comfort. */
export const GLIDE_SPEED = 0.3;
const TUNNEL_PERIOD = 18; // m: the sponge repeats every 2 units, so the glide wraps unseen
const BULB_TURN = 0.035; // rad/s (2°/s)

/**
 * Fractal worlds the viewer is really inside: traced per eye into a small picture (with each
 * pixel's distance), then drawn to the headset with true depth. The MilkDrop picture still
 * colours them: their surfaces mirror it and take the mood's palette.
 */
export class WorldLayer implements Layer {
  private renderer?: WebGLRenderer;
  private camera?: Camera;
  private target?: WebGLRenderTarget;
  private march?: ShaderMaterial;
  private readonly marchScene = new Scene();
  private readonly marchCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly show: Mesh<BufferGeometry, ShaderMaterial>[] = []; // desktop, left eye, right eye
  private readonly envelope = new BeatEnvelope(5);
  private readonly inverse = new Matrix4();
  private world: World = 'landscape';
  private detail = 1;
  private gliding = true;
  private travel = 0;
  private time = 0;
  private bass = 0;
  private enabled = true;

  async init(ctx: LayerContext): Promise<void> {
    this.renderer = ctx.renderer;
    this.camera = ctx.camera;
    // Both eyes side by side. Half-float, so the alpha channel can hold distances in metres.
    this.target = new WebGLRenderTarget(MAX_W * 2, MAX_H, {
      type: HalfFloatType,
      format: RGBAFormat,
      minFilter: LinearFilter,
      magFilter: LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
      generateMipmaps: false,
    });
    this.target.scissorTest = true;

    // One big triangle covers the screen.
    const triangle = new BufferGeometry();
    triangle.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));

    this.march = new ShaderMaterial({
      uniforms: {
        uInvProj: { value: new Matrix4() },
        uCam: { value: new Matrix4() },
        uCentre: { value: VIEWER_CENTER },
        uMode: { value: 1 },
        uTravel: { value: 0 },
        uTime: { value: 0 },
        uPulse: { value: 0 },
        uBass: { value: 0 },
        uPower: { value: 8 },
        uSpin: { value: 0 },
        uPalette: { value: ctx.mood.palette },
        uPicture: ctx.picture?.uniform ?? { value: null },
        uTiles: { value: ctx.picture?.tiles ?? new Vector2(2, 1) },
        uPictureMix: { value: ctx.picture ? 1 : 0 },
        ...touchUniforms(ctx.touch ?? new TouchField()),
      },
      vertexShader: WORLD_MARCH_VERTEX,
      fragmentShader: WORLD_MARCH_FRAGMENT,
      depthTest: false,
      depthWrite: false,
    });
    const quad = new Mesh(triangle, this.march);
    quad.frustumCulled = false;
    this.marchScene.add(quad);

    // Three copies of the screen triangle: layer 0 is the desktop camera's, and three puts the
    // left eye on layer 1 and the right eye on layer 2, so each eye draws only its own picture.
    for (let i = 0; i < 3; i++) {
      const material = new ShaderMaterial({
        uniforms: {
          uWorld: { value: this.target.texture },
          // x: which half of the target (0 or 1); the desktop picture is in the left half too.
          uEye: { value: i === 2 ? 1 : 0 },
          uScale: { value: new Vector2(1, 1) }, // share of each half that this frame's picture fills
        },
        vertexShader: WORLD_SHOW_VERTEX,
        fragmentShader: WORLD_SHOW_FRAGMENT,
        // Drawn first, always, writing the fractal's own depth for everything drawn after it.
        // (WebGL only writes depth while the depth test is on, so the test is on and always passes.)
        depthTest: true,
        depthFunc: AlwaysDepth,
        depthWrite: true,
      });
      const mesh = new Mesh(triangle, material);
      mesh.frustumCulled = false;
      mesh.renderOrder = -2;
      mesh.layers.set(i);
      mesh.visible = false;
      this.show.push(mesh);
      ctx.scene.add(mesh);
    }
  }

  get current(): World {
    return this.world;
  }

  setWorld(world: World): void {
    this.world = world;
    if (world === 'landscape') for (const m of this.show) m.visible = false;
  }

  /** 1 = full detail; lower traces fewer pixels. The quality governor lowers it on slow headsets. */
  setDetail(fraction: number): void {
    this.detail = Math.min(1, Math.max(0.4, Number.isFinite(fraction) ? fraction : 1));
  }

  /** Glide down the sponge's tunnel (true) or hang still in it (false). */
  setGliding(on: boolean): void {
    this.gliding = on;
  }

  get isGliding(): boolean {
    return this.gliding;
  }

  update(dt: number, audio: AudioSnapshot): void {
    const renderer = this.renderer;
    const target = this.target;
    const march = this.march;
    if (!this.enabled || this.world === 'landscape' || !renderer || !target || !march || !this.camera) return;
    this.time += dt;
    if (this.gliding) this.travel = (this.travel + dt * GLIDE_SPEED) % TUNNEL_PERIOD;
    this.bass += (audio.bass - this.bass) * (1 - Math.exp(-dt / 0.8)); // slow: shapes must not twitch

    const u = march.uniforms;
    u.uMode.value = this.world === 'sponge' ? 1 : 2;
    u.uTravel.value = this.travel;
    u.uTime.value = this.time;
    u.uPulse.value = this.envelope.update(dt, audio.beat);
    u.uBass.value = audio.bass;
    // The bulb's exponent wanders slowly and leans with the bass: it folds and unfolds.
    u.uPower.value = 8 + 1.3 * Math.sin(this.time * 0.07) + 0.8 * this.bass;
    u.uSpin.value = this.time * BULB_TURN;

    const presenting = renderer.xr.isPresenting;
    const eyes = presenting ? renderer.xr.getCamera().cameras : [this.camera as PerspectiveCamera];
    const [fullW, fullH] = EYE_SIZE[this.world];
    const w = Math.round(fullW * this.detail);
    const h = Math.round(fullH * this.detail);

    // As in DepthField: draw with a plain camera into our own target, then put everything back.
    const previousTarget = renderer.getRenderTarget();
    const xrEnabled = renderer.xr.enabled;
    renderer.xr.enabled = false;
    for (let i = 0; i < eyes.length && i < 2; i++) {
      const eye = eyes[i];
      if (!presenting) eye.updateMatrixWorld();
      // In a VR frame three has set each eye's `matrix` from the headset; matrixWorld follows only
      // when the scene is drawn, which is after this.
      (u.uCam.value as Matrix4).copy(presenting ? eye.matrix : eye.matrixWorld);
      (u.uInvProj.value as Matrix4).copy(this.inverse.copy(eye.projectionMatrix).invert());
      // Each eye has its own half of the target, however much of it this level of detail fills.
      target.viewport.set(i * MAX_W, 0, w, h);
      target.scissor.set(i * MAX_W, 0, w, h);
      renderer.setRenderTarget(target);
      renderer.render(this.marchScene, this.marchCamera);
    }
    renderer.setRenderTarget(previousTarget);
    renderer.xr.enabled = xrEnabled;

    // Each eye's picture occupies the bottom-left w × h of its half of the target.
    const sx = w / MAX_W;
    const sy = h / MAX_H;
    for (let i = 0; i < 3; i++) {
      const m = this.show[i];
      m.visible = i === 0 ? !presenting : presenting;
      m.material.uniforms.uScale.value.set(sx, sy);
    }
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (!on) for (const m of this.show) m.visible = false;
  }

  dispose(): void {
    for (const m of this.show) {
      m.removeFromParent();
      m.material.dispose();
    }
    this.show[0]?.geometry.dispose();
    this.show.length = 0;
    this.march?.dispose();
    this.target?.dispose();
    this.march = undefined;
    this.target = undefined;
  }
}
