// Synthesises the demo track the app ships with: 96 s of stereo electronic music at 120 BPM
// (kick, clap, hats, bass, pads, arpeggio, lead, delay and reverb), written as a WAV.
// It is original, generated entirely by this script, so there are no licensing questions.
// Run it by hand, then encode and commit the result (the build does not run this):
//   node scripts/make-demo-music.mjs /tmp/demo.wav
//   ffmpeg -y -i /tmp/demo.wav -codec:a libmp3lame -b:a 192k public/music/demo.mp3
import { writeFileSync } from 'node:fs';

const SR = 44100;
const BPM = 120;
const BEAT = 60 / BPM;
const BAR = BEAT * 4;
const BARS = 48;
const N = Math.round(SR * BAR * BARS);
const out = process.argv[2] ?? 'demo.wav';

// ---- helpers ----
let seed = 0x2545f491;
const noise = () => {
  seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
  return ((seed >>> 0) / 0x80000000) - 1;
};
const midi = (m) => 440 * 2 ** ((m - 69) / 12);
/** Band-limited sawtooth (polyBLEP): no harsh aliasing. `ph` in 0..1, `dt` = freq / SR. */
const saw = (ph, dt) => {
  let v = 2 * ph - 1;
  if (ph < dt) { const x = ph / dt; v -= x + x - x * x - 1; }
  else if (ph > 1 - dt) { const x = (ph - 1) / dt; v -= x * x + x + x + 1; }
  return v;
};
/** Two-pole low-pass (two one-pole stages); state is a 2-element array. */
const lp2 = (s, x, cutoff) => {
  const k = 1 - Math.exp((-2 * Math.PI * cutoff) / SR);
  s[0] += (x - s[0]) * k;
  s[1] += (s[0] - s[1]) * k;
  return s[1];
};
const clamp01 = (x) => Math.min(1, Math.max(0, x));

// ---- harmony: Am, F, C, G, two bars each ----
const CHORDS = [
  { bass: 45, notes: [57, 60, 64, 69] }, // Am
  { bass: 41, notes: [57, 60, 65, 69] }, // F
  { bass: 48, notes: [55, 60, 64, 67] }, // C
  { bass: 43, notes: [55, 59, 62, 67] }, // G
];
const chordAt = (bar) => CHORDS[Math.floor(bar / 2) % 4];
const ARP = [0, 1, 2, 3, 2, 1, 2, 3, 0, 2, 1, 3, 2, 3, 1, 2]; // chord-tone index per 16th
const ARP_OCT = [0, 0, 0, 0, 12, 0, 12, 12, 0, 12, 0, 12, 12, 0, 12, 0];
const HAT_VEL = [0.5, 0.2, 0.8, 0.25, 0.5, 0.2, 0.9, 0.3, 0.5, 0.2, 0.8, 0.25, 0.5, 0.35, 0.9, 0.45];
const BASS_GATE = [0, 0, 1, 1, 0, 1, 1, 0, 0, 1, 1, 1, 0, 0, 1, 1]; // off the kick
// Lead melody: scale degrees over A minor pentatonic, one note per beat over 8 beats (-1 = rest).
const LEAD = [76, -1, 79, 76, 74, -1, 72, 74, 76, -1, 81, 79, 76, 74, 72, -1];

// ---- arrangement, by bar ----
const section = (bar) => ({
  kick: (bar >= 8 && bar < 24) || (bar >= 32 && bar < 46),
  clap: (bar >= 16 && bar < 24) || (bar >= 32 && bar < 44),
  hats: bar >= 4 && bar < 46 ? (bar < 8 ? (bar - 4) / 4 : bar >= 24 && bar < 32 ? 0.45 : 1) : 0,
  openHat: (bar >= 16 && bar < 24) || (bar >= 32 && bar < 44),
  bass: (bar >= 8 && bar < 24) || (bar >= 32 && bar < 44),
  arp: bar < 44 ? (bar < 2 ? 0.5 : 1) : 0.6,
  lead: (bar >= 16 && bar < 24) || (bar >= 36 && bar < 44),
  roll: bar >= 30 && bar < 32, // snare roll into the second drop
  pad: bar >= 24 && bar < 32 ? 1.3 : 1,
});

// ---- state ----
const L = new Float32Array(N);
const R = new Float32Array(N);
const padPh = new Float64Array(16);
const padLp = [[0, 0], [0, 0]];
let bassPh = 0;
const bassLp = [0, 0];
let arpPh = 0, arpPh2 = 0;
const arpLp = [0, 0];
let leadPh = 0, leadPh2 = 0;
const leadLp = [0, 0];
let hatLp = 0, clapLp = 0, clapLp2 = 0;
// Ping-pong delay (dotted eighth) and a small Schroeder reverb per channel.
const DLY = Math.round(SR * BEAT * 0.75);
const dl = new Float32Array(DLY), dr = new Float32Array(DLY);
const mkReverb = (combs, allpasses) => ({
  combs: combs.map((n) => ({ buf: new Float32Array(n), i: 0, lp: 0 })),
  aps: allpasses.map((n) => ({ buf: new Float32Array(n), i: 0 })),
});
const revL = mkReverb([1557, 1617, 1491, 1422, 1277, 1356], [225, 556]);
const revR = mkReverb([1580, 1640, 1514, 1445, 1300, 1379], [248, 579]);
const reverb = (rv, x) => {
  let sum = 0;
  for (const c of rv.combs) {
    const y = c.buf[c.i];
    c.lp += (y - c.lp) * 0.35; // damping: highs die faster, like a real room
    c.buf[c.i] = x + c.lp * 0.82;
    c.i = (c.i + 1) % c.buf.length;
    sum += y;
  }
  let v = sum / rv.combs.length;
  for (const a of rv.aps) {
    const y = a.buf[a.i];
    a.buf[a.i] = v + y * 0.5;
    a.i = (a.i + 1) % a.buf.length;
    v = y - v * 0.5;
  }
  return v;
};

for (let i = 0; i < N; i++) {
  const t = i / SR;
  const beat = t / BEAT;
  const bar = Math.floor(beat / 4);
  const s = section(bar);
  const chord = chordAt(bar);
  const step = Math.floor(beat * 4); // 16th index
  const tStep = (beat * 4 - step) * (BEAT / 4);
  const tb = (beat - Math.floor(beat)) * BEAT; // time since the beat
  const barPos = beat / 4 - bar;

  // Kick, and the "pumping" it causes in everything else.
  let kick = 0, duck = 1;
  if (s.kick) {
    const ph = 2 * Math.PI * (46 * tb + (120 / 38) * (1 - Math.exp(-tb * 38)));
    kick = Math.sin(ph) * Math.exp(-tb * 6.5) + noise() * Math.exp(-tb * 500) * 0.25;
    duck = 1 - 0.75 * Math.exp(-tb * 7);
  }

  // Clap on beats 2 and 4 (three quick bursts), and the roll before the second drop.
  let clap = 0;
  const beatInBar = Math.floor(beat) % 4;
  const nz = noise();
  clapLp += (nz - clapLp) * 0.55; clapLp2 += (clapLp - clapLp2) * 0.08;
  const clapNoise = clapLp - clapLp2; // band-passed noise
  if (s.clap && (beatInBar === 1 || beatInBar === 3)) {
    const burst = tb < 0.03 ? Math.exp(-((tb % 0.01) * 300)) : Math.exp(-(tb - 0.03) * 22);
    clap = clapNoise * burst * 1.6;
  }
  if (s.roll) {
    const rollPos = (bar - 30 + barPos) / 2; // 0..1 across the two bars
    const div = rollPos < 0.5 ? 2 : rollPos < 0.85 ? 4 : 8; // hits per beat speed up
    const tr = ((beat * div) % 1) * (BEAT / div);
    clap += clapNoise * Math.exp(-tr * 40) * (0.4 + 1.1 * rollPos);
  }

  // Hats: closed on every 16th, open on the off-beat.
  const hn = noise();
  hatLp += (hn - hatLp) * 0.45;
  const hatNoise = hn - hatLp; // high-passed noise
  let hat = hatNoise * Math.exp(-tStep * 95) * HAT_VEL[step % 16] * 0.5 * s.hats;
  if (s.openHat && step % 4 === 2) hat += hatNoise * Math.exp(-tStep * 13) * 0.38;

  // Bass: filtered saw on the chord root, playing between the kicks.
  let bass = 0;
  if (s.bass && BASS_GATE[step % 16]) {
    const f = midi(chord.bass - 12);
    bassPh = (bassPh + f / SR) % 1;
    const env = Math.exp(-tStep * 9);
    bass = lp2(bassLp, saw(bassPh, f / SR), 140 + 900 * env) * (0.35 + 0.65 * env) * 0.9;
    bass += Math.sin(2 * Math.PI * f * t) * 0.35 * Math.min(1, tStep * 200) * (0.5 + 0.5 * env); // sub
  } else {
    lp2(bassLp, 0, 140);
  }

  // Pad: the chord as detuned saws spread left and right, with a slowly opening filter.
  let padL = 0, padR = 0;
  for (let n = 0; n < 4; n++) {
    for (let d = 0; d < 2; d++) {
      const f = midi(chord.notes[n]) * (d ? 1.004 : 0.996);
      const k = n * 2 + d;
      padPh[k] = (padPh[k] + f / SR) % 1;
      const v = saw(padPh[k], f / SR);
      if ((n + d) % 2) padL += v; else padR += v;
    }
  }
  const padCut = 500 + 900 * (0.5 + 0.5 * Math.sin(t * 0.21)) + (bar >= 24 && bar < 32 ? 2500 * ((bar - 24 + barPos) / 8) : 0);
  const chordEdge = clamp01(((beat / 8) % 1) * 8 / 0.15) * clamp01((1 - ((beat / 8) % 1)) * 8 / 0.15); // soften chord changes
  const padAmp = 0.075 * s.pad * (0.35 + 0.65 * duck) * (0.6 + 0.4 * chordEdge);
  padL = lp2(padLp[0], padL, padCut) * padAmp;
  padR = lp2(padLp[1], padR, padCut) * padAmp;

  // Arpeggio: a plucked 16th-note pattern through the chord.
  const an = chord.notes[ARP[step % 16]] + ARP_OCT[step % 16] + 12;
  const af = midi(an);
  arpPh = (arpPh + af / SR) % 1; arpPh2 = (arpPh2 + (af * 1.003) / SR) % 1;
  const aEnv = Math.exp(-tStep * 16) * Math.min(1, tStep * 400);
  const arp = lp2(arpLp, saw(arpPh, af / SR) + (arpPh2 < 0.5 ? 0.5 : -0.5), 700 + 3800 * aEnv) * aEnv * 0.16 * s.arp;

  // Lead: a simple melody, one note per beat, with vibrato.
  let lead = 0;
  const ln = LEAD[Math.floor(beat) % 16];
  if (s.lead && ln >= 0) {
    const lf = midi(ln) * (1 + 0.004 * Math.sin(t * 34) * Math.min(1, tb * 6));
    leadPh = (leadPh + lf / SR) % 1; leadPh2 = (leadPh2 + (lf * 2.001) / SR) % 1;
    const lEnv = Math.min(1, tb * 60) * Math.exp(-tb * 2.2);
    lead = lp2(leadLp, saw(leadPh, lf / SR) * 0.7 + Math.sin(2 * Math.PI * leadPh2) * 0.5, 2600) * lEnv * 0.2;
  }

  // Delay on the arp and lead (bounces left ↔ right), reverb on most things.
  const di = i % DLY;
  const dOutL = dl[di], dOutR = dr[di];
  dl[di] = (arp + lead) * 0.6 + dOutR * 0.42;
  dr[di] = dOutL * 0.42;
  const send = clap * 0.35 + arp * 0.5 + lead * 0.7 + hat * 0.1;
  const wetL = reverb(revL, send + padL * 0.5 + dOutL * 0.3);
  const wetR = reverb(revR, send + padR * 0.5 + dOutR * 0.3);

  const mid = kick * 0.95 + bass * duck * 0.8 + clap * 0.5;
  let l = mid + padL + hat * 0.8 + arp * 0.75 + lead * 0.8 + dOutL * 0.5 + wetL * 0.55;
  let r = mid + padR + hat * 0.6 + arp * 0.55 + lead * 0.8 + dOutR * 0.5 + wetR * 0.55;

  // Fade in and out, then a soft limiter so it is loud without harsh clipping.
  const fade = Math.min(1, t / 0.05, (N / SR - t) / 6);
  L[i] = Math.tanh(l * 1.25) * 0.93 * fade;
  R[i] = Math.tanh(r * 1.25) * 0.93 * fade;
}

// ---- 16-bit stereo WAV ----
const bytes = N * 4;
const buf = Buffer.alloc(44 + bytes);
buf.write('RIFF', 0); buf.writeUInt32LE(36 + bytes, 4); buf.write('WAVE', 8);
buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22);
buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34);
buf.write('data', 36); buf.writeUInt32LE(bytes, 40);
for (let i = 0; i < N; i++) {
  buf.writeInt16LE(Math.round(L[i] * 32767), 44 + i * 4);
  buf.writeInt16LE(Math.round(R[i] * 32767), 46 + i * 4);
}
writeFileSync(out, buf);
console.log(`Wrote ${out}: ${(N / SR).toFixed(0)} s stereo`);
