/** The numeric part of a snapshot, produced by the pure FeatureExtractor. */
export type AudioLevels = Omit<AudioSnapshot, 'waveform'>;

export interface AudioSnapshot {
  bass: number;     // 0..1, smoothed
  mid: number;      // 0..1, smoothed
  treble: number;   // 0..1, smoothed
  volume: number;   // 0..1, smoothed overall level
  beat: boolean;    // true on the frame a beat onset is detected
  time: number;     // seconds since playback started
  /** Current waveform: WAVEFORM_SIZE time-domain bytes, 128 = silence. Reused every frame; copy to keep. */
  waveform: Uint8Array;
}
