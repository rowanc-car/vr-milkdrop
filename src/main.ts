import { PerspectiveCamera, Scene, WebGLRenderer } from 'three';
import { AudioEngine } from './audio/AudioEngine';
import { AudioFeatures } from './audio/AudioFeatures';
import { parseQuality } from './config/quality';
import { QualityGovernor } from './config/QualityGovernor';
import { ActionBus } from './input/actions';
import { DesktopLook } from './input/DesktopLook';
import { DesktopPointer } from './input/DesktopPointer';
import { bindKeyboard } from './input/keyboard';
import { XRControls } from './input/XRControls';
import { beatSource, TouchField } from './interaction/TouchField';
import { DomeLayer } from './layers/DomeLayer';
import { HandSparksLayer } from './layers/HandSparksLayer';
import { VIEWER_CENTER, type Layer, type LayerContext } from './layers/Layer';
import { ParticleLayer } from './layers/ParticleLayer';
import { RibbonsLayer } from './layers/RibbonsLayer';
import { ShapesLayer } from './layers/ShapesLayer';
import { WorldLayer, nextWorld, type World } from './layers/WorldLayer';
import { Favourites, type StorageLike } from './presets/Favourites';
import { DullDetector } from './presets/DullDetector';
import { PresetManager } from './presets/PresetManager';
import { createMood, easeMood, moodFromFrame } from './presets/PresetMood';
import { formatCode } from './stream/pairing';
import { StreamReceiver } from './stream/StreamReceiver';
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
let particleLayer: ParticleLayer | undefined;
// In VR, quality drops a level whenever the headset can't hold its frame rate (see applyQualityLevel).
let governor: QualityGovernor | undefined;
const DOME_LEVELS = [1, 0.35, 0] as const; // bright → dim backdrop → off
let domeLevel = 0;
let pcStream: MediaStream | null = null; // live video + sound from the PC, when streaming
// Desktop preview only: a monitor has no stereo, so the camera drifts gently from side to side.
// Near things then slide against far things (parallax), which is how depth shows on a flat screen.
let drift = true;
let driftTime = 0;
// The current preset's character: `moodTarget` is read from the preset each frame, `mood` eases toward it.
const mood = createMood();
const moodTarget = createMood();
// Ripples and pointing hands: what the viewer and the beat do to the surroundings.
const touch = new TouchField();
const beatFrom = [0, 1, 0];
let sceneTime = 0;
let handSparks: HandSparksLayer | undefined;
let shapesLayer: ShapesLayer | undefined;
let worldLayer: WorldLayer | undefined;
let world: World = 'landscape';
let wantRelief = quality.relief;
let wantRibbons = true;

// ---- Controls: input → Action → bus → handlers (raw input never touches visuals/audio) ----

const bus = new ActionBus();
const menu = new WristMenu(scene);
const favourites = new Favourites(safeLocalStorage());
// Presets seen to render black on this device; remembered so they don't come round again.
const dullPresets = new Favourites(safeLocalStorage(), 'vrmd.dullPresets');
const dullDetector = new DullDetector();
let dullWatching: string | undefined;
let favouritesOnly = false;
const menuState: MenuState = { presetName: '', trackName: '', isFavourite: false, favouritesOnly: false, playing: false };

function refreshPool(): void {
  presetManager?.setPool(favouritesOnly ? favourites.list() : null);
}

bus.on('nextPreset', () => presetManager?.next());
bus.on('prevPreset', () => presetManager?.prev());
// While the PC is playing a music folder for us, play/pause and next are its to do.
bus.on('togglePlay', () => (pcMusic() ? receiver.sendControl('toggle') : audio.togglePlay()));
bus.on('nextTrack', () => (pcMusic() ? receiver.sendControl('next') : audio.nextTrack()));
bus.on('toggleMenu', () => menu.toggle(camera));
bus.on('favourite', () => {
  const name = presetManager?.currentName;
  if (!name) return;
  favourites.toggle(name);
  if (favouritesOnly) refreshPool();
});
bus.on('toggleRibbons', () => {
  wantRibbons = !wantRibbons;
  applyWorld();
});
bus.on('cycleDome', () => {
  domeLevel = (domeLevel + 1) % DOME_LEVELS.length;
  domeLayer?.setBrightness(DOME_LEVELS[domeLevel]);
});
bus.on('toggleRelief', () => {
  wantRelief = !wantRelief;
  applyWorld();
});
bus.on('cycleWorld', () => {
  world = nextWorld(world);
  applyWorld();
});
bus.on('toggleDrift', () => {
  drift = !drift;
  worldLayer?.setGliding(drift);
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
  stopPcStream();
  audio.setFiles(files);
  screen.setTrackCount(audio.trackCount);
  screen.setMicOn(false); // picking music leaves microphone mode
});
// Made by scripts/make-demo-music-2.mjs and make-demo-music.mjs (committed as MP3s in public/music/). Relative, because the build uses base './'
// and may be served from a sub-path.
const DEMO_TRACKS = ['music/deep-house.mp3', 'music/demo.mp3'];
screen.onDemo(() => {
  screen.clearMessage();
  stopPcStream();
  audio.setUrls(DEMO_TRACKS);
  screen.setTrackCount(audio.trackCount);
  screen.setMicOn(false);
});
screen.onMicrophone(() => {
  screen.clearMessage();
  stopPcStream();
  if (audio.source === 'mic') {
    audio.stopMicrophone();
    screen.setMicOn(false);
    return;
  }
  void (async () => {
    screen.setBusy(true);
    const audioReady = audio.start(); // create the AudioContext inside the gesture
    try {
      await audioReady;
      await audio.useMicrophone(); // refusals and missing devices are reported through onError
    } catch (err) {
      fail(err);
    } finally {
      screen.setMicOn(audio.source === 'mic');
      screen.setBusy(false);
    }
  })();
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
  new DesktopPointer(renderer.domElement, camera, menu, bus, () => mode === 'desktop', touch);
  xrControls = new XRControls(renderer, scene, camera, bus, menu, touch);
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
      governor = quality.auto ? new QualityGovernor(session.frameRate ?? 72, QUALITY_STEPS) : undefined;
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

// ---- Stream from PC: MilkDrop 3 on a PC as the picture and the sound (see src/stream) ----

const receiver = new StreamReceiver(); // PeerJS itself only loads when a connection is first made
if (receiver.savedCode) screen.setStreamCode(formatCode(receiver.savedCode));

screen.onStream((code) => {
  screen.clearMessage();
  if (code === null) {
    stopPcStream();
    return;
  }
  // Choosing the stream replaces the other sources.
  if (audio.source === 'mic') {
    audio.stopMicrophone();
    screen.setMicOn(false);
  }
  receiver.connect(code);
});
receiver.onState((state, detail) => {
  const active = state !== 'idle' && state !== 'error';
  const text = state === 'live' && pcMusic() ? MUSIC_STATUS : detail;
  screen.setStreamStatus(text, active, state === 'live');
});
const MUSIC_STATUS = 'Playing music from the PC.';
receiver.onStream((stream) => {
  setPcStream(stream);
  if (stream && !hasPicture(stream)) screen.setStreamStatus(MUSIC_STATUS, true, true);
});

const hasPicture = (stream: MediaStream): boolean => stream.getVideoTracks().length > 0;
/** The PC is sending sound only: a music folder, played and controlled from here. */
const pcMusic = (): boolean => pcStream !== null && !hasPicture(pcStream);

function stopPcStream(): void {
  if (receiver.state === 'idle') return;
  receiver.disconnect();
  setPcStream(null);
  screen.setStreamStatus('', false, false);
}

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
      touch,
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
    if (pcStream) setPcStream(pcStream);
    dome.setBrightness(DOME_LEVELS[domeLevel]);
    if (quality.particles > 0) {
      const particles = new ParticleLayer();
      await particles.init(ctx);
      layers.push(particles);
      particleLayer = particles;
    }
    if (quality.ribbons) {
      ribbons = new RibbonsLayer();
      await ribbons.init(ctx);
      layers.push(ribbons);
    }
    const shapes = new ShapesLayer();
    await shapes.init(ctx);
    layers.push(shapes);
    shapesLayer = shapes;
    worldLayer = new WorldLayer();
    await worldLayer.init(ctx);
    worldLayer.setGliding(drift);
    layers.push(worldLayer);
    applyWorld();
    handSparks = new HandSparksLayer();
    await handSparks.init(ctx);
    layers.push(handSparks);
    presetManager = new PresetManager(presets, (p, blend, hold) => dome.loadPreset(p, blend, hold), {
      doubleChance: quality.doubles ? DOUBLE_CHANCE : 0,
    });
    presetManager.start();
    // ~300 more presets from the extra packs, in the background: startup neither waits for them nor
    // fails over them. Imported here so none of it is in the startup bundle.
    const manager = presetManager;
    import('./presets/extraPresets')
      .then(({ loadExtraPresets }) => loadExtraPresets(manager))
      .catch((err) => console.warn("Couldn't load the extra presets", err))
      // Then the big library (~1350 more), a batch at a time, favourites' batches first.
      .then(() => import('./presets/PresetLibrary'))
      .then(({ PresetLibrary, feedLibrary }) => feedLibrary(manager, new PresetLibrary(), favourites.list()))
      .catch((err) => console.warn("Couldn't load the preset library", err));
    manager.markBad(dullPresets.list());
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
  touch.clearPointer(0);
  touch.clearPointer(1);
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
let lastBass = 0; // for the debug state below
let beatCount = 0;
let smoothedFps = 0;

function startLoop(): void {
  last = performance.now();
  renderer?.setAnimationLoop(frame);
}

function frame(time: number, xrFrame?: XRFrame): void {
  if (!renderer || !features || !presetManager || !hud) return;
  const realDt = Math.max(0, (time - last) / 1000);
  const dt = Math.min(0.1, realDt); // animation never jumps more than 0.1 s

  last = time;
  if (mode === 'desktop') {
    if (drift) driftTime += dt;
    // Eases back to the centre when drift is off (the sines are 0 at driftTime = 0).
    else driftTime *= Math.exp(-dt * 3);
    camera.position.set(
      VIEWER_CENTER.x + 1.2 * Math.sin(driftTime * 0.5),
      VIEWER_CENTER.y + 0.3 * Math.sin(driftTime * 0.31),
      VIEWER_CENTER.z + 0.6 * Math.sin(driftTime * 0.23),
    );
  }
  if (mode === 'vr') {
    xrControls?.update(xrFrame);
    // Real time, not the clamped dt: below 10 fps the clamp would slow the governor's own clock.
    if (governor?.update(Math.min(realDt, 1))) applyQualityLevel(governor.level);
  }
  const snapshot = features.read(dt);
  if (realDt > 0) smoothedFps += (1 / realDt - smoothedFps) * 0.05;
  lastBass = snapshot.bass;
  if (snapshot.beat) {
    beatCount++;
    // Each beat drops a ring into the landscape, from a point that wanders slowly round the sky.
    beatSource(sceneTime, beatFrom);
    touch.addRipple(beatFrom[0], beatFrom[1], beatFrom[2], 0.35 + 0.4 * snapshot.bass);
  }
  sceneTime += dt;
  touch.update(dt);
  if (!domeLayer?.isStreaming) {
    presetManager.update(dt, snapshot.beat); // no preset changes behind a PC stream
    watchForDullPreset(dt, snapshot.volume);
  }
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

/** A stream from the PC arrived (or dropped): swap the picture and the sound being analysed. */
function setPcStream(stream: MediaStream | null): void {
  pcStream = stream;
  if (!domeLayer) return; // applied in begin() once the layers exist
  domeLayer.setStream(stream);
  if (stream) audio.useStream(stream, !hasPicture(stream));
  else if (audio.source === 'stream') {
    audio.useStream(null);
    if (mode !== 'start') void audio.play(); // fall back to the playlist, if there is one
  }
}

/** Move on from a preset that stays blank (all black or all white) while music plays, and remember not to show it again. */
function watchForDullPreset(dt: number, volume: number): void {
  if (!presetManager || !domeLayer || !quality.mood) return; // brightness comes from the mood sampler
  const name = presetManager.currentName;
  if (name !== dullWatching) {
    dullWatching = name;
    dullDetector.reset();
  }
  if (!name || !dullDetector.update(dt, domeLayer.brightness, audio.isPlaying && volume > 0.05, domeLayer.whiteness)) return;
  if (favourites.has(name)) return; // the user chose it; leave it alone
  console.info(`Preset stays blank, skipping it from now on: ${name}`);
  if (!dullPresets.has(name)) dullPresets.toggle(name);
  presetManager.markBad([name]);
  presetManager.next();
}

/**
 * Put the chosen world around the viewer. The MilkDrop picture keeps running in all of them:
 * the fractals mirror it and take its colours.
 *  - landscape: the picture as relief, with crystals and ribbons.
 *  - sponge: the viewer is inside the fractal, so the landscape, crystals and ribbons (which
 *    would sit inside its walls) are put away; the dust and sparks stay.
 *  - bulb: the Mandelbulb floats inside the picture, laid flat so its hills don't cut through it.
 */
function applyWorld(): void {
  worldLayer?.setWorld(world);
  domeLayer?.setHidden(world === 'sponge');
  domeLayer?.setRelief(world === 'landscape' && wantRelief);
  shapesLayer?.setEnabled(world === 'landscape');
  ribbons?.setEnabled(world === 'landscape' && wantRibbons);
}

const QUALITY_STEPS = 5;
const DOUBLE_CHANCE = 0.3; // share of preset changes that become a double preset

/**
 * Cheaper settings, cheapest-looking losses first. Level 2 halves the cost of the MilkDrop image
 * (the heaviest part) at the price of a 36 fps picture on a 72 fps world.
 */
function applyQualityLevel(level: number): void {
  // First to go: double presets, which run two presets at once.
  if (level >= 1 && presetManager) {
    presetManager.setDoubleChance(0);
    if (presetManager.double) presetManager.next();
  }
  if (level >= 2) {
    domeLayer?.setUpdateEvery(Math.max(2, quality.domeEvery));
    worldLayer?.setDetail(0.8);
  }
  if (level >= 3) {
    particleLayer?.setFraction(0.5);
    shapesLayer?.setDetail(0.5);
    worldLayer?.setDetail(0.65);
  }
  if (level >= 4) ribbons?.setTrails(3);
  if (level >= 5) {
    particleLayer?.setFraction(0.2);
    domeLayer?.setUpdateEvery(3);
    worldLayer?.setDetail(0.5);
  }
  if (hud) hud.note = ` Q${level}`;
  console.info(`Frame rate low: quality level ${level}`);
}

/** Cheap: WristMenu only redraws when a field actually changed. */
function updateMenuState(): void {
  if (!menu.visible || !presetManager) return;
  const name = presetManager.currentName ?? '';
  menuState.presetName = name;
  const pcInfo = pcMusic() ? receiver.info : null;
  menuState.trackName = pcInfo?.track || (audio.currentTrackName ?? '');
  menuState.isFavourite = name !== '' && favourites.has(name);
  menuState.favouritesOnly = favouritesOnly;
  menuState.playing = pcInfo ? pcInfo.playing : audio.isPlaying;
  menu.setState(menuState);
}

function onResize(): void {
  if (!renderer || renderer.xr.isPresenting) return;
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
}

// Read-only state for automated checks (the Quest emulator test reads it).
(window as unknown as { __vrmd: unknown }).__vrmd = {
  get mode() {
    return mode;
  },
  get preset() {
    return presetManager?.currentName;
  },
  get menuVisible() {
    return menu.visible;
  },
  get playing() {
    return audio.isPlaying;
  },
  get bass() {
    return lastBass;
  },
  get beats() {
    return beatCount;
  },
  get double() {
    return presetManager?.double ?? false;
  },
  get presetCount() {
    return presetManager?.size ?? 0;
  },
  get pcTrack() {
    return pcMusic() ? (receiver.info?.track ?? '') : '';
  },
  get audioSource() {
    return audio.source;
  },
  get streaming() {
    return domeLayer?.isStreaming ?? false;
  },
  /** Feed any MediaStream in as the PC stream (tests use a canvas + oscillator). */
  useStream(stream: MediaStream | null) {
    setPcStream(stream);
  },
  get fps() {
    return smoothedFps;
  },
  get qualityLevel() {
    return governor?.level ?? 0;
  },
  /** Show one preset and stay on it (tests use it to compare like with like). */
  showPreset(name: string) {
    presetManager?.setPool([name]);
    presetManager?.next();
  },
  get world() {
    return world;
  },
  get ripples() {
    return touch.rippleCount;
  },
  /** Strength (0..1) with which each hand or controller is pushing on the surroundings. */
  get pointing() {
    return [touch.pointers[3], touch.pointers[7]];
  },
  get sparks() {
    return handSparks?.alive ?? 0;
  },
};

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
