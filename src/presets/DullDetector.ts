/**
 * PURE: spots a preset that renders blank (nearly all black, or nearly all white) while music is playing. A library of ~1750
 * converted presets contains some that don't survive the conversion; this lets the app move on
 * by itself instead of leaving the viewer in the dark.
 */
export class DullDetector {
  private dark = 0;
  private fired = false;

  constructor(
    private readonly threshold = 0.03, // mean brightness (0..1) below this counts as dark
    private readonly seconds = 5,
    private readonly whiteLimit = 0.93, // mean of each pixel's weakest channel above this counts as blank white
  ) {}

  /** A new preset starts with a clean slate. */
  reset(): void {
    this.dark = 0;
    this.fired = false;
  }

  /**
   * Feed the picture's mean brightness each frame, and its `whiteness` (the mean of each pixel's
   * weakest colour channel: 1 only when the whole picture is white; a vivid colour scores low). `audible`: music is actually playing (a black
   * picture in silence is normal). Returns true once, when the picture has stayed dark too long.
   */
  update(dt: number, brightness: number, audible: boolean, whiteness = 0): boolean {
    if (this.fired) return false;
    const blank = brightness < this.threshold || whiteness > this.whiteLimit;
    if (!audible || !blank) {
      this.dark = 0;
      return false;
    }
    this.dark += dt;
    if (this.dark < this.seconds) return false;
    this.fired = true;
    return true;
  }
}
