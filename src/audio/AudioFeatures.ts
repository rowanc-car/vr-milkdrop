import { FeatureExtractor } from './FeatureExtractor';
import type { AudioSnapshot } from './types';

/** Reads an AnalyserNode each frame and turns it into an AudioSnapshot. */
export class AudioFeatures {
  private readonly extractor: FeatureExtractor;
  private readonly freq: Uint8Array<ArrayBuffer>;
  private time = 0;

  constructor(
    private readonly analyser: AnalyserNode,
    private readonly isPlaying: () => boolean = () => true,
  ) {
    this.extractor = new FeatureExtractor(analyser.context.sampleRate, analyser.fftSize);
    this.freq = new Uint8Array(analyser.frequencyBinCount);
  }

  read(dt: number): AudioSnapshot {
    if (this.isPlaying()) this.time += dt;
    this.analyser.getByteFrequencyData(this.freq);
    return this.extractor.process(this.freq, dt, this.time);
  }
}
