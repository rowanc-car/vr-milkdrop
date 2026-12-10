import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BrokerLink, parseHello, parseSenderMessage, type BrokerLinkEvents } from '../src/stream/peer';
import { FakePeer, peerFactory } from './helpers/fakePeer';

describe('parseSenderMessage', () => {
  it('reads the four messages', () => {
    expect(parseSenderMessage({ type: 'approved', sharing: true })).toEqual({ type: 'approved', sharing: true });
    expect(parseSenderMessage({ type: 'approved', sharing: false })).toEqual({ type: 'approved', sharing: false });
    expect(parseSenderMessage({ type: 'approved' })).toEqual({ type: 'approved', sharing: true });
    expect(parseSenderMessage({ type: 'denied', extra: 1 })).toEqual({ type: 'denied' });
    expect(parseSenderMessage({ type: 'stopped' })).toEqual({ type: 'stopped' });
    expect(parseSenderMessage({ type: 'replaced' })).toEqual({ type: 'replaced' });
  });

  it('rejects anything else', () => {
    for (const junk of [null, undefined, 'approved', 42, {}, { type: 'hello' }, { type: 7 }]) {
      expect(parseSenderMessage(junk)).toBeNull();
    }
  });
});

describe('parseHello', () => {
  it('reads a hello and tidies the name', () => {
    expect(parseHello({ type: 'hello', name: 'Quest headset' })).toEqual({ type: 'hello', name: 'Quest headset' });
    expect(parseHello({ type: 'hello', name: ' a\nb ' })).toEqual({ type: 'hello', name: 'ab' });
    expect(parseHello({ type: 'hello', name: '' })?.name).toBe('A headset');
    expect(parseHello({ type: 'hello' })?.name).toBe('A headset');
  });

  it('rejects anything else', () => {
    for (const junk of [null, 'hello', { type: 'approved' }, { name: 'x' }]) expect(parseHello(junk)).toBeNull();
  });
});

describe('BrokerLink', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function events() {
    const log: string[] = [];
    const ev: BrokerLinkEvents = {
      ready: () => log.push('ready'),
      down: (reason) => log.push(`down:${reason}`),
    };
    return { log, ev };
  }

  it('is current only while registered', () => {
    const f = peerFactory();
    const { log, ev } = events();
    const link = new BrokerLink('me', f.create, ev, 1000);
    link.start();
    expect(link.current).toBeNull();
    f.last().open();
    expect(link.current).toBe(f.last());
    f.last().emit('disconnected');
    expect(link.current).toBeNull();
    expect(log).toEqual(['ready', 'down:disconnected']);
  });

  it('works with a factory that loads PeerJS asynchronously', async () => {
    const peer = new FakePeer('me');
    const { log, ev } = events();
    const link = new BrokerLink('me', async () => peer, ev, 1000);
    link.start();
    await vi.advanceTimersByTimeAsync(0);
    peer.open();
    expect(link.current).toBe(peer);
    expect(log).toEqual(['ready']);
  });

  it('retries when PeerJS fails to load', async () => {
    let calls = 0;
    const peer = new FakePeer('me');
    const { log, ev } = events();
    const link = new BrokerLink(
      'me',
      async () => {
        if (++calls === 1) throw new Error('chunk failed');
        return peer;
      },
      ev,
      1000,
    );
    link.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(log).toEqual(['down:load-failed']);
    await vi.advanceTimersByTimeAsync(1000);
    peer.open();
    expect(calls).toBe(2);
    expect(link.current).toBe(peer);
  });

  it('a Peer that finishes loading after stop() is destroyed, not used', async () => {
    const peer = new FakePeer('me');
    let resolve!: (p: FakePeer) => void;
    const { log, ev } = events();
    const link = new BrokerLink('me', () => new Promise<FakePeer>((r) => (resolve = r)), ev, 1000);
    link.start();
    link.stop();
    resolve(peer);
    await vi.advanceTimersByTimeAsync(0);
    expect(peer.destroyed).toBe(true);
    expect(log).toEqual([]);
  });

  it('hands over incoming connections and calls, and closes them when nobody wants them', () => {
    const f = peerFactory();
    const got: string[] = [];
    const link = new BrokerLink('me', f.create, { ready: () => {}, down: () => {}, connection: (c) => got.push(c.peer) }, 1000);
    link.start();
    const peer = f.last();
    peer.incomingConnection('them');
    const call = peer.incomingCall('them');
    expect(got).toEqual(['them']);
    expect(call.closed).toBe(true);
  });

  it('passes errors about other peers on without treating the link as down', () => {
    const f = peerFactory();
    const remote: string[] = [];
    const { log, ev } = events();
    const link = new BrokerLink('me', f.create, { ...ev, peerError: (t) => remote.push(t) }, 1000);
    link.start();
    f.last().open();
    f.last().fail('peer-unavailable');
    f.last().fail('webrtc');
    expect(remote).toEqual(['peer-unavailable', 'webrtc']);
    expect(log).toEqual(['ready']);
    expect(link.current).toBe(f.last());
  });

  it('ignores events from a Peer it has let go', () => {
    const f = peerFactory();
    const { log, ev } = events();
    const link = new BrokerLink('me', f.create, ev, 1000);
    link.start();
    const old = f.last();
    link.stop();
    old.open();
    old.fail('network');
    expect(log).toEqual([]);
    vi.advanceTimersByTime(10_000);
    expect(f.peers).toHaveLength(1);
  });

  it('replaces a Peer that cannot reconnect', () => {
    const f = peerFactory();
    const { ev } = events();
    const link = new BrokerLink('me', f.create, ev, 1000);
    link.start();
    const peer = f.last();
    peer.reconnect = () => {
      throw new Error('destroyed');
    };
    peer.emit('disconnected');
    vi.advanceTimersByTime(1000);
    expect(peer.destroyed).toBe(true);
    expect(f.peers).toHaveLength(2);
    expect(link.current).toBeNull();
  });
});
