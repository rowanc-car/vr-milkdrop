// Streams from the PC sender page (with Chromium's fake screen capture) to an emulated Quest 3,
// through the real PeerJS connection service, and checks pairing, approval, VR, stop and resume.
// Usage: npm run dev, then npm run test:stream. BASE_URL, CHROME_PATH and XR_SHOTS as in xr-check.mjs.
import { createRequire } from 'node:module';
import { chromium } from 'playwright-core';

const IWER = createRequire(import.meta.url).resolve('iwer/build/iwer.min.js');
const base = process.env.BASE_URL ?? 'http://localhost:5173/';
const SHOTS = process.env.XR_SHOTS;
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required',
    '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--auto-select-desktop-capture-source=Entire screen'] });
const results = []; const check = (n, ok, x = '') => results.push((ok ? 'PASS  ' : 'FAIL  ') + n + (x ? '  (' + x + ')' : ''));
const errs = [];
const watch = (page, tag) => { page.on('console', m => m.type() === 'error' && errs.push(tag + ': ' + m.text())); page.on('pageerror', e => errs.push(tag + ': ' + e.message)); };

const pc = await browser.newPage({ viewport: { width: 900, height: 700 } }); watch(pc, 'pc');
await pc.goto(base + 'sender.html'); await pc.waitForTimeout(2500);
const code = (await pc.locator('#code').innerText()).trim();
check('sender page shows a pairing code', /^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code), code.replace(/[A-Z0-9]/g, 'X'));
await pc.locator('#start').click(); await pc.waitForTimeout(2500);
check('sender is sharing', await pc.locator('#stop').isVisible());

const hs = await browser.newPage({ viewport: { width: 1280, height: 640 } }); watch(hs, 'headset');
await hs.addInitScript({ path: IWER });
await hs.addInitScript(() => { const d = new IWER.XRDevice(IWER.metaQuest3, { stereoEnabled: true }); d.installRuntime({ forceInstall: true }); d.position.set(0, 1.6, 0); window.xrDevice = d; });
await hs.goto(base + '?particles=4000&auto=0&hud=0'); await hs.waitForTimeout(1200);
await hs.locator('#use-stream').click();
await hs.locator('#stream-code').fill(code.toLowerCase().replace('-', ' '));
await hs.locator('#stream-connect').click();
await pc.locator('#allow').waitFor({ state: 'visible', timeout: 25000 }).catch(() => {});
check('PC asks before sending to a new headset', await pc.locator('#allow').isVisible());
check('Enter VR stays disabled until allowed', await hs.locator('#enter-vr').isDisabled());
if (SHOTS) await hs.screenshot({ path: SHOTS + '/e2e-0-waiting.png' });
await pc.locator('#allow').click();
await hs.waitForFunction(() => /Streaming from PC/.test(document.getElementById('use-stream').textContent), null, { timeout: 25000 }).catch(() => {});
check('headset reports the stream is live', /Streaming from PC/.test(await hs.locator('#use-stream').innerText()), (await hs.locator('#stream-status').innerText()).slice(0, 80));
if (SHOTS) await hs.screenshot({ path: SHOTS + '/e2e-1-live.png' });
if (SHOTS) await pc.screenshot({ path: SHOTS + '/e2e-pc.png' });
await hs.getByRole('button', { name: /enter vr/i }).click(); await hs.waitForTimeout(7000);
let s = await hs.evaluate(() => ({ mode: window.__vrmd.mode, streaming: window.__vrmd.streaming, playing: window.__vrmd.playing }));
check('enters VR with the PC stream as the picture', s.mode === 'vr' && s.streaming === true, JSON.stringify(s));
if (SHOTS) await hs.screenshot({ path: SHOTS + '/e2e-2-vr.png' });
await pc.locator('#stop').click(); await hs.waitForTimeout(3000);
s = await hs.evaluate(() => ({ mode: window.__vrmd.mode, streaming: window.__vrmd.streaming }));
check('PC stops sharing: headset stays in VR and falls back to its own picture', s.mode === 'vr' && s.streaming === false, JSON.stringify(s));
await pc.locator('#start').click(); await hs.waitForTimeout(8000);
s = await hs.evaluate(() => ({ mode: window.__vrmd.mode, streaming: window.__vrmd.streaming }));
check('PC shares again: the stream comes back without leaving VR', s.mode === 'vr' && s.streaming === true, JSON.stringify(s));
check('no console errors', errs.length === 0, errs.slice(0, 3).join(' | ').slice(0, 300));
console.log(results.join('\n'));
await browser.close();
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
