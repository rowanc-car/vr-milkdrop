import { AdditiveBlending, BufferAttribute, BufferGeometry, Points, ShaderMaterial } from 'three';
import { BeatEnvelope } from '../audio/BeatEnvelope';
import type { AudioSnapshot } from '../audio/types';
import { SparkPool } from '../interaction/SparkPool';
import { MAX_POINTERS, type TouchField } from '../interaction/TouchField';
import type { Layer, LayerContext } from './Layer';
import { PALETTE_GLSL } from './particleShaders';

const CAPACITY = 360;
const PIXEL_SCALE = 700; // as ParticleLayer: px per metre at 1 m in the headset
const MAX_HAND_SPEED = 3; // m/s: a tracking glitch must not fling sparks across the room

/**
 * Sparks that stream from the viewer's hands or controllers in time with the music, so a wave of
 * the arm paints a trail of light. The only thing in the scene within arm's reach, and it is the
 * viewer's own hand that puts it there.
 */
export class HandSparksLayer implements Layer {
  private readonly pool = new SparkPool(CAPACITY);
  private readonly envelope = new BeatEnvelope();
  private points?: Points<BufferGeometry, ShaderMaterial>;
  private touch?: TouchField;
  private readonly last = new Float32Array(MAX_POINTERS * 3);
  private readonly tracked = new Uint8Array(MAX_POINTERS);
  private readonly owed = new Float32Array(MAX_POINTERS); // fractional sparks carried between frames
  private time = 0;
  private enabled = true;

  async init(ctx: LayerContext): Promise<void> {
    this.touch = ctx.touch;
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(this.pool.position, 3));
    geometry.setAttribute('life', new BufferAttribute(this.pool.life, 1));
    geometry.setAttribute('seed', new BufferAttribute(this.pool.seed, 1));
    const material = new ShaderMaterial({
      uniforms: { uPalette: { value: ctx.mood.palette }, uTime: { value: 0 }, uPulse: { value: 0 } },
      vertexShader: /* glsl */ `
        uniform float uTime;
        uniform float uPulse;
        attribute float life;
        attribute float seed;
        varying vec3 vColor;
        ${PALETTE_GLSL}
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          float twinkle = 0.6 + 0.4 * sin(uTime * 14.0 + seed * 40.0);
          // 1.6 cm at birth, shrinking as it burns out; nothing is drawn once life reaches 0.
          float size = 0.016 * (0.3 + 0.7 * life) * (1.0 + 0.6 * uPulse);
          gl_PointSize = life > 0.0 ? clamp(size * ${PIXEL_SCALE.toFixed(1)} / max(-mv.z, 0.05), 1.0, 40.0) : 0.0;
          vColor = (paletteColor(seed + uTime * 0.05) + 0.25) * life * life * twinkle;
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vColor;
        void main() {
          float alpha = 1.0 - smoothstep(0.0, 0.5, length(gl_PointCoord - 0.5));
          gl_FragColor = vec4(vColor, alpha);
        }
      `,
      blending: AdditiveBlending,
      transparent: true,
      depthWrite: false,
    });
    const points = new Points(geometry, material);
    points.frustumCulled = false;
    points.renderOrder = 3;
    this.points = points;
    ctx.scene.add(points);
  }

  update(dt: number, audio: AudioSnapshot): void {
    const touch = this.touch;
    if (!this.enabled || !this.points || !touch) return;
    this.time += dt;
    const pulse = this.envelope.update(dt, audio.beat);
    // A steady trickle, more with the volume, and a burst on each beat.
    const rate = 25 + 90 * audio.volume;
    for (let i = 0; i < MAX_POINTERS; i++) {
      if (!touch.present[i]) {
        this.tracked[i] = 0;
        continue;
      }
      const x = touch.origins[i * 3];
      const y = touch.origins[i * 3 + 1];
      const z = touch.origins[i * 3 + 2];
      let vx = 0;
      let vy = 0;
      let vz = 0;
      if (this.tracked[i] && dt > 0) {
        vx = (x - this.last[i * 3]) / dt;
        vy = (y - this.last[i * 3 + 1]) / dt;
        vz = (z - this.last[i * 3 + 2]) / dt;
        const speed = Math.hypot(vx, vy, vz);
        if (speed > MAX_HAND_SPEED) {
          const k = MAX_HAND_SPEED / speed;
          vx *= k;
          vy *= k;
          vz *= k;
        }
      }
      this.tracked[i] = 1;
      this.last[i * 3] = x;
      this.last[i * 3 + 1] = y;
      this.last[i * 3 + 2] = z;

      this.owed[i] += rate * dt + (audio.beat ? 10 : 0);
      while (this.owed[i] >= 1) {
        this.owed[i] -= 1;
        // Thrown a little way in a random direction, keeping some of the hand's own motion.
        const a = Math.random() * Math.PI * 2;
        const c = Math.random() * 2 - 1;
        const s = Math.sqrt(1 - c * c);
        const kick = 0.08 + 0.25 * Math.random() * (0.4 + audio.bass);
        this.pool.emit(
          x, y, z,
          vx * 0.35 + s * Math.cos(a) * kick,
          vy * 0.35 + c * kick,
          vz * 0.35 + s * Math.sin(a) * kick,
          Math.random(),
        );
      }
    }
    this.pool.update(dt);
    const g = this.points.geometry;
    g.getAttribute('position').needsUpdate = true;
    g.getAttribute('life').needsUpdate = true;
    g.getAttribute('seed').needsUpdate = true;
    const u = this.points.material.uniforms;
    u.uTime.value = this.time;
    u.uPulse.value = pulse;
  }

  /** Sparks alight right now (for tests and the debug hook). */
  get alive(): number {
    return this.pool.alive;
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
}
