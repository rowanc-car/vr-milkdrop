import { describe, expect, it } from 'vitest';
import { FeatureExtractor } from '../src/audio/FeatureExtractor';
// @ts-expect-error plain .mjs script module, no types
import { SAMPLE_RATE, SECONDS, renderTestTracks } from '../scripts/testTrackSynth.mjs';
import { OfflineAnalyser } from './helpers/analyser';

const FFT = 2048;
const MIN_DB = -85;
const MAX_DB = -10;
const tracks = renderTestTracks() as { samples: Float32Array; loud: Float32Array };

const KICK_EVERY = 0.5; // s (120 BPM)
const TOTAL_KICKS = SECONDS / KICK_EVERY;

/** Run the extractor over a track at a fixed frame rate, as the app does each frame. */
function run(samples: Float32Array, fps: number) {
  const analyser = new OfflineAnalyser(samples, FFT, MIN_DB, MAX_DB);
  const fx = new FeatureExtractor(SAMPLE_RATE, FFT);
  const freq = new Uint8Array(FFT / 2);
  const dt = 1 / fps;
  let beats = 0;
  let onKick = 0;
  let bassLo = 1;
  let bassHi = 0;
  for (let t = dt; t < SECONDS; t += dt) {
    analyser.read(t * SAMPLE_RATE, freq);
    const s = fx.process(freq, dt, t);
    if (s.beat) {
      beats++;
      const phase = t % KICK_EVERY;
      if (phase < 0.15 || phase > KICK_EVERY - 0.01) onKick++; // within 150 ms after a kick
    }
    if (t > 15) {
      bassLo = Math.min(bassLo, s.bass);
      bassHi = Math.max(bassHi, s.bass);
    }
  }
  return { beats, onKick, bassSwing: bassHi - bassLo };
}

// The app runs at 72–90 fps on the headset; 30 and 15 cover a struggling device.
const RATES = [90, 72, 30, 15];

describe('beat detection on the synthetic test tracks (120 BPM, 60 kicks)', () => {
  for (const fps of RATES) {
    it(`plain track @ ${fps} fps: finds nearly every kick, few extras`, () => {
      const r = run(tracks.samples, fps);
      expect(r.onKick).toBeGreaterThanOrEqual(TOTAL_KICKS * 0.9);
      expect(r.beats - r.onKick).toBeLessThanOrEqual(6);
    });

    // Sustained bass through a hard limiter: the worst case. Most kicks, not many false beats.
    it(`loud track @ ${fps} fps: finds most kicks`, () => {
      const r = run(tracks.loud, fps);
      expect(r.onKick).toBeGreaterThanOrEqual(TOTAL_KICKS * 0.6);
      expect(r.beats - r.onKick).toBeLessThanOrEqual(12);
      expect(r.bassSwing).toBeGreaterThan(0.15);
    });
  }
});
