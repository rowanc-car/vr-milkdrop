// Writes public/dev/test-track.wav: 30 s, 44.1 kHz, 16-bit mono.
// 120 BPM kick (decaying 55 Hz sine), off-beat hi-hat (noise burst), chord pad changing every 4 s.
// Node only, no dependencies.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SAMPLE_RATE = 44100;
const SECONDS = 30;
const BPM = 120;
const BEAT = 60 / BPM; // 0.5 s
const N = SAMPLE_RATE * SECONDS;

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'dev', 'test-track.wav');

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
}

// 16-bit PCM WAV
const dataBytes = N * 2;
const buf = Buffer.alloc(44 + dataBytes);
buf.write('RIFF', 0);
buf.writeUInt32LE(36 + dataBytes, 4);
buf.write('WAVE', 8);
buf.write('fmt ', 12);
buf.writeUInt32LE(16, 16); // PCM chunk size
buf.writeUInt16LE(1, 20); // PCM
buf.writeUInt16LE(1, 22); // mono
buf.writeUInt32LE(SAMPLE_RATE, 24);
buf.writeUInt32LE(SAMPLE_RATE * 2, 28); // byte rate
buf.writeUInt16LE(2, 32); // block align
buf.writeUInt16LE(16, 34); // bits per sample
buf.write('data', 36);
buf.writeUInt32LE(dataBytes, 40);
for (let i = 0; i < N; i++) {
  const s = Math.max(-1, Math.min(1, samples[i]));
  buf.writeInt16LE(Math.round(s * 32767), 44 + i * 2);
}

mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, buf);
console.log(`Wrote ${out} (${SECONDS} s, ${SAMPLE_RATE} Hz, 16-bit mono, ${buf.length} bytes)`);
