import { FeatureExtractor } from './FeatureExtractor';
import type { AudioSnapshot } from './types';
import { WAVEFORM_SIZE, downsampleWaveform } from './waveform';

/** Reads an AnalyserNode each frame and turns it into an AudioSnapshot. */
export class AudioFeatures {
  private readonly extractor: FeatureExtractor;
  private readonly freq: Uint8Array<ArrayBuffer>;
  private readonly wave: Uint8Array<ArrayBuffer>;
  private readonly waveform = new Uint8Array(WAVEFORM_SIZE).fill(128);
  private time = 0;

  constructor(
    private readonly analyser: AnalyserNode,
    private readonly isPlaying: () => boolean = () => true,
  ) {
    this.extractor = new FeatureExtractor(analyser.context.sampleRate, analyser.fftSize);
    this.freq = new Uint8Array(analyser.frequencyBinCount);
    this.wave = new Uint8Array(analyser.fftSize);
  }

  read(dt: number): AudioSnapshot {
    if (this.isPlaying()) this.time += dt;
    this.analyser.getByteFrequencyData(this.freq);
    this.analyser.getByteTimeDomainData(this.wave);
    downsampleWaveform(this.wave, this.waveform);
    return { ...this.extractor.process(this.freq, dt, this.time), waveform: this.waveform };
  }
}
