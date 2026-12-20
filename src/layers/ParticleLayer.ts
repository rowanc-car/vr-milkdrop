import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  MathUtils,
  Points,
  ShaderMaterial,
  Vector2,
  type Camera,
  type PerspectiveCamera,
  type WebGLRenderer,
} from 'three';
import { BeatEnvelope } from '../audio/BeatEnvelope';
import type { AudioSnapshot } from '../audio/types';
import type { Mood } from '../presets/PresetMood';
import { VIEWER_CENTER, type Layer, type LayerContext } from './Layer';
import { PARTICLE_FRAGMENT_SHADER, PARTICLE_VERTEX_SHADER } from './particleShaders';
import { makeParticleSeeds, PARTICLE_MAX_RADIUS, PARTICLE_MIN_RADIUS } from './particleSeeds';
import { TouchField, touchUniforms } from '../interaction/TouchField';

const XR_PIXEL_SCALE = 700; // per-eye projection isn't known up front; a sensible constant
const HUE_DRIFT = 0.02; // palette cycles per second
const MAX_FLOW = 0.6; // m/s of in/out drift at full preset zoom (comfort limit)
const SHELL_DEPTH = PARTICLE_MAX_RADIUS - PARTICLE_MIN_RADIUS; // m: particles live in this shell

/** A swirling cloud of soft additive point sprites; all motion is in the vertex shader. */
export class ParticleLayer implements Layer {
  private points?: Points<BufferGeometry, ShaderMaterial>;
  private renderer?: WebGLRenderer;
  private camera?: Camera;
  private readonly envelope = new BeatEnvelope();
  private readonly bufferSize = new Vector2();
  private time = 0;
  private mood?: Mood;
  private enabled = true;

  async init(ctx: LayerContext): Promise<void> {
    this.renderer = ctx.renderer;
    this.mood = ctx.mood;
    this.camera = ctx.camera;
    const count = ctx.quality.particles;
    const seeds = makeParticleSeeds(count);

    const geometry = new BufferGeometry();
    // three needs a position attribute to size the draw call; the shader ignores it.
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(count * 3), 3));
    geometry.setAttribute('radius', new BufferAttribute(seeds.radius, 1));
    geometry.setAttribute('theta', new BufferAttribute(seeds.theta, 1));
    geometry.setAttribute('phi', new BufferAttribute(seeds.phi, 1));
    geometry.setAttribute('speed', new BufferAttribute(seeds.speed, 1));
    geometry.setAttribute('phase', new BufferAttribute(seeds.phase, 1));
    geometry.setAttribute('hue', new BufferAttribute(seeds.hue, 1));

    const material = new ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uBass: { value: 0 },
        uMid: { value: 0 },
        uTreble: { value: 0 },
        uPulse: { value: 0 },
        uPixelScale: { value: XR_PIXEL_SCALE },
        uHueShift: { value: 0 },
        uSwirlPhase: { value: 0 },
        uFlowPhase: { value: 0 },
        uWobble: { value: 0 },
        uPalette: { value: ctx.mood.palette }, // live: the mood updates this array in place
        uPicture: ctx.picture?.uniform ?? { value: null },
        uTiles: { value: ctx.picture?.tiles ?? new Vector2(2, 1) },
        uPictureMix: { value: ctx.picture ? 0.75 : 0 },
        ...touchUniforms(ctx.touch ?? new TouchField()),
      },
      vertexShader: PARTICLE_VERTEX_SHADER,
      fragmentShader: PARTICLE_FRAGMENT_SHADER,
      blending: AdditiveBlending,
      transparent: true,
      depthWrite: false,
    });

    const points = new Points(geometry, material);
    points.position.copy(VIEWER_CENTER);
    points.frustumCulled = false; // positions are computed on the GPU
    points.renderOrder = 0;
    this.points = points;
    ctx.scene.add(points);
  }

  update(dt: number, audio: AudioSnapshot): void {
    if (!this.enabled || !this.points) return;
    this.time += dt;
    const u = this.points.material.uniforms;
    u.uTime.value = this.time;
    u.uBass.value = audio.bass;
    u.uMid.value = audio.mid;
    u.uTreble.value = audio.treble;
    u.uPulse.value = this.envelope.update(dt, audio.beat);
    u.uHueShift.value = (u.uHueShift.value + dt * HUE_DRIFT) % 1;
    u.uPixelScale.value = this.pixelScale();
    const mood = this.mood;
    if (mood) {
      // Always a gentle swirl; the preset's rotation speeds it up or reverses it (rate within ±1).
      u.uSwirlPhase.value += dt * Math.min(1, Math.max(-1, 0.35 + mood.swirl));
      u.uFlowPhase.value = (u.uFlowPhase.value + dt * mood.flow * MAX_FLOW + SHELL_DEPTH) % SHELL_DEPTH;
      u.uWobble.value = mood.wobble;
    }
  }

  /** Draw only this share of the particles (0..1). The governor lowers it on slow headsets. */
  setFraction(f: number): void {
    if (!this.points) return;
    const total = this.points.geometry.getAttribute('position').count;
    this.points.geometry.setDrawRange(0, Math.max(0, Math.round(total * Math.min(1, f))));
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (this.points) this.points.visible = on;
  }

  dispose(): void {
    this.points?.removeFromParent();
    this.points?.geometry.dispose();
    this.points?.material.dispose();
    this.points = undefined;
  }

  /** Pixels per metre at 1 m: drawingBufferHeight / 2 / tan(fov / 2). Cheap, so done per frame (covers resize). */
  private pixelScale(): number {
    const r = this.renderer;
    const cam = this.camera as PerspectiveCamera | undefined;
    if (!r || !cam || !cam.isPerspectiveCamera || r.xr.isPresenting) return XR_PIXEL_SCALE;
    r.getDrawingBufferSize(this.bufferSize);
    return this.bufferSize.y / 2 / Math.tan(MathUtils.degToRad(cam.fov) / 2);
  }
}
