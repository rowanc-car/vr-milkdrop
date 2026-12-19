/**
 * PC side of music-folder mode: plays the chosen folder's files and offers the sound as a
 * MediaStream for StreamSender. Nothing is heard on the PC unless `playLocally` is on.
 * Thin browser glue around MusicQueue (the tested part).
 */
import { MusicQueue, musicFiles, trackFolder, trackTitle } from './musicQueue';

export interface MusicState {
  tracks: ReadonlyArray<{ title: string; folder: string }>;
  current: number; // index into tracks, -1 when empty
  /** The person wants music (Play is pressed). It may still be waiting for a listener. */
  wantPlaying: boolean;
  /** Sound is actually running. */
  playing: boolean;
  message: string;
}

export class MusicSource {
  private readonly el = new Audio();
  private readonly queue = new MusicQueue();
  private ctx?: AudioContext;
  private out?: MediaStreamAudioDestinationNode;
  private local?: GainNode;
  private files: File[] = [];
  private tracks: Array<{ title: string; folder: string }> = [];
  private url: string | null = null;
  private wantPlaying = true;
  private listening = false; // a headset is receiving
  private playLocally = false;
  private failures = 0; // tracks in a row that wouldn't play
  private message = '';
  private readonly listeners = new Set<(s: MusicState) => void>();

  constructor() {
    this.el.preload = 'auto';
    this.el.addEventListener('ended', () => this.step(1));
    this.el.addEventListener('playing', () => {
      this.failures = 0;
      this.emit();
    });
    this.el.addEventListener('pause', () => this.emit());
    this.el.addEventListener('error', () => this.onError());
  }

  /** The sound, for StreamSender.setStream(). Null until a folder with music has been chosen. */
  get stream(): MediaStream | null {
    return this.tracks.length > 0 && this.out ? this.out.stream : null;
  }

  get state(): MusicState {
    return {
      tracks: this.tracks,
      current: this.queue.current,
      wantPlaying: this.wantPlaying,
      playing: !this.el.paused && !this.el.ended,
      message: this.message,
    };
  }

  onChange(cb: (s: MusicState) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  /** Call from the folder picker's change event (a user gesture: the AudioContext needs one). */
  setFolder(picked: readonly File[]): void {
    this.ensureGraph();
    this.files = musicFiles(picked);
    this.tracks = this.files.map((f) => ({ title: trackTitle(f), folder: trackFolder(f) }));
    this.queue.setCount(this.files.length);
    this.failures = 0;
    this.message = this.files.length === 0 ? 'No music files were found in that folder.' : '';
    this.load();
  }

  /** A headset started or stopped receiving. Music only runs while someone can hear it. */
  setListening(on: boolean): void {
    if (on === this.listening) return;
    this.listening = on;
    this.sync();
  }

  setPlayLocally(on: boolean): void {
    this.playLocally = on;
    if (this.local) this.local.gain.value = on ? 1 : 0;
    this.sync();
  }

  setShuffle(on: boolean): void {
    this.queue.setShuffle(on);
  }

  toggle(): void {
    this.wantPlaying = !this.wantPlaying;
    this.sync();
  }

  next(): void {
    this.step(1);
  }

  prev(): void {
    // Like every player: back goes to the start of this track first.
    if (this.el.currentTime > 3) {
      this.el.currentTime = 0;
      return;
    }
    this.step(-1);
  }

  jump(index: number): void {
    this.queue.jump(index);
    this.wantPlaying = true;
    this.load();
  }

  private step(dir: 1 | -1): void {
    if (dir > 0) this.queue.next();
    else this.queue.prev();
    this.load();
  }

  private ensureGraph(): void {
    if (this.ctx) return;
    const ctx = new AudioContext();
    const source = ctx.createMediaElementSource(this.el);
    const out = ctx.createMediaStreamDestination();
    const local = ctx.createGain();
    local.gain.value = this.playLocally ? 1 : 0;
    source.connect(out); // to the headset
    source.connect(local);
    local.connect(ctx.destination); // to this PC's speakers, when asked
    this.ctx = ctx;
    this.out = out;
    this.local = local;
  }

  private load(): void {
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = null;
    const file = this.files[this.queue.current];
    if (!file) {
      this.el.removeAttribute('src');
      this.el.load();
      this.emit();
      return;
    }
    this.url = URL.createObjectURL(file);
    this.el.src = this.url;
    this.sync();
  }

  /** Play exactly when the person wants music and someone can hear it. */
  private sync(): void {
    const should = this.wantPlaying && (this.listening || this.playLocally) && this.files.length > 0;
    if (should) {
      void this.ctx?.resume();
      void this.el.play().catch(() => {}); // failures arrive through the error event
    } else {
      this.el.pause();
    }
    this.emit();
  }

  private onError(): void {
    if (!this.el.getAttribute('src')) return;
    const bad = this.tracks[this.queue.current]?.title ?? 'a track';
    this.failures++;
    if (this.failures >= this.files.length) {
      // Nothing in the folder plays: stop instead of spinning through it for ever.
      this.wantPlaying = false;
      this.message = "None of these files could be played. This browser can't read their format.";
      this.el.pause();
      this.emit();
      return;
    }
    this.message = `Couldn't play “${bad}”, skipped it.`;
    this.step(1);
  }

  private emit(): void {
    const s = this.state;
    for (const cb of this.listeners) cb(s);
  }
}
