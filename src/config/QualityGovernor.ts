/**
 * PURE: watches the frame rate and says when to drop a quality level. It only ever steps down
 * (stepping back up invites oscillation), waits out a warm-up, and needs the shortfall to last
 * before acting, so a single hitch (a preset compiling) doesn't cost quality.
 */
export class QualityGovernor {
  /** 0 = full quality; each step up to `maxLevel` is cheaper. */
  level = 0;
  private windowTime = 0;
  private windowFrames = 0;
  private slowWindows = 0;
  private warmup: number;

  constructor(
    private readonly targetFps: number,
    private readonly maxLevel: number,
    private readonly opts: { windowSeconds?: number; slowRatio?: number; windowsToStep?: number; warmupSeconds?: number } = {},
  ) {
    this.warmup = opts.warmupSeconds ?? 4;
  }

  /** Feed one frame. Returns true on the frame the level increases. */
  update(dt: number): boolean {
    if (this.level >= this.maxLevel || dt <= 0) return false;
    if (this.warmup > 0) {
      this.warmup -= dt;
      return false;
    }
    this.windowTime += dt;
    this.windowFrames++;
    if (this.windowTime < (this.opts.windowSeconds ?? 2)) return false;

    const fps = this.windowFrames / this.windowTime;
    this.windowTime = 0;
    this.windowFrames = 0;
    if (fps >= this.targetFps * (this.opts.slowRatio ?? 0.85)) {
      this.slowWindows = 0;
      return false;
    }
    if (++this.slowWindows < (this.opts.windowsToStep ?? 2)) return false;
    this.slowWindows = 0;
    this.level++;
    // Give the cheaper settings time to show their effect before judging again.
    this.warmup = this.opts.windowSeconds ?? 2;
    return true;
  }
}
