/** PURE: ordered track list with a cursor. No wrap-around. */
export class Playlist<T> {
  private readonly tracks: T[];
  private _index = 0;

  constructor(tracks: T[]) {
    this.tracks = [...tracks];
  }

  get index(): number {
    return this._index;
  }

  get isEmpty(): boolean {
    return this.tracks.length === 0;
  }

  get length(): number {
    return this.tracks.length;
  }

  current(): T | undefined {
    return this.tracks[this._index];
  }

  /** Advance; returns undefined (and stays put) at the end of the list. */
  next(): T | undefined {
    if (this._index + 1 >= this.tracks.length) return undefined;
    this._index++;
    return this.current();
  }

  /** Step back, clamped at the first track. */
  prev(): T | undefined {
    if (this._index > 0) this._index--;
    return this.current();
  }

  /** Back to the first track. */
  restart(): void {
    this._index = 0;
  }

  /**
   * Remove a track. If it was the current one, the following track becomes current
   * (or nothing, if it was the last).
   */
  remove(index: number): void {
    if (index < 0 || index >= this.tracks.length) return;
    this.tracks.splice(index, 1);
    if (index < this._index) this._index--;
  }
}
