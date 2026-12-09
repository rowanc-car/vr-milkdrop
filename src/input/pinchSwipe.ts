export type SwipeDirection = 'left' | 'right';

const THRESHOLD = 0.15; // m

/**
 * Hand pinch-swipe detector. `x` is the hand's horizontal position in metres in the head's frame (right is +).
 * Fires at most once per pinch, when the displacement from the start passes 0.15 m.
 */
export class PinchSwipe {
  private active = false;
  private fired = false;
  private startX = 0;

  get isActive(): boolean {
    return this.active;
  }

  start(x: number): void {
    this.active = true;
    this.fired = false;
    this.startX = x;
  }

  move(x: number): SwipeDirection | null {
    if (!this.active || this.fired) return null;
    const dx = x - this.startX;
    if (Math.abs(dx) <= THRESHOLD) return null;
    this.fired = true;
    return dx > 0 ? 'right' : 'left';
  }

  end(): void {
    this.active = false;
    this.fired = false;
  }
}
