/**
 * The 2D start screen: sources (file picker, demo track, microphone, stream from PC), track count,
 * Enter VR / Desktop preview, messages.
 */
export class StartScreen {
  private readonly root: HTMLElement;
  private readonly fileInput: HTMLInputElement;
  private readonly demoButton: HTMLButtonElement;
  private readonly micButton: HTMLButtonElement;
  private readonly streamButton: HTMLButtonElement;
  private readonly streamPanel: HTMLElement;
  private readonly streamCode: HTMLInputElement;
  private readonly streamConnect: HTMLButtonElement;
  private readonly streamStatus: HTMLElement;
  private readonly trackCount: HTMLElement;
  private readonly vrButton: HTMLButtonElement;
  private readonly desktopButton: HTMLButtonElement;
  private readonly message: HTMLElement;
  private tracks = 0;
  private micOn = false;
  private streamLive = false;
  private streamActive = false; // connecting or connected: the button offers to stop
  private busy = false;
  private fatal = false;

  constructor(doc: Document = document) {
    this.root = byId(doc, 'start');
    this.fileInput = byId(doc, 'file-input');
    this.demoButton = byId(doc, 'play-demo');
    this.micButton = byId(doc, 'use-mic');
    this.streamButton = byId(doc, 'use-stream');
    this.streamPanel = byId(doc, 'stream-panel');
    this.streamCode = byId(doc, 'stream-code');
    this.streamConnect = byId(doc, 'stream-connect');
    this.streamStatus = byId(doc, 'stream-status');
    this.streamButton.addEventListener('click', () => {
      const open = this.streamPanel.hidden;
      this.streamPanel.hidden = !open;
      this.streamButton.setAttribute('aria-expanded', String(open));
      if (open) this.streamCode.focus();
    });
    this.trackCount = byId(doc, 'track-count');
    this.vrButton = byId(doc, 'enter-vr');
    this.desktopButton = byId(doc, 'desktop-preview');
    this.message = byId(doc, 'message');
  }

  onFiles(cb: (files: File[]) => void): void {
    this.fileInput.addEventListener('change', () => {
      const files = Array.from(this.fileInput.files ?? []);
      if (files.length > 0) cb(files);
      this.fileInput.value = '';
    });
  }

  onDemo(cb: () => void): void {
    this.demoButton.addEventListener('click', cb);
  }

  /** A toggle: the callback turns the microphone on or off, then reports the outcome with setMicOn(). */
  onMicrophone(cb: () => void): void {
    this.micButton.addEventListener('click', cb);
  }

  /**
   * The Connect button (or Enter in the code box). It is a toggle: `code` is what was typed when
   * asking to connect, or null when asking to stop. Report progress with setStreamStatus().
   */
  onStream(cb: (code: string | null) => void): void {
    const go = (): void => cb(this.streamActive ? null : this.streamCode.value);
    this.streamConnect.addEventListener('click', go);
    this.streamCode.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') go();
    });
  }

  /** Pre-fill the code box (the last code that worked). */
  setStreamCode(code: string): void {
    this.streamCode.value = code;
  }

  /**
   * `active`: trying to connect or connected (the button becomes Stop). `live`: picture arriving,
   * which makes the stream a source on its own.
   */
  setStreamStatus(text: string, active: boolean, live: boolean): void {
    this.streamStatus.textContent = text;
    this.streamActive = active;
    this.streamLive = live;
    this.streamConnect.textContent = active ? 'Stop' : 'Connect';
    this.streamCode.disabled = active;
    this.streamButton.textContent = live ? 'Streaming from PC' : 'Stream from PC';
    if (active) {
      this.streamPanel.hidden = false;
      this.streamButton.setAttribute('aria-expanded', 'true');
    }
    this.refresh();
  }

  onEnterVR(cb: () => void): void {
    this.vrButton.addEventListener('click', cb);
  }

  onDesktopPreview(cb: () => void): void {
    this.desktopButton.addEventListener('click', cb);
  }

  setTrackCount(n: number): void {
    this.tracks = n;
    this.refresh();
  }

  /** The microphone is a source on its own: with it on, starting needs no tracks. */
  setMicOn(on: boolean): void {
    this.micOn = on;
    this.micButton.textContent = on ? 'Microphone on' : 'Use microphone';
    this.micButton.setAttribute('aria-pressed', String(on));
    this.refresh();
  }

  setVRAvailable(on: boolean): void {
    this.vrButton.hidden = !on;
  }

  setBusy(on: boolean): void {
    this.busy = on;
    this.refresh();
  }

  /** Permanently disable starting (e.g. no WebGL 2). */
  setFatal(message: string): void {
    this.fatal = true;
    this.showMessage(message);
    this.refresh();
  }

  showMessage(text: string): void {
    this.message.textContent = text;
  }

  clearMessage(): void {
    this.message.textContent = '';
  }

  show(): void {
    this.root.hidden = false;
  }

  hide(): void {
    this.root.hidden = true;
  }

  private refresh(): void {
    const n = this.tracks;
    this.trackCount.textContent = this.streamLive
      ? 'Source: stream from PC'
      : this.micOn
        ? 'Source: microphone'
        : `${n} track${n === 1 ? '' : 's'}`;
    const disabled = (n === 0 && !this.micOn && !this.streamLive) || this.busy || this.fatal;
    this.vrButton.disabled = disabled;
    this.desktopButton.disabled = disabled;
    // No source changes while starting up (or asking for the microphone), nor when nothing can start.
    this.demoButton.disabled = this.busy || this.fatal;
    this.micButton.disabled = this.busy || this.fatal;
    this.streamConnect.disabled = this.busy || this.fatal;
  }
}

function byId<T extends HTMLElement>(doc: Document, id: string): T {
  const el = doc.getElementById(id);
  if (!el) throw new Error(`StartScreen: missing #${id}`);
  return el as T;
}
