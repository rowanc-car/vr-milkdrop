/**
 * PURE: the last `rows` waveforms, captured at a fixed rate whatever the frame rate, stored as
 * one flat byte array (row-major) that can be uploaded as a texture. Used for ribbon trails.
 */
export class WaveHistory {
  readonly data: Uint8Array;
  /** Row index of the newest waveform. */
  head = 0;
  private acc = 0;

  constructor(
    readonly width: number,
    readonly rows: number,
    private readonly rate = 30, // rows captured per second
  ) {
    this.data = new Uint8Array(width * rows).fill(128); // 128 = silence
  }

  /** Advance time; captures `wave` into new rows as they fall due. Returns true if anything changed. */
  push(dt: number, wave: Uint8Array): boolean {
    this.acc += dt * this.rate;
    if (this.acc < 1) return false;
    // After a long pause, don't fill more than the whole history.
    const steps = Math.min(Math.floor(this.acc), this.rows);
    this.acc -= Math.floor(this.acc);
    for (let s = 0; s < steps; s++) {
      this.head = (this.head + 1) % this.rows;
      const offset = this.head * this.width;
      for (let i = 0; i < this.width; i++) this.data[offset + i] = wave[i] ?? 128;
    }
    return true;
  }
}
