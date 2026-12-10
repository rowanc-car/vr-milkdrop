/**
 * Just enough of PeerJS to test StreamReceiver and StreamSender in Node. Like the real thing,
 * a connection only reports 'close' if it had opened, and destroy() closes every connection.
 */
import type { DataConnectionLike, MediaConnectionLike, PeerLike } from '../../src/stream/peer';

type Handler = (...args: never[]) => void;

class Emitter {
  private handlers = new Map<string, Handler[]>();

  on(event: string, cb: Handler): this {
    this.handlers.set(event, [...(this.handlers.get(event) ?? []), cb]);
    return this;
  }

  emit(event: string, ...args: unknown[]): void {
    for (const cb of this.handlers.get(event) ?? []) (cb as (...a: unknown[]) => void)(...args);
  }
}

export class FakeDataConnection extends Emitter implements DataConnectionLike {
  readonly sent: unknown[] = [];
  isOpen = false;
  closed = false;

  constructor(
    readonly peer: string,
    readonly options?: unknown,
  ) {
    super();
  }

  send(data: unknown): void {
    if (!this.isOpen) throw new Error('not open');
    this.sent.push(data);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    const wasOpen = this.isOpen;
    this.isOpen = false;
    if (wasOpen) this.emit('close');
  }

  // ---- test controls ----

  fireOpen(): void {
    this.isOpen = true;
    this.emit('open');
  }

  receive(data: unknown): void {
    this.emit('data', data);
  }

  types(): string[] {
    return this.sent.map((m) => (m as { type: string }).type);
  }
}

export class FakeMediaConnection extends Emitter implements MediaConnectionLike {
  peerConnection: RTCPeerConnection | null = null;
  isOpen = false;
  closed = false;
  answered = false;
  answerStream: MediaStream | undefined;
  answerOptions: { sdpTransform?: (sdp: string) => string } | undefined;

  constructor(
    readonly peer: string,
    readonly stream?: MediaStream,
    readonly options?: { sdpTransform?: (sdp: string) => string },
  ) {
    super();
  }

  answer(stream?: MediaStream, options?: { sdpTransform?: (sdp: string) => string }): void {
    this.answered = true;
    this.answerStream = stream;
    this.answerOptions = options;
    this.isOpen = true;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    const wasOpen = this.isOpen;
    this.isOpen = false;
    if (wasOpen) this.emit('close');
  }

  // ---- test controls ----

  /** The far end answered (for calls we placed). */
  remoteAnswer(): void {
    this.isOpen = true;
  }
}

export class FakePeer extends Emitter implements PeerLike {
  readonly connections: FakeDataConnection[] = [];
  readonly calls: FakeMediaConnection[] = [];
  destroyed = false;
  reconnects = 0;

  constructor(readonly id: string) {
    super();
  }

  connect(peerId: string, options?: unknown): FakeDataConnection {
    const c = new FakeDataConnection(peerId, options);
    this.connections.push(c);
    return c;
  }

  call(peerId: string, stream: MediaStream, options?: { sdpTransform?: (sdp: string) => string }): FakeMediaConnection {
    const c = new FakeMediaConnection(peerId, stream, options);
    this.calls.push(c);
    return c;
  }

  reconnect(): void {
    this.reconnects++;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.emit('disconnected');
    for (const c of [...this.connections, ...this.calls, ...this.incoming]) c.close();
    this.emit('close');
  }

  // ---- test controls ----

  private readonly incoming: Array<FakeDataConnection | FakeMediaConnection> = [];

  open(): void {
    this.emit('open', this.id);
  }

  fail(type: string): void {
    this.emit('error', { type, message: `fake ${type}` });
  }

  /** A remote peer opens a data connection to us (not yet open). */
  incomingConnection(from: string): FakeDataConnection {
    const c = new FakeDataConnection(from);
    this.incoming.push(c);
    this.emit('connection', c);
    return c;
  }

  incomingCall(from: string): FakeMediaConnection {
    const c = new FakeMediaConnection(from);
    this.incoming.push(c);
    this.emit('call', c);
    return c;
  }
}

/** A createPeer() that records every Peer it makes. */
export function peerFactory(): { create: (id: string) => FakePeer; peers: FakePeer[]; last: () => FakePeer } {
  const peers: FakePeer[] = [];
  return {
    peers,
    create: (id) => {
      const p = new FakePeer(id);
      peers.push(p);
      return p;
    },
    last: () => {
      const p = peers.at(-1);
      if (!p) throw new Error('no peer made yet');
      return p;
    },
  };
}

export function fakeStorage(init: Record<string, string> = {}) {
  const data: Record<string, string> = { ...init };
  return {
    data,
    getItem: (k: string) => (k in data ? data[k] : null),
    setItem: (k: string, v: string) => {
      data[k] = v;
    },
  };
}

/** Stands in for a MediaStream: the stream logic only passes it along. */
export function fakeStream(name = 'stream'): MediaStream {
  return { id: name } as unknown as MediaStream;
}
