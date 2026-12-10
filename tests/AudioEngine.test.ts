import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioEngine } from '../src/audio/AudioEngine';
import { NO_MIC_API } from '../src/audio/micErrors';
import { FakeAudioContext, FakeAudioElement, FakeMediaDevices, type FakeNode } from './helpers/webAudio';

let el: FakeAudioElement;
let devices: FakeMediaDevices;

beforeEach(() => {
  el = new FakeAudioElement();
  devices = new FakeMediaDevices();
  vi.stubGlobal('document', { createElement: () => el });
  vi.stubGlobal('AudioContext', FakeAudioContext);
  vi.stubGlobal('navigator', { mediaDevices: devices });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A started engine with two URL tracks, plus everything it reported through onError. */
async function started() {
  const audio = new AudioEngine();
  const errors: string[] = [];
  audio.onError((m) => errors.push(m));
  audio.setUrls(['demo/one.wav', 'demo/two.wav']);
  await audio.start();
  const ctx = FakeAudioContext.last as FakeAudioContext;
  return { audio, errors, ctx };
}

/** Every node reachable downstream of `node`. */
function downstream(node: FakeNode, seen = new Set<FakeNode>()): Set<FakeNode> {
  for (const out of node.outputs) {
    if (seen.has(out)) continue;
    seen.add(out);
    downstream(out, seen);
  }
  return seen;
}

describe('AudioEngine graph', () => {
  it('element → speakers and → tap; tap → analyser, which goes nowhere', async () => {
    const { audio, ctx } = await started();
    const [element] = ctx.nodes('element');
    const [tap] = ctx.nodes('gain');
    const [analyser] = ctx.nodes('analyser');
    expect(element.outputs).toEqual([ctx.destination, tap]);
    expect(tap.outputs).toEqual([analyser]);
    expect(analyser.outputs).toEqual([]);
    expect(audio.sourceNode).toBe(tap);
    expect(audio.analyser).toBe(analyser);
    expect(ctx.state).toBe('running');
  });

  it('builds the graph only once', async () => {
    const { audio, ctx } = await started();
    await audio.start();
    expect(FakeAudioContext.last).toBe(ctx);
    expect(ctx.nodes('gain')).toHaveLength(1);
  });

  it('getters throw before start()', () => {
    const audio = new AudioEngine();
    expect(() => audio.sourceNode).toThrow(/start/);
    expect(audio.source).toBe('files');
  });
});

describe('AudioEngine microphone', () => {
  it('asks for raw audio and feeds it to the tap only, never to the speakers', async () => {
    const { audio, ctx } = await started();
    await audio.useMicrophone();
    expect(devices.calls).toEqual([
      { audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } },
    ]);
    const [mic] = ctx.nodes('mic');
    expect(mic.outputs).toEqual([audio.sourceNode]);
    expect(downstream(mic).has(ctx.destination)).toBe(false);
    expect(audio.source).toBe('mic');
  });

  it('in mic mode: playing, named "Microphone", file playback paused, track count kept', async () => {
    const { audio } = await started();
    await audio.play();
    expect(el.paused).toBe(false);
    await audio.useMicrophone();
    expect(el.paused).toBe(true);
    expect(audio.isPlaying).toBe(true);
    expect(audio.currentTrackName).toBe('Microphone');
    expect(audio.trackCount).toBe(2);
  });

  it('play, togglePlay and nextTrack leave the element alone in mic mode', async () => {
    const { audio } = await started();
    await audio.useMicrophone();
    const src = el.src;
    await audio.play();
    audio.togglePlay();
    audio.nextTrack();
    expect(el.playCalls).toBe(0);
    expect(el.paused).toBe(true);
    expect(el.src).toBe(src);
    expect(audio.isPlaying).toBe(true);
    // ...and the playlist hasn't moved: back on files, it's still the first track.
    audio.stopMicrophone();
    expect(audio.currentTrackName).toBe('one.wav');
  });

  it('stopMicrophone releases the microphone and returns to the (paused) files', async () => {
    const { audio, ctx } = await started();
    await audio.useMicrophone();
    const [mic] = ctx.nodes('mic');
    audio.stopMicrophone();
    expect(devices.streams[0].tracks.every((t) => t.stopped)).toBe(true);
    expect(mic.disconnected).toBe(true);
    expect(audio.source).toBe('files');
    expect(audio.isPlaying).toBe(false);
    expect(audio.currentTrackName).toBe('one.wav');
    await audio.play();
    expect(audio.isPlaying).toBe(true);
  });

  it('picking files (or URLs) leaves mic mode', async () => {
    const { audio, ctx } = await started();
    await audio.useMicrophone();
    audio.setUrls(['demo/three.wav']);
    expect(audio.source).toBe('files');
    expect(ctx.nodes('mic')[0].disconnected).toBe(true);
    expect(devices.streams[0].tracks[0].stopped).toBe(true);
    expect(audio.currentTrackName).toBe('three.wav');
    expect(audio.trackCount).toBe(1);
  });

  it('a second useMicrophone() while on is a no-op', async () => {
    const { audio, ctx } = await started();
    await audio.useMicrophone();
    await audio.useMicrophone();
    expect(devices.calls).toHaveLength(1);
    expect(ctx.nodes('mic')).toHaveLength(1);
  });

  it('can be turned on again after stopping', async () => {
    const { audio } = await started();
    await audio.useMicrophone();
    audio.stopMicrophone();
    await audio.useMicrophone();
    expect(audio.source).toBe('mic');
    expect(devices.calls).toHaveLength(2);
  });

  it('requires start() first', async () => {
    const audio = new AudioEngine();
    await expect(audio.useMicrophone()).rejects.toThrow(/start/);
    expect(devices.calls).toHaveLength(0);
  });

  describe('errors leave file mode intact', () => {
    it('permission refused: clear message, files keep playing', async () => {
      const { audio, errors } = await started();
      await audio.play();
      devices.mode = 'deny';
      await audio.useMicrophone();
      expect(errors).toEqual([
        'Microphone access was blocked. Allow it for this site in the browser settings, then try again.',
      ]);
      expect(audio.source).toBe('files');
      expect(audio.isPlaying).toBe(true);
      expect(audio.currentTrackName).toBe('one.wav');
    });

    it('no microphone', async () => {
      const { audio, errors } = await started();
      devices.mode = 'deny';
      devices.denyWith = Object.assign(new Error('Requested device not found'), { name: 'NotFoundError' });
      await audio.useMicrophone();
      expect(errors).toEqual(['No microphone was found.']);
      expect(audio.source).toBe('files');
    });

    it('no getUserMedia at all (insecure page)', async () => {
      vi.stubGlobal('navigator', {});
      const { audio, errors } = await started();
      await audio.useMicrophone();
      expect(errors).toEqual([NO_MIC_API]);
      expect(audio.source).toBe('files');
    });

    it('the stream cannot be connected: tracks released, error reported', async () => {
      const { audio, errors, ctx } = await started();
      ctx.failStreamSource = new Error('sample-rate mismatch');
      await audio.useMicrophone();
      expect(errors).toEqual(["Couldn't start the microphone: sample-rate mismatch"]);
      expect(devices.streams[0].tracks[0].stopped).toBe(true);
      expect(audio.source).toBe('files');
    });
  });

  describe('while the permission prompt is up', () => {
    it('picking files cancels the request; the late stream is released', async () => {
      const { audio, errors } = await started();
      devices.mode = 'wait';
      const pending = audio.useMicrophone();
      audio.setUrls(['demo/three.wav']);
      const stream = devices.grantPending();
      await pending;
      expect(stream.tracks[0].stopped).toBe(true);
      expect(audio.source).toBe('files');
      expect(errors).toEqual([]);
    });

    it('stopMicrophone cancels the request too', async () => {
      const { audio } = await started();
      devices.mode = 'wait';
      const pending = audio.useMicrophone();
      audio.stopMicrophone();
      const stream = devices.grantPending();
      await pending;
      expect(stream.tracks[0].stopped).toBe(true);
      expect(audio.source).toBe('files');
    });
  });
});
