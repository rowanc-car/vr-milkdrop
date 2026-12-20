import {
  BackSide,
  CanvasTexture,
  VideoTexture,
  type Texture,
  LinearFilter,
  Mesh,
  ShaderMaterial,
  SphereGeometry,
  Vector2,
  type WebGLRenderer,
  NoColorSpace,
} from 'three';
import butterchurnModule, { type Butterchurn, type Visualizer } from 'butterchurn';
import type { AudioSnapshot } from '../audio/types';
import { VIEWER_CENTER, type Layer, type LayerContext } from './Layer';
import { extractPalette } from '../presets/palette';
import { DEFAULT_PALETTE, type PresetFrame } from '../presets/PresetMood';
import { DepthField } from './DepthField';
import { DOME_FRAGMENT_SHADER, DOME_VERTEX_SHADER } from './domeMapping';
import { TouchField, touchUniforms } from '../interaction/TouchField';

/** Relief radii: the darkest parts of the picture sit at FAR, the brightest rise to NEAR. */
// Close enough for the two eyes to see the difference: 15 m and 5 m are about 12 px apart in
// stereo on a Quest 3, against 6 px for the 26 m and 9 m this started with.
export const DOME_FAR = 15;
export const DOME_NEAR = 5;
const SWELL_REST = 0.5; // m: the slow lobes with no music
const SWELL_LOUD = 1.3; // m more at full volume
/** A video from the PC is wide, so it gets fewer, wider copies: 90° each (~21 px/degree at 1080p). */
const STREAM_TILES_AROUND = 4;
/** A double preset is a blend this long: it never finishes within a session. */
const HOLD_SECONDS = 1e6;
const SEGMENTS_AROUND = 384; // ~74k vertices: enough for smooth hills, light for the headset
const PALETTE_EVERY = 0.25; // s between colour samples of the dome image
const SAMPLE_SIZE = 8; // px: the image is shrunk to this before reading

/** butterchurn is a webpack UMD bundle exporting { __esModule, default }; unwrap either shape. */
function butterchurnApi(): Butterchurn {
  const mod = butterchurnModule as Butterchurn & { default?: Butterchurn };
  return typeof mod.createVisualizer === 'function' ? mod : (mod.default as Butterchurn);
}

/**
 * Butterchurn → hidden canvas → CanvasTexture → a sphere around the viewer, tiled kaleidoscope-style
 * and raised into relief by the picture's own brightness (see domeMapping and DepthField).
 */
export class DomeLayer implements Layer {
  private visualizer?: Visualizer;
  private texture?: CanvasTexture;
  private mesh?: Mesh<SphereGeometry, ShaderMaterial>;
  private every = 1;
  private frame = 0;
  private enabled = true;
  private hidden = false;
  private reliefTarget = 1;
  private holdEase?: { from: number; seconds: number; target: number };
  private picture?: { value: Texture };
  private tiles?: Vector2;
  private presetTiles = 6;
  private video?: { el: HTMLVideoElement; texture: VideoTexture; onSize: () => void };
  private depth?: DepthField;
  private renderer?: WebGLRenderer;
  private canvas?: HTMLCanvasElement;
  private sampler?: CanvasRenderingContext2D;
  private sampleMood = false;
  private sinceSample = PALETTE_EVERY;
  /** Mean brightness of the picture (0..1), refreshed with the palette. Starts at 1: "not dark". */
  brightness = 1;
  /** Mean of each pixel's weakest channel (0..1): near 1 only when the whole picture is white. */
  whiteness = 0;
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
    this.reliefTarget = ctx.quality.relief ? 1 : 0;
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
      meshWidth: ctx.quality.mesh,
      meshHeight: (ctx.quality.mesh * 3) / 4,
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

    const tiles = new Vector2(ctx.quality.tiles, ctx.quality.tiles / 2);
    const picture = { value: texture as Texture };
    this.picture = picture;
    this.tiles = tiles;
    this.presetTiles = ctx.quality.tiles;
    ctx.picture = { uniform: picture, tiles };
    const depth = new DepthField(picture);
    this.depth = depth;
    this.renderer = ctx.renderer;

    const material = new ShaderMaterial({
      uniforms: {
        uPicture: picture,
        uDepth: { value: depth.texture },
        uTiles: { value: tiles },
        uNear: { value: DOME_NEAR },
        uFar: { value: DOME_FAR },
        uRelief: { value: ctx.quality.relief ? 1 : 0 },
        uBrightness: { value: 1 },
        uReliefGain: { value: 0.9 },
        uSwell: { value: SWELL_REST },
        uTime: { value: 0 },
        ...touchUniforms(ctx.touch ?? new TouchField()),
      },
      vertexShader: DOME_VERTEX_SHADER,
      fragmentShader: DOME_FRAGMENT_SHADER,
      side: BackSide,
      // Solid and depth-tested: ribbons and particles pass behind the hills.
    });
    const mesh = new Mesh(new SphereGeometry(1, SEGMENTS_AROUND, SEGMENTS_AROUND / 2), material);
    mesh.position.copy(VIEWER_CENTER);
    mesh.renderOrder = -1;
    mesh.frustumCulled = false;
    this.mesh = mesh;
    ctx.scene.add(mesh);
  }

  /**
   * `hold` = 0: blend to the preset over `blend` seconds. `hold` between 0 and 1: a double preset,
   * as in MilkDrop 3. Butterchurn mixes two presets through a random pattern while it blends;
   * starting an (effectively endless) blend already `hold` of the way through leaves both showing.
   * Both presets then run every frame, so this costs about twice the engine time.
   */
  loadPreset(preset: unknown, blend: number, hold = 0): void {
    if (!this.visualizer) throw new Error('DomeLayer not initialised');
    const r = this.visualizer.renderer;
    if (hold > 0 && r && typeof r.time === 'number' && typeof r.blendStartTime === 'number') {
      this.visualizer.loadPreset(preset, HOLD_SECONDS);
      // Ease into the mix over `blend` seconds, then creep on imperceptibly.
      this.holdEase = { from: r.time, seconds: Math.max(blend, 0.01), target: hold };
      r.blendStartTime = r.time;
      return;
    }
    this.holdEase = undefined;
    this.visualizer.loadPreset(preset, blend);
  }

  /** The current preset's per-frame values, read from Butterchurn's internals. Undefined if unavailable. */
  presetFrame(): PresetFrame | undefined {
    if (this.video) return undefined; // a video has no preset values to read
    return this.visualizer?.renderer?.presetEquationRunner?.mdVSFrame;
  }

  /** True while the picture is a video stream instead of Butterchurn. */
  get isStreaming(): boolean {
    return this.video !== undefined;
  }

  /**
   * Use a video stream (MilkDrop 3 from the PC) as the picture, or go back to Butterchurn with
   * `null`. Everything built on the picture (relief, dust, crystals, palette) follows.
   */
  setStream(stream: MediaStream | null): void {
    if (!this.picture || !this.tiles || !this.texture) return;
    if (this.video) {
      this.video.el.removeEventListener('resize', this.video.onSize);
      this.video.el.removeEventListener('loadedmetadata', this.video.onSize);
      this.video.el.pause();
      this.video.el.srcObject = null;
      this.video.texture.dispose();
      this.video = undefined;
    }
    if (!stream || stream.getVideoTracks().length === 0) {
      this.picture.value = this.texture;
      this.tiles.set(this.presetTiles, this.presetTiles / 2);
      return;
    }
    const el = document.createElement('video');
    el.muted = true; // sound is analysed by AudioEngine, never played here
    el.playsInline = true;
    el.autoplay = true;
    el.srcObject = stream;
    void el.play().catch(() => {});
    const texture = new VideoTexture(el);
    // Same treatment as the Butterchurn canvas, so the shaders don't care which it is.
    texture.colorSpace = NoColorSpace;
    texture.flipY = false;
    texture.generateMipmaps = false;
    texture.minFilter = LinearFilter;
    texture.magFilter = LinearFilter;
    const tiles = this.tiles;
    const onSize = (): void => {
      if (!el.videoWidth || !el.videoHeight) return;
      // Keep the video's shape: each copy is 90° wide and as tall as its aspect ratio makes it.
      const tileHeightDeg = (360 / STREAM_TILES_AROUND) * (el.videoHeight / el.videoWidth);
      tiles.set(STREAM_TILES_AROUND, 180 / tileHeightDeg);
    };
    el.addEventListener('loadedmetadata', onSize);
    el.addEventListener('resize', onSize);
    onSize();
    this.video = { el, texture, onSize };
    this.picture.value = texture;
  }

  update(dt: number, audio: AudioSnapshot): void {
    if (!this.enabled || !this.visualizer || !this.texture) return;
    if (this.mesh) {
      const u = this.mesh.material.uniforms;
      u.uRelief.value += (this.reliefTarget - u.uRelief.value) * (1 - Math.exp(-dt * 4));
      // The landscape breathes with the music: the relief deepens on the bass and the slow lobes
      // grow with the volume. Eased, so it heaves instead of twitching.
      u.uTime.value += dt;
      u.uReliefGain.value += (0.8 + 0.3 * audio.bass - u.uReliefGain.value) * (1 - Math.exp(-dt / 0.12));
      u.uSwell.value += (SWELL_REST + SWELL_LOUD * audio.volume - u.uSwell.value) * (1 - Math.exp(-dt / 0.6));
    }
    if (this.video) {
      // The video updates itself; Butterchurn rests. The relief and palette still follow the picture.
      if (this.video.el.readyState < 2) return;
      if (this.depth && this.renderer) this.depth.update(this.renderer, dt);
      this.sinceSample += dt;
      if (this.sampler && this.sinceSample >= PALETTE_EVERY) {
        this.sinceSample = 0;
        this.sampler.drawImage(this.video.el, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
        this.readSample();
      }
      return;
    }
    this.frame = (this.frame + 1) % this.every;
    if (this.frame !== 0) return;
    this.easeHold();
    // Upload must happen in the same task as render(): the canvas has no preserveDrawingBuffer.
    this.visualizer.render();
    this.texture.needsUpdate = true;
    // Also the first use of the texture this frame, so it uploads right after render() as required.
    if (this.depth && this.renderer) this.depth.update(this.renderer, dt * this.every);
    this.sinceSample += dt * this.every;
    if (this.sampler && this.canvas && this.sinceSample >= PALETTE_EVERY) {
      this.sinceSample = 0;
      // Like the texture upload, this must follow render() in the same task.
      this.sampler.drawImage(this.canvas, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
      this.readSample();
    }
  }

  /** Update the picture every `n`th frame (1 = every frame). The governor raises it on slow headsets. */
  setUpdateEvery(n: number): void {
    this.every = Math.max(1, Math.round(n));
  }

  /** Raise the picture into relief (true) or lay it flat on the far sphere (false). Eases over ~1 s. */
  setRelief(on: boolean): void {
    this.reliefTarget = on ? 1 : 0;
  }

  get relief(): boolean {
    return this.reliefTarget === 1;
  }

  /**
   * Hide the landscape but keep the picture running: the fractal worlds replace it as the
   * surroundings and still take their colours and reflections from it.
   */
  setHidden(hidden: boolean): void {
    this.hidden = hidden;
    if (this.mesh) this.mesh.visible = this.enabled && !hidden;
  }

  /** 1 = full, lower dims the dome into a backdrop for the 3D layers. */
  setBrightness(b: number): void {
    if (this.mesh) this.mesh.material.uniforms.uBrightness.value = b;
  }

  /** Move a double preset's mix smoothly from 0 to its hold point by shifting the blend's start time. */
  private easeHold(): void {
    const r = this.visualizer?.renderer;
    const e = this.holdEase;
    if (!e || !r || typeof r.time !== 'number') return;
    const t = Math.min(1, (r.time - e.from) / e.seconds);
    const progress = e.target * t * t * (3 - 2 * t); // smoothstep
    r.blendStartTime = r.time - progress * HOLD_SECONDS;
    if (t >= 1) this.holdEase = undefined;
  }

  /** Palette and brightness from the shrunken copy of the picture just drawn into the sampler. */
  private readSample(): void {
    if (!this.sampler) return;
    const data = this.sampler.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE).data;
    extractPalette(data, this.palette);
    let sum = 0;
    let weakest = 0;
    for (let i = 0; i < data.length; i += 4) {
      sum += Math.max(data[i], data[i + 1], data[i + 2]);
      weakest += Math.min(data[i], data[i + 1], data[i + 2]);
    }
    this.brightness = sum / (data.length / 4) / 255;
    this.whiteness = weakest / (data.length / 4) / 255;
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (this.mesh) this.mesh.visible = on && !this.hidden;
  }

  dispose(): void {
    this.mesh?.removeFromParent();
    this.mesh?.geometry.dispose();
    this.mesh?.material.dispose();
    this.setStream(null);
    this.texture?.dispose();
    this.depth?.dispose();
    this.depth = undefined;
    this.mesh = undefined;
    this.texture = undefined;
    this.visualizer = undefined;
  }
}
