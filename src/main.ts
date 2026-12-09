import { PerspectiveCamera, Scene, WebGLRenderer } from 'three';
import { AudioEngine } from './audio/AudioEngine';
import { AudioFeatures } from './audio/AudioFeatures';
import { parseQuality } from './config/quality';
import { DesktopLook } from './input/DesktopLook';
import { bindKeyboard } from './input/keyboard';
import { DomeLayer } from './layers/DomeLayer';
import { VIEWER_CENTER, type Layer, type LayerContext } from './layers/Layer';
import { ParticleLayer } from './layers/ParticleLayer';
import { ShapesLayer } from './layers/ShapesLayer';
import { PresetManager } from './presets/PresetManager';
import { PerfHud } from './ui/PerfHud';
import { StartScreen } from './ui/StartScreen';

const NO_WEBGL2 = "This browser doesn't support WebGL 2.";

type Mode = 'start' | 'desktop' | 'vr';

const quality = parseQuality(location.search);
const audio = new AudioEngine();
const screen = new StartScreen();
const app = document.getElementById('app') as HTMLElement;

let mode: Mode = 'start';
let renderer: WebGLRenderer | undefined;
const scene = new Scene();
const camera = new PerspectiveCamera(70, innerWidth / innerHeight, 0.05, 200); // far ≥ 100 for the dome
camera.position.copy(VIEWER_CENTER); // desktop preview: head height, like local-floor in VR
scene.add(camera); // so camera-parented children (HUD) render

// Built once, on the first start.
const layers: Layer[] = [];
let presetManager: PresetManager | undefined;
let features: AudioFeatures | undefined;
let hud: PerfHud | undefined;
let look: DesktopLook | undefined;

// ---- Start screen wiring ----

const devAudio = new URLSearchParams(location.search).get('audio');
if (devAudio) audio.setUrls(devAudio.split(',').map((s) => s.trim()).filter(Boolean));
screen.setTrackCount(audio.trackCount);

screen.onFiles((files) => {
  screen.clearMessage();
  audio.setFiles(files);
  screen.setTrackCount(audio.trackCount);
});
audio.onTrackChange(() => screen.setTrackCount(audio.trackCount));
audio.onError((msg) => {
  if (mode === 'vr') console.warn(msg);
  else screen.showMessage(msg);
});

navigator.xr
  ?.isSessionSupported('immersive-vr')
  .then((ok) => screen.setVRAvailable(ok))
  .catch(() => screen.setVRAvailable(false));

if (hasWebGL2()) {
  renderer = new WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(devicePixelRatio);
  renderer.setSize(innerWidth, innerHeight);
  renderer.xr.enabled = true;
  app.appendChild(renderer.domElement);
  look = new DesktopLook(camera, renderer.domElement);
  addEventListener('resize', onResize);
} else {
  screen.setFatal(NO_WEBGL2);
}

bindKeyboard(
  {
    prevPreset: () => presetManager?.prev(),
    nextPreset: () => presetManager?.next(),
    togglePlay: () => audio.togglePlay(),
    nextTrack: () => audio.nextTrack(),
  },
  () => mode === 'desktop',
);

screen.onDesktopPreview(() => {
  void (async () => {
    screen.setBusy(true);
    const audioReady = audio.start(); // create the AudioContext inside the gesture
    try {
      await audioReady;
      if (!(await begin())) return;
      mode = 'desktop';
      camera.position.copy(VIEWER_CENTER); // an ended XR session leaves the last head pose here
      look?.setEnabled(true);
      screen.hide();
    } catch (err) {
      fail(err);
    } finally {
      screen.setBusy(false);
    }
  })();
});

screen.onEnterVR(() => {
  void (async () => {
    if (!renderer || !navigator.xr) return;
    screen.setBusy(true);
    // Both must start inside the user gesture, before any await.
    const audioReady = audio.start();
    const sessionReady = navigator.xr.requestSession('immersive-vr', {
      optionalFeatures: ['local-floor', 'hand-tracking'],
    });
    try {
      await audioReady;
      const session = await sessionReady;
      if (!(await begin())) {
        await session.end();
        return;
      }
      session.addEventListener('end', onSessionEnd);
      renderer.xr.setFramebufferScaleFactor(quality.framebufferScale);
      await renderer.xr.setSession(session);
      mode = 'vr';
      look?.setEnabled(false);
      screen.hide();
    } catch (err) {
      fail(err);
    } finally {
      screen.setBusy(false);
    }
  })();
});

// ---- Startup / teardown ----

/** Build layers on first use, start playback and the render loop. Returns false on a reported failure. */
async function begin(): Promise<boolean> {
  if (!renderer) return false;
  if (!presetManager) {
    const presetsModule = await import('butterchurn-presets');
    const presets = unwrapDefault(presetsModule).getPresets();

    const ctx: LayerContext = {
      scene,
      camera,
      renderer,
      audio: { context: audio.context, sourceNode: audio.sourceNode },
      quality,
    };
    const dome = new DomeLayer();
    try {
      await dome.init(ctx);
    } catch (err) {
      console.error(err);
      dome.dispose();
      screen.setFatal(NO_WEBGL2);
      return false;
    }
    layers.push(dome);
    if (quality.particles > 0) {
      const particles = new ParticleLayer();
      await particles.init(ctx);
      layers.push(particles);
    }
    const shapes = new ShapesLayer();
    await shapes.init(ctx);
    layers.push(shapes);
    presetManager = new PresetManager(presets, (p, blend) => dome.loadPreset(p, blend));
    presetManager.start();
    features = new AudioFeatures(audio.analyser, () => audio.isPlaying);
    hud = new PerfHud(camera, quality.hud);
  }
  await audio.play();
  startLoop();
  return true;
}

function onSessionEnd(): void {
  audio.pause();
  mode = 'start';
  renderer?.setAnimationLoop(null);
  onResize();
  screen.show();
}

function fail(err: unknown): void {
  console.error(err);
  screen.showMessage(err instanceof Error ? err.message : String(err));
}

// ---- Render loop ----

let last = 0;

function startLoop(): void {
  last = performance.now();
  renderer?.setAnimationLoop(frame);
}

function frame(time: number): void {
  if (!renderer || !features || !presetManager || !hud) return;
  const dt = Math.min(0.1, Math.max(0, (time - last) / 1000));
  last = time;
  const snapshot = features.read(dt);
  presetManager.update(dt);
  for (const layer of layers) layer.update(dt, snapshot);
  hud.update(dt);
  renderer.render(scene, camera);
}

function onResize(): void {
  if (!renderer || renderer.xr.isPresenting) return;
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
}

// ---- Helpers ----

function hasWebGL2(): boolean {
  try {
    return !!document.createElement('canvas').getContext('webgl2');
  } catch {
    return false;
  }
}

/** CommonJS/UMD packages may arrive as the module itself or wrapped in { default }. */
function unwrapDefault<T>(mod: T | { default: T }): T {
  const m = mod as { default?: T };
  return m.default ?? (mod as T);
}
