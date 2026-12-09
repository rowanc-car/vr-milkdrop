/** The 2D start screen: file picker, track count, Enter VR / Desktop preview, messages. */
export class StartScreen {
  private readonly root: HTMLElement;
  private readonly fileInput: HTMLInputElement;
  private readonly trackCount: HTMLElement;
  private readonly vrButton: HTMLButtonElement;
  private readonly desktopButton: HTMLButtonElement;
  private readonly message: HTMLElement;
  private tracks = 0;
  private busy = false;
  private fatal = false;

  constructor(doc: Document = document) {
    this.root = byId(doc, 'start');
    this.fileInput = byId(doc, 'file-input');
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

  onEnterVR(cb: () => void): void {
    this.vrButton.addEventListener('click', cb);
  }

  onDesktopPreview(cb: () => void): void {
    this.desktopButton.addEventListener('click', cb);
  }

  setTrackCount(n: number): void {
    this.tracks = n;
    this.trackCount.textContent = `${n} track${n === 1 ? '' : 's'}`;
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
    const disabled = this.tracks === 0 || this.busy || this.fatal;
    this.vrButton.disabled = disabled;
    this.desktopButton.disabled = disabled;
  }
}

function byId<T extends HTMLElement>(doc: Document, id: string): T {
  const el = doc.getElementById(id);
  if (!el) throw new Error(`StartScreen: missing #${id}`);
  return el as T;
}
