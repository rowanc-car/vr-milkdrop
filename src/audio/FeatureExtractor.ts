import type { AudioLevels } from './types';

const ATTACK_RATE = 30; // 1/s when rising
const RELEASE_RATE = 6; // 1/s when falling

// Beat = a sudden rise in the bass spectrum ("spectral flux"), not a high level. The analyser's
// bytes are on a dB scale, so a kick over a loud, sustained bass line is only a few percent
// higher in level, but it is still a clear jump from one frame to the next.
const BEAT_FLUX_MIN = 0.05; // minimum rise, as a fraction of the byte scale
const BEAT_FLUX_RATIO = 2; // and this many times the recent average rise
const BEAT_MIN_LEVEL = 0.1; // ignore onsets in near-silence
const BEAT_REFRACTORY = 0.25; // s
const HISTORY = 16; // frames of bass spectrum kept (covers one analysis window up to ~300 fps)

// Levels: part absolute, part relative to the band's own recent range, so loud mastered music
// (which sits in a narrow band near the top of the dB scale) still moves the visuals.
const RANGE_SECONDS = 4; // time constant with which the tracked low/high close in on the signal
const RANGE_MIN_SPAN = 0.25;
const ABSOLUTE_MIX = 0.4;

interface BinRange { start: number; end: number } // [start, end)

/** One band's level: raw mean → range-adapted → smoothed. */
class Band {
  private lo = 0;
  private hi = 0;
  private value = 0;

  update(raw: number, dt: number): number {
    const k = 1 - Math.exp(-dt / RANGE_SECONDS);
    this.hi = Math.max(raw, this.hi + (raw - this.hi) * k);
    this.lo = Math.min(raw, this.lo + (raw - this.lo) * k);
    const relative = Math.min(1, (raw - this.lo) / Math.max(this.hi - this.lo, RANGE_MIN_SPAN));
    const target = ABSOLUTE_MIX * raw + (1 - ABSOLUTE_MIX) * relative;
    const rate = target > this.value ? ATTACK_RATE : RELEASE_RATE;
    this.value += (target - this.value) * (1 - Math.exp(-dt * rate));
    return this.value;
  }
}

/**
 * PURE: turns a byte frequency spectrum (AnalyserNode.getByteFrequencyData, smoothing 0) into
 * the numeric AudioSnapshot fields. Smoothing and beat detection are frame-rate independent.
 */
export class FeatureExtractor {
  private readonly bassBins: BinRange;
  private readonly midBins: BinRange;
  private readonly trebleBins: BinRange;
  private readonly volumeBins: BinRange;
  private readonly windowSeconds: number;

  private readonly bass = new Band();
  private readonly mid = new Band();
  private readonly treble = new Band();
  private readonly volume = new Band();

  // Recent bass spectra, so each frame is compared with one about a window-length older.
  private readonly history: Uint8Array[] = [];
  private readonly historyTime = new Float64Array(HISTORY);
  private head = 0;
  private filled = 0;
  private fluxAvg = 0;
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
    this.windowSeconds = fftSize / sampleRate;
    const bassCount = this.bassBins.end - this.bassBins.start;
    for (let i = 0; i < HISTORY; i++) this.history.push(new Uint8Array(bassCount));
  }

  process(freq: Uint8Array, dt: number, time: number): AudioLevels {
    const rawBass = mean(freq, this.bassBins);

    const flux = this.bassFlux(freq, time);
    const above =
      flux > BEAT_FLUX_MIN && flux > this.fluxAvg * BEAT_FLUX_RATIO && rawBass > BEAT_MIN_LEVEL;
    // Rising edge only, so one onset spread over several frames is one beat.
    const beat = above && !this.wasAbove && time - this.lastBeat > BEAT_REFRACTORY;
    this.wasAbove = above;
    if (beat) this.lastBeat = time;
    this.fluxAvg += (flux - this.fluxAvg) * (1 - Math.exp(-dt)); // ~1 s average

    return {
      bass: this.bass.update(rawBass, dt),
      mid: this.mid.update(mean(freq, this.midBins), dt),
      treble: this.treble.update(mean(freq, this.trebleBins), dt),
      volume: this.volume.update(mean(freq, this.volumeBins), dt),
      beat,
      time,
    };
  }

  /**
   * Mean positive change across the bass bins, 0..1 of the byte scale, against the spectrum from
   * about one analysis window ago. An onset slides into the window over that long, so comparing
   * with the previous frame would see only part of the jump at high frame rates.
   */
  private bassFlux(freq: Uint8Array, time: number): number {
    // Newest stored frame that is at least a window old; else the oldest we have.
    let ref: Uint8Array | undefined;
    for (let k = 1; k <= this.filled; k++) {
      const i = (this.head - k + HISTORY) % HISTORY;
      ref = this.history[i];
      if (time - this.historyTime[i] >= this.windowSeconds) break;
    }
    const slot = this.history[this.head];
    let sum = 0;
    for (let i = 0; i < slot.length; i++) {
      const v = freq[this.bassBins.start + i] ?? 0;
      const before = ref ? ref[i] : 0;
      if (v > before) sum += v - before;
    }
    // `ref` may be the slot about to be overwritten, so store only after comparing.
    for (let i = 0; i < slot.length; i++) slot[i] = freq[this.bassBins.start + i] ?? 0;
    this.historyTime[this.head] = time;
    this.head = (this.head + 1) % HISTORY;
    if (this.filled < HISTORY) this.filled++;
    return slot.length > 0 ? sum / slot.length / 255 : 0;
  }
}

function mean(freq: Uint8Array, r: BinRange): number {
  const end = Math.min(r.end, freq.length);
  if (end <= r.start) return 0;
  let sum = 0;
  for (let i = r.start; i < end; i++) sum += freq[i];
  return sum / (end - r.start) / 255;
}
