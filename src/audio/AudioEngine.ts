import { micErrorMessage, NO_MIC_API } from './micErrors';
import { Playlist } from './Playlist';

interface Track {
  name: string;
  url: string;
  revoke: boolean; // object URL we created and must revoke
}

/** Where the sound comes from: the playlist, or live input from the microphone. */
export type AudioSource = 'files' | 'mic' | 'stream';

interface Mic {
  stream: MediaStream;
  node?: MediaStreamAudioSourceNode; // absent when a PC stream carries no sound
  /** 'stream' = sound arriving from the PC; its tracks belong to the connection, not to us. */
  kind: 'mic' | 'stream';
  pump?: HTMLAudioElement;
}

const MIC_TRACK_NAME = 'Microphone';
const STREAM_TRACK_NAME = 'Streaming from PC';

// Browser voice processing is built for speech: echo cancellation and noise suppression treat music
// as noise to remove, and auto gain flattens the dynamics the beat detection looks for.
const MIC_CONSTRAINTS: MediaStreamConstraints = {
  audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
};

/**
 * Sources and analysis. Every source feeds one GainNode "tap"; the visuals read only the tap.
 *
 *   <audio> → MediaElementSource ─┬─→ destination            (heard)
 *                                 └─→ tap ─→ AnalyserNode     (analysis only, a dead end)
 *   microphone → MediaStreamSource ─→ tap                     (never to destination: no feedback)
 *
 * The AudioContext is created lazily in start(), which must run from a user gesture.
 */
export class AudioEngine {
  private readonly el: HTMLAudioElement;
  private playlist = new Playlist<Track>([]);
  private allTracks: Track[] = [];
  private _context?: AudioContext;
  private _tap?: GainNode;
  private _analyser?: AnalyserNode;
  private mic?: Mic;
  private micRequest = 0; // bumped to cancel a useMicrophone() still waiting on the permission prompt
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

  /** The tap that carries whichever source is active (Butterchurn connects here). */
  get sourceNode(): AudioNode {
    if (!this._tap) throw new Error('AudioEngine.start() has not been called');
    return this._tap;
  }

  get analyser(): AnalyserNode {
    if (!this._analyser) throw new Error('AudioEngine.start() has not been called');
    return this._analyser;
  }

  get trackCount(): number {
    return this.playlist.length;
  }

  get source(): AudioSource {
    return this.mic ? this.mic.kind : 'files';
  }

  get currentTrackName(): string | undefined {
    if (this.mic) return this.mic.kind === 'mic' ? MIC_TRACK_NAME : STREAM_TRACK_NAME;
    return this.playlist.current()?.name;
  }

  get isPlaying(): boolean {
    if (this.mic) return true; // live input is always "playing"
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
      const element = ctx.createMediaElementSource(this.el);
      const tap = ctx.createGain();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0;
      // The default -100..-30 dB range pins loud, mastered music at the top of the byte scale.
      analyser.minDecibels = -85;
      analyser.maxDecibels = -10;
      element.connect(ctx.destination);
      element.connect(tap);
      // Nothing after the tap reaches the speakers, so a microphone on it can't feed back.
      // (An analyser with no outputs is still processed: browsers pull it themselves.)
      tap.connect(analyser);
      this._context = ctx;
      this._tap = tap;
      this._analyser = analyser;
    }
    if (this._context.state !== 'running') await this._context.resume();
  }

  /**
   * Switch to live input from the microphone; file playback pauses. Call start() first.
   * Failures (permission refused, no microphone) are reported through onError and leave the files
   * as the source, so check `source` afterwards.
   */
  async useMicrophone(): Promise<void> {
    const ctx = this.context;
    if (this.mic) return;
    const request = ++this.micRequest;
    const media = navigator.mediaDevices as MediaDevices | undefined;
    if (!media?.getUserMedia) {
      this.emitError(NO_MIC_API);
      return;
    }
    let stream: MediaStream;
    try {
      stream = await media.getUserMedia(MIC_CONSTRAINTS);
    } catch (err) {
      if (request === this.micRequest) this.emitError(micErrorMessage(err));
      return;
    }
    if (request !== this.micRequest) {
      // Files were picked, or stopMicrophone() called, while the permission prompt was up.
      stopTracks(stream);
      return;
    }
    let node: MediaStreamAudioSourceNode;
    try {
      node = ctx.createMediaStreamSource(stream);
    } catch (err) {
      stopTracks(stream);
      this.emitError(micErrorMessage(err));
      return;
    }
    node.connect(this.sourceNode);
    this.el.pause();
    this.mic = { stream, node, kind: 'mic' };
  }

  /**
   * Analyse the sound of a stream from the PC (see src/stream). Call start() first.
   * `audible` false (a shared screen): like the microphone it is not played here, because the music
   * is already playing in the room. `audible` true (the PC is sending a music folder): it is also
   * played in the headset, which is the only place it can be heard.
   * `null` (or stopMicrophone()) returns to the files.
   */
  useStream(stream: MediaStream | null, audible = false): void {
    this.stopMicrophone();
    if (!stream) return;
    const ctx = this.context;
    let node: MediaStreamAudioSourceNode | undefined;
    let pump: HTMLAudioElement | undefined;
    if (stream.getAudioTracks().length > 0) {
      // Chrome only feeds a remote WebRTC stream into Web Audio while a media element is also
      // consuming it, so a muted element pulls it along.
      pump = document.createElement('audio');
      pump.muted = true;
      pump.srcObject = stream;
      void pump.play().catch(() => {});
      node = ctx.createMediaStreamSource(stream);
      node.connect(this.sourceNode);
      if (audible) node.connect(ctx.destination);
    }
    this.el.pause();
    this.mic = { stream, node, kind: 'stream', pump };
  }

  /** Back to the files as the source (paused). Releases the microphone. */
  stopMicrophone(): void {
    this.micRequest++;
    const mic = this.mic;
    if (!mic) return;
    this.mic = undefined;
    mic.node?.disconnect();
    if (mic.pump) {
      mic.pump.pause();
      mic.pump.srcObject = null;
    }
    if (mic.kind === 'mic') stopTracks(mic.stream);
  }

  async play(): Promise<void> {
    if (this.mic) return; // live input: there is nothing to start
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
    if (this.mic) return;
    if (this.isPlaying) this.pause();
    else void this.play();
  }

  /** Go to the next track; at the end of the playlist, stop. */
  nextTrack(): void {
    if (this.mic) return;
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
    this.stopMicrophone(); // picking music means "play this"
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

function stopTracks(stream: MediaStream): void {
  for (const track of stream.getTracks()) track.stop();
}
