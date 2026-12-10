/**
 * Just enough of <audio>, the Web Audio graph and getUserMedia to test AudioEngine in Node.
 * Nodes record what they are connected to, so tests can check where sound can and cannot go.
 */

export class FakeNode {
  readonly outputs: FakeNode[] = [];
  disconnected = false;

  constructor(readonly kind: string) {}

  connect(target: FakeNode): FakeNode {
    this.outputs.push(target);
    return target;
  }

  disconnect(): void {
    this.outputs.length = 0;
    this.disconnected = true;
  }
}

export class FakeAnalyser extends FakeNode {
  fftSize = 2048;
  smoothingTimeConstant = 0.8;
  minDecibels = -100;
  maxDecibels = -30;

  constructor() {
    super('analyser');
  }
}

export class FakeAudioContext {
  static last: FakeAudioContext | undefined;
  readonly destination = new FakeNode('destination');
  readonly created: FakeNode[] = [];
  state = 'suspended';
  failStreamSource: Error | undefined;

  constructor() {
    FakeAudioContext.last = this;
  }

  async resume(): Promise<void> {
    this.state = 'running';
  }

  createMediaElementSource(): FakeNode {
    return this.make(new FakeNode('element'));
  }

  createGain(): FakeNode {
    return this.make(new FakeNode('gain'));
  }

  createAnalyser(): FakeAnalyser {
    return this.make(new FakeAnalyser());
  }

  createMediaStreamSource(): FakeNode {
    if (this.failStreamSource) throw this.failStreamSource;
    return this.make(new FakeNode('mic'));
  }

  nodes(kind: string): FakeNode[] {
    return this.created.filter((n) => n.kind === kind);
  }

  private make<T extends FakeNode>(node: T): T {
    this.created.push(node);
    return node;
  }
}

export class FakeAudioElement {
  crossOrigin: string | null = null;
  preload = '';
  paused = true;
  ended = false;
  playCalls = 0;
  private attrs = new Map<string, string>();
  private listeners = new Map<string, Array<() => void>>();

  get src(): string {
    return this.attrs.get('src') ?? '';
  }

  set src(v: string) {
    this.attrs.set('src', v);
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }

  removeAttribute(name: string): void {
    this.attrs.delete(name);
  }

  addEventListener(type: string, cb: () => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), cb]);
  }

  dispatch(type: string): void {
    for (const cb of this.listeners.get(type) ?? []) cb();
  }

  load(): void {
    this.paused = true;
  }

  async play(): Promise<void> {
    this.playCalls++;
    this.paused = false;
  }

  pause(): void {
    this.paused = true;
  }
}

export class FakeTrack {
  stopped = false;

  stop(): void {
    this.stopped = true;
  }
}

export class FakeStream {
  readonly tracks = [new FakeTrack()];

  getTracks(): FakeTrack[] {
    return this.tracks;
  }
}

/** getUserMedia whose result each test decides: resolve/reject the pending call, or answer at once. */
export class FakeMediaDevices {
  readonly calls: unknown[] = [];
  private pending: Array<{ resolve: (s: FakeStream) => void; reject: (e: unknown) => void }> = [];
  mode: 'grant' | 'deny' | 'wait' = 'grant';
  denyWith: unknown = Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' });
  readonly streams: FakeStream[] = [];

  getUserMedia = (constraints: unknown): Promise<FakeStream> => {
    this.calls.push(constraints);
    if (this.mode === 'deny') return Promise.reject(this.denyWith);
    if (this.mode === 'grant') return Promise.resolve(this.stream());
    return new Promise((resolve, reject) => this.pending.push({ resolve, reject }));
  };

  /** Answer the oldest waiting call with a new stream, which is returned. */
  grantPending(): FakeStream {
    const stream = this.stream();
    this.pending.shift()?.resolve(stream);
    return stream;
  }

  private stream(): FakeStream {
    const s = new FakeStream();
    this.streams.push(s);
    return s;
  }
}
