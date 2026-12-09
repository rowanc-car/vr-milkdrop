import { Playlist } from './Playlist';

interface Track {
  name: string;
  url: string;
  revoke: boolean; // object URL we created and must revoke
}

/**
 * Playback: <audio> → MediaElementAudioSourceNode → AnalyserNode → destination.
 * The AudioContext is created lazily in start(), which must run from a user gesture.
 */
export class AudioEngine {
  private readonly el: HTMLAudioElement;
  private playlist = new Playlist<Track>([]);
  private allTracks: Track[] = [];
  private _context?: AudioContext;
  private _sourceNode?: MediaElementAudioSourceNode;
  private _analyser?: AnalyserNode;
  private trackChangeCbs: Array<(name: string | undefined) => void> = [];
  private errorCbs: Array<(message: string) => void> = [];
  private finished = false; // the last track has played to its end

  constructor() {
    this.el = document.createElement('audio');
    this.el.crossOrigin = 'anonymous';
    this.el.preload = 'auto';
    this.el.addEventListener('ended', () => this.nextTrack());
    this.el.addEventListener('error', () => this.handleMediaError());
  }

  get context(): AudioContext {
    if (!this._context) throw new Error('AudioEngine.start() has not been called');
    return this._context;
  }

  get sourceNode(): AudioNode {
    if (!this._sourceNode) throw new Error('AudioEngine.start() has not been called');
    return this._sourceNode;
  }

  get analyser(): AnalyserNode {
    if (!this._analyser) throw new Error('AudioEngine.start() has not been called');
    return this._analyser;
  }

  get trackCount(): number {
    return this.playlist.length;
  }

  get currentTrackName(): string | undefined {
    return this.playlist.current()?.name;
  }

  get isPlaying(): boolean {
    return !this.el.paused && !this.el.ended;
  }

  setFiles(files: File[]): void {
    this.setTracks(files.map((f) => ({ name: f.name, url: URL.createObjectURL(f), revoke: true })));
  }

  setUrls(urls: string[]): void {
    this.setTracks(urls.map((u) => ({ name: decodeURIComponent(u.split('/').pop() || u), url: u, revoke: false })));
  }

  /** Create/resume the AudioContext and build the graph. Call from a user gesture. */
  async start(): Promise<void> {
    if (!this._context) {
      const ctx = new AudioContext();
      const source = ctx.createMediaElementSource(this.el);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0;
      // The default -100..-30 dB range pins loud, mastered music at the top of the byte scale.
      analyser.minDecibels = -85;
      analyser.maxDecibels = -10;
      source.connect(analyser);
      analyser.connect(ctx.destination);
      this._context = ctx;
      this._sourceNode = source;
      this._analyser = analyser;
    }
    if (this._context.state !== 'running') await this._context.resume();
  }

  async play(): Promise<void> {
    if (!this.playlist.current()) return;
    if (this.finished) {
      // Play after the playlist has ended starts it again from the top.
      this.finished = false;
      this.playlist.restart();
      this.loadCurrent(false);
    }
    try {
      await this.el.play();
    } catch (err) {
      // Decode/format errors are reported through the 'error' event.
      if ((err as DOMException)?.name === 'NotAllowedError') this.emitError('Playback was blocked by the browser.');
    }
  }

  pause(): void {
    this.el.pause();
  }

  togglePlay(): void {
    if (this.isPlaying) this.pause();
    else void this.play();
  }

  /** Go to the next track; at the end of the playlist, stop. */
  nextTrack(): void {
    if (!this.playlist.next()) {
      this.el.pause();
      this.finished = true;
      return;
    }
    // Object URLs are kept until the playlist is replaced, so tracks can be replayed.
    this.loadCurrent(true);
  }

  onTrackChange(cb: (name: string | undefined) => void): void {
    this.trackChangeCbs.push(cb);
  }

  onError(cb: (message: string) => void): void {
    this.errorCbs.push(cb);
  }

  private setTracks(tracks: Track[]): void {
    this.el.pause();
    for (const t of this.allTracks) this.release(t);
    this.allTracks = tracks;
    this.playlist = new Playlist(tracks);
    this.finished = false;
    this.loadCurrent(false);
  }

  private loadCurrent(autoplay: boolean): void {
    const track = this.playlist.current();
    if (track) {
      this.el.src = track.url;
      this.el.load();
      if (autoplay) void this.play();
    } else {
      this.el.removeAttribute('src');
      this.el.load();
    }
    for (const cb of this.trackChangeCbs) cb(track?.name);
  }

  private handleMediaError(): void {
    const track = this.playlist.current();
    if (!track || !this.el.getAttribute('src')) return;
    const started = this._context !== undefined; // user has pressed a start button
    this.emitError(`Couldn't play "${track.name}", skipping it.`);
    this.release(track);
    this.playlist.remove(this.playlist.index);
    this.loadCurrent(started);
  }

  private emitError(message: string): void {
    if (this.errorCbs.length === 0) console.warn(message);
    for (const cb of this.errorCbs) cb(message);
  }

  private release(track: Track | undefined): void {
    if (track?.revoke) {
      URL.revokeObjectURL(track.url);
      track.revoke = false;
    }
  }
}
