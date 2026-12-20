/**
 * PURE: a fixed pool of short-lived sparks (the light that trails from the viewer's hands).
 * A ring buffer: when it is full, a new spark replaces the oldest.
 */
export const SPARK_LIFE = 1.4; // s
const DRAG = 2.2; // per second: sparks coast to a stop
const LIFT = 0.12; // m/s²: then drift upward, like embers

export class SparkPool {
  readonly position: Float32Array;
  /** 1 at birth, falling to 0 at death; 0 = not drawn. */
  readonly life: Float32Array;
  /** 0..1, fixed per spark: for colour and twinkle. */
  readonly seed: Float32Array;
  private readonly velocity: Float32Array;
  private next = 0;

  constructor(readonly capacity: number) {
    this.position = new Float32Array(capacity * 3);
    this.velocity = new Float32Array(capacity * 3);
    this.life = new Float32Array(capacity);
    this.seed = new Float32Array(capacity);
  }

  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, seed: number): void {
    if (this.capacity === 0 || !Number.isFinite(x + y + z + vx + vy + vz)) return;
    const i = this.next;
    this.next = (i + 1) % this.capacity;
    this.position.set([x, y, z], i * 3);
    this.velocity.set([vx, vy, vz], i * 3);
    this.life[i] = 1;
    this.seed[i] = seed;
  }

  /** Number of sparks still alight. */
  get alive(): number {
    let n = 0;
    for (let i = 0; i < this.capacity; i++) if (this.life[i] > 0) n++;
    return n;
  }

  update(dt: number): void {
    if (!(dt > 0)) return;
    const keep = Math.exp(-DRAG * dt);
    for (let i = 0; i < this.capacity; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] = Math.max(0, this.life[i] - dt / SPARK_LIFE);
      const j = i * 3;
      this.velocity[j] *= keep;
      this.velocity[j + 1] = this.velocity[j + 1] * keep + LIFT * dt;
      this.velocity[j + 2] *= keep;
      this.position[j] += this.velocity[j] * dt;
      this.position[j + 1] += this.velocity[j + 1] * dt;
      this.position[j + 2] += this.velocity[j + 2] * dt;
    }
  }
}
