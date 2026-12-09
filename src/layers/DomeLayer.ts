import {
  BackSide,
  CanvasTexture,
  LinearFilter,
  Mesh,
  ShaderMaterial,
  SphereGeometry,
  NoColorSpace,
} from 'three';
import butterchurnModule, { type Butterchurn, type Visualizer } from 'butterchurn';
import type { AudioSnapshot } from '../audio/types';
import { VIEWER_CENTER, type Layer, type LayerContext } from './Layer';
import { extractPalette } from '../presets/palette';
import { DEFAULT_PALETTE, type PresetFrame } from '../presets/PresetMood';
import { DOME_FRAGMENT_SHADER, DOME_VERTEX_SHADER } from './domeMapping';

export const DOME_RADIUS = 50;
const PALETTE_EVERY = 0.25; // s between colour samples of the dome image
const SAMPLE_SIZE = 8; // px: the image is shrunk to this before reading

/** butterchurn is a webpack UMD bundle exporting { __esModule, default }; unwrap either shape. */
function butterchurnApi(): Butterchurn {
  const mod = butterchurnModule as Butterchurn & { default?: Butterchurn };
  return typeof mod.createVisualizer === 'function' ? mod : (mod.default as Butterchurn);
}

/** Butterchurn → hidden canvas → CanvasTexture → inward-facing sphere with mirrored mapping. */
export class DomeLayer implements Layer {
  private visualizer?: Visualizer;
  private texture?: CanvasTexture;
  private mesh?: Mesh<SphereGeometry, ShaderMaterial>;
  private every: 1 | 2 = 1;
  private frame = 0;
  private enabled = true;
  private canvas?: HTMLCanvasElement;
  private sampler?: CanvasRenderingContext2D;
  private sampleMood = false;
  private sinceSample = PALETTE_EVERY;
  /** The dome image's three dominant colours (9 floats), refreshed a few times a second. */
  readonly palette = Float32Array.from(DEFAULT_PALETTE);

  async init(ctx: LayerContext): Promise<void> {
    const size = ctx.quality.domeSize;
    this.every = ctx.quality.domeEvery;

    const canvas = document.createElement('canvas'); // never attached to the page
    canvas.width = size;
    canvas.height = size;
    this.canvas = canvas;
    this.sampleMood = ctx.quality.mood;
    if (this.sampleMood) {
      const small = document.createElement('canvas');
      small.width = SAMPLE_SIZE;
      small.height = SAMPLE_SIZE;
      this.sampler = small.getContext('2d', { willReadFrequently: true }) ?? undefined;
    }

    // Throws (or returns a broken visualizer) without WebGL 2; main.ts reports it.
    this.visualizer = butterchurnApi().createVisualizer(ctx.audio.context, canvas, {
      width: size,
      height: size,
      pixelRatio: 1,
      textureRatio: 1,
    });
    this.visualizer.connectAudio(ctx.audio.sourceNode);

    const texture = new CanvasTexture(canvas);
    // Keep the per-frame upload on the browser's fast GPU-to-GPU path: no flip and no sRGB
    // conversion on upload (both can force a slow CPU copy). The shader flips v and writes the
    // preset's display-ready colours straight to the screen instead.
    texture.colorSpace = NoColorSpace;
    texture.flipY = false;
    texture.generateMipmaps = false;
    texture.minFilter = LinearFilter;
    texture.magFilter = LinearFilter;
    this.texture = texture;

    const material = new ShaderMaterial({
      uniforms: { map: { value: texture }, uBrightness: { value: 1 } },
      vertexShader: DOME_VERTEX_SHADER,
      fragmentShader: DOME_FRAGMENT_SHADER,
      side: BackSide,
      depthWrite: false,
    });
    const mesh = new Mesh(new SphereGeometry(DOME_RADIUS, 64, 32), material);
    mesh.position.copy(VIEWER_CENTER);
    mesh.renderOrder = -1;
    mesh.frustumCulled = false;
    this.mesh = mesh;
    ctx.scene.add(mesh);
  }

  loadPreset(preset: unknown, blend: number): void {
    if (!this.visualizer) throw new Error('DomeLayer not initialised');
    this.visualizer.loadPreset(preset, blend);
  }

  /** The current preset's per-frame values, read from Butterchurn's internals. Undefined if unavailable. */
  presetFrame(): PresetFrame | undefined {
    return this.visualizer?.renderer?.presetEquationRunner?.mdVSFrame;
  }

  update(dt: number, _audio: AudioSnapshot): void {
    if (!this.enabled || !this.visualizer || !this.texture) return;
    this.frame = (this.frame + 1) % this.every;
    if (this.frame !== 0) return;
    // Upload must happen in the same task as render(): the canvas has no preserveDrawingBuffer.
    this.visualizer.render();
    this.texture.needsUpdate = true;
    this.sinceSample += dt * this.every;
    if (this.sampler && this.canvas && this.sinceSample >= PALETTE_EVERY) {
      this.sinceSample = 0;
      // Like the texture upload, this must follow render() in the same task.
      this.sampler.drawImage(this.canvas, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
      extractPalette(this.sampler.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE).data, this.palette);
    }
  }

  /** 1 = full, lower dims the dome into a backdrop for the 3D layers. */
  setBrightness(b: number): void {
    if (this.mesh) this.mesh.material.uniforms.uBrightness.value = b;
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (this.mesh) this.mesh.visible = on;
  }

  dispose(): void {
    this.mesh?.removeFromParent();
    this.mesh?.geometry.dispose();
    this.mesh?.material.dispose();
    this.texture?.dispose();
    this.mesh = undefined;
    this.texture = undefined;
    this.visualizer = undefined;
  }
}
