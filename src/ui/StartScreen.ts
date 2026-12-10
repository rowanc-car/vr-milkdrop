/**
 * The 2D start screen: sources (file picker, demo track, microphone), track count,
 * Enter VR / Desktop preview, messages.
 */
export class StartScreen {
  private readonly root: HTMLElement;
  private readonly fileInput: HTMLInputElement;
  private readonly demoButton: HTMLButtonElement;
  private readonly micButton: HTMLButtonElement;
  private readonly trackCount: HTMLElement;
  private readonly vrButton: HTMLButtonElement;
  private readonly desktopButton: HTMLButtonElement;
  private readonly message: HTMLElement;
  private tracks = 0;
  private micOn = false;
  private busy = false;
  private fatal = false;

  constructor(doc: Document = document) {
    this.root = byId(doc, 'start');
    this.fileInput = byId(doc, 'file-input');
    this.demoButton = byId(doc, 'play-demo');
    this.micButton = byId(doc, 'use-mic');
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
    this.trackCount.textContent = this.micOn ? 'Source: microphone' : `${n} track${n === 1 ? '' : 's'}`;
    const disabled = (n === 0 && !this.micOn) || this.busy || this.fatal;
    this.vrButton.disabled = disabled;
    this.desktopButton.disabled = disabled;
    // No source changes while starting up (or asking for the microphone), nor when nothing can start.
    this.demoButton.disabled = this.busy || this.fatal;
    this.micButton.disabled = this.busy || this.fatal;
  }
}

function byId<T extends HTMLElement>(doc: Document, id: string): T {
  const el = doc.getElementById(id);
  if (!el) throw new Error(`StartScreen: missing #${id}`);
  return el as T;
}
