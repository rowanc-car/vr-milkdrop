/**
 * Headset side of "Stream from PC": finds the PC's sender page by its pairing code, asks to be
 * allowed in, and hands over the screen-and-sound MediaStream the PC then calls with.
 *
 * Only connection setup goes through the PeerJS broker; the picture and sound travel directly
 * between the PC and the headset (WebRTC). Anything that drops is retried every 3 s until
 * disconnect(), except a decision by the person at the PC (Deny, or another headset taking over),
 * which would otherwise ask them again and again.
 */
import { defaultStorage, readItem, writeItem, type StorageLike } from './allowList';
import { BrokerLink, browserPeerFactory, parseSenderMessage } from './peer';
import type { ControlAction, DataConnectionLike, MediaConnectionLike, PeerFactory, PeerLike, SenderMessage } from './peer';
import { formatCode, generateReceiverId, isReceiverId, normaliseCode, peerOptionsFromLocation, senderPeerId } from './pairing';
import { musicOpus, preferCodec } from './sdp';

export type { DataConnectionLike, MediaConnectionLike, PeerLike, PeerErrorLike } from './peer';
export type { StorageLike } from './allowList';

export type ReceiverState = 'idle' | 'connecting' | 'waiting-approval' | 'live' | 'reconnecting' | 'error';

export const RETRY_MS = 3000;
/**
 * How long a step that needs no person may take before starting over. PeerJS never reports a
 * connection that fails before opening, so without this a stuck attempt would wait forever.
 */
export const STALL_MS = 20000;
const ID_KEY = 'vrmd.stream.receiverId';
const CODE_KEY = 'vrmd.stream.lastCode';
const HEADSET_NAME = 'Quest headset';

type StateListener = (state: ReceiverState, detail: string) => void;
type StreamListener = (stream: MediaStream | null) => void;

export class StreamReceiver {
  private _state: ReceiverState = 'idle';
  private detail = '';
  private readonly stateListeners = new Set<StateListener>();
  private readonly streamListeners = new Set<StreamListener>();
  private readonly infoListeners = new Set<(info: { track: string; playing: boolean }) => void>();
  private _info: { track: string; playing: boolean } | null = null;
  private readonly storage: StorageLike;
  private readonly factory: PeerFactory;
  /** Stable across visits, so the PC can remember this headset. */
  private readonly id: string;

  private code: string | null = null;
  private link: BrokerLink | null = null;
  private data: DataConnectionLike | null = null;
  private dataOpen = false;
  private call: MediaConnectionLike | null = null;
  private stream: MediaStream | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  /** Had a picture since connect(): later waits are "reconnecting" rather than "connecting". */
  private wasLive = false;

  constructor(opts: { storage?: StorageLike; createPeer?: (id: string) => PeerLike } = {}) {
    this.storage = opts.storage ?? defaultStorage();
    this.factory = opts.createPeer ?? browserPeerFactory(peerOptionsFromLocation(globalThis.location?.search ?? ''));
    const saved = readItem(this.storage, ID_KEY);
    if (saved && isReceiverId(saved)) {
      this.id = saved;
    } else {
      this.id = generateReceiverId();
      writeItem(this.storage, ID_KEY, this.id);
    }
  }

  get state(): ReceiverState {
    return this._state;
  }

  /** Last code that connected successfully (persisted), for pre-filling the input. */
  get savedCode(): string | null {
    return normaliseCode(readItem(this.storage, CODE_KEY) ?? '');
  }

  /** Start and keep trying (retry every 3 s) until disconnect(). Invalid code → state 'error'. */
  connect(code: string): void {
    this.stop();
    const canonical = normaliseCode(code);
    if (!canonical) {
      this.setState('error', "That code doesn't look right. It's the 8 letters and numbers shown on the PC, like K7QM-2XNP.");
      return;
    }
    this.code = canonical;
    this.wasLive = false;
    this.setState('connecting', `Looking for the PC with code ${formatCode(canonical)}…`);
    this.link = new BrokerLink(
      this.id,
      this.factory,
      {
        ready: () => this.openData(),
        down: (reason) => this.brokerDown(reason),
        call: (call) => this.onCall(call),
        peerError: (type) => this.peerError(type),
      },
      RETRY_MS,
    );
    this.link.start();
  }

  disconnect(): void {
    this.stop();
    this.setState('idle', '');
  }

  /** detail is a short plain-English sentence suitable for showing to the user. */
  onState(cb: StateListener): () => void {
    this.stateListeners.add(cb);
    return () => this.stateListeners.delete(cb);
  }

  /** The live MediaStream, or null when it drops. */
  onStream(cb: StreamListener): () => void {
    this.streamListeners.add(cb);
    return () => this.streamListeners.delete(cb);
  }

  /** Music mode: what the PC says it is playing. Null until it says. */
  get info(): { track: string; playing: boolean } | null {
    return this._info;
  }

  onInfo(cb: (info: { track: string; playing: boolean }) => void): () => void {
    this.infoListeners.add(cb);
    return () => this.infoListeners.delete(cb);
  }

  /** Music mode: ask the PC for the next or previous track, or to play/pause. Ignored when not connected. */
  sendControl(action: ControlAction): void {
    if (!this.data || !this.dataOpen) return;
    try {
      this.data.send({ type: 'control', action });
    } catch (err) {
      console.warn('Stream: control send failed', err);
    }
  }

  // ---- Connecting ----

  private openData(): void {
    const peer = this.link?.current;
    if (!peer || !this.code || this.data) return;
    // JSON rather than PeerJS's default binary packing: the messages are tiny and readable in devtools.
    const conn = peer.connect(senderPeerId(this.code), { reliable: true, serialization: 'json' });
    if (!conn) {
      this.retrySoon(LOST_BROKER);
      return;
    }
    this.data = conn;
    this.dataOpen = false;
    this.scheduleRetry(STALL_MS);
    conn.on('open', () => {
      if (this.data !== conn) return;
      this.dataOpen = true;
      // From here a person may need to decide, which can take as long as it takes.
      this.cancelRetry();
      conn.send({ type: 'hello', name: HEADSET_NAME });
      // Remembered headsets are approved at once; otherwise someone has to click Allow on the PC.
      this.setState('waiting-approval', 'Found the PC. Waiting for someone at the PC to click Allow.');
    });
    conn.on('data', (raw) => {
      if (this.data !== conn) return;
      const msg = parseSenderMessage(raw);
      if (msg) this.onMessage(msg);
    });
    conn.on('close', () => {
      if (this.data !== conn) return;
      this.data = null;
      this.dataOpen = false;
      this.retrySoon('The connection to the PC dropped. Reconnecting…');
    });
    conn.on('error', (err) => console.warn('Stream: data connection error', err?.type, err?.message));
  }

  private onMessage(msg: SenderMessage): void {
    switch (msg.type) {
      case 'info':
        this._info = { track: msg.track, playing: msg.playing };
        for (const cb of this.infoListeners) cb(this._info);
        break;
      case 'approved':
        writeItem(this.storage, CODE_KEY, this.code ?? '');
        if (this.call) break; // the picture overtook the reply
        if (msg.sharing) {
          this.scheduleRetry(STALL_MS);
          this.setState(this.waitingState(), 'Allowed. Waiting for the picture…');
        } else {
          this.cancelRetry();
          this.setState(this.waitingState(), "Connected. The PC isn't sharing its screen yet: click Start sharing on the PC.");
        }
        break;
      case 'stopped':
        // Deliberate: keep the connection and wait for the PC to share again.
        this.cancelRetry();
        this.endCall();
        this.setState(this.waitingState(), 'The PC stopped sharing its screen. Waiting for it to start again.');
        break;
      case 'denied':
        this.giveUp("The PC didn't allow this headset. To try again, choose Stream from PC again and click Allow on the PC.");
        break;
      case 'replaced':
        this.giveUp("Another headset is now showing this PC's screen. Only one can watch at a time.");
        break;
    }
  }

  private onCall(call: MediaConnectionLike): void {
    // Only the PC we asked for may send us a picture.
    if (!this.code || call.peer !== senderPeerId(this.code)) {
      call.close();
      return;
    }
    // A new call replaces the old one (the PC shared something else).
    this.endCall();
    this.call = call;
    this.scheduleRetry(STALL_MS);
    call.on('stream', (stream) => {
      // PeerJS reports the same stream once per track (video, then audio).
      if (this.call !== call || stream === this.stream) return;
      this.cancelRetry();
      this.stream = stream;
      this.wasLive = true;
      this.emitStream(stream);
      this.setState('live', "Showing the PC's screen.");
    });
    call.on('close', () => {
      if (this.call !== call) return;
      this.call = null;
      this.dropStream();
      // Usually the network. If the PC stopped sharing, its 'stopped' message cancels this retry;
      // if it re-shared, the new call does.
      this.setState(this.waitingState(), 'The picture from the PC stopped. Reconnecting…');
      this.scheduleRetry(RETRY_MS);
    });
    call.on('error', (err) => console.warn('Stream: call error', err?.type, err?.message));
    // Receive only. Ask for H264 too, so the Quest's hardware decoder gets used.
    call.answer(undefined, { sdpTransform: (sdp) => musicOpus(preferCodec(sdp, 'H264')) });
  }

  // ---- Trouble ----

  private brokerDown(reason: string): void {
    if (reason === 'browser-incompatible') {
      this.giveUp("This browser can't receive a stream from the PC (it has no WebRTC).");
      return;
    }
    // An open connection doesn't need the broker: leave it (and the picture) running while the
    // link re-registers. Otherwise start over once it has.
    if (this.dataOpen) return;
    this.cancelRetry();
    this.closeConnections();
    this.setState(
      this.waitingState(),
      reason === 'unavailable-id' ? 'This headset is already connected in another browser tab. Retrying…' : LOST_BROKER,
    );
  }

  private peerError(type: string): void {
    if (this.dataOpen || !this.data) return;
    if (type === 'peer-unavailable' && this.code) {
      this.retrySoon(
        `Can't find the PC with code ${formatCode(this.code)}. Check the code, and that the sender page is open on the PC. Trying again…`,
      );
    } else {
      this.retrySoon("Couldn't connect to the PC. Trying again…");
    }
  }

  /** Close what's left of this attempt now and try again in a moment. */
  private retrySoon(detail: string): void {
    this.closeConnections();
    this.setState(this.waitingState(), detail);
    this.scheduleRetry(RETRY_MS);
  }

  /** (Re)arms the one retry timer: when it fires, whatever is left is closed and we start over. */
  private scheduleRetry(ms: number): void {
    this.cancelRetry();
    if (!this.code) return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.closeConnections();
      // A no-op while the broker link is re-registering; it calls openData() itself when ready.
      this.openData();
    }, ms);
  }

  private cancelRetry(): void {
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  /** A decision at the PC: stop retrying, so the PC isn't asked again and again. */
  private giveUp(detail: string): void {
    this.stop();
    this.setState('error', detail);
  }

  private waitingState(): ReceiverState {
    return this.wasLive ? 'reconnecting' : 'connecting';
  }

  // ---- Teardown ----

  private endCall(): void {
    const call = this.call;
    this.call = null;
    call?.close();
    this.dropStream();
  }

  private closeConnections(): void {
    this.endCall();
    const data = this.data;
    this.data = null;
    this.dataOpen = false;
    data?.close();
  }

  private stop(): void {
    this.cancelRetry();
    this.closeConnections();
    const link = this.link;
    this.link = null;
    link?.stop();
    this.code = null;
  }

  // ---- Events ----

  private dropStream(): void {
    if (!this.stream) return;
    this.stream = null;
    this.emitStream(null);
  }

  private emitStream(stream: MediaStream | null): void {
    for (const cb of this.streamListeners) cb(stream);
  }

  private setState(state: ReceiverState, detail: string): void {
    if (state === this._state && detail === this.detail) return;
    this._state = state;
    this.detail = detail;
    for (const cb of this.stateListeners) cb(state, detail);
  }
}

const LOST_BROKER = "Can't reach the connection service. Check the headset's internet connection. Trying again…";
