export type FlickDirection = 'left' | 'right';

const FIRE = 0.7;
const REARM = 0.3;

/** Thumbstick flick detector: fires once when |x| passes 0.7, re-arms once |x| drops below 0.3. */
export class StickFlick {
  private armed = true;

  update(x: number): FlickDirection | null {
    const ax = Math.abs(x);
    if (this.armed) {
      if (ax > FIRE) {
        this.armed = false;
        return x > 0 ? 'right' : 'left';
      }
    } else if (ax < REARM) {
      this.armed = true;
    }
    return null;
  }

  reset(): void {
    this.armed = true;
  }
}
