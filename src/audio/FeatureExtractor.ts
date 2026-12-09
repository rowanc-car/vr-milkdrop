import type { AudioSnapshot } from './types';

const ATTACK_RATE = 30; // 1/s when rising
const RELEASE_RATE = 6; // 1/s when falling
const BEAT_RATIO = 1.4;
const BEAT_MIN = 0.15;
const BEAT_REFRACTORY = 0.25; // s

interface BinRange { start: number; end: number } // [start, end)

/**
 * PURE: turns a byte frequency spectrum (AnalyserNode.getByteFrequencyData) into
 * AudioSnapshot fields. Smoothing is frame-rate independent.
 */
export class FeatureExtractor {
  private readonly bassBins: BinRange;
  private readonly midBins: BinRange;
  private readonly trebleBins: BinRange;
  private readonly volumeBins: BinRange;

  private bass = 0;
  private mid = 0;
  private treble = 0;
  private volume = 0;
  private bassAvg = 0;
  private lastBeat = -Infinity;
  private wasAbove = false;

  constructor(sampleRate: number, fftSize: number) {
    const binHz = sampleRate / fftSize;
    const binCount = fftSize / 2;
    const range = (lo: number, hi: number): BinRange => ({
      start: Math.min(binCount, Math.ceil(lo / binHz)),
      end: Math.min(binCount, Math.ceil(hi / binHz)),
    });
    this.bassBins = range(20, 250);
    this.midBins = range(250, 2000);
    this.trebleBins = range(2000, 16000);
    this.volumeBins = range(20, 16000);
  }

  process(freq: Uint8Array, dt: number, time: number): AudioSnapshot {
    const rawBass = mean(freq, this.bassBins);

    // Rising edge only: a sustained note crosses the threshold once, so it beats once.
    const above = rawBass > this.bassAvg * BEAT_RATIO && rawBass > BEAT_MIN;
    const beat = above && !this.wasAbove && time - this.lastBeat > BEAT_REFRACTORY;
    this.wasAbove = above;
    if (beat) this.lastBeat = time;
    // ~1 s time constant, updated after the comparison.
    this.bassAvg += (rawBass - this.bassAvg) * (1 - Math.exp(-dt));

    this.bass = smooth(this.bass, rawBass, dt);
    this.mid = smooth(this.mid, mean(freq, this.midBins), dt);
    this.treble = smooth(this.treble, mean(freq, this.trebleBins), dt);
    this.volume = smooth(this.volume, mean(freq, this.volumeBins), dt);

    return { bass: this.bass, mid: this.mid, treble: this.treble, volume: this.volume, beat, time };
  }
}

function mean(freq: Uint8Array, r: BinRange): number {
  const end = Math.min(r.end, freq.length);
  if (end <= r.start) return 0;
  let sum = 0;
  for (let i = r.start; i < end; i++) sum += freq[i];
  return sum / (end - r.start) / 255;
}

function smooth(current: number, target: number, dt: number): number {
  const rate = target > current ? ATTACK_RATE : RELEASE_RATE;
  return current + (target - current) * (1 - Math.exp(-dt * rate));
}
