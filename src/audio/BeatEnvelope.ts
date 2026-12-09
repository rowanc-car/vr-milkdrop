/** PURE: jumps to 1 on a beat, then decays exponentially (frame-rate independent). */
export class BeatEnvelope {
  private v = 0;

  /** @param decayRate per second: value *= exp(-decayRate * dt) between beats. */
  constructor(private readonly decayRate = 8) {}

  get value(): number {
    return this.v;
  }

  /** Advance by dt seconds; returns the envelope in 0..1. */
  update(dt: number, beat: boolean): number {
    if (beat) this.v = 1;
    else this.v *= Math.exp(-this.decayRate * Math.max(0, dt));
    return this.v;
  }
}
