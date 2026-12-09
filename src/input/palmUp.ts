const ON = 0.75;
const OFF = 0.5;

/** Palm-up detector with hysteresis over the world-up component of the palm normal. */
export class PalmUp {
  private up = false;

  update(palmNormalY: number): boolean {
    if (this.up) {
      if (palmNormalY < OFF) this.up = false;
    } else if (palmNormalY > ON) {
      this.up = true;
    }
    return this.up;
  }

  reset(): void {
    this.up = false;
  }
}
