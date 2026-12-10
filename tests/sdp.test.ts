import { describe, expect, it } from 'vitest';
import { preferCodec } from '../src/stream/sdp';

/** Trimmed from a real Chrome offer: audio, then video with VP8/VP9/AV1/H264, each with rtx, plus red/ulpfec. */
const OFFER = [
  'v=0',
  'o=- 4611731400430051336 2 IN IP4 127.0.0.1',
  's=-',
  't=0 0',
  'a=group:BUNDLE 0 1',
  'm=audio 9 UDP/TLS/RTP/SAVPF 111 63 9 0 8 13 110 126',
  'c=IN IP4 0.0.0.0',
  'a=mid:0',
  'a=rtpmap:111 opus/48000/2',
  'a=fmtp:111 minptime=10;useinbandfec=1',
  'a=rtpmap:63 red/48000/2',
  'a=rtpmap:9 G722/8000',
  'a=rtpmap:0 PCMU/8000',
  'a=rtpmap:8 PCMA/8000',
  'a=rtpmap:13 CN/8000',
  'a=rtpmap:110 telephone-event/48000',
  'a=rtpmap:126 telephone-event/8000',
  'm=video 9 UDP/TLS/RTP/SAVPF 96 97 98 99 100 101 102 103 104 105 106 107 108 109 127 125 39 40 116 117 118',
  'c=IN IP4 0.0.0.0',
  'a=mid:1',
  'a=sendonly',
  'a=rtpmap:96 VP8/90000',
  'a=rtcp-fb:96 nack',
  'a=rtpmap:97 rtx/90000',
  'a=fmtp:97 apt=96',
  'a=rtpmap:98 VP9/90000',
  'a=fmtp:98 profile-id=0',
  'a=rtpmap:99 rtx/90000',
  'a=fmtp:99 apt=98',
  'a=rtpmap:100 VP9/90000',
  'a=fmtp:100 profile-id=2',
  'a=rtpmap:101 rtx/90000',
  'a=fmtp:101 apt=100',
  'a=rtpmap:102 H264/90000',
  'a=fmtp:102 level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42001f',
  'a=rtpmap:103 rtx/90000',
  'a=fmtp:103 apt=102',
  'a=rtpmap:104 H264/90000',
  'a=fmtp:104 level-asymmetry-allowed=1;packetization-mode=0;profile-level-id=42001f',
  'a=rtpmap:105 rtx/90000',
  'a=fmtp:105 apt=104',
  'a=rtpmap:106 H264/90000',
  'a=fmtp:106 level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f',
  'a=rtpmap:107 rtx/90000',
  'a=fmtp:107 apt=106',
  'a=rtpmap:108 H264/90000',
  'a=fmtp:108 level-asymmetry-allowed=1;packetization-mode=0;profile-level-id=42e01f',
  'a=rtpmap:109 rtx/90000',
  'a=fmtp:109 apt=108',
  'a=rtpmap:127 H264/90000',
  'a=fmtp:127 level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=4d001f',
  'a=rtpmap:125 rtx/90000',
  'a=fmtp:125 apt=127',
  'a=rtpmap:39 AV1/90000',
  'a=fmtp:39 level-idx=5;profile=0;tier=0',
  'a=rtpmap:40 rtx/90000',
  'a=fmtp:40 apt=39',
  'a=rtpmap:116 red/90000',
  'a=rtpmap:117 rtx/90000',
  'a=fmtp:117 apt=116',
  'a=rtpmap:118 ulpfec/90000',
  '',
].join('\r\n');

const mLine = (sdp: string, kind: string) => sdp.split(/\r?\n/).find((l) => l.startsWith(`m=${kind} `));

describe('preferCodec', () => {
  it('moves the H264 payloads, each with its rtx, to the front of the video line', () => {
    const out = preferCodec(OFFER, 'H264');
    expect(mLine(out, 'video')).toBe(
      'm=video 9 UDP/TLS/RTP/SAVPF 102 103 104 105 106 107 108 109 127 125 96 97 98 99 100 101 39 40 116 117 118',
    );
  });

  it('keeps every payload exactly once', () => {
    const before = mLine(OFFER, 'video')!.split(' ').slice(3).sort();
    const after = mLine(preferCodec(OFFER, 'H264'), 'video')!.split(' ').slice(3).sort();
    expect(after).toEqual(before);
  });

  it('changes nothing but the video m= line', () => {
    const a = OFFER.split('\r\n');
    const b = preferCodec(OFFER, 'H264').split('\r\n');
    expect(b.length).toBe(a.length);
    const changed = a.flatMap((line, i) => (line === b[i] ? [] : [line]));
    expect(changed).toEqual([mLine(OFFER, 'video')]);
    expect(mLine(preferCodec(OFFER, 'H264'), 'audio')).toBe(mLine(OFFER, 'audio'));
  });

  it('matches the codec name in any case', () => {
    expect(preferCodec(OFFER, 'h264')).toBe(preferCodec(OFFER, 'H264'));
  });

  it('works for other codecs too', () => {
    expect(mLine(preferCodec(OFFER, 'AV1'), 'video')).toBe(
      'm=video 9 UDP/TLS/RTP/SAVPF 39 40 96 97 98 99 100 101 102 103 104 105 106 107 108 109 127 125 116 117 118',
    );
  });

  it('returns the SDP unchanged for an unknown codec', () => {
    expect(preferCodec(OFFER, 'H265')).toBe(OFFER);
  });

  it('returns the SDP unchanged when there is no video', () => {
    const audioOnly = OFFER.slice(0, OFFER.indexOf('m=video'));
    expect(preferCodec(audioOnly, 'H264')).toBe(audioOnly);
    expect(preferCodec('', 'H264')).toBe('');
  });

  it('does not take a codec from the audio section', () => {
    expect(preferCodec(OFFER, 'opus')).toBe(OFFER);
  });

  it('keeps \\n line endings', () => {
    const lf = OFFER.replaceAll('\r\n', '\n');
    const out = preferCodec(lf, 'H264');
    expect(out).not.toContain('\r');
    expect(mLine(out, 'video')).toBe(mLine(preferCodec(OFFER, 'H264'), 'video'));
  });

  it('reorders every video section', () => {
    const second = OFFER.slice(OFFER.indexOf('m=video')).replace('a=mid:1', 'a=mid:2');
    const twice = OFFER + second;
    const lines = preferCodec(twice, 'H264').split('\r\n').filter((l) => l.startsWith('m=video'));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe(lines[1]);
    expect(lines[0]).toContain('SAVPF 102 103');
  });

  it('is a no-op when the codec is already first', () => {
    const once = preferCodec(OFFER, 'H264');
    expect(preferCodec(once, 'H264')).toBe(once);
  });
});
