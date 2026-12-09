# Milestone 1 — Dome in VR: Implementation Plan

Spec: `docs/superpowers/specs/2026-12-09-vr-milkdrop-visualizer-design.md`

**Outcome:** load music → Desktop preview or Enter VR → you're inside a sphere showing live
Butterchurn presets (four-quadrant mirrored), auto-cycling every 30 s, with an FPS HUD.

## Verified facts (checked against the package source, 2026-12-09)

- `butterchurn@2.6.7` (MIT). `butterchurn.createVisualizer(audioContext, canvas, {width, height, pixelRatio, textureRatio, meshWidth, meshHeight})`.
  It calls `canvas.getContext('webgl2', {alpha:false, antialias:false, depth:false, stencil:false, premultipliedAlpha:false})`. It has its own context, so it **cannot share Three's context**.
  Methods: `connectAudio(node)`, `loadPreset(presetObj, blendSeconds)`, `setRendererSize(w,h,opts)`, `render()`.
  No TypeScript types ship with it.
- `butterchurn-presets@2.4.7`: default export has `getPresets(): Record<string, PresetObject>` (main pack ≈640 KB min). UMD/CommonJS module.
- `three@0.187`, `vite@8`, `vitest@5`, `typescript@7` are current.
- Uploading a WebGL canvas that has no `preserveDrawingBuffer` as a texture works if it happens
  **in the same task, right after** `visualizer.render()`. So render Butterchurn, then flag the texture, then run Three's render in the same animation-loop callback.

## Project setup

- `package.json` scripts: `dev` = `vite --host`, `build` = `tsc --noEmit && vite build`, `test` = `vitest run`, `make-test-track` = `node scripts/make-test-track.mjs`.
- Deps: `three`, `butterchurn`, `butterchurn-presets`. Dev deps: `typescript`, `vite`, `vitest`, `@types/three`.
- `tsconfig.json`: strict, ES2022 target, `moduleResolution: "bundler"`, `noEmit`.
- `.gitignore`: `node_modules`, `dist`, `public/dev/`.
- `vite.config.ts`: `base: './'` (so GitHub Pages works later). Vitest `environment: 'node'` (the unit-tested modules are pure).

## Files and responsibilities

```
index.html                     start-screen markup + #app container
src/main.ts                    wiring + render loop
src/audio/types.ts             AudioSnapshot interface (exactly as in spec §3)
src/audio/FeatureExtractor.ts  PURE: spectrum → AudioSnapshot fields (tested)
src/audio/AudioFeatures.ts     wraps AnalyserNode, calls FeatureExtractor each frame
src/audio/Playlist.ts          PURE: track list + index logic (tested)
src/audio/AudioEngine.ts       HTMLAudioElement + Web Audio graph + Playlist
src/layers/Layer.ts            Layer + LayerContext interfaces
src/layers/DomeLayer.ts        Butterchurn → CanvasTexture → inverted sphere
src/layers/domeMapping.ts      GLSL fragment + TS twin `mirrorU(u)` (tested)
src/presets/PresetManager.ts   cycling/blend/skip-on-error (tested; no Butterchurn import)
src/config/quality.ts          PURE: parse URL query → Quality (tested)
src/ui/StartScreen.ts          DOM: file picker, buttons, messages
src/ui/PerfHud.ts              canvas-texture FPS readout attached to camera
src/input/DesktopLook.ts       mouse-drag yaw/pitch for desktop preview
src/input/keyboard.ts          ←/→ preset, Space play/pause, N next track (desktop only)
src/types/butterchurn.d.ts     minimal ambient types for both butterchurn packages
scripts/make-test-track.mjs    writes public/dev/test-track.wav (synthetic, 30 s)
```

## Unit details

### `FeatureExtractor` (pure)
- `constructor(sampleRate: number, fftSize: number)`; `process(freq: Uint8Array, dt: number, time: number): AudioSnapshot`.
- Bands by Hz: bass 20–250, mid 250–2000, treble 2000–16000. Raw band value = mean of bins / 255.
- `volume` = mean over 20–16000 Hz.
- Smoothing is frame-rate independent: `k = 1 - exp(-dt * rate)`, attack rate 30/s when rising, release rate 6/s when falling.
- Beat: on **raw** bass. `beat = raw > avg * 1.4 && raw > 0.15 && (time - lastBeat) > 0.25`.
  `avg` is an exponential moving average with ~1 s time constant (`k = 1 - exp(-dt)`), updated **after** the comparison.
- Tests: silence gives all zeros and no beat. A constant bass tone settles near its level and doesn't
  produce repeated beats. A bass spike after quiet gives exactly one beat, and a second spike within 0.25 s gives no beat.
  Smoothing at dt=1/72 and dt=1/30 converges to the same value. A treble-only input leaves bass ≈ 0.

### `Playlist` (pure)
- `constructor(tracks: T[])`, `current(): T | undefined`, `index`, `next(): T | undefined` (undefined at end, no wrap), `prev()` (clamped at 0), `remove(index)` (for undecodable files), `isEmpty`.
- Tests cover each method and the edge cases (empty list, end of list, removing the current track).

### `AudioEngine`
- `constructor()` creates the `AudioContext` lazily on `start()` (it must be called from a user gesture).
- `setFiles(files: File[])` and `setUrls(urls: string[])` (URLs for the dev `?audio=` param). Object URLs are revoked when a track is left.
- Graph: `<audio>` → `MediaElementAudioSourceNode` → `AnalyserNode` (fftSize 2048, smoothingTimeConstant 0) → `destination`.
  Exposes `context`, `sourceNode` (for Butterchurn's `connectAudio`), `analyser`.
- `play()`, `pause()`, `togglePlay()`, `nextTrack()`, `isPlaying`. On `ended`, go to the next track. At the end of the playlist, stop.
- On media `error`, remove the track, call `onError(message)`, and move on.
- `onTrackChange(cb)` gives the current track's name.

### `PresetManager`
- `constructor(presets: Record<string, unknown>, load: (preset, blendSec) => void, opts: {interval=30, blend=2.5, rng=Math.random})`.
- Order: the names shuffled once with `rng` (Fisher-Yates). `start()` loads the first one with blend 0.
- `update(dt)`: once the timer passes `interval`, call `next()`. `next()`/`prev()` reset the timer.
- When `load` throws: log a warning, mark the preset bad, and try the next one, up to 10 attempts per call.
- `currentName`.
- Tests use a fake `load` and fixed `rng`: auto-advance timing, prev/next, skipping a throwing preset, wrap-around at the end of the list.

### `quality.ts` (pure)
- `parseQuality(search: string): Quality`, where `Quality = { domeSize: 512|1024|2048, domeEvery: 1|2, framebufferScale: number, hud: boolean }`.
- Defaults: 1024, 1, 1.0, `hud: true` (on for milestone 1).
- Params: `dome`, `domeEvery`, `scale` (clamped 0.5–1.5), `hud` (`0`/`1`). Invalid values fall back to the defaults.
- Tests cover the defaults, each param, invalid values and clamping.

### `DomeLayer`
- Creates a hidden canvas (not attached to the page) sized `domeSize`², then `createVisualizer(ctx.audio.context, canvas, {width: domeSize, height: domeSize, pixelRatio: 1, textureRatio: 1})`, then `connectAudio(ctx.audio.sourceNode)`.
- Exposes `loadPreset(preset, blend)` for `PresetManager`.
- Sphere: `SphereGeometry(50, 64, 32)`, `ShaderMaterial` with `side: BackSide`, `depthWrite: false`, `renderOrder = -1`.
  `CanvasTexture` with `colorSpace = SRGBColorSpace`, `generateMipmaps = false`, `minFilter = LinearFilter`.
- Mapping (`domeMapping.ts`): `x = abs(fract(u * 2.0) * 2.0 - 1.0)`, `y = v`. That gives four quadrants, each a mirror of its neighbours, and it's continuous at u=0/1.
  Export the same formula as TS `mirrorU(u)`. Test it for continuity at 0, 0.25, 0.5, 0.75 and 1.
- `update(dt, audio)`: render on every frame, or on every second frame when `domeEvery === 2`. Call `visualizer.render()`, then `texture.needsUpdate = true`.
- Camera `far` must be at least 100.

### `PerfHud`
- A 256×64 canvas → `CanvasTexture` → plane mesh parented to the camera at (0, -0.25, -1) (small, below the centre of view).
- Shows FPS and average frame ms, redrawn every 0.5 s. Hidden when `hud` is false.

### `StartScreen` + `main.ts`
- Page: title, `<input type=file multiple accept="audio/*">`, track count, **Enter VR** (shown only if `navigator.xr?.isSessionSupported('immersive-vr')` resolves true), **Desktop preview**, and a message area.
  Both buttons are disabled until at least one track exists.
- Dev shortcut: `?audio=/dev/test-track.wav` (comma-separated list) preloads URL tracks.
- Both buttons: `audio.start()` (resumes the context), `await import('butterchurn-presets')` (lazy), create layers, `presetManager.start()`, `audio.play()`, then hide the start screen.
- Enter VR: `navigator.xr.requestSession('immersive-vr', {optionalFeatures: ['local-floor', 'hand-tracking']})`, then `renderer.xr.setFramebufferScaleFactor(q.framebufferScale)` **before** `await renderer.xr.setSession(session)`. On session `end`: pause the audio and show the start screen again.
- Renderer: `WebGLRenderer({antialias: true})`, `renderer.xr.enabled = true`, full-window, resize handler.
- Loop (`renderer.setAnimationLoop`): `dt` (clamped to ≤0.1) → `snapshot = audioFeatures.read(dt)` → `presetManager.update(dt)` → `layers.forEach(l => l.update(dt, snapshot))` → `hud.update(dt)` → `renderer.render(scene, camera)`.
- Desktop preview: `DesktopLook` (pointer drag; pitch clamped ±85°) plus keyboard shortcuts.
- Errors: show "This browser doesn't support WebGL 2" if `createVisualizer` fails or WebGL 2 is missing. Show file errors from `AudioEngine.onError` in the message area (or in the console while in VR).

### `scripts/make-test-track.mjs`
- Node only, no dependencies. Writes a 30 s, 44.1 kHz, 16-bit mono WAV: a kick drum at 120 BPM (decaying 55 Hz sine), a hi-hat on the off-beats (noise burst), and a chord pad that changes every 4 s.
  Output goes to `public/dev/test-track.wav`, creating the folder if it's missing.

## Done when

1. `npm test` passes, covering FeatureExtractor, Playlist, PresetManager, quality and domeMapping.
2. `npm run build` passes with zero TypeScript errors.
3. `npm run make-test-track` creates the WAV.
4. `npm run dev` serves the page, and `http://localhost:5173/?audio=/dev/test-track.wav` shows the start screen with "1 track" and Desktop preview enabled.
5. Final visual check, done by the lead and not the builder: Desktop preview shows the mirrored dome with a live preset, presets change, the HUD shows FPS, and there are no console errors.

## Out of scope for milestone 1
ParticleLayer, the controller/hand `Controls`, WristMenu, favourites, shuffle UI, the PC companion.
