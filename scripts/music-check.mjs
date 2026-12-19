// Music-folder mode, end to end: the PC page plays a folder of files and an (emulated-free, desktop
// preview) headset page hears it, through the real PeerJS connection service. Checks pairing, that
// sound arrives and is played, the track name, and next / pause from the headset.
// Usage: npm run dev, then npm run test:music. BASE_URL, CHROME_PATH and XR_SHOTS as in xr-check.mjs.
import { copyFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const base = process.env.BASE_URL ?? 'http://localhost:5173/';
const SHOTS = process.env.XR_SHOTS;
const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// A small "music folder" made from the generated test tracks.
const folder = join(mkdtempSync(join(tmpdir(), 'vrmd-music-')), 'Music');
mkdirSync(join(folder, 'Album'), { recursive: true });
copyFileSync(join(root, 'public/demo/test-track-loud.wav'), join(folder, 'Album', '01 First song.wav'));
copyFileSync(join(root, 'public/demo/test-track.wav'), join(folder, 'Album', '02 Second song.wav'));
copyFileSync(join(root, 'package.json'), join(folder, 'Album', 'cover.json')); // not music: must be ignored

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || undefined,
  headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'],
});
const results = [];
const check = (name, ok, extra = '') => results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? `  (${extra})` : ''}`);
const errors = [];
const watch = (page, tag) => {
  page.on('console', (m) => m.type() === 'error' && errors.push(`${tag}: ${m.text()}`));
  page.on('pageerror', (e) => errors.push(`${tag}: ${e.message}`));
};

const pc = await browser.newPage({ viewport: { width: 900, height: 900 } });
watch(pc, 'pc');
await pc.goto(`${base}sender.html`);
await pc.waitForTimeout(2500);
await pc.getByText('A music folder').click();
await pc.locator('#music-folder').setInputFiles(folder);
await pc.waitForTimeout(800);
check('PC lists the music files only, in order', (await pc.locator('#track-list li').count()) === 2, await pc.locator('#track-list li').first().innerText());
check('PC waits for a headset before playing', /waiting for the headset/.test(await pc.locator('#now-playing').innerText()));
const code = (await pc.locator('#code').innerText()).trim();

const hs = await browser.newPage({ viewport: { width: 960, height: 540 } });
watch(hs, 'headset');
await hs.goto(`${base}?particles=2000&dome=512&hud=0&doubles=0`);
await hs.waitForTimeout(1000);
await hs.locator('#use-stream').click();
await hs.locator('#stream-code').fill(code);
await hs.locator('#stream-connect').click();
await pc.locator('#allow').waitFor({ state: 'visible', timeout: 25000 }).catch(() => {});
check('PC asks before sending music to a new headset', /play this music/.test(await pc.locator('#request-text').innerText()));
await pc.locator('#allow').click();
await hs.waitForFunction(() => /Playing music from the PC/.test(document.getElementById('stream-status').textContent), null, { timeout: 25000 }).catch(() => {});
check('headset says it is playing music from the PC', /Playing music from the PC/.test(await hs.locator('#stream-status').innerText()));
await hs.getByRole('button', { name: /desktop preview/i }).click();
await hs.waitForTimeout(7000);

const state = () =>
  hs.evaluate(() => {
    const s = window.__vrmd;
    return { source: s.audioSource, picture: s.streaming, track: s.pcTrack, bass: s.bass, beats: s.beats };
  });
let s = await state();
check('the headset keeps its own visuals (no PC picture) and uses the PC sound', s.source === 'stream' && s.picture === false, JSON.stringify(s));
check('sound arrives: the visuals follow it', s.bass > 0.05 && s.beats > 0, `bass ${s.bass.toFixed(2)}, beats ${s.beats}`);
check('track name shows in the headset', s.track === '01 First song', s.track);
check('PC shows it playing', /♪ 01 First song/.test(await pc.locator('#now-playing').innerText()));
if (SHOTS) await pc.screenshot({ path: `${SHOTS}/music-pc.png` });

await hs.keyboard.press('n'); // next track, as the wrist menu does
await hs.waitForTimeout(2500);
s = await state();
check('Next track from the headset changes the track on the PC', s.track === '02 Second song', s.track);

await hs.keyboard.press(' '); // play/pause
await hs.waitForTimeout(2000);
check('Pause from the headset pauses the PC', /paused/.test(await pc.locator('#now-playing').innerText()), await pc.locator('#now-playing').innerText());
const quietBeats = (await state()).beats;
await hs.waitForTimeout(2500);
check('…and the sound stops', (await state()).beats === quietBeats);
await hs.keyboard.press(' ');
await hs.waitForTimeout(2500);
check('Play resumes', (await state()).beats > quietBeats && /♪ 02 Second song/.test(await pc.locator('#now-playing').innerText()));

check('no console errors', errors.length === 0, errors.slice(0, 3).join(' | ').slice(0, 300));
await browser.close();
console.log(results.join('\n'));
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
