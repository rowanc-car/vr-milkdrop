import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CLOSE_DELAY_MS,
  describeSender,
  MAX_VIDEO_BITRATE,
  raiseVideoBitrate,
  RETRY_MS,
  StreamSender,
  type BitrateTarget,
  type HeadsetRequest,
  type SenderStatus,
} from '../src/stream/StreamSender';
import { generateReceiverId } from '../src/stream/pairing';
import { fakeStorage, fakeStream, peerFactory, type FakeDataConnection, type FakePeer } from './helpers/fakePeer';

const HEADSET_A = generateReceiverId(() => 0.1);
const HEADSET_B = generateReceiverId(() => 0.7);

function setup(storage = fakeStorage(), rng?: () => number) {
  const factory = peerFactory();
  const sender = new StreamSender({ storage, createPeer: factory.create, rng });
  const requests: Array<HeadsetRequest | null> = [];
  const statuses: SenderStatus[] = [];
  sender.onRequest((r) => requests.push(r));
  sender.onStatus((s) => statuses.push(s));
  sender.start();
  const peer = factory.last();
  peer.open();
  return { sender, factory, storage, peer, requests, statuses };
}

/** A headset connects and says hello. */
function hello(peer: FakePeer, from: string, name = 'Quest headset'): FakeDataConnection {
  const conn = peer.incomingConnection(from);
  conn.fireOpen();
  conn.receive({ type: 'hello', name });
  return conn;
}

function allCallTargets(t: { factory: { peers: FakePeer[] } }): string[] {
  return t.factory.peers.flatMap((p) => p.calls.map((c) => c.peer));
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('StreamSender code', () => {
  it('generates a code once, keeps it, and registers as vrmd-s-<code>', () => {
    const storage = fakeStorage();
    const a = setup(storage);
    expect(a.sender.code).toMatch(/^[2-9A-HJKMNP-Z]{8}$/);
    expect(a.peer.id).toBe(`vrmd-s-${a.sender.code}`);
    expect(storage.data['vrmd.stream.senderCode']).toBe(a.sender.code);
    expect(setup(storage).sender.code).toBe(a.sender.code);
  });

  it('new code: different code, new registration, every headset forgotten', () => {
    let n = 0;
    const t = setup(fakeStorage(), () => (n++ % 31) / 31);
    const first = t.sender.code;
    const conn = hello(t.peer, HEADSET_A);
    t.requests.at(-1)!.allow();
    expect(t.storage.data['vrmd.stream.allowed']).toContain(HEADSET_A);

    t.sender.newCode();
    expect(t.sender.code).not.toBe(first);
    expect(t.peer.destroyed).toBe(true);
    expect(conn.closed).toBe(true);
    expect(t.factory.last().id).toBe(`vrmd-s-${t.sender.code}`);
    expect(JSON.parse(t.storage.data['vrmd.stream.allowed'])).toEqual([]);
    expect(t.storage.data['vrmd.stream.senderCode']).toBe(t.sender.code);
    expect(t.sender.status.headset).toBeNull();

    // The same headset must be allowed again.
    t.factory.last().open();
    hello(t.factory.last(), HEADSET_A);
    expect(t.requests.at(-1)?.id).toBe(HEADSET_A);
  });
});

describe('StreamSender approval', () => {
  it('never sends a stream to a headset nobody has allowed', () => {
    const t = setup();
    t.sender.setStream(fakeStream());
    const conn = hello(t.peer, HEADSET_A, 'Living room Quest');
    expect(t.requests.at(-1)).toMatchObject({ id: HEADSET_A, name: 'Living room Quest' });
    expect(conn.sent).toEqual([]);
    expect(t.peer.calls).toEqual([]);
    // Saying hello again, or waiting, changes nothing.
    conn.receive({ type: 'hello', name: 'Quest headset' });
    vi.advanceTimersByTime(60_000);
    expect(t.peer.calls).toEqual([]);
    expect(t.sender.status.headset).toBeNull();
  });

  it('Deny: tells the headset, closes it shortly after, and never calls it', () => {
    const t = setup();
    t.sender.setStream(fakeStream());
    const conn = hello(t.peer, HEADSET_A);
    t.requests.at(-1)!.deny();
    expect(conn.types()).toEqual(['denied']);
    expect(t.requests.at(-1)).toBeNull();
    vi.advanceTimersByTime(CLOSE_DELAY_MS);
    expect(conn.closed).toBe(true);
    expect(allCallTargets(t)).toEqual([]);
    // Not remembered either way: next time it asks again.
    const again = hello(t.peer, HEADSET_A);
    expect(t.requests.at(-1)?.id).toBe(HEADSET_A);
    expect(again.sent).toEqual([]);
  });

  it('Allow: approves, remembers, and calls with the stream', () => {
    const t = setup();
    const stream = fakeStream();
    t.sender.setStream(stream);
    const conn = hello(t.peer, HEADSET_A);
    t.requests.at(-1)!.allow();
    expect(conn.sent).toEqual([{ type: 'approved', sharing: true }]);
    expect(t.requests.at(-1)).toBeNull();
    expect(t.peer.calls).toHaveLength(1);
    expect(t.peer.calls[0].peer).toBe(HEADSET_A);
    expect(t.peer.calls[0].stream).toBe(stream);
    expect(JSON.parse(t.storage.data['vrmd.stream.allowed'])).toEqual([HEADSET_A]);
    expect(t.sender.status.headset).toEqual({ name: 'Quest headset', receiving: false });
  });

  it('a remembered headset is let straight in', () => {
    const storage = fakeStorage({ 'vrmd.stream.allowed': JSON.stringify([HEADSET_A]) });
    const t = setup(storage);
    t.sender.setStream(fakeStream());
    const conn = hello(t.peer, HEADSET_A);
    expect(t.requests).toEqual([]);
    expect(conn.types()).toEqual(['approved']);
    expect(t.peer.calls.map((c) => c.peer)).toEqual([HEADSET_A]);
  });

  it('ignores connections from ids that are not headsets', () => {
    const t = setup();
    const conn = t.peer.incomingConnection('vrmd-s-22222222');
    expect(conn.closed).toBe(true);
    const odd = t.peer.incomingConnection('someone');
    expect(odd.closed).toBe(true);
    expect(t.requests).toEqual([]);
  });

  it('a request disappears when its headset leaves, and a late Allow does nothing', () => {
    const t = setup();
    t.sender.setStream(fakeStream());
    const conn = hello(t.peer, HEADSET_A);
    const request = t.requests.at(-1)!;
    conn.close();
    expect(t.requests.at(-1)).toBeNull();
    request.allow();
    expect(t.peer.calls).toEqual([]);
    expect(t.storage.data['vrmd.stream.allowed']).toBeUndefined();
  });

  it('requests queue: the second is shown once the first is decided', () => {
    const t = setup();
    hello(t.peer, HEADSET_A, 'First');
    hello(t.peer, HEADSET_B, 'Second');
    expect(t.requests.map((r) => r?.name)).toEqual(['First']);
    t.requests.at(-1)!.deny();
    expect(t.requests.at(-1)?.name).toBe('Second');
  });

  it('a headset that reconnects while waiting replaces its own request', () => {
    const t = setup();
    const first = hello(t.peer, HEADSET_A);
    const oldRequest = t.requests.at(-1)!;
    const second = hello(t.peer, HEADSET_A);
    expect(first.closed).toBe(true);
    expect(t.requests.at(-1)?.id).toBe(HEADSET_A);
    expect(t.requests.at(-1)).not.toBe(oldRequest);
    expect(t.requests).not.toContain(null); // no flicker
    oldRequest.allow(); // stale: no effect
    expect(second.sent).toEqual([]);
    t.requests.at(-1)!.allow();
    expect(second.types()).toEqual(['approved']);
  });

  it('cleans up headset names', () => {
    const t = setup();
    hello(t.peer, HEADSET_A, '  \u0007' + 'x'.repeat(100));
    expect(t.requests.at(-1)?.name).toBe('x'.repeat(40));
    const t2 = setup();
    const conn = t2.peer.incomingConnection(HEADSET_B);
    conn.fireOpen();
    conn.receive({ type: 'hello', name: 42 });
    expect(t2.requests.at(-1)?.name).toBe('A headset');
  });
});

describe('StreamSender sharing', () => {
  it('allowed before sharing: approved without a picture, called when sharing starts', () => {
    const t = setup();
    const conn = hello(t.peer, HEADSET_A);
    t.requests.at(-1)!.allow();
    expect(conn.sent).toEqual([{ type: 'approved', sharing: false }]);
    expect(t.peer.calls).toEqual([]);
    const stream = fakeStream();
    t.sender.setStream(stream);
    expect(t.peer.calls.map((c) => [c.peer, c.stream])).toEqual([[HEADSET_A, stream]]);
  });

  it('stopping sharing tells the headset and hangs up, keeping the connection', () => {
    const t = setup();
    t.sender.setStream(fakeStream());
    const conn = hello(t.peer, HEADSET_A);
    t.requests.at(-1)!.allow();
    const call = t.peer.calls[0];
    t.sender.setStream(null);
    expect(conn.types()).toEqual(['approved', 'stopped']);
    expect(call.closed).toBe(true);
    expect(conn.closed).toBe(false);
    expect(t.sender.status).toMatchObject({ sharing: false, headset: { name: 'Quest headset' } });
  });

  it('sharing something else replaces the call', () => {
    const t = setup();
    t.sender.setStream(fakeStream('one'));
    hello(t.peer, HEADSET_A);
    t.requests.at(-1)!.allow();
    const two = fakeStream('two');
    t.sender.setStream(two);
    expect(t.peer.calls[0].closed).toBe(true);
    expect(t.peer.calls[1].stream).toBe(two);
  });

  it('asks for H264 in the offer', () => {
    const t = setup();
    t.sender.setStream(fakeStream());
    hello(t.peer, HEADSET_A);
    t.requests.at(-1)!.allow();
    const sdp = 'm=video 9 UDP/TLS/RTP/SAVPF 96 102\r\na=rtpmap:96 VP8/90000\r\na=rtpmap:102 H264/90000\r\n';
    expect(t.peer.calls[0].options?.sdpTransform?.(sdp)).toContain('SAVPF 102 96');
  });

  it('one headset at a time: a newly allowed one replaces the old', () => {
    const t = setup();
    t.sender.setStream(fakeStream());
    const a = hello(t.peer, HEADSET_A);
    t.requests.at(-1)!.allow();
    const callA = t.peer.calls[0];
    const b = hello(t.peer, HEADSET_B, 'Second Quest');
    t.requests.at(-1)!.allow();
    expect(a.types()).toEqual(['approved', 'replaced']);
    expect(callA.closed).toBe(true);
    expect(t.peer.calls[1].peer).toBe(HEADSET_B);
    expect(b.types()).toEqual(['approved']);
    expect(t.sender.status.headset?.name).toBe('Second Quest');
    vi.advanceTimersByTime(CLOSE_DELAY_MS);
    expect(a.closed).toBe(true);
  });

  it('the same headset reconnecting takes over its old connection quietly', () => {
    const storage = fakeStorage({ 'vrmd.stream.allowed': JSON.stringify([HEADSET_A]) });
    const t = setup(storage);
    t.sender.setStream(fakeStream());
    const first = hello(t.peer, HEADSET_A);
    const second = hello(t.peer, HEADSET_A);
    expect(first.types()).toEqual(['approved']);
    expect(first.closed).toBe(true);
    expect(t.peer.calls[0].closed).toBe(true);
    expect(t.peer.calls[1].peer).toBe(HEADSET_A);
    expect(second.types()).toEqual(['approved']);
  });

  it('the headset leaving hangs up and frees the slot', () => {
    const t = setup();
    t.sender.setStream(fakeStream());
    const conn = hello(t.peer, HEADSET_A);
    t.requests.at(-1)!.allow();
    conn.close();
    expect(t.peer.calls[0].closed).toBe(true);
    expect(t.sender.status.headset).toBeNull();
  });

  it('reports receiving once connected, and raises the video bitrate once', async () => {
    const t = setup();
    t.sender.setStream(fakeStream());
    hello(t.peer, HEADSET_A);
    t.requests.at(-1)!.allow();
    const call = t.peer.calls[0];
    const target = bitrateTarget([{}]);
    call.peerConnection = target.pc as unknown as RTCPeerConnection;
    call.emit('iceStateChanged', 'checking');
    expect(t.sender.status.headset?.receiving).toBe(false);
    call.emit('iceStateChanged', 'connected');
    call.emit('iceStateChanged', 'completed');
    expect(t.sender.status.headset?.receiving).toBe(true);
    await vi.runAllTimersAsync();
    expect(target.set).toHaveLength(1);
    expect(target.set[0].encodings[0].maxBitrate).toBe(MAX_VIDEO_BITRATE);
    call.emit('iceStateChanged', 'disconnected');
    expect(t.sender.status.headset?.receiving).toBe(false);
  });

  it('an allowed headset waiting for the broker is called once it is back', () => {
    const storage = fakeStorage({ 'vrmd.stream.allowed': JSON.stringify([HEADSET_A]) });
    const t = setup(storage);
    t.sender.setStream(fakeStream());
    t.peer.fail('network');
    t.peer.emit('disconnected');
    hello(t.peer, HEADSET_A); // the data connection still works peer-to-peer
    expect(t.peer.calls).toEqual([]);
    vi.advanceTimersByTime(RETRY_MS);
    expect(t.peer.reconnects).toBe(1);
    t.peer.open();
    expect(t.peer.calls.map((c) => c.peer)).toEqual([HEADSET_A]);
  });

  it('stop() closes everything', () => {
    const t = setup();
    t.sender.setStream(fakeStream());
    const conn = hello(t.peer, HEADSET_A);
    t.requests.at(-1)!.allow();
    t.sender.stop();
    expect(conn.closed).toBe(true);
    expect(t.peer.calls[0].closed).toBe(true);
    expect(t.peer.destroyed).toBe(true);
  });
});

describe('StreamSender broker status', () => {
  it('connecting, ready, code in use, offline', () => {
    const factory = peerFactory();
    const sender = new StreamSender({ storage: fakeStorage(), createPeer: factory.create });
    sender.start();
    expect(sender.status.broker).toBe('connecting');
    factory.last().open();
    expect(sender.status.broker).toBe('ready');

    factory.last().fail('unavailable-id');
    expect(sender.status.broker).toBe('code-in-use');
    factory.last().emit('disconnected');
    expect(sender.status.broker).toBe('code-in-use'); // keeps the specific reason
    vi.advanceTimersByTime(RETRY_MS);
    expect(factory.last().reconnects).toBe(1);
    factory.last().open();
    expect(sender.status.broker).toBe('ready');

    factory.last().emit('disconnected');
    expect(sender.status.broker).toBe('offline');
  });

  it('a destroyed Peer is replaced with a new one under the same id', () => {
    const t = setup();
    t.peer.fail('socket-error');
    t.peer.destroy();
    vi.advanceTimersByTime(RETRY_MS);
    expect(t.factory.peers).toHaveLength(2);
    expect(t.factory.last().id).toBe(t.peer.id);
  });
});

describe('describeSender', () => {
  const base: SenderStatus = { broker: 'ready', headset: null, sharing: false };

  it('describes each situation in plain English', () => {
    expect(describeSender(base)).toMatch(/^Ready\. Click Start sharing/);
    expect(describeSender({ ...base, sharing: true })).toMatch(/Waiting for the headset/);
    expect(describeSender({ ...base, headset: { name: 'Quest', receiving: false } })).toBe(
      'Quest is connected. Click Start sharing to send it the picture.',
    );
    expect(describeSender({ ...base, sharing: true, headset: { name: 'Quest', receiving: false } })).toBe('Connecting to Quest…');
    expect(describeSender({ ...base, sharing: true, headset: { name: 'Quest', receiving: true } })).toBe(
      'Sending the picture and sound to Quest.',
    );
    expect(describeSender({ ...base, broker: 'connecting' })).toMatch(/Connecting to the connection service/);
    expect(describeSender({ ...base, broker: 'offline' })).toMatch(/Can't reach/);
    expect(describeSender({ ...base, broker: 'code-in-use' })).toMatch(/already in use/);
    expect(describeSender({ ...base, broker: 'unsupported' })).toMatch(/WebRTC/);
  });

  it('a connected headset matters more than the broker being away', () => {
    expect(describeSender({ broker: 'offline', sharing: true, headset: { name: 'Quest', receiving: true } })).toMatch(/^Sending/);
  });
});

function bitrateTarget(encodings: RTCRtpEncodingParameters[], opts: { kind?: string; fail?: boolean } = {}) {
  const set: RTCRtpSendParameters[] = [];
  const pc: BitrateTarget = {
    getSenders: () => [
      { track: { kind: 'audio' }, getParameters: () => ({}) as RTCRtpSendParameters, setParameters: async () => {} },
      {
        track: { kind: opts.kind ?? 'video' },
        getParameters: () => ({ encodings: encodings.map((e) => ({ ...e })) }) as RTCRtpSendParameters,
        setParameters: async (p) => {
          if (opts.fail) throw new Error('InvalidModificationError');
          set.push(p);
        },
      },
    ],
  };
  return { pc, set };
}

describe('raiseVideoBitrate', () => {
  it('sets maxBitrate on every video encoding', async () => {
    const { pc, set } = bitrateTarget([{}, { maxBitrate: 100 }]);
    expect(await raiseVideoBitrate(pc, 15_000_000)).toBe(true);
    expect(set[0].encodings.map((e) => e.maxBitrate)).toEqual([15_000_000, 15_000_000]);
  });

  it('gives up quietly when it cannot', async () => {
    expect(await raiseVideoBitrate(null, 1)).toBe(false);
    expect(await raiseVideoBitrate(undefined, 1)).toBe(false);
    expect(await raiseVideoBitrate(bitrateTarget([{}], { kind: 'audio' }).pc, 1)).toBe(false);
    expect(await raiseVideoBitrate(bitrateTarget([]).pc, 1)).toBe(false);
    expect(await raiseVideoBitrate(bitrateTarget([{}], { fail: true }).pc, 1)).toBe(false);
  });
});
