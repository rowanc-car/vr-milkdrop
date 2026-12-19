// The second demo track: about two minutes of ambient deep house at 122 BPM. Soft four-on-the-floor
// kick, swung hats, a syncopated "funky" bassline with octave pops and slides, electric-piano
// chord stabs (9th chords), a warm pad, bells with long echoes and a lot of reverb.
// Original, generated entirely by this script. Run by hand, then encode and commit:
//   node scripts/make-demo-music-2.mjs /tmp/demo2.wav
//   ffmpeg -y -i /tmp/demo2.wav -codec:a libmp3lame -b:a 320k public/music/deep-house.mp3
import { writeFileSync } from 'node:fs';

const SR = 44100;
const BPM = 122;
const BEAT = 60 / BPM;
const BARS = 64;
const N = Math.round(SR * BEAT * 4 * BARS);
const SWING = 0.57; // where the off 16th falls inside each 8th (0.5 = straight)
const out = process.argv[2] ?? 'demo2.wav';

let seed = 0x1f3a5c77;
const noise = () => {
  seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
  return ((seed >>> 0) / 0x80000000) - 1;
};
const midi = (m) => 440 * 2 ** ((m - 69) / 12);
const TAU = 2 * Math.PI;
const saw = (ph, dt) => {
  let v = 2 * ph - 1;
  if (ph < dt) { const x = ph / dt; v -= x + x - x * x - 1; }
  else if (ph > 1 - dt) { const x = (ph - 1) / dt; v -= x * x + x + x + 1; }
  return v;
};
const lp2 = (s, x, cutoff) => {
  const k = 1 - Math.exp((-TAU * cutoff) / SR);
  s[0] += (x - s[0]) * k;
  s[1] += (s[0] - s[1]) * k;
  return s[1];
};

// ---- harmony: D minor, two bars per chord ----
const CHORDS = [
  { root: 38, notes: [53, 57, 60, 64] }, // Dm9  (F A C E over D)
  { root: 34, notes: [53, 57, 58, 62] }, // Bbmaj7
  { root: 31, notes: [53, 58, 62, 65] }, // Gm7/9
  { root: 33, notes: [52, 55, 60, 64] }, // Am7
];
const chordAt = (bar) => CHORDS[Math.floor(bar / 2) % 4];
// Bassline per 16th step: semitones above the chord root (null = rest), and length in steps.
const BASS = [
  [0, 2], null, null, [0, 1], null, [12, 1], null, [0, 1],
  null, [10, 1], [12, 2], null, null, [7, 1], [0, 1], [3, 1],
];
const BASS_B = [ // variation for every second bar
  [0, 2], null, [12, 1], null, [0, 1], null, [7, 1], [10, 1],
  null, [12, 1], null, [0, 2], null, [15, 1], [12, 1], [10, 1],
];
const STAB = [0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0]; // chord stabs, off the beat
const HAT = [0.35, 0.12, 0.5, 0.2, 0.35, 0.12, 0.55, 0.25, 0.35, 0.12, 0.5, 0.2, 0.35, 0.18, 0.55, 0.3];
const BELLS = [81, -1, -1, 76, -1, 77, -1, -1, 84, -1, -1, 81, -1, -1, 79, -1]; // one slot per beat, 4 bars

const section = (bar) => {
  const full = (bar >= 16 && bar < 32) || (bar >= 40 && bar < 56);
  return {
    kick: (bar >= 8 && bar < 32) || (bar >= 40 && bar < 62),
    bass: (bar >= 8 && bar < 32) || (bar >= 40 && bar < 60),
    hats: bar < 4 ? 0 : bar < 8 ? (bar - 4) / 4 : bar >= 32 && bar < 40 ? 0.4 : bar >= 60 ? 0.3 : 1,
    openHat: full,
    clap: full,
    stabs: (bar >= 16 && bar < 56) ? (bar >= 32 && bar < 40 ? 0.7 : 1) : 0,
    bells: bar < 8 || (bar >= 24 && bar < 56),
    pad: bar >= 32 && bar < 40 ? 1.5 : 1,
    air: bar < 8 || (bar >= 32 && bar < 40) ? 1 : 0.35,
  };
};

// ---- state ----
const L = new Float32Array(N), R = new Float32Array(N);
let prevStep = -1, prevBeat = -1;
let kickT = 9, clapT = 9, hatT = 9, hatVel = 0, openT = 9;
let bassT = 9, bassLen = 0, bassTarget = 55, bassF = 55, bassPh = 0, bassOn = false;
const bassLp = [0, 0];
let stabT = 9, stabChord = CHORDS[0];
let bellT = 9, bellF = 880;
const padPh = new Float64Array(8);
const padLp = [[0, 0], [0, 0]];
let hatHp = 0, clapA = 0, clapB = 0, airL = [0, 0], airR = [0, 0];
const DLY = Math.round(SR * BEAT * 0.75);
const dl = new Float32Array(DLY), dr = new Float32Array(DLY);
const mkReverb = (combs, aps) => ({
  combs: combs.map((n) => ({ buf: new Float32Array(n), i: 0, lp: 0 })),
  aps: aps.map((n) => ({ buf: new Float32Array(n), i: 0 })),
});
// Longer, darker room than the first track: this one is meant to float.
const revL = mkReverb([2205, 2469, 2690, 2998, 3175, 3439], [347, 113, 37]);
const revR = mkReverb([2228, 2492, 2713, 3021, 3198, 3462], [370, 136, 60]);
const reverb = (rv, x) => {
  let sum = 0;
  for (const c of rv.combs) {
    const y = c.buf[c.i];
    c.lp += (y - c.lp) * 0.28;
    c.buf[c.i] = x + c.lp * 0.88;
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

const dt = 1 / SR;
for (let i = 0; i < N; i++) {
  const t = i / SR;
  const beat = t / BEAT;
  const bar = Math.floor(beat / 4);
  const s = section(bar);
  const chord = chordAt(bar);

  // Swung 16ths: each 8th note holds two steps, the second one late.
  const eighth = beat * 2;
  const inEighth = eighth - Math.floor(eighth);
  const step = Math.floor(eighth) * 2 + (inEighth >= SWING ? 1 : 0);
  const s16 = step % 16;

  if (step !== prevStep) {
    prevStep = step;
    if (s.hats > 0) { hatT = 0; hatVel = HAT[s16] * s.hats; }
    if (s.openHat && s16 % 4 === 2) openT = 0;
    if (s.stabs > 0 && STAB[s16]) { stabT = 0; stabChord = chord; }
    const note = (bar % 2 ? BASS_B : BASS)[s16];
    if (s.bass && note) {
      bassTarget = midi(chord.root + note[0]);
      if (!bassOn) bassF = bassTarget; // slide only between joined notes
      bassT = 0; bassLen = note[1] * (BEAT / 4) * 0.92; bassOn = true;
    }
  }
  const beatIndex = Math.floor(beat);
  if (beatIndex !== prevBeat) {
    prevBeat = beatIndex;
    if (s.kick) kickT = 0;
    if (s.clap && (beatIndex % 4 === 1 || beatIndex % 4 === 3)) clapT = 0;
    const bell = BELLS[beatIndex % 16];
    if (s.bells && bell > 0) { bellT = 0; bellF = midi(bell); }
  }

  // Kick: deep and soft. Everything else ducks under it ("pumping").
  const kick = Math.sin(TAU * (48 * kickT + (75 / 30) * (1 - Math.exp(-kickT * 30)))) * Math.exp(-kickT * 5.5)
    + noise() * Math.exp(-kickT * 700) * 0.12;
  const duck = 1 - 0.6 * Math.exp(-kickT * 6);

  // Clap with a long tail from the reverb.
  const cn = noise();
  clapA += (cn - clapA) * 0.5; clapB += (clapA - clapB) * 0.1;
  const clapBurst = clapT < 0.028 ? Math.exp(-((clapT % 0.0095) * 320)) : Math.exp(-(clapT - 0.028) * 26);
  const clap = (clapA - clapB) * clapBurst * 1.3;

  // Hats: tight closed ones on the swung 16ths, an airy open one on the off-beat.
  const hn = noise();
  hatHp += (hn - hatHp) * 0.5;
  const hiss = hn - hatHp;
  const hat = hiss * Math.exp(-hatT * 110) * hatVel * 0.42 + hiss * Math.exp(-openT * 11) * 0.2 * (openT < 9 ? 1 : 0);

  // Funky bass: a plucked, filtered saw with a sine underneath; notes slide into each other.
  bassF += (bassTarget - bassF) * 0.0025;
  bassPh = (bassPh + bassF / SR) % 1;
  if (bassT > bassLen) bassOn = false;
  const bassGate = bassT <= bassLen ? Math.min(1, bassT * 500) : Math.exp(-(bassT - bassLen) * 60);
  const pluck = Math.exp(-bassT * 13);
  const bass = (lp2(bassLp, saw(bassPh, bassF / SR), 110 + 1700 * pluck) * (0.55 + 0.6 * pluck)
    + Math.sin(TAU * bassPh) * 0.55) * bassGate * (0.35 + 0.65 * duck) * 0.62;

  // Electric-piano stabs (simple FM): bright at the start, mellow as they ring. Slow left-right drift.
  let keys = 0;
  if (stabT < 2) {
    const env = Math.min(1, stabT * 300) * Math.exp(-stabT * 5.5);
    const index = 1.6 * Math.exp(-stabT * 9) + 0.25;
    for (const n of stabChord.notes) {
      const f = midi(n + 12);
      keys += Math.sin(TAU * f * t + index * Math.sin(TAU * f * t)) + 0.3 * Math.sin(TAU * f * 2.001 * t);
    }
    keys *= env * 0.05 * s.stabs;
  }
  const pan = 0.5 + 0.35 * Math.sin(t * 0.9);

  // Pad: the chord, low and warm.
  let padL = 0, padR = 0;
  for (let n = 0; n < 4; n++) {
    for (let d = 0; d < 2; d++) {
      const f = midi(chord.notes[n]) * (d ? 1.0035 : 0.9965);
      const k = n * 2 + d;
      padPh[k] = (padPh[k] + f / SR) % 1;
      const v = saw(padPh[k], f / SR);
      if ((n + d) % 2) padL += v; else padR += v;
    }
  }
  const inBar = beat / 8 - Math.floor(beat / 8);
  const soft = Math.min(1, inBar * 8 / 0.25, (1 - inBar) * 8 / 0.25);
  const padCut = 380 + 420 * (0.5 + 0.5 * Math.sin(t * 0.13)) + (bar >= 32 && bar < 40 ? 1800 * ((beat / 4 - 32) / 8) : 0);
  const padAmp = 0.06 * s.pad * (0.4 + 0.6 * duck) * (0.5 + 0.5 * soft);
  padL = lp2(padLp[0], padL, padCut) * padAmp;
  padR = lp2(padLp[1], padR, padCut) * padAmp;

  // Air: slow filtered noise, like distant surf. Bells: glassy notes that echo away.
  const swell = 0.5 + 0.5 * Math.sin(t * 0.37);
  const aL = lp2(airL, noise(), 500 + 1600 * swell) * 0.05 * s.air;
  const aR = lp2(airR, noise(), 500 + 1600 * (1 - swell)) * 0.05 * s.air;
  const bell = bellT < 4
    ? (Math.sin(TAU * bellF * t) + 0.4 * Math.sin(TAU * bellF * 2.76 * t) * Math.exp(-bellT * 6)) * Math.exp(-bellT * 2.6) * Math.min(1, bellT * 400) * 0.07
    : 0;

  // Echo (bells and keys bounce left ↔ right) and reverb.
  const di = i % DLY;
  const eL = dl[di], eR = dr[di];
  dl[di] = bell + keys * 0.5 + eR * 0.5;
  dr[di] = eL * 0.5;
  const send = clap * 0.5 + keys * 0.6 + bell * 0.8 + hat * 0.12;
  const wetL = reverb(revL, send + padL * 0.6 + aL + eL * 0.4);
  const wetR = reverb(revR, send + padR * 0.6 + aR + eR * 0.4);

  const mid = (s.kick || kickT < 1 ? kick * 0.85 : 0) + bass + clap * 0.32;
  const l = mid + padL + aL + hat * 0.7 + keys * (1 - pan) * 1.6 + bell * 0.6 + eL * 0.55 + wetL * 0.8;
  const r = mid + padR + aR + hat * 0.55 + keys * pan * 1.6 + bell * 0.6 + eR * 0.55 + wetR * 0.8;

  const fade = Math.min(1, t / 3, (N / SR - t) / 10);
  L[i] = Math.tanh(l * 1.15) * 0.92 * fade;
  R[i] = Math.tanh(r * 1.15) * 0.92 * fade;

  kickT += dt; clapT += dt; hatT += dt; openT += dt; bassT += dt; stabT += dt; bellT += dt;
}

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
