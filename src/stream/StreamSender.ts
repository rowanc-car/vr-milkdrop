/**
 * PC side of "Stream from PC": registers the sender page with the broker under its pairing
 * code, lets the person at the PC allow or deny each new headset, and calls the allowed headset
 * with the shared screen and sound.
 *
 * No stream ever goes to a headset that hasn't been allowed: calls are only placed from approve(),
 * after an explicit Allow or a remembered one. One headset watches at a time.
 */
import { AllowList, defaultStorage, readItem, writeItem, type StorageLike } from './allowList';
import { BrokerLink, browserPeerFactory, parseControl, parseHello } from './peer';
import type { ControlAction, DataConnectionLike, MediaConnectionLike, PeerFactory, PeerLike, SenderMessage } from './peer';
import { generateCode, isReceiverId, normaliseCode, peerOptionsFromLocation, senderPeerId } from './pairing';
import { musicOpus, preferCodec } from './sdp';

export type { DataConnectionLike, MediaConnectionLike, PeerLike, PeerErrorLike } from './peer';
export type { StorageLike } from './allowList';

const CODE_KEY = 'vrmd.stream.senderCode';
export const RETRY_MS = 3000;
/** Long enough for a goodbye message ('denied', 'replaced') to arrive before the connection closes. */
export const CLOSE_DELAY_MS = 1000;
/**
 * The browser's default video bitrate cap is a few Mbps, which smears MilkDrop's fine detail.
 * 15 Mbps is plenty for 1080p60 over home Wi-Fi.
 */
export const MAX_VIDEO_BITRATE = 15_000_000;

export interface SenderStatus {
  /** Registration with the broker, which a headset needs in order to find this PC. */
  broker: 'connecting' | 'ready' | 'code-in-use' | 'offline' | 'unsupported';
  /** The allowed headset that's connected now, if any. */
  headset: { name: string; receiving: boolean } | null;
  sharing: boolean;
}

/** A headset waiting for the person at the PC to decide. */
export interface HeadsetRequest {
  readonly id: string;
  readonly name: string;
  allow(): void;
  deny(): void;
}

interface Headset {
  conn: DataConnectionLike;
  name: string;
}

export class StreamSender {
  private readonly storage: StorageLike;
  private readonly factory: PeerFactory;
  private readonly rng: (() => number) | undefined;
  private readonly allowList: AllowList;
  private _code: string;
  private link: BrokerLink | null = null;
  private broker: SenderStatus['broker'] = 'connecting';
  /** Waiting for Allow / Deny, oldest first; only the first is shown. */
  private pending: Headset[] = [];
  private active: Headset | null = null;
  private call: MediaConnectionLike | null = null;
  private receiving = false;
  private stream: MediaStream | null = null;
  private readonly statusListeners = new Set<(s: SenderStatus) => void>();
  private readonly requestListeners = new Set<(r: HeadsetRequest | null) => void>();
  private readonly controlListeners = new Set<(action: ControlAction) => void>();
  private info: { track: string; playing: boolean } | null = null;
  /** The connection behind the request on show, so listeners hear only about changes. */
  private shownConn: DataConnectionLike | null = null;

  constructor(opts: { storage?: StorageLike; createPeer?: (id: string) => PeerLike; rng?: () => number } = {}) {
    this.storage = opts.storage ?? defaultStorage();
    this.factory = opts.createPeer ?? browserPeerFactory(peerOptionsFromLocation(globalThis.location?.search ?? ''));
    this.rng = opts.rng;
    this.allowList = new AllowList(this.storage);
    const saved = normaliseCode(readItem(this.storage, CODE_KEY) ?? '');
    this._code = saved ?? this.freshCode();
  }

  /** The pairing code (canonical, unformatted). Stays the same across visits until newCode(). */
  get code(): string {
    return this._code;
  }

  get status(): SenderStatus {
    return {
      broker: this.broker,
      headset: this.active ? { name: this.active.name, receiving: this.receiving } : null,
      sharing: this.stream !== null,
    };
  }

  start(): void {
    if (this.link) return;
    this.broker = 'connecting';
    this.link = new BrokerLink(
      senderPeerId(this._code),
      this.factory,
      {
        ready: () => this.brokerReady(),
        down: (reason) => this.brokerDown(reason),
        connection: (conn) => this.onConnection(conn),
      },
      RETRY_MS,
    );
    this.link.start();
    this.emitStatus();
  }

  /** Disconnects every headset and leaves the broker. */
  stop(): void {
    this.forgetHeadsets();
    const link = this.link;
    this.link = null;
    link?.stop();
  }

  /** A new code, and every allowed headset forgotten: the way to lock a headset out again. */
  newCode(): void {
    const running = this.link !== null;
    this.stop();
    this.allowList.clear();
    this._code = this.freshCode();
    if (running) this.start();
    else this.emitStatus();
  }

  /** What to send: the shared screen and sound, or null when not sharing. */
  setStream(stream: MediaStream | null): void {
    if (stream === this.stream) return;
    this.stream = stream;
    if (this.active && !stream) this.send(this.active.conn, { type: 'stopped' });
    this.endCall();
    if (stream) this.callActive();
    this.emitStatus();
  }

  onStatus(cb: (s: SenderStatus) => void): () => void {
    this.statusListeners.add(cb);
    return () => this.statusListeners.delete(cb);
  }

  /** The headset waiting for Allow / Deny, or null when there's none (any more). */
  /** Music mode: the headset asked for the next or previous track, or to play/pause. */
  onControl(cb: (action: ControlAction) => void): () => void {
    this.controlListeners.add(cb);
    return () => this.controlListeners.delete(cb);
  }

  /** Music mode: tell the headset what is playing (also sent to a headset that connects later). */
  setInfo(info: { track: string; playing: boolean } | null): void {
    this.info = info;
    if (info && this.active) this.send(this.active.conn, { type: 'info', ...info });
  }

  onRequest(cb: (r: HeadsetRequest | null) => void): () => void {
    this.requestListeners.add(cb);
    return () => this.requestListeners.delete(cb);
  }

  // ---- Headsets ----

  private onConnection(conn: DataConnectionLike): void {
    if (!isReceiverId(conn.peer)) {
      conn.close();
      return;
    }
    conn.on('data', (raw) => {
      const hello = parseHello(raw);
      if (hello) {
        this.onHello(conn, hello.name);
        return;
      }
      // Controls count only from the headset that was allowed and is connected now.
      const action = parseControl(raw);
      if (action && this.active?.conn === conn) for (const cb of this.controlListeners) cb(action);
    });
    conn.on('close', () => this.onClosed(conn));
    conn.on('error', (err) => console.warn('Stream: headset connection error', err?.type, err?.message));
  }

  private onHello(conn: DataConnectionLike, name: string): void {
    if (this.active?.conn === conn) return;
    if (this.allowList.has(conn.peer)) {
      this.approve(conn, name);
      return;
    }
    // A headset that reconnected while waiting replaces its own earlier request.
    const stale = this.pending.filter((h) => h.conn.peer === conn.peer && h.conn !== conn);
    this.pending = [...this.pending.filter((h) => h.conn.peer !== conn.peer), { conn, name }];
    for (const old of stale) old.conn.close();
    this.emitRequest();
  }

  private decide(conn: DataConnectionLike, allow: boolean): void {
    const headset = this.pending.find((h) => h.conn === conn);
    if (!headset) return; // already decided, or gone
    this.pending = this.pending.filter((h) => h !== headset);
    if (allow) {
      this.allowList.add(conn.peer);
      this.approve(conn, headset.name);
    } else {
      this.send(conn, { type: 'denied' });
      closeSoon(conn);
    }
    this.emitRequest();
  }

  /** The only way a headset becomes active, and so the only way one can receive the stream. */
  private approve(conn: DataConnectionLike, name: string): void {
    const old = this.active;
    if (old && old.conn !== conn) {
      this.active = null;
      this.endCall();
      if (old.conn.peer === conn.peer) {
        old.conn.close(); // the same headset, reconnecting
      } else {
        this.send(old.conn, { type: 'replaced' });
        closeSoon(old.conn);
      }
    }
    this.active = { conn, name };
    this.send(conn, { type: 'approved', sharing: this.stream !== null });
    if (this.info) this.send(conn, { type: 'info', ...this.info });
    this.callActive();
    this.emitStatus();
  }

  private onClosed(conn: DataConnectionLike): void {
    if (this.pending.some((h) => h.conn === conn)) {
      this.pending = this.pending.filter((h) => h.conn !== conn);
      this.emitRequest();
    }
    if (this.active?.conn === conn) {
      this.active = null;
      this.endCall();
      this.emitStatus();
    }
  }

  // ---- The picture ----

  private callActive(): void {
    const peer = this.link?.current;
    if (!peer || !this.active || !this.stream || this.call) return;
    // H264 first, so the graphics card does the encoding.
    const call = peer.call(this.active.conn.peer, this.stream, {
      sdpTransform: (sdp) => musicOpus(preferCodec(sdp, 'H264')),
    });
    if (!call) return; // lost the broker; brokerReady() calls again
    this.call = call;
    this.receiving = false;
    let tuned = false;
    call.on('iceStateChanged', (state) => {
      if (this.call !== call) return;
      const connected = state === 'connected' || state === 'completed';
      if (connected && !tuned) {
        tuned = true;
        void raiseVideoBitrate(call.peerConnection, MAX_VIDEO_BITRATE);
      }
      if (connected !== this.receiving) {
        this.receiving = connected;
        this.emitStatus();
      }
    });
    call.on('close', () => {
      if (this.call !== call) return;
      // The headset notices too and reconnects, which calls it again.
      this.call = null;
      this.receiving = false;
      this.emitStatus();
    });
    call.on('error', (err) => console.warn('Stream: call error', err?.type, err?.message));
  }

  private endCall(): void {
    const call = this.call;
    this.call = null;
    this.receiving = false;
    call?.close();
  }

  // ---- Broker ----

  private brokerReady(): void {
    this.broker = 'ready';
    // An allowed headset may have been waiting for the broker in order to be called.
    this.callActive();
    this.emitStatus();
  }

  private brokerDown(reason: string): void {
    this.broker = reason === 'unavailable-id' ? 'code-in-use' : reason === 'browser-incompatible' ? 'unsupported' : 'offline';
    this.emitStatus();
  }

  // ---- Helpers ----

  private forgetHeadsets(): void {
    this.endCall();
    const conns = [...this.pending.map((h) => h.conn), ...(this.active ? [this.active.conn] : [])];
    this.pending = [];
    this.active = null;
    for (const conn of conns) conn.close();
    this.emitRequest();
    this.emitStatus();
  }

  private freshCode(): string {
    const code = generateCode(this.rng);
    writeItem(this.storage, CODE_KEY, code);
    return code;
  }

  private send(conn: DataConnectionLike, msg: SenderMessage): void {
    try {
      conn.send(msg);
    } catch (err) {
      console.warn('Stream: send failed', err);
    }
  }

  private emitStatus(): void {
    const s = this.status;
    for (const cb of this.statusListeners) cb(s);
  }

  private emitRequest(): void {
    const first = this.pending[0] ?? null;
    if ((first?.conn ?? null) === this.shownConn) return;
    this.shownConn = first?.conn ?? null;
    const request: HeadsetRequest | null = first && {
      id: first.conn.peer,
      name: first.name,
      allow: () => this.decide(first.conn, true),
      deny: () => this.decide(first.conn, false),
    };
    for (const cb of this.requestListeners) cb(request);
  }
}

/** Plain English for the sender page's status line. */
export function describeSender(s: SenderStatus): string {
  if (s.broker === 'unsupported') return "This browser can't stream (it has no WebRTC). Use Chrome or Edge.";
  if (s.headset) {
    const { name, receiving } = s.headset;
    if (!s.sharing) return `${name} is connected. Click Start sharing to send it the picture.`;
    return receiving ? `Sending the picture and sound to ${name}.` : `Connecting to ${name}…`;
  }
  switch (s.broker) {
    case 'connecting':
      return 'Connecting to the connection service…';
    case 'code-in-use':
      return 'This code is already in use, probably by this page open in another tab or window. Close the other one, or click New code. Retrying…';
    case 'offline':
      return "Can't reach the connection service. Check this PC's internet connection. Retrying…";
    case 'ready':
      return s.sharing
        ? 'Sharing. Waiting for the headset: choose Stream from PC there and type the code.'
        : 'Ready. Click Start sharing, then type the code in the headset.';
  }
}

/** The parts of RTCPeerConnection that raiseVideoBitrate() needs. */
export interface BitrateTarget {
  getSenders(): Array<{
    readonly track: { readonly kind: string } | null;
    getParameters(): RTCRtpSendParameters;
    setParameters(params: RTCRtpSendParameters): Promise<void>;
  }>;
}

/** Lifts the video sender's bitrate cap. Returns whether it took; failure just leaves the default. */
export async function raiseVideoBitrate(pc: BitrateTarget | null | undefined, bps: number): Promise<boolean> {
  try {
    const sender = pc?.getSenders().find((s) => s.track?.kind === 'video');
    if (!sender || typeof sender.setParameters !== 'function') return false;
    const params = sender.getParameters();
    // The number of encodings can't be changed, only their settings.
    if (!params.encodings?.length) return false;
    for (const encoding of params.encodings) encoding.maxBitrate = bps;
    await sender.setParameters(params);
    return true;
  } catch (err) {
    console.warn("Stream: couldn't raise the video bitrate", err);
    return false;
  }
}

function closeSoon(conn: DataConnectionLike): void {
  setTimeout(() => conn.close(), CLOSE_DELAY_MS);
}
