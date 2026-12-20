import {
  FrontSide,
  IcosahedronGeometry,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  OctahedronGeometry,
  ShaderMaterial,
  Sphere,
  Vector2,
  Vector3,
  Vector4,
  type BufferGeometry,
} from 'three';
import { BeatEnvelope } from '../audio/BeatEnvelope';
import type { AudioSnapshot } from '../audio/types';
import type { Mood } from '../presets/PresetMood';
import { VIEWER_CENTER, type Layer, type LayerContext } from './Layer';
import {
  CRYSTAL_FRAGMENT_SHADER,
  CRYSTAL_VERTEX_SHADER,
  SHARD_FRAGMENT_SHADER,
  SHARD_VERTEX_SHADER,
} from './shapeShaders';
import {
  CRYSTAL_MAX_MORPH,
  CRYSTALS,
  crystalStartAngle,
  crystalTilt,
  makeShardSeeds,
  type Crystal,
} from './shapeSeeds';

/**
 * Comfort (see shapeSeeds.ts for the numbers, which the tests check):
 *  - Crystals orbit the viewer on circles of 6–12 m at ≤ 6°/s, centres ≥ 0.5 m above the floor.
 *    Morph (≤ 1.4×, in the shader) times scale pulse (≤ 1.14×, here) keeps every surface ≤ 1.6× its
 *    base radius, so nothing comes nearer than 4.7 m.
 *  - Shards: centres ≥ 4.3 m from the viewer and ≥ 0.3 m above the floor, ≤ 6°/s around the
 *    viewer; the beat swell moves them straight outward by ≤ 6%.
 */
const ICO_DETAIL = 6; // 20 × (6 + 1)² = 980 faces per crystal
const SHARD_COUNT = 240;
const HUE_DRIFT = 0.02; // palette cycles per second
const SWELL_ATTACK = 25; // 1/s: the swell rises over ~40 ms instead of jumping on the beat frame
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

interface CrystalMesh {
  mesh: Mesh<BufferGeometry, ShaderMaterial>;
  def: Crystal;
  sinTilt: number;
  cosTilt: number;
  sinYaw: number;
  cosYaw: number;
  angle: number;
  spin: number;
}

/**
 * Morphing glass crystals on slow tilted orbits, and a swarm of mirror shards in three belts
 * around the viewer. Both show the MilkDrop world (mirrored, and refracted through the crystals)
 * and flare in the mood's colours on the beat.
 */
export class ShapesLayer implements Layer {
  private readonly crystals: CrystalMesh[] = [];
  private crystalGeometry?: BufferGeometry;
  private shards?: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private shardTotal = 0;
  private readonly envelope = new BeatEnvelope();
  /** Uniform objects shared by every crystal's material: set once per frame. */
  private readonly shared = {
    uTime: { value: 0 },
    uBass: { value: 0 },
    uPulse: { value: 0 },
    uIntensity: { value: 0.6 },
  };
  private time = 0;
  private swell = 0;
  private mood?: Mood;
  private enabled = true;

  async init(ctx: LayerContext): Promise<void> {
    this.mood = ctx.mood;
    const picture = {
      uPicture: ctx.picture?.uniform ?? { value: null },
      uTiles: { value: ctx.picture?.tiles ?? new Vector2(2, 1) },
      uPictureMix: { value: ctx.picture ? 1 : 0 },
    };

    // ---- Crystals: one shared unit icosphere, morphed per crystal in the vertex shader.
    const geometry = new IcosahedronGeometry(1, ICO_DETAIL);
    geometry.deleteAttribute('normal'); // the shader uses normalize(position)
    geometry.deleteAttribute('uv');
    geometry.boundingSphere = new Sphere(new Vector3(), CRYSTAL_MAX_MORPH); // for frustum culling
    this.crystalGeometry = geometry;

    CRYSTALS.forEach((def, i) => {
      const st = def.style;
      const p = def.palette * 3;
      const material = new ShaderMaterial({
        uniforms: {
          ...this.shared,
          ...picture,
          // A live view of one of the mood's three colours: it updates as the mood does.
          uColor: { value: ctx.mood.palette.subarray(p, p + 3) },
          uStyle: { value: new Vector4(st.freq, st.speed, st.twist, st.stretch) },
          uMix: { value: new Vector3(st.blob, st.ridge, st.spike) },
          uAmp: { value: new Vector3(st.rest, st.bass, st.beat) },
          uSeed: { value: i * 13.7 },
        },
        vertexShader: CRYSTAL_VERTEX_SHADER,
        fragmentShader: CRYSTAL_FRAGMENT_SHADER,
        side: FrontSide, // a radial morph of a sphere stays a closed, outward-facing surface
      });
      const mesh = new Mesh(geometry, material);
      mesh.renderOrder = 1;
      const tilt = crystalTilt(def);
      const c: CrystalMesh = {
        mesh,
        def,
        sinTilt: Math.sin(tilt),
        cosTilt: Math.cos(tilt),
        sinYaw: Math.sin(def.yaw),
        cosYaw: Math.cos(def.yaw),
        angle: crystalStartAngle(def),
        spin: i * 1.3,
      };
      this.crystals.push(c);
      this.place(c);
      mesh.scale.setScalar(def.baseScale);
      ctx.scene.add(mesh);
    });

    // ---- Shards: one instanced bipyramid, every instance placed and turned in the vertex shader.
    const seeds = makeShardSeeds(SHARD_COUNT);
    const base = new OctahedronGeometry(1, 0); // non-indexed: 8 faces, 24 vertices
    const shardGeometry = new InstancedBufferGeometry();
    shardGeometry.setAttribute('position', base.getAttribute('position'));
    base.dispose();
    shardGeometry.setAttribute('aOrbit', new InstancedBufferAttribute(seeds.orbit, 4));
    shardGeometry.setAttribute('aPlane', new InstancedBufferAttribute(seeds.plane, 4));
    shardGeometry.setAttribute('aSpin', new InstancedBufferAttribute(seeds.spin, 4));
    shardGeometry.setAttribute('aShape', new InstancedBufferAttribute(seeds.shape, 4));
    shardGeometry.setAttribute('aBob', new InstancedBufferAttribute(seeds.bob, 3));
    shardGeometry.instanceCount = seeds.count;
    this.shardTotal = seeds.count;

    const shardMaterial = new ShaderMaterial({
      uniforms: {
        uTime: this.shared.uTime,
        uPulse: this.shared.uPulse,
        uSwell: { value: 0 },
        uOrbitPhase: { value: 0 },
        uHueShift: { value: 0 },
        uIntensity: { value: 0.5 },
        uPalette: { value: ctx.mood.palette }, // live: the mood updates this array in place
        ...picture,
      },
      vertexShader: SHARD_VERTEX_SHADER,
      fragmentShader: SHARD_FRAGMENT_SHADER,
      side: FrontSide,
    });
    const shards = new Mesh(shardGeometry, shardMaterial);
    shards.position.copy(VIEWER_CENTER);
    shards.frustumCulled = false; // positions are computed on the GPU
    shards.renderOrder = 1;
    this.shards = shards;
    ctx.scene.add(shards);
  }

  update(dt: number, audio: AudioSnapshot): void {
    if (!this.enabled) return;
    this.time += dt;
    const pulse = this.envelope.update(dt, audio.beat);
    const bass = clamp(audio.bass, 0, 1);
    this.swell += (pulse - this.swell) * (1 - Math.exp(-dt * SWELL_ATTACK));

    const sh = this.shared;
    sh.uTime.value = this.time;
    sh.uBass.value = bass;
    sh.uPulse.value = pulse;
    sh.uIntensity.value = 0.6 + 0.8 * pulse + 0.4 * bass; // ≤ 1.8
    const scaleK = 1 + 0.08 * bass + 0.06 * pulse; // ≤ CRYSTAL_MAX_PULSE (1.14)
    const spinRate = 0.15 + 0.5 * clamp(audio.mid, 0, 1); // rad/s, each crystal on its own axes

    for (const c of this.crystals) {
      c.angle += c.def.speed * dt;
      c.spin += spinRate * dt;
      this.place(c);
      c.mesh.rotation.set(c.spin, c.spin * 0.7, 0);
      c.mesh.scale.setScalar(c.def.baseScale * scaleK);
    }

    if (this.shards) {
      const u = this.shards.material.uniforms;
      u.uSwell.value = this.swell;
      u.uIntensity.value = 0.5 + 1.0 * pulse + 0.4 * clamp(audio.treble, 0, 1); // ≤ 1.9
      u.uHueShift.value = (u.uHueShift.value + dt * HUE_DRIFT) % 1;
      // Always a gentle orbit; the preset's rotation speeds it up or reverses it (rate within ±1).
      const swirl = this.mood ? this.mood.swirl : 0;
      u.uOrbitPhase.value += dt * clamp(0.35 + swirl, -1, 1);
    }
  }

  /** Draw only this share (0..1) of the shards. The quality governor lowers it on slow headsets. */
  setDetail(fraction: number): void {
    if (!this.shards) return;
    const f = Number.isFinite(fraction) ? clamp(fraction, 0, 1) : 1;
    this.shards.geometry.instanceCount = Math.round(this.shardTotal * f);
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    for (const c of this.crystals) c.mesh.visible = on;
    if (this.shards) this.shards.visible = on;
  }

  dispose(): void {
    for (const c of this.crystals) {
      c.mesh.removeFromParent();
      c.mesh.material.dispose();
    }
    this.crystals.length = 0;
    this.crystalGeometry?.dispose();
    this.crystalGeometry = undefined;
    this.shards?.removeFromParent();
    this.shards?.geometry.dispose();
    this.shards?.material.dispose();
    this.shards = undefined;
  }

  /** Circle in XZ, tilted about X, then turned about Y; centred on VIEWER_CENTER. No allocations. */
  private place(c: CrystalMesh): void {
    const R = c.def.radius;
    const cx = R * Math.cos(c.angle);
    const cz = R * Math.sin(c.angle);
    const y = -cz * c.sinTilt;
    const z = cz * c.cosTilt;
    c.mesh.position.set(
      VIEWER_CENTER.x + cx * c.cosYaw + z * c.sinYaw,
      VIEWER_CENTER.y + y,
      VIEWER_CENTER.z - cx * c.sinYaw + z * c.cosYaw,
    );
  }
}
