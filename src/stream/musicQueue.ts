/**
 * PURE: the PC's music-folder playlist for "Stream from PC". Which files count as music, how they
 * are named and ordered, and what plays next (in order or shuffled, wrapping round at the end).
 */
const AUDIO_EXTENSIONS = new Set(['mp3', 'm4a', 'aac', 'flac', 'wav', 'ogg', 'oga', 'opus', 'webm']);

export interface FileLike {
  name: string;
  /** Path inside the chosen folder, e.g. "Music/Album/01 Song.mp3" (empty for loose files). */
  webkitRelativePath?: string;
}

const pathOf = (f: FileLike): string => f.webkitRelativePath || f.name;

export function isMusicFile(f: FileLike): boolean {
  const dot = f.name.lastIndexOf('.');
  return dot > 0 && !f.name.startsWith('.') && AUDIO_EXTENSIONS.has(f.name.slice(dot + 1).toLowerCase());
}

/** The music files of a folder pick, in folder order ("2 Song" before "10 Song"). */
export function musicFiles<T extends FileLike>(files: readonly T[]): T[] {
  return files
    .filter(isMusicFile)
    .sort((a, b) => pathOf(a).localeCompare(pathOf(b), undefined, { numeric: true, sensitivity: 'base' }));
}

/** "Album/01 Song.mp3" → "01 Song". */
export function trackTitle(f: FileLike): string {
  const dot = f.name.lastIndexOf('.');
  return dot > 0 ? f.name.slice(0, dot) : f.name;
}

/** The folder a track sits in ("Artist/Album"), without the top folder that was picked. */
export function trackFolder(f: FileLike): string {
  const parts = (f.webkitRelativePath ?? '').split('/').slice(1, -1);
  return parts.join(' / ');
}

export class MusicQueue {
  private count = 0;
  private order: number[] = [];
  private at = 0; // position in `order`
  shuffle = false;

  constructor(private readonly rng: () => number = Math.random) {}

  /** A new folder: start at its first track (or a random one when shuffling). */
  setCount(count: number): void {
    this.count = Math.max(0, Math.floor(count));
    this.rebuild(undefined);
  }

  /** The current track's index into the folder's list, or -1 when there are none. */
  get current(): number {
    return this.count === 0 ? -1 : this.order[this.at];
  }

  get length(): number {
    return this.count;
  }

  next(): number {
    if (this.count === 0) return -1;
    this.at = (this.at + 1) % this.count;
    // A fresh shuffle each time round, not starting on the track that just played.
    if (this.at === 0 && this.shuffle && this.count > 1) {
      const last = this.order[this.count - 1];
      this.rebuild(undefined);
      if (this.order[0] === last) [this.order[0], this.order[1]] = [this.order[1], this.order[0]];
    }
    return this.current;
  }

  prev(): number {
    if (this.count === 0) return -1;
    this.at = (this.at - 1 + this.count) % this.count;
    return this.current;
  }

  /** Play a chosen track now; the rest of the order carries on from it. */
  jump(index: number): number {
    if (index < 0 || index >= this.count) return this.current;
    if (this.shuffle) this.rebuild(index);
    else this.at = index;
    return this.current;
  }

  /** Switch shuffle on or off without interrupting the current track. */
  setShuffle(on: boolean): void {
    if (on === this.shuffle) return;
    this.shuffle = on;
    this.rebuild(this.current < 0 ? undefined : this.current);
  }

  /** New order; `first` (if given) stays the current track. */
  private rebuild(first: number | undefined): void {
    this.order = Array.from({ length: this.count }, (_, i) => i);
    if (this.shuffle) {
      for (let i = this.count - 1; i > 0; i--) {
        const j = Math.floor(this.rng() * (i + 1));
        [this.order[i], this.order[j]] = [this.order[j], this.order[i]];
      }
      if (first !== undefined) {
        const k = this.order.indexOf(first);
        [this.order[0], this.order[k]] = [this.order[k], this.order[0]];
      }
      this.at = 0;
    } else {
      this.at = first ?? 0;
    }
  }
}
