/** Samples in AudioSnapshot.waveform. Low enough to stay smooth when drawn as geometry. */
export const WAVEFORM_SIZE = 128;

/**
 * PURE: average blocks of `src` (time-domain bytes, 128 = silence) down into `out`.
 * `src.length` should be a multiple of `out.length`; any remainder is ignored.
 */
export function downsampleWaveform(src: Uint8Array, out: Uint8Array): void {
  const block = Math.floor(src.length / out.length);
  if (block < 1) {
    out.fill(128);
    return;
  }
  for (let i = 0; i < out.length; i++) {
    let sum = 0;
    const start = i * block;
    for (let j = 0; j < block; j++) sum += src[start + j];
    out[i] = Math.round(sum / block);
  }
}
