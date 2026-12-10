import {
  AdditiveBlending,
  BufferAttribute,
  DataTexture,
  DoubleSide,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LinearFilter,
  Mesh,
  RedFormat,
  ShaderMaterial,
  UnsignedByteType,
} from 'three';
import { BeatEnvelope } from '../audio/BeatEnvelope';
import type { AudioSnapshot } from '../audio/types';
import { WAVEFORM_SIZE } from '../audio/waveform';
import type { Mood } from '../presets/PresetMood';
import { VIEWER_CENTER, type Layer, type LayerContext } from './Layer';
import { RIBBON_FRAGMENT_SHADER, RIBBON_VERTEX_SHADER } from './ribbonShaders';
import { WaveHistory } from './WaveHistory';

const SEGMENTS = 1024; // around each ring
const GHOSTS = 8; // copies per ring: the live one plus 7 trails
const HISTORY_ROWS = 16;
const HUE_DRIFT = 0.02; // palette cycles per second
const DEG = Math.PI / 180;

/**
 * radius (m), height above eye level (m), tilt, yaw, symmetry, palette offset, spin (rad/s).
 * The rings frame the view (a halo overhead, a ring near the floor, a far arch) and leave eye
 * level clear for the MilkDrop landscape. Nearest ring 5 m; spin ≤ 2.3°/s.
 */
const RINGS = [
  { radius: 5, height: 2.6, tilt: 0, yaw: 0, sym: 3, hue: 0.0, spin: 2.3 * DEG },
  { radius: 6, height: -2.4, tilt: 0, yaw: 0.6, sym: 2, hue: 0.4, spin: -1.8 * DEG },
  { radius: 8.5, height: 0, tilt: 72 * DEG, yaw: 1.0, sym: 4, hue: 0.75, spin: -1.2 * DEG },
] as const;

/**
 * The music's waveform as ribbons of light that ring the viewer, mirrored kaleidoscope-style,
 * each leaving trails of its recent past. An accent around the MilkDrop landscape, not a wall.
 */
export class RibbonsLayer implements Layer {
  private mesh?: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private texture?: DataTexture;
  private readonly history = new WaveHistory(WAVEFORM_SIZE, HISTORY_ROWS);
  private readonly envelope = new BeatEnvelope();
  private time = 0;
  private mood?: Mood;
  private enabled = true;

  async init(ctx: LayerContext): Promise<void> {
    this.mood = ctx.mood;
    // One strip, drawn once per (ring, ghost). uv.x runs around the ring, uv.y across the ribbon.
    const vertexCount = (SEGMENTS + 1) * 2;
    const uv = new Float32Array(vertexCount * 2);
    const index = new Uint32Array(SEGMENTS * 6);
    for (let i = 0; i <= SEGMENTS; i++) {
      uv.set([i / SEGMENTS, 0, i / SEGMENTS, 1], i * 4);
    }
    for (let i = 0; i < SEGMENTS; i++) {
      const v = i * 2;
      index.set([v, v + 1, v + 2, v + 1, v + 3, v + 2], i * 6);
    }

    const count = RINGS.length * GHOSTS;
    const ring = new Float32Array(count * 4);
    const ghost = new Float32Array(count);
    const hue = new Float32Array(count);
    const spin = new Float32Array(count);
    const height = new Float32Array(count);
    RINGS.forEach((r, ri) => {
      for (let g = 0; g < GHOSTS; g++) {
        const i = g * RINGS.length + ri; // ghost-major: trimming instances drops the oldest trails first
        ring.set([r.radius, r.tilt, r.yaw, r.sym], i * 4);
        ghost[i] = g;
        hue[i] = r.hue;
        spin[i] = r.spin;
        height[i] = r.height;
      }
    });

    const geometry = new InstancedBufferGeometry();
    geometry.instanceCount = count;
    // three needs a position attribute; the shader computes positions itself.
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(vertexCount * 3), 3));
    geometry.setAttribute('uv', new BufferAttribute(uv, 2));
    geometry.setIndex(new BufferAttribute(index, 1));
    geometry.setAttribute('ring', new InstancedBufferAttribute(ring, 4));
    geometry.setAttribute('ghost', new InstancedBufferAttribute(ghost, 1));
    geometry.setAttribute('hue', new InstancedBufferAttribute(hue, 1));
    geometry.setAttribute('spin', new InstancedBufferAttribute(spin, 1));
    geometry.setAttribute('height', new InstancedBufferAttribute(height, 1));

    const texture = new DataTexture(this.history.data, WAVEFORM_SIZE, HISTORY_ROWS, RedFormat, UnsignedByteType);
    texture.minFilter = LinearFilter;
    texture.magFilter = LinearFilter;
    texture.needsUpdate = true;
    this.texture = texture;

    const material = new ShaderMaterial({
      uniforms: {
        uWave: { value: texture },
        uHead: { value: 0 },
        uRows: { value: HISTORY_ROWS },
        uGhosts: { value: GHOSTS },
        uTime: { value: 0 },
        uBass: { value: 0 },
        uPulse: { value: 0 },
        uHueShift: { value: 0 },
        uSpinPhase: { value: 0 },
        uFlow: { value: 0 },
        uTrail: { value: 0.6 },
        uWobble: { value: 0 },
        uRadial: { value: 0.5 },
        uPalette: { value: ctx.mood.palette }, // live: the mood updates this array in place
      },
      vertexShader: RIBBON_VERTEX_SHADER,
      fragmentShader: RIBBON_FRAGMENT_SHADER,
      blending: AdditiveBlending,
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
    });

    const mesh = new Mesh(geometry, material);
    mesh.position.copy(VIEWER_CENTER);
    mesh.frustumCulled = false; // positions are computed on the GPU
    mesh.renderOrder = 2;
    this.mesh = mesh;
    ctx.scene.add(mesh);
  }

  update(dt: number, audio: AudioSnapshot): void {
    if (!this.enabled || !this.mesh || !this.texture) return;
    this.time += dt;
    if (this.history.push(dt, audio.waveform)) this.texture.needsUpdate = true; // 2 KB upload
    const u = this.mesh.material.uniforms;
    u.uHead.value = this.history.head;
    u.uTime.value = this.time;
    u.uBass.value = audio.bass;
    u.uPulse.value = this.envelope.update(dt, audio.beat);
    u.uHueShift.value = (u.uHueShift.value + dt * HUE_DRIFT) % 1;
    const mood = this.mood;
    if (mood) {
      u.uSpinPhase.value += dt * Math.min(1, Math.max(-1, 0.35 + mood.swirl));
      u.uFlow.value = mood.flow;
      u.uTrail.value = mood.trail;
      u.uWobble.value = mood.wobble;
      u.uRadial.value = mood.radial;
    }
  }

  /** Keep only the first `n` copies of each ring (1 = no trails). The governor lowers it on slow headsets. */
  setTrails(n: number): void {
    if (!this.mesh) return;
    const ghosts = Math.min(GHOSTS, Math.max(1, Math.round(n)));
    this.mesh.geometry.instanceCount = RINGS.length * ghosts;
    this.mesh.material.uniforms.uGhosts.value = ghosts;
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (this.mesh) this.mesh.visible = on;
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  dispose(): void {
    this.mesh?.removeFromParent();
    this.mesh?.geometry.dispose();
    this.mesh?.material.dispose();
    this.texture?.dispose();
    this.mesh = undefined;
    this.texture = undefined;
  }
}
