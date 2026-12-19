/**
 * The slice of PeerJS that "Stream from PC" uses, as interfaces, so the sender and receiver logic
 * can be tested in Node with a fake Peer. PeerJS's real classes satisfy them as they are.
 *
 * PeerJS facts this relies on (checked against peerjs 1.5.5):
 * - Every connection has its own RTCPeerConnection; 'close' fires when either end hangs up,
 *   when ICE fails, and when the Peer is destroyed.
 * - A Peer that loses the broker emits 'disconnected' and keeps its peer-to-peer connections;
 *   reconnect() re-registers the same id. A destroyed Peer emits 'close' and can't come back.
 * - Errors about another peer ('peer-unavailable') arrive on the Peer, not on the connection,
 *   and leave the pending connection open forever, so the caller has to close it.
 */
import type { BrokerOptions } from './pairing';

export interface PeerErrorLike {
  type?: string;
  message?: string;
}

export interface DataConnectionLike {
  /** The remote peer's id. */
  readonly peer: string;
  on(event: 'open' | 'close', cb: () => void): unknown;
  on(event: 'data', cb: (data: unknown) => void): unknown;
  on(event: 'error', cb: (err: PeerErrorLike) => void): unknown;
  send(data: unknown): unknown;
  close(): void;
}

export interface MediaConnectionLike {
  readonly peer: string;
  /** Set once the call is negotiating; null after close. */
  readonly peerConnection: RTCPeerConnection | null;
  on(event: 'stream', cb: (stream: MediaStream) => void): unknown;
  on(event: 'close', cb: () => void): unknown;
  on(event: 'error', cb: (err: PeerErrorLike) => void): unknown;
  on(event: 'iceStateChanged', cb: (state: RTCIceConnectionState) => void): unknown;
  answer(stream?: MediaStream, options?: { sdpTransform?: (sdp: string) => string }): void;
  close(): void;
}

export interface PeerLike {
  on(event: 'open', cb: (id: string) => void): unknown;
  on(event: 'connection', cb: (conn: DataConnectionLike) => void): unknown;
  on(event: 'call', cb: (call: MediaConnectionLike) => void): unknown;
  on(event: 'disconnected' | 'close', cb: () => void): unknown;
  on(event: 'error', cb: (err: PeerErrorLike) => void): unknown;
  /** PeerJS returns undefined when the Peer has lost the broker. */
  connect(peerId: string, options?: { reliable?: boolean; serialization?: string }): DataConnectionLike | undefined;
  call(
    peerId: string,
    stream: MediaStream,
    options?: { sdpTransform?: (sdp: string) => string },
  ): MediaConnectionLike | undefined;
  reconnect(): void;
  destroy(): void;
}

export type PeerFactory = (id: string) => PeerLike | Promise<PeerLike>;

/**
 * The real PeerJS, loaded on first use: the main app only pays for it when someone chooses
 * "Stream from PC", and tests never load it.
 */
export function browserPeerFactory(broker: BrokerOptions): PeerFactory {
  return async (id) => {
    const { Peer } = await import('peerjs');
    return new Peer(id, { ...broker, debug: 1 });
  };
}

// ---- Messages on the data connection (JSON) ----

/** Headset → PC. */
export interface HelloMessage {
  type: 'hello';
  name: string;
}

/** PC → headset. */
export type SenderMessage =
  /** sharing: whether a call with the picture follows now, or once the PC starts sharing. */
  | { type: 'approved'; sharing: boolean }
  | { type: 'denied' }
  /** The PC stopped sharing; the connection stays up for when it starts again. */
  | { type: 'stopped' }
  /** Another headset took over: only one watches at a time. */
  | { type: 'replaced' }
  /** Music mode: what the PC is playing, for the headset's menu. */
  | { type: 'info'; track: string; playing: boolean };

const SENDER_TYPES = new Set(['approved', 'denied', 'stopped', 'replaced', 'info']);

export function parseSenderMessage(data: unknown): SenderMessage | null {
  if (typeof data !== 'object' || data === null) return null;
  const { type, sharing } = data as { type?: unknown; sharing?: unknown };
  if (typeof type !== 'string' || !SENDER_TYPES.has(type)) return null;
  if (type === 'approved') return { type, sharing: sharing !== false };
  if (type === 'info') {
    const { track, playing } = data as { track?: unknown; playing?: unknown };
    return { type, track: typeof track === 'string' ? track.slice(0, 200) : '', playing: playing === true };
  }
  return { type } as SenderMessage;
}

/** What a headset may ask of a PC that is playing music for it. */
export const CONTROL_ACTIONS = ['next', 'prev', 'toggle'] as const;
export type ControlAction = (typeof CONTROL_ACTIONS)[number];

/** A control message from the headset, or null for anything else. */
export function parseControl(data: unknown): ControlAction | null {
  if (typeof data !== 'object' || data === null) return null;
  const { type, action } = data as { type?: unknown; action?: unknown };
  if (type !== 'control') return null;
  return (CONTROL_ACTIONS as readonly unknown[]).includes(action) ? (action as ControlAction) : null;
}

/** The headset's name as the PC will show it: plain text, short, never empty. */
export function parseHello(data: unknown): HelloMessage | null {
  if (typeof data !== 'object' || data === null) return null;
  const { type, name } = data as { type?: unknown; name?: unknown };
  if (type !== 'hello') return null;
  const clean = typeof name === 'string' ? name.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 40) : '';
  return { type, name: clean || 'A headset' };
}

// ---- Staying registered with the broker ----

export interface BrokerLinkEvents {
  /** Registered with the broker (again): connections can be made. */
  ready(peer: PeerLike): void;
  /**
   * Not registered: `reason` is a PeerJS error type ('network', 'unavailable-id', ...),
   * 'disconnected', or 'load-failed' (PeerJS itself didn't load). The link retries on its own,
   * except after 'browser-incompatible'.
   */
  down(reason: string): void;
  connection?(conn: DataConnectionLike): void;
  call?(call: MediaConnectionLike): void;
  /** An error about another peer ('peer-unavailable', 'webrtc'); this Peer is still fine. */
  peerError?(type: string): void;
}

/** Errors that concern a connection to another peer, not our own registration. */
const REMOTE_ERRORS = new Set(['peer-unavailable', 'webrtc']);

/**
 * Keeps one Peer registered under a fixed id. A dropped broker connection is re-registered with
 * reconnect(), which keeps live peer-to-peer connections (and so the picture) going; a destroyed
 * Peer is replaced with a new one. Both retry every `retryMs` until stop().
 */
export class BrokerLink {
  private peer: PeerLike | null = null;
  private ready = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running = false;
  /** The last broker error since the last 'open', so 'disconnected' can report the real cause. */
  private lastError: string | null = null;

  constructor(
    private readonly id: string,
    private readonly factory: PeerFactory,
    private readonly events: BrokerLinkEvents,
    private readonly retryMs = 3000,
  ) {}

  /** The registered Peer, or null while (re)connecting to the broker. */
  get current(): PeerLike | null {
    return this.ready ? this.peer : null;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.create();
  }

  /** Destroys the Peer, which closes all of its connections. */
  stop(): void {
    this.running = false;
    this.clearTimer();
    const peer = this.peer;
    this.peer = null;
    this.ready = false;
    peer?.destroy();
  }

  private create(): void {
    this.clearTimer();
    let made: PeerLike | Promise<PeerLike>;
    try {
      made = this.factory(this.id);
    } catch (err) {
      this.loadFailed(err);
      return;
    }
    if (made instanceof Promise) {
      made.then(
        (peer) => {
          if (this.running && !this.peer) this.adopt(peer);
          else peer.destroy();
        },
        (err) => this.running && this.loadFailed(err),
      );
    } else {
      this.adopt(made);
    }
  }

  private loadFailed(err: unknown): void {
    console.warn('Stream: PeerJS failed to load', err);
    this.events.down('load-failed');
    this.schedule(() => this.create());
  }

  private adopt(peer: PeerLike): void {
    this.peer = peer;
    this.ready = false;
    this.lastError = null;
    const mine = () => this.peer === peer;

    peer.on('open', () => {
      if (!mine()) return;
      this.ready = true;
      this.lastError = null;
      this.events.ready(peer);
    });
    peer.on('connection', (conn) => {
      if (mine() && this.events.connection) this.events.connection(conn);
      else conn.close();
    });
    peer.on('call', (call) => {
      if (mine() && this.events.call) this.events.call(call);
      else call.close();
    });
    peer.on('error', (err) => {
      if (!mine()) return;
      const type = err?.type ?? 'unknown';
      if (REMOTE_ERRORS.has(type)) {
        this.events.peerError?.(type);
        return;
      }
      console.warn('Stream: broker error', type, err?.message);
      this.lastError = type;
      if (type === 'browser-incompatible') {
        this.running = false;
        this.clearTimer();
      }
      this.events.down(type);
    });
    peer.on('disconnected', () => {
      if (!mine()) return;
      this.ready = false;
      if (!this.lastError) this.events.down('disconnected');
      // Re-register under the same id; live connections carry on meanwhile.
      this.schedule(() => {
        if (!mine()) return;
        try {
          peer.reconnect();
        } catch {
          this.replace();
        }
      });
    });
    peer.on('close', () => {
      if (!mine()) return;
      this.peer = null;
      this.ready = false;
      if (!this.lastError) this.events.down('disconnected');
      this.schedule(() => this.create());
    });
  }

  private replace(): void {
    const old = this.peer;
    this.peer = null;
    this.ready = false;
    old?.destroy();
    this.create();
  }

  private schedule(fn: () => void): void {
    this.clearTimer();
    if (!this.running) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      if (this.running) fn();
    }, this.retryMs);
  }

  private clearTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }
}
