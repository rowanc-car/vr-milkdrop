import { PerspectiveCamera, Scene, WebGLRenderer } from 'three';
import { AudioEngine } from './audio/AudioEngine';
import { AudioFeatures } from './audio/AudioFeatures';
import { parseQuality } from './config/quality';
import { ActionBus } from './input/actions';
import { DesktopLook } from './input/DesktopLook';
import { DesktopPointer } from './input/DesktopPointer';
import { bindKeyboard } from './input/keyboard';
import { XRControls } from './input/XRControls';
import { DomeLayer } from './layers/DomeLayer';
import { VIEWER_CENTER, type Layer, type LayerContext } from './layers/Layer';
import { ParticleLayer } from './layers/ParticleLayer';
import { RibbonsLayer } from './layers/RibbonsLayer';
import { ShapesLayer } from './layers/ShapesLayer';
import { Favourites, type StorageLike } from './presets/Favourites';
import { PresetManager } from './presets/PresetManager';
import { createMood, easeMood, moodFromFrame } from './presets/PresetMood';
import { PerfHud } from './ui/PerfHud';
import { StartScreen } from './ui/StartScreen';
import { WristMenu, type MenuState } from './ui/WristMenu';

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
let xrControls: XRControls | undefined;
let domeLayer: DomeLayer | undefined;
let ribbons: RibbonsLayer | undefined;
const DOME_LEVELS = [1, 0.25, 0] as const; // bright → dim backdrop → off
// Additive ribbons wash out to white over a bright dome, so with ribbons on the dome starts dim.
let domeLevel = quality.ribbons ? 1 : 0;
// The current preset's character: `moodTarget` is read from the preset each frame, `mood` eases toward it.
const mood = createMood();
const moodTarget = createMood();

// ---- Controls: input → Action → bus → handlers (raw input never touches visuals/audio) ----

const bus = new ActionBus();
const menu = new WristMenu(scene);
const favourites = new Favourites(safeLocalStorage());
let favouritesOnly = false;
const menuState: MenuState = { presetName: '', trackName: '', isFavourite: false, favouritesOnly: false, playing: false };

function refreshPool(): void {
  presetManager?.setPool(favouritesOnly ? favourites.list() : null);
}

bus.on('nextPreset', () => presetManager?.next());
bus.on('prevPreset', () => presetManager?.prev());
bus.on('togglePlay', () => audio.togglePlay());
bus.on('nextTrack', () => audio.nextTrack());
bus.on('toggleMenu', () => menu.toggle(camera));
bus.on('favourite', () => {
  const name = presetManager?.currentName;
  if (!name) return;
  favourites.toggle(name);
  if (favouritesOnly) refreshPool();
});
bus.on('toggleRibbons', () => ribbons?.setEnabled(!ribbons.isEnabled));
bus.on('cycleDome', () => {
  domeLevel = (domeLevel + 1) % DOME_LEVELS.length;
  domeLayer?.setBrightness(DOME_LEVELS[domeLevel]);
});
bus.on('toggleFavouritesOnly', () => {
  favouritesOnly = !favouritesOnly;
  refreshPool();
});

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
  new DesktopPointer(renderer.domElement, camera, menu, bus, () => mode === 'desktop');
  xrControls = new XRControls(renderer, scene, camera, bus, menu);
  addEventListener('resize', onResize);
} else {
  screen.setFatal(NO_WEBGL2);
}

bindKeyboard(bus, () => mode === 'desktop');

screen.onDesktopPreview(() => {
  void (async () => {
    screen.setBusy(true);
    const audioReady = audio.start(); // create the AudioContext inside the gesture
    try {
      await audioReady;
      if (!(await begin())) return;
      mode = 'desktop';
      menu.hide();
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
      menu.hide();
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
      mood,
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
    domeLayer = dome;
    dome.setBrightness(DOME_LEVELS[domeLevel]);
    if (quality.particles > 0) {
      const particles = new ParticleLayer();
      await particles.init(ctx);
      layers.push(particles);
    }
    if (quality.ribbons) {
      ribbons = new RibbonsLayer();
      await ribbons.init(ctx);
      layers.push(ribbons);
    }
    const shapes = new ShapesLayer();
    await shapes.init(ctx);
    layers.push(shapes);
    presetManager = new PresetManager(presets, (p, blend) => dome.loadPreset(p, blend));
    presetManager.start();
    refreshPool();
    features = new AudioFeatures(audio.analyser, () => audio.isPlaying);
    hud = new PerfHud(camera, quality.hud);
  }
  await audio.play();
  startLoop();
  return true;
}

function onSessionEnd(): void {
  audio.pause();
  menu.hide();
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

function frame(time: number, xrFrame?: XRFrame): void {
  if (!renderer || !features || !presetManager || !hud) return;
  const dt = Math.min(0.1, Math.max(0, (time - last) / 1000));
  last = time;
  if (mode === 'vr') xrControls?.update(xrFrame);
  const snapshot = features.read(dt);
  presetManager.update(dt);
  updateMenuState();
  for (const layer of layers) layer.update(dt, snapshot);
  if (quality.mood && domeLayer) {
    // After the dome has rendered this frame, so the values and colours are current.
    moodFromFrame(domeLayer.presetFrame(), moodTarget);
    moodTarget.palette.set(domeLayer.palette);
    easeMood(mood, moodTarget, dt);
  }
  hud.update(dt, snapshot);
  renderer.render(scene, camera);
}

/** Cheap: WristMenu only redraws when a field actually changed. */
function updateMenuState(): void {
  if (!menu.visible || !presetManager) return;
  const name = presetManager.currentName ?? '';
  menuState.presetName = name;
  menuState.trackName = audio.currentTrackName ?? '';
  menuState.isFavourite = name !== '' && favourites.has(name);
  menuState.favouritesOnly = favouritesOnly;
  menuState.playing = audio.isPlaying;
  menu.setState(menuState);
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

/** localStorage, or an in-memory stand-in when it's unavailable (private mode, blocked storage). */
function safeLocalStorage(): StorageLike {
  try {
    const s = window.localStorage;
    s.getItem('vrmd.favourites');
    return s;
  } catch {
    const mem = new Map<string, string>();
    return { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v) };
  }
}

/** CommonJS/UMD packages may arrive as the module itself or wrapped in { default }. */
function unwrapDefault<T>(mod: T | { default: T }): T {
  const m = mod as { default?: T };
  return m.default ?? (mod as T);
}
