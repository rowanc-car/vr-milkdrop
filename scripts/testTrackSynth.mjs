// Synthesises the two test tracks as Float32Arrays (shared by the WAV writer and the tests).
// test-track: 120 BPM kick (decaying 55 Hz sine), off-beat hi-hat (noise burst), chord pad changing every 4 s.
// test-track-loud: the same parts plus a sustained bass line, pushed through a soft limiter, so it
// behaves like loud mastered music (the hard case for beat detection).

export const SAMPLE_RATE = 44100;
export const SECONDS = 30;
export const BPM = 120;

export function renderTestTracks() {
const BEAT = 60 / BPM; // 0.5 s
const N = SAMPLE_RATE * SECONDS;


// Deterministic noise so the file is reproducible.
let seed = 0x12345678;
const noise = () => {
  seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
  return ((seed >>> 0) / 0xffffffff) * 2 - 1;
};

const midiHz = (m) => 440 * 2 ** ((m - 69) / 12);
// Am, F, C, G (root-position triads, octave 3-4)
const CHORDS = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]].map((c) => c.map(midiHz));
const CHORD_LEN = 4;

const samples = new Float32Array(N);
const loud = new Float32Array(N);
for (let i = 0; i < N; i++) {
  const t = i / SAMPLE_RATE;

  // Kick on every beat: 55 Hz sine with a short pitch drop and exponential decay.
  const tb = t % BEAT;
  const kickPhase = 2 * Math.PI * (55 * tb + (60 / 40) * (1 - Math.exp(-tb * 40)));
  const kick = Math.sin(kickPhase) * Math.exp(-tb * 8);

  // Hi-hat on the off-beats: short noise burst.
  const to = (t + BEAT / 2) % BEAT;
  const hat = to < 0.05 ? noise() * Math.exp(-to * 90) : 0;

  // Pad: three sines with slow attack/release per chord.
  const ci = Math.floor(t / CHORD_LEN) % CHORDS.length;
  const tc = t % CHORD_LEN;
  const env = Math.min(1, tc / 0.4) * Math.min(1, (CHORD_LEN - tc) / 0.4);
  let pad = 0;
  for (const f of CHORDS[ci]) pad += Math.sin(2 * Math.PI * f * t) + 0.3 * Math.sin(2 * Math.PI * 2 * f * t);
  pad *= env / CHORDS[ci].length;

  // Fade in/out at the very ends to avoid clicks.
  const edge = Math.min(1, t / 0.02, (SECONDS - t) / 0.02);
  samples[i] = edge * (0.8 * kick + 0.25 * hat + 0.2 * pad);

  // Loud variant: sustained bass an octave under the chord root (with harmonics), louder pad, soft limiter.
  const root = CHORDS[ci][0] / 2;
  const bassLine = Math.sin(2 * Math.PI * root * t) + 0.5 * Math.sin(2 * Math.PI * 2 * root * t);
  loud[i] = edge * Math.tanh(2.2 * (0.8 * kick + 0.3 * hat + 0.5 * pad + 0.45 * bassLine));
}

  return { samples, loud };
}
