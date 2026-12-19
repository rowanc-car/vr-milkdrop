import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseControl, parseSenderMessage } from '../src/stream/peer';
import { generateReceiverId } from '../src/stream/pairing';
import { musicOpus } from '../src/stream/sdp';
import { StreamReceiver } from '../src/stream/StreamReceiver';
import { StreamSender } from '../src/stream/StreamSender';
import { fakeStorage, peerFactory } from './helpers/fakePeer';

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('musicOpus', () => {
  const SDP = [
    'v=0',
    'm=audio 9 UDP/TLS/RTP/SAVPF 111 63 9',
    'a=rtpmap:111 opus/48000/2',
    'a=fmtp:111 minptime=10;useinbandfec=1',
    'a=rtpmap:63 red/48000/2',
    'a=fmtp:63 111/111',
    'a=rtpmap:9 G722/8000',
    'm=video 9 UDP/TLS/RTP/SAVPF 96',
    'a=rtpmap:96 VP8/90000',
  ].join('\r\n');

  it('asks for stereo at 256 kbps on the Opus line only, keeping what was there', () => {
    const out = musicOpus(SDP).split('\r\n');
    expect(out).toContain('a=fmtp:111 minptime=10;useinbandfec=1;stereo=1;sprop-stereo=1;maxaveragebitrate=256000');
    expect(out).toContain('a=fmtp:63 111/111');
    expect(out.length).toBe(SDP.split('\r\n').length);
  });

  it('is idempotent and replaces earlier values', () => {
    expect(musicOpus(musicOpus(SDP))).toBe(musicOpus(SDP));
    const mono = SDP.replace('minptime=10;useinbandfec=1', 'stereo=0;maxaveragebitrate=32000;useinbandfec=1');
    expect(musicOpus(mono)).toContain('a=fmtp:111 useinbandfec=1;stereo=1;sprop-stereo=1;maxaveragebitrate=256000');
  });

  it('adds an fmtp line when Opus has none', () => {
    const bare = 'm=audio 9 RTP 111\na=rtpmap:111 opus/48000/2\na=rtcp-mux';
    expect(musicOpus(bare).split('\n')).toEqual([
      'm=audio 9 RTP 111',
      'a=rtpmap:111 opus/48000/2',
      'a=fmtp:111 stereo=1;sprop-stereo=1;maxaveragebitrate=256000',
      'a=rtcp-mux',
    ]);
  });

  it('leaves SDP without Opus alone', () => {
    const noOpus = 'm=video 9 RTP 96\r\na=rtpmap:96 VP8/90000';
    expect(musicOpus(noOpus)).toBe(noOpus);
  });
});

describe('messages', () => {
  it('parses control actions and rejects everything else', () => {
    expect(parseControl({ type: 'control', action: 'next' })).toBe('next');
    expect(parseControl({ type: 'control', action: 'prev' })).toBe('prev');
    expect(parseControl({ type: 'control', action: 'toggle' })).toBe('toggle');
    expect(parseControl({ type: 'control', action: 'delete-everything' })).toBeNull();
    expect(parseControl({ type: 'hello', action: 'next' })).toBeNull();
    expect(parseControl('next')).toBeNull();
  });

  it('parses track info defensively', () => {
    expect(parseSenderMessage({ type: 'info', track: 'Song', playing: true })).toEqual({ type: 'info', track: 'Song', playing: true });
    expect(parseSenderMessage({ type: 'info', track: 42 })).toEqual({ type: 'info', track: '', playing: false });
    const long = parseSenderMessage({ type: 'info', track: 'x'.repeat(999), playing: false });
    expect(long && long.type === 'info' && long.track.length).toBe(200);
  });
});

describe('sender: controls and track info', () => {
  const HEADSET = generateReceiverId(() => 0.1);
  const OTHER = generateReceiverId(() => 0.7);
  function setup() {
    const factory = peerFactory();
    const sender = new StreamSender({ storage: fakeStorage(), createPeer: factory.create });
    const controls: string[] = [];
    sender.onControl((a) => controls.push(a));
    sender.onRequest((r) => r?.allow());
    sender.start();
    const peer = factory.last();
    peer.open();
    const connect = (id: string) => {
      const conn = peer.incomingConnection(id);
      conn.fireOpen();
      return conn;
    };
    return { sender, peer, controls, connect };
  }

  it('passes on controls from the allowed headset', () => {
    const t = setup();
    const conn = t.connect(HEADSET);
    conn.receive({ type: 'hello', name: 'Quest' });
    conn.receive({ type: 'control', action: 'next' });
    conn.receive({ type: 'control', action: 'bogus' });
    expect(t.controls).toEqual(['next']);
  });

  it('ignores controls from a headset that has not been allowed', () => {
    const t = setup();
    const stranger = t.connect(OTHER);
    stranger.receive({ type: 'control', action: 'next' }); // never said hello, never approved
    expect(t.controls).toEqual([]);
  });

  it('sends track info now, and again to a headset that connects later', () => {
    const t = setup();
    t.sender.setInfo({ track: 'First', playing: true });
    const conn = t.connect(HEADSET);
    conn.receive({ type: 'hello', name: 'Quest' });
    expect(conn.sent).toContainEqual({ type: 'info', track: 'First', playing: true });
    t.sender.setInfo({ track: 'Second', playing: false });
    expect(conn.sent.at(-1)).toEqual({ type: 'info', track: 'Second', playing: false });
  });
});

describe('receiver: controls and track info', () => {
  function live() {
    const factory = peerFactory();
    const receiver = new StreamReceiver({ storage: fakeStorage(), createPeer: factory.create });
    receiver.connect('K7QM2XNP');
    const peer = factory.last();
    peer.open();
    const data = peer.connections.at(-1)!;
    return { receiver, data };
  }

  it('reports track info from the PC', () => {
    const { receiver, data } = live();
    data.fireOpen();
    const seen: string[] = [];
    receiver.onInfo((i) => seen.push(`${i.track}:${i.playing}`));
    expect(receiver.info).toBeNull();
    data.receive({ type: 'info', track: 'Song A', playing: true });
    expect(seen).toEqual(['Song A:true']);
    expect(receiver.info).toEqual({ track: 'Song A', playing: true });
  });

  it('sends controls once connected, and silently drops them before that', () => {
    const { receiver, data } = live();
    receiver.sendControl('next'); // not open yet
    expect(data.sent.filter((m) => (m as { type?: string }).type === 'control')).toEqual([]);
    data.fireOpen();
    receiver.sendControl('toggle');
    expect(data.sent.at(-1)).toEqual({ type: 'control', action: 'toggle' });
  });
});
