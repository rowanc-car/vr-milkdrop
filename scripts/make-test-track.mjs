// Writes public/demo/test-track.wav and test-track-loud.wav: 30 s, 44.1 kHz, 16-bit mono.
// Node only, no dependencies. The audio itself comes from testTrackSynth.mjs.
// Runs before `npm run dev` and `npm run build` (predev/prebuild), so the start screen's
// Play demo track button always has its files, in dev and in dist/demo/.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SAMPLE_RATE, SECONDS, renderTestTracks } from './testTrackSynth.mjs';

const outDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'demo');
const N = SAMPLE_RATE * SECONDS;
const { samples, loud } = renderTestTracks();

// 16-bit PCM WAV
function writeWav(name, samples) {
const out = join(outDir, name);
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
}

writeWav('test-track.wav', samples);
writeWav('test-track-loud.wav', loud);
