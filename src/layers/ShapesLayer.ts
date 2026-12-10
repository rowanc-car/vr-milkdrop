import {
  DoubleSide,
  IcosahedronGeometry,
  Mesh,
  OctahedronGeometry,
  ShaderMaterial,
  TorusKnotGeometry,
  Vector2,
  type BufferGeometry,
} from 'three';
import { BeatEnvelope } from '../audio/BeatEnvelope';
import type { AudioSnapshot } from '../audio/types';
import { VIEWER_CENTER, type Layer, type LayerContext } from './Layer';
import { SHAPE_FRAGMENT_SHADER, SHAPE_VERTEX_SHADER } from './shapeShaders';

const DEG = Math.PI / 180;
const MIN_Y = 0.5; // shape centres stay at least this far above the floor

/** Fixed per-shape orbit: radius 6–12 m, 3–6°/s, tilt limited so y ≥ MIN_Y. */
interface Orbit {
  kind: 'ico' | 'oct' | 'knot';
  radius: number; // m
  speed: number; // rad/s (signed)
  tiltFrac: number; // -1..1 of the maximum tilt that keeps y ≥ MIN_Y
  yaw: number; // rad, orientation of the tilt axis
  start: number; // rad, starting angle on the circle
  baseScale: number; // 0.8–1.4
}

const ORBITS: readonly Orbit[] = [
  { kind: 'ico', radius: 7, speed: 4 * DEG, tiltFrac: 0.9, yaw: 0, start: 0, baseScale: 1.2 },
  { kind: 'oct', radius: 9, speed: -3.5 * DEG, tiltFrac: -0.7, yaw: 1.1, start: 1.0, baseScale: 1.0 },
  { kind: 'knot', radius: 11, speed: 3 * DEG, tiltFrac: 0.5, yaw: 2.3, start: 2.1, baseScale: 1.4 },
  { kind: 'ico', radius: 10, speed: -5 * DEG, tiltFrac: -0.9, yaw: 3.4, start: 3.1, baseScale: 0.9 },
  { kind: 'oct', radius: 6, speed: 6 * DEG, tiltFrac: 0.6, yaw: 4.5, start: 4.2, baseScale: 0.8 },
  { kind: 'knot', radius: 12, speed: -4.5 * DEG, tiltFrac: -0.4, yaw: 5.6, start: 5.2, baseScale: 1.1 },
];

interface Shape {
  mesh: Mesh<BufferGeometry, ShaderMaterial>;
  orbit: Orbit;
  sinTilt: number;
  cosTilt: number;
  angle: number;
  spin: number;
}

function makeGeometry(kind: Orbit['kind']): BufferGeometry {
  if (kind === 'ico') return new IcosahedronGeometry(1, 1);
  if (kind === 'oct') return new OctahedronGeometry(1, 0);
  return new TorusKnotGeometry(0.6, 0.18, 96, 12);
}

/** Six crystals on slow tilted orbits around the viewer, mirroring the MilkDrop world. */
export class ShapesLayer implements Layer {
  private readonly shapes: Shape[] = [];
  private readonly envelope = new BeatEnvelope();
  private enabled = true;

  async init(ctx: LayerContext): Promise<void> {
    ORBITS.forEach((orbit, i) => {
      const material = new ShaderMaterial({
        // A live view of one of the mood's three colours: it updates as the mood does.
        uniforms: {
          uColor: { value: ctx.mood.palette.subarray((i % 3) * 3, (i % 3) * 3 + 3) }, uIntensity: { value: 0.6 },
          uPicture: { value: ctx.picture?.texture ?? null },
          uTiles: { value: ctx.picture?.tiles ?? new Vector2(2, 1) },
          uPictureMix: { value: ctx.picture ? 1 : 0 },
        },
        vertexShader: SHAPE_VERTEX_SHADER,
        fragmentShader: SHAPE_FRAGMENT_SHADER,
        side: DoubleSide,
      });
      const mesh = new Mesh(makeGeometry(orbit.kind), material);
      mesh.renderOrder = 1;
      // Lowest point of the tilted circle is VIEWER_CENTER.y - radius * sin(tilt) ≥ MIN_Y.
      const maxTilt = Math.asin(Math.min(1, (VIEWER_CENTER.y - MIN_Y) / orbit.radius));
      const tilt = orbit.tiltFrac * maxTilt;
      const shape: Shape = {
        mesh,
        orbit,
        sinTilt: Math.sin(tilt),
        cosTilt: Math.cos(tilt),
        angle: orbit.start,
        spin: 0,
      };
      this.shapes.push(shape);
      this.place(shape);
      ctx.scene.add(mesh);
    });
  }

  update(dt: number, audio: AudioSnapshot): void {
    if (!this.enabled) return;
    const pulse = this.envelope.update(dt, audio.beat);
    const intensity = 0.6 + 0.8 * pulse + 0.4 * audio.bass;
    const scaleK = 1 + 0.25 * audio.bass + 0.15 * pulse;
    const spinRate = 0.2 + 0.8 * audio.mid;

    for (const s of this.shapes) {
      s.angle += s.orbit.speed * dt;
      s.spin += spinRate * dt;
      this.place(s);
      s.mesh.rotation.set(s.spin, s.spin * 0.7, 0);
      s.mesh.scale.setScalar(s.orbit.baseScale * scaleK);
      const u = s.mesh.material.uniforms;
      u.uIntensity.value = intensity;
    }
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    for (const s of this.shapes) s.mesh.visible = on;
  }

  dispose(): void {
    for (const s of this.shapes) {
      s.mesh.removeFromParent();
      s.mesh.geometry.dispose();
      s.mesh.material.dispose();
    }
    this.shapes.length = 0;
  }

  /** Circle in XZ, tilted about X, then turned about Y; centred on VIEWER_CENTER. No allocations. */
  private place(s: Shape): void {
    const R = s.orbit.radius;
    const cx = R * Math.cos(s.angle);
    const cz = R * Math.sin(s.angle);
    const y = -cz * s.sinTilt;
    const z = cz * s.cosTilt;
    const cy = Math.cos(s.orbit.yaw);
    const sy = Math.sin(s.orbit.yaw);
    s.mesh.position.set(
      VIEWER_CENTER.x + cx * cy + z * sy,
      VIEWER_CENTER.y + y,
      VIEWER_CENTER.z - cx * sy + z * cy,
    );
  }
}
