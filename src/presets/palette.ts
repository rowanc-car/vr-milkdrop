import { DEFAULT_PALETTE } from './PresetMood';

const BINS = 6; // hue sectors
const VIVID = 0.7; // share of a colour's grey component that is removed
const MIN_BRIGHT = 0.7; // palette colours are lifted so their strongest channel is at least this

// Scratch, reused between calls.
const weight = new Float64Array(BINS);
const sum = new Float64Array(BINS * 3);

/**
 * PURE: the three dominant colours of a small RGBA image (e.g. 8×8 = 256 bytes), written into
 * `out` as 9 floats (0..1), strongest first. Pixels vote for their hue sector, weighted by how
 * colourful and bright they are, so a small vivid area beats a large grey one.
 * Grey or black images fall back to the default palette. Returns `out`.
 */
export function extractPalette(rgba: ArrayLike<number>, out: Float32Array): Float32Array {
  weight.fill(0);
  sum.fill(0);
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    const r = rgba[i] / 255;
    const g = rgba[i + 1] / 255;
    const b = rgba[i + 2] / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const chroma = max - min;
    if (chroma < 0.08 || max < 0.1) continue; // grey or near-black: no vote
    let hue: number;
    if (max === r) hue = ((g - b) / chroma + 6) % 6;
    else if (max === g) hue = (b - r) / chroma + 2;
    else hue = (r - g) / chroma + 4;
    const bin = Math.min(BINS - 1, Math.floor(hue));
    const w = chroma * max;
    weight[bin] += w;
    sum[bin * 3] += r * w;
    sum[bin * 3 + 1] += g * w;
    sum[bin * 3 + 2] += b * w;
  }

  let found = 0;
  for (let n = 0; n < 3; n++) {
    let best = -1;
    for (let bin = 0; bin < BINS; bin++) {
      if (weight[bin] > 0 && (best < 0 || weight[bin] > weight[best])) best = bin;
    }
    if (best < 0) break;
    let r = sum[best * 3] / weight[best];
    let g = sum[best * 3 + 1] / weight[best];
    let b = sum[best * 3 + 2] / weight[best];
    // Pastel averages make washed-out glows: pull out most of the shared grey to keep the hue vivid.
    const grey = Math.min(r, g, b) * VIVID;
    r -= grey;
    g -= grey;
    b -= grey;
    const lift = MIN_BRIGHT / Math.max(r, g, b, 1e-6);
    if (lift > 1) {
      r *= lift;
      g *= lift;
      b *= lift;
    }
    out[found * 3] = r;
    out[found * 3 + 1] = g;
    out[found * 3 + 2] = b;
    weight[best] = 0; // taken
    found++;
  }

  if (found === 0) {
    out.set(DEFAULT_PALETTE);
    return out;
  }
  // Fewer than three hues: repeat what we have so every slot is a real colour from the image.
  for (let n = found; n < 3; n++) {
    const from = (n - found) % found;
    out[n * 3] = out[from * 3];
    out[n * 3 + 1] = out[from * 3 + 1];
    out[n * 3 + 2] = out[from * 3 + 2];
  }
  return out;
}
