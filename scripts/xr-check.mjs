// Runs the app in an emulated Meta Quest 3 (Meta's IWER runtime) inside headless Chromium and
// checks the whole VR path: session start, stereo rendering, controllers, hands, the quality
// governor and session end. It can't measure real headset performance or comfort.
//
// Usage: start the dev server (npm run dev), then: npm run test:xr
//   BASE_URL     page to test (default http://localhost:5173/)
//   CHROME_PATH  Chromium/Chrome binary (default: Playwright's own, if installed)
//   XR_SHOTS     folder for screenshots (default: none)
import { createRequire } from 'node:module';
import { chromium } from 'playwright-core';

const require = createRequire(import.meta.url);
const IWER = require.resolve('iwer/build/iwer.min.js');
const BASE = process.env.BASE_URL ?? 'http://localhost:5173/';
const SHOTS = process.env.XR_SHOTS;
const QUERY = '?audio=demo/test-track-loud.wav&particles=4000&dome=512';

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || undefined,
  headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'],
});

const results = [];
const check = (name, ok, extra = '') => results.push({ name, ok, extra });

async function openInVR(inputMode, extraQuery = '') {
  const page = await browser.newPage({ viewport: { width: 1280, height: 640 } });
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript({ path: IWER });
  await page.addInitScript((mode) => {
    const device = new IWER.XRDevice(IWER.metaQuest3, { stereoEnabled: true });
    device.installRuntime({ forceInstall: true });
    device.position.set(0, 1.6, 0);
    device.primaryInputMode = mode;
    window.xrDevice = device;
  }, inputMode);
  await page.goto(BASE + QUERY + extraQuery);
  await page.waitForTimeout(1000);
  const button = page.getByRole('button', { name: /enter vr/i });
  const offered = await button.isVisible();
  if (offered) {
    await button.click();
    await page.waitForTimeout(5000);
  }
  const state = () =>
    page.evaluate(() => {
      const s = window.__vrmd;
      return { mode: s.mode, preset: s.preset, menu: s.menuVisible, playing: s.playing, quality: s.qualityLevel };
    });
  const shot = (name) => (SHOTS ? page.screenshot({ path: `${SHOTS}/${name}.png` }) : undefined);
  return { page, errors, offered, state, shot };
}

// ---- Controllers ----
{
  const { page, errors, offered, state, shot } = await openInVR('controller');
  check('Enter VR is offered', offered);
  let s = await state();
  check('session starts', s.mode === 'vr');
  check('audio plays', s.playing === true);
  await shot('xr-stereo');

  const first = s.preset;
  const stick = (hand, x) => page.evaluate(([h, v]) => window.xrDevice.controllers[h].updateAxes('thumbstick', v, 0), [hand, x]);
  await stick('right', 1);
  await page.waitForTimeout(400);
  await stick('right', 0);
  await page.waitForTimeout(600);
  s = await state();
  check('thumbstick flick right → next preset', !!s.preset && s.preset !== first);
  await stick('left', -1);
  await page.waitForTimeout(900); // held: must not repeat
  s = await state();
  await stick('left', 0);
  check('flick left → back one preset; a held stick does not repeat', s.preset === first);

  const press = async (hand, id) => {
    await page.evaluate(([h, b]) => window.xrDevice.controllers[h].updateButtonValue(b, 1), [hand, id]);
    await page.waitForTimeout(300);
    await page.evaluate(([h, b]) => window.xrDevice.controllers[h].updateButtonValue(b, 0), [hand, id]);
    await page.waitForTimeout(500);
  };
  await press('right', 'a-button');
  check('A opens the wrist menu', (await state()).menu === true);
  await page.evaluate(() => {
    window.xrDevice.controllers.left.position.set(-0.12, 1.35, -0.45);
    window.xrDevice.controllers.right.position.set(0.15, 1.4, -0.2);
  });
  await page.waitForTimeout(500);
  await shot('xr-menu');
  await press('left', 'x-button');
  check('X closes it', (await state()).menu === false);

  // Touch: a controller pushes on the surroundings where it points, harder with the trigger held,
  // and sparks stream from it.
  const touchState = () => page.evaluate(() => ({ p: window.__vrmd.pointing, sparks: window.__vrmd.sparks }));
  let t = await touchState();
  check('pointing controllers push on the landscape', t.p[0] > 0.2 && t.p[0] < 0.5 && t.p[1] > 0.2, `strength ${t.p.map((v) => v.toFixed(2))}`);
  check('sparks stream from the controllers', t.sparks > 20, `${t.sparks} alight`);
  await page.evaluate(() => window.xrDevice.controllers.right.updateButtonValue('trigger', 1));
  await page.waitForTimeout(1500);
  t = await touchState();
  await shot('xr-touch');
  check('trigger held → full push', Math.max(t.p[0], t.p[1]) > 0.9, `strength ${t.p.map((v) => v.toFixed(2))}`);
  await page.evaluate(() => window.xrDevice.controllers.right.updateButtonValue('trigger', 0));
  await page.waitForTimeout(600);
  t = await touchState();
  check('trigger released → back to a light push', Math.max(t.p[0], t.p[1]) < 0.5);

  // Worlds: a thumbstick flick up or down steps landscape → sponge → Mandelbulb → landscape.
  const flickUp = async () => {
    await page.evaluate(() => window.xrDevice.controllers.right.updateAxes('thumbstick', 0, -1));
    await page.waitForTimeout(400);
    await page.evaluate(() => window.xrDevice.controllers.right.updateAxes('thumbstick', 0, 0));
    await page.waitForTimeout(2500);
    return page.evaluate(() => window.__vrmd.world);
  };
  const presetBefore = (await state()).preset;
  check('stick up → inside the sponge', (await flickUp()) === 'sponge');
  await shot('xr-sponge');
  check('again → the Mandelbulb', (await flickUp()) === 'bulb');
  await shot('xr-bulb');
  check('again → back to the landscape', (await flickUp()) === 'landscape');
  check('an up/down flick does not change the preset', (await state()).preset === presetBefore);

  // Make the page slow on purpose (CPU throttled 20x), so this doesn't depend on the test machine.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 20 });
  await page.waitForTimeout(14000);
  const slowFps = await page.evaluate(() => window.__vrmd.fps);
  check('quality governor steps down when the frame rate is low', (await state()).quality >= 1, `about ${Math.round(slowFps)} fps`);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });

  await page.evaluate(() => window.xrDevice.activeSession?.end()).catch(() => {});
  await page.waitForTimeout(1500);
  s = await state();
  check('ending the session returns to the start screen and pauses', s.mode === 'start' && s.playing === false);
  check('no console errors (controllers)', errors.length === 0, errors.slice(0, 3).join(' | '));
  await page.close();
}

// ---- Hands ----
{
  const { page, errors, state, shot } = await openInVR('hand', '&auto=0');
  check('session starts with hand tracking', (await state()).mode === 'vr');
  const rollLeft = (deg) =>
    page.evaluate((rad) => {
      const hand = window.xrDevice.hands.left;
      hand.position.set(-0.15, 1.3, -0.4);
      hand.quaternion.set(0, 0, Math.sin(rad / 2), Math.cos(rad / 2));
    }, (deg * Math.PI) / 180);
  await rollLeft(0);
  await page.waitForTimeout(700);
  check('palm down: no menu', (await state()).menu === false);
  await rollLeft(180);
  await page.waitForTimeout(700);
  check('left palm up: menu appears', (await state()).menu === true);
  await shot('xr-hand-menu');
  await rollLeft(0);
  await page.waitForTimeout(700);
  check('palm down again: menu hides', (await state()).menu === false);

  const before = (await state()).preset;
  const right = (x) => page.evaluate((v) => window.xrDevice.hands.right.position.set(v, 1.3, -0.4), x);
  await right(0.1);
  await page.waitForTimeout(300);
  await page.evaluate(() => window.xrDevice.hands.right.updatePinchValue(1));
  await page.waitForTimeout(300);
  for (let i = 1; i <= 5; i++) {
    await right(0.1 + i * 0.05);
    await page.waitForTimeout(120);
  }
  await page.evaluate(() => window.xrDevice.hands.right.updatePinchValue(0));
  await page.waitForTimeout(500);
  check('right-hand pinch + swipe → next preset', (await state()).preset !== before);
  check('no console errors (hands)', errors.length === 0, errors.slice(0, 3).join(' | '));
  await page.close();
}

await browser.close();
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? `  (${r.extra})` : ''}`);
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
