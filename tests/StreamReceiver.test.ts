import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RETRY_MS, STALL_MS, StreamReceiver, type ReceiverState } from '../src/stream/StreamReceiver';
import { isReceiverId } from '../src/stream/pairing';
import { fakeStorage, fakeStream, peerFactory, type FakeDataConnection, type FakePeer } from './helpers/fakePeer';

const CODE = 'K7QM2XNP';
const SENDER = 'vrmd-s-K7QM2XNP';

function setup(storage = fakeStorage()) {
  const factory = peerFactory();
  const receiver = new StreamReceiver({ storage, createPeer: factory.create });
  const states: Array<[ReceiverState, string]> = [];
  const streams: Array<MediaStream | null> = [];
  receiver.onState((s, d) => states.push([s, d]));
  receiver.onStream((s) => streams.push(s));
  const lastState = () => states.at(-1);
  return { receiver, factory, storage, states, streams, lastState };
}

/** connect(), the broker answers, the PC's data connection opens. */
function connectToPC(t: ReturnType<typeof setup>, code = CODE): { peer: FakePeer; data: FakeDataConnection } {
  t.receiver.connect(code);
  const peer = t.factory.last();
  peer.open();
  const data = peer.connections.at(-1)!;
  data.fireOpen();
  return { peer, data };
}

/** All the way to a live picture. */
function goLive(t: ReturnType<typeof setup>) {
  const { peer, data } = connectToPC(t);
  data.receive({ type: 'approved', sharing: true });
  const call = peer.incomingCall(SENDER);
  const stream = fakeStream('pc');
  call.emit('stream', stream);
  return { peer, data, call, stream };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('StreamReceiver identity', () => {
  it('has a stable random id, kept in storage', () => {
    const storage = fakeStorage();
    const a = setup(storage);
    a.receiver.connect(CODE);
    const id = a.factory.last().id;
    expect(isReceiverId(id)).toBe(true);
    expect(storage.data['vrmd.stream.receiverId']).toBe(id);

    const b = setup(storage);
    b.receiver.connect(CODE);
    expect(b.factory.last().id).toBe(id);
  });

  it('replaces a corrupt stored id', () => {
    const storage = fakeStorage({ 'vrmd.stream.receiverId': 'hacked' });
    const t = setup(storage);
    t.receiver.connect(CODE);
    expect(isReceiverId(t.factory.last().id)).toBe(true);
  });

  it('starts idle with no saved code', () => {
    const t = setup();
    expect(t.receiver.state).toBe('idle');
    expect(t.receiver.savedCode).toBeNull();
  });
});

describe('StreamReceiver connecting', () => {
  it('rejects an invalid code without touching the network', () => {
    const t = setup();
    t.receiver.connect('K7QM-2XN');
    expect(t.receiver.state).toBe('error');
    expect(t.lastState()?.[1]).toMatch(/doesn't look right/);
    expect(t.factory.peers).toHaveLength(0);
  });

  it('connects to the sender id for the code, however it was typed, and says hello', () => {
    const t = setup();
    t.receiver.connect(' k7qm-2xnp ');
    expect(t.receiver.state).toBe('connecting');
    expect(t.lastState()?.[1]).toContain('K7QM-2XNP');
    const peer = t.factory.last();
    expect(peer.connections).toHaveLength(0); // waits for the broker
    peer.open();
    const data = peer.connections[0];
    expect(data.peer).toBe(SENDER);
    expect(data.options).toMatchObject({ reliable: true, serialization: 'json' });
    data.fireOpen();
    expect(data.sent).toEqual([{ type: 'hello', name: 'Quest headset' }]);
    expect(t.receiver.state).toBe('waiting-approval');
    expect(t.lastState()?.[1]).toMatch(/Allow/);
  });

  it('waits for a person at the PC as long as it takes', () => {
    const t = setup();
    const { peer } = connectToPC(t);
    vi.advanceTimersByTime(10 * 60_000);
    expect(t.receiver.state).toBe('waiting-approval');
    expect(peer.connections).toHaveLength(1);
  });

  it('when allowed, answers the call without sending media and emits the stream once', () => {
    const t = setup();
    const { peer, data } = connectToPC(t);
    data.receive({ type: 'approved', sharing: true });
    expect(t.lastState()?.[1]).toMatch(/Waiting for the picture/);
    expect(t.receiver.savedCode).toBe(CODE);

    const call = peer.incomingCall(SENDER);
    expect(call.answered).toBe(true);
    expect(call.answerStream).toBeUndefined();
    const transformed = call.answerOptions?.sdpTransform?.('m=video 9 UDP/TLS/RTP/SAVPF 96 102\r\na=rtpmap:96 VP8/90000\r\na=rtpmap:102 H264/90000\r\n');
    expect(transformed).toContain('SAVPF 102 96');

    const stream = fakeStream();
    call.emit('stream', stream);
    call.emit('stream', stream); // PeerJS repeats it per track
    expect(t.streams).toEqual([stream]);
    expect(t.receiver.state).toBe('live');
  });

  it('accepts the picture even if it overtakes the approval message', () => {
    const t = setup();
    const { peer, data } = connectToPC(t);
    const call = peer.incomingCall(SENDER);
    const stream = fakeStream();
    call.emit('stream', stream);
    data.receive({ type: 'approved', sharing: true });
    expect(t.receiver.state).toBe('live');
    expect(t.streams).toEqual([stream]);
  });

  it('refuses calls from anyone but the PC it asked for', () => {
    const t = setup();
    const { peer, data } = connectToPC(t);
    data.receive({ type: 'approved', sharing: true });
    const stranger = peer.incomingCall('vrmd-s-AAAAAAAA');
    expect(stranger.answered).toBe(false);
    expect(stranger.closed).toBe(true);
    expect(t.streams).toEqual([]);
  });

  it('ignores junk messages', () => {
    const t = setup();
    const { data } = connectToPC(t);
    data.receive('approved');
    data.receive({ type: 'launch-missiles' });
    data.receive(null);
    expect(t.receiver.state).toBe('waiting-approval');
  });

  it('allowed while the PC is not sharing yet: says so and waits without retrying', () => {
    const t = setup();
    const { peer, data } = connectToPC(t);
    data.receive({ type: 'approved', sharing: false });
    expect(t.receiver.state).toBe('connecting');
    expect(t.lastState()?.[1]).toMatch(/isn't sharing/);
    vi.advanceTimersByTime(STALL_MS * 3);
    expect(peer.connections).toHaveLength(1);
    expect(data.closed).toBe(false);
  });

  it('accepts a remembered code from earlier and pre-fills it', () => {
    const storage = fakeStorage({ 'vrmd.stream.lastCode': 'K7QM2XNP' });
    expect(setup(storage).receiver.savedCode).toBe(CODE);
    expect(setup(fakeStorage({ 'vrmd.stream.lastCode': 'garbage' })).receiver.savedCode).toBeNull();
  });
});

describe('StreamReceiver retrying', () => {
  it("retries every 3 s on the same Peer while the PC can't be found", () => {
    const t = setup();
    t.receiver.connect(CODE);
    const peer = t.factory.last();
    peer.open();
    peer.fail('peer-unavailable');
    expect(t.receiver.state).toBe('connecting');
    expect(t.lastState()?.[1]).toMatch(/Can't find the PC with code K7QM-2XNP/);
    expect(peer.connections[0].closed).toBe(true);

    vi.advanceTimersByTime(RETRY_MS - 1);
    expect(peer.connections).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(peer.connections).toHaveLength(2);
    expect(peer.connections[1].peer).toBe(SENDER);
    peer.fail('peer-unavailable');
    vi.advanceTimersByTime(RETRY_MS);
    expect(peer.connections).toHaveLength(3);
    expect(t.factory.peers).toHaveLength(1);
  });

  it('starts over if a connection never opens (PeerJS never reports that)', () => {
    const t = setup();
    t.receiver.connect(CODE);
    const peer = t.factory.last();
    peer.open();
    vi.advanceTimersByTime(STALL_MS - 1);
    expect(peer.connections).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(peer.connections[0].closed).toBe(true);
    expect(peer.connections).toHaveLength(2);
  });

  it('starts over if an allowed call never brings a picture', () => {
    const t = setup();
    const { peer, data } = connectToPC(t);
    data.receive({ type: 'approved', sharing: true });
    const call = peer.incomingCall(SENDER);
    vi.advanceTimersByTime(STALL_MS);
    expect(call.closed).toBe(true);
    expect(data.closed).toBe(true);
    expect(peer.connections).toHaveLength(2);
  });

  it('when the picture drops: null, reconnecting, then a fresh connection and hello', () => {
    const t = setup();
    const { peer, data, call } = goLive(t);
    call.close(); // the far end hung up / ICE failed
    expect(t.streams.at(-1)).toBeNull();
    expect(t.receiver.state).toBe('reconnecting');

    vi.advanceTimersByTime(RETRY_MS);
    expect(data.closed).toBe(true);
    const again = peer.connections.at(-1)!;
    expect(again).not.toBe(data);
    again.fireOpen();
    expect(again.sent).toEqual([{ type: 'hello', name: 'Quest headset' }]);
    expect(t.receiver.state).toBe('waiting-approval');
  });

  it('when the data connection drops: null, reconnecting, retry', () => {
    const t = setup();
    const { peer, data, call } = goLive(t);
    data.close();
    expect(call.closed).toBe(true);
    expect(t.streams.at(-1)).toBeNull();
    expect(t.receiver.state).toBe('reconnecting');
    vi.advanceTimersByTime(RETRY_MS);
    expect(peer.connections).toHaveLength(2);
  });

  it('a new call from the PC replaces the old one', () => {
    const t = setup();
    const { peer, call } = goLive(t);
    const second = peer.incomingCall(SENDER);
    expect(call.closed).toBe(true);
    const s2 = fakeStream('second');
    second.emit('stream', s2);
    expect(t.streams.at(-1)).toBe(s2);
    expect(t.receiver.state).toBe('live');
    vi.advanceTimersByTime(STALL_MS * 2);
    expect(peer.connections).toHaveLength(1); // no retry
  });

  it('the PC stopping sharing is not an error: keep the connection and wait', () => {
    const t = setup();
    const { peer, data, call } = goLive(t);
    data.receive({ type: 'stopped' });
    expect(call.closed).toBe(true);
    expect(t.streams.at(-1)).toBeNull();
    expect(t.receiver.state).toBe('reconnecting');
    expect(t.lastState()?.[1]).toMatch(/stopped sharing/);
    vi.advanceTimersByTime(STALL_MS * 3);
    expect(data.closed).toBe(false);
    expect(peer.connections).toHaveLength(1);
    // ...and it comes back when the PC shares again.
    const again = peer.incomingCall(SENDER);
    again.emit('stream', fakeStream('again'));
    expect(t.receiver.state).toBe('live');
  });

  it("the call closing just before 'stopped' arrives doesn't cause a reconnect", () => {
    const t = setup();
    const { peer, data, call } = goLive(t);
    call.close();
    data.receive({ type: 'stopped' });
    vi.advanceTimersByTime(RETRY_MS * 3);
    expect(data.closed).toBe(false);
    expect(peer.connections).toHaveLength(1);
  });

  it('keeps a live picture when the broker drops, and re-registers in the background', () => {
    const t = setup();
    const { peer, call, stream } = goLive(t);
    peer.fail('network');
    peer.emit('disconnected');
    expect(t.receiver.state).toBe('live');
    expect(call.closed).toBe(false);
    vi.advanceTimersByTime(RETRY_MS);
    expect(peer.reconnects).toBe(1);
    peer.open();
    expect(t.streams).toEqual([stream]);
    expect(peer.connections).toHaveLength(1);
  });

  it('without a connection, a lost broker shows a message and reconnects when it is back', () => {
    const t = setup();
    t.receiver.connect(CODE);
    const peer = t.factory.last();
    peer.fail('server-error');
    peer.destroy(); // PeerJS aborts a Peer that never registered
    expect(t.lastState()?.[1]).toMatch(/Can't reach the connection service/);
    vi.advanceTimersByTime(RETRY_MS);
    expect(t.factory.peers).toHaveLength(2);
    const next = t.factory.last();
    expect(next.id).toBe(peer.id);
    next.open();
    expect(next.connections).toHaveLength(1);
  });

  it('gives up on a browser without WebRTC', () => {
    const t = setup();
    t.receiver.connect(CODE);
    t.factory.last().fail('browser-incompatible');
    expect(t.receiver.state).toBe('error');
    expect(t.lastState()?.[1]).toMatch(/WebRTC/);
    vi.advanceTimersByTime(RETRY_MS * 5);
    expect(t.factory.peers).toHaveLength(1);
  });
});

describe('StreamReceiver decisions at the PC', () => {
  it('denied: error, and never asks again on its own', () => {
    const t = setup();
    const { peer, data } = connectToPC(t);
    data.receive({ type: 'denied' });
    expect(t.receiver.state).toBe('error');
    expect(t.lastState()?.[1]).toMatch(/didn't allow/);
    expect(peer.destroyed).toBe(true);
    vi.advanceTimersByTime(60_000);
    expect(t.factory.peers).toHaveLength(1);
    expect(peer.connections).toHaveLength(1);
  });

  it('replaced by another headset: error, stream gone, no retry', () => {
    const t = setup();
    const { peer, data } = goLive(t);
    data.receive({ type: 'replaced' });
    expect(t.receiver.state).toBe('error');
    expect(t.lastState()?.[1]).toMatch(/Another headset/);
    expect(t.streams.at(-1)).toBeNull();
    vi.advanceTimersByTime(60_000);
    expect(t.factory.peers).toHaveLength(1);
    expect(peer.connections).toHaveLength(1);
  });
});

describe('StreamReceiver disconnect', () => {
  it('tears everything down and stops retrying', () => {
    const t = setup();
    const { peer, data, call } = goLive(t);
    t.receiver.disconnect();
    expect(t.receiver.state).toBe('idle');
    expect(peer.destroyed).toBe(true);
    expect(data.closed).toBe(true);
    expect(call.closed).toBe(true);
    expect(t.streams.at(-1)).toBeNull();
    vi.advanceTimersByTime(60_000);
    expect(t.factory.peers).toHaveLength(1);
  });

  it('during a retry wait, cancels the retry', () => {
    const t = setup();
    t.receiver.connect(CODE);
    const peer = t.factory.last();
    peer.open();
    peer.fail('peer-unavailable');
    t.receiver.disconnect();
    vi.advanceTimersByTime(60_000);
    expect(peer.connections).toHaveLength(1);
  });

  it('connect() again starts a fresh session on a new Peer', () => {
    const t = setup();
    const { peer } = goLive(t);
    t.receiver.connect('2222-3333');
    expect(peer.destroyed).toBe(true);
    expect(t.streams.at(-1)).toBeNull();
    const next = t.factory.last();
    expect(next).not.toBe(peer);
    next.open();
    expect(next.connections[0].peer).toBe('vrmd-s-22223333');
    expect(t.receiver.state).toBe('connecting');
  });

  it('listeners can unsubscribe', () => {
    const factory = peerFactory();
    const receiver = new StreamReceiver({ storage: fakeStorage(), createPeer: factory.create });
    const seen: string[] = [];
    const off = receiver.onState((s) => seen.push(s));
    receiver.connect(CODE);
    off();
    receiver.disconnect();
    expect(seen).toEqual(['connecting']);
  });
});
