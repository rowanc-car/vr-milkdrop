# VR MilkDrop Visualizer — Design

**Date:** 2026-12-09
**Target device:** Meta Quest 3 (standalone, runs in the Quest browser via WebXR)
**Status:** Approved design, pending spec review

## 1. Goal

An immersive music visualizer for the Quest 3, inspired by MilkDrop. The user loads
their own music, enters VR, and stands inside a sphere of live MilkDrop presets with
beat-reactive 3D particles and shapes floating between them and the sphere.

The architecture must let a future **full 3D world** (MilkDrop-style warping, feedback
and colour rebuilt as true 3D) be added as new visual layers without rebuilding the app.

## 2. User experience (v1)

1. User opens a URL in the Quest browser and sees a 2D **Start screen**.
2. **Load music** opens the system file picker (multi-select, `audio/*`). The chosen
   files become the playlist, in selection order.
3. **Enter VR** starts an immersive WebXR session. Audio starts on this tap (browsers
   require a user gesture before audio can play).
4. The user is inside a large sphere showing the current MilkDrop preset, mirrored into
   four quadrants horizontally so there are no visible seams. Distortion near the poles
   (directly above and below) is accepted.
5. Between the user and the sphere, GPU particles and glowing shapes react to the
   audio: bass drives scale/pulse, treble drives sparkle, beats trigger bursts.
6. Presets auto-advance every 30 s with Butterchurn's blend (2.5 s). Tracks advance
   automatically; the playlist stops after the last track.
7. **Controls:**
   - Thumbstick left/right or a hand pinch-swipe: previous/next preset.
   - A button (or palm-up gesture with hand tracking): toggle the wrist menu.
   - **Wrist menu** (left wrist, hidden by default): play/pause, next track,
     favourite current preset. Selection is by controller ray or hand-pinch ray.
8. Without WebXR (desktop browser), the same scene runs in **desktop preview mode**:
   a full-window view, mouse-drag to look around, keyboard shortcuts for the same
   actions (←/→ preset, space play/pause, N next track, F favourite).

## 3. Architecture

**Stack:** Vite + TypeScript, Three.js (WebXR renderer), `butterchurn`,
`butterchurn-presets`, Vitest for unit tests.

All visuals read audio only through one data type, `AudioSnapshot`. Every visual is a
`Layer`. These two interfaces are the seams that let future sources (PC companion,
microphone) and future visuals (full 3D world) slot in.

```ts
interface AudioSnapshot {
  bass: number;     // 0..1, smoothed
  mid: number;      // 0..1, smoothed
  treble: number;   // 0..1, smoothed
  volume: number;   // 0..1, smoothed overall level
  beat: boolean;    // true on the frame a beat onset is detected
  time: number;     // seconds since playback started
  waveform: Uint8Array; // 128 time-domain bytes, 128 = silence (added with the ribbons concept layer)
}

interface Layer {
  init(ctx: LayerContext): Promise<void>; // scene, renderer, audio graph
  update(dt: number, audio: AudioSnapshot): void;
  setEnabled(on: boolean): void;
  dispose(): void;
}
```

### Units

| Unit | Responsibility | Depends on |
|---|---|---|
| `AudioEngine` | Loads `File`s, playlist, play/pause/next/prev. Audio graph: `HTMLAudioElement → MediaElementSource → AnalyserNode → destination`. Exposes the `AudioContext` and source node for Butterchurn. | Web Audio |
| `AudioFeatures` | Reads the `AnalyserNode` each frame and produces `AudioSnapshot`. Band energy from FFT bins; beat = energy onset above a rolling average with a refractory period. Pure analysis logic is separated from the Web Audio read so it can be unit-tested with synthetic spectra. | `AnalyserNode` |
| `DomeLayer` | Owns a Butterchurn visualizer rendering into an offscreen canvas (default 1024×1024, configurable). Each frame: `visualizer.render()`, then upload the canvas into a `THREE.CanvasTexture` on an inward-facing sphere. A custom shader does the four-quadrant mirrored UV mapping. | Butterchurn, `PresetManager` |
| `ParticleLayer` | GPU particle system (`THREE.Points` + custom shader) plus a small set of glowing shapes. Audio drives shader uniforms. Particle count is configurable. | `AudioSnapshot` |
| `PresetManager` | Preset list from `butterchurn-presets`, auto-cycle timer, next/prev, shuffle, favourites persisted in `localStorage`. If a preset throws when loading, it's skipped and logged. | — |
| `Controls` | Maps XR controller, hand-tracking and keyboard/mouse input to named actions (`nextPreset`, `prevPreset`, `togglePlay`, `nextTrack`, `toggleMenu`, `favourite`). Layers and the UI subscribe to actions; nothing else reads raw input. | Three.js XR input |
| `WristMenu` | An in-VR panel drawn to a canvas texture, attached to the left controller/wrist. Hit-testing by ray. | `Controls` |
| `StartScreen` | 2D HTML: load music, Enter VR / desktop preview, error messages. | `AudioEngine` |
| `PerfHud` | Debug FPS / frame-time readout, visible in VR (toggle). | — |
| `main.ts` | Wires units together and owns the render loop (`renderer.setAnimationLoop`). | all |

### Data flow per frame

`AudioEngine` (playing) → `AudioFeatures.read()` → `AudioSnapshot` →
each enabled `Layer.update(dt, snapshot)` → `renderer.render(scene, camera)`.
Butterchurn is connected to the same source node and does its own internal analysis.

### Quality settings

One `Quality` config object: dome resolution (512 / 1024 / 2048), dome update rate
(every frame / every other frame), particle count, XR framebuffer scale. Defaults
target 72 fps on Quest 3. It can be changed through a URL query string so tuning
on the headset needs no rebuild.

## 4. Error handling

- File the browser can't decode → skip it, show a short message, continue the playlist.
- Preset fails to load → skip it, log it, move to the next preset.
- No WebXR support → hide Enter VR, offer desktop preview.
- XR session ends unexpectedly → return to the Start screen; playback pauses.
- No files loaded → Enter VR is disabled.

## 5. Testing

The user does not have a headset yet. Testing is split accordingly:

- **Unit tests (Vitest):** beat detection and band extraction with synthetic spectra,
  playlist behaviour, preset cycling, shuffle and favourites, and action mapping in `Controls`.
- **Desktop preview:** run in Chrome and check visuals with screenshots.
- **Emulated XR:** Meta's Immersive Web Emulator (Chrome extension, Quest 3 profile)
  for entering VR, controller input and the wrist menu.
- **On headset (once available):** a short manual checklist per milestone covering
  frame rate (PerfHud), comfort/scale, audio sync, file picker, and hand-tracking pinches.

## 6. Dev workflow / deployment

- Vite dev server in WSL.
- **Headset access, wireless:** Cloudflare quick tunnel (`cloudflared tunnel --url`)
  provides a temporary HTTPS URL. While it's running, anyone who has that random URL
  can open the dev page.
- **Headset access, USB alternative:** `adb reverse tcp:5173 tcp:5173` from Windows
  platform-tools; then open `http://localhost:5173` on the Quest (localhost counts as a
  secure context).
- **Release:** static build hosted on GitHub Pages. With music files, no PC is needed at runtime.

## 7. Milestones

1. **Dome in VR:** project scaffold, AudioEngine + AudioFeatures, DomeLayer with
   mirrored mapping, PresetManager auto-cycle, StartScreen, PerfHud, desktop preview.
   *Answers the dome texture-copy performance question.*
2. **3D layer:** ParticleLayer and glowing shapes driven by `AudioSnapshot`.
3. **Controls and wrist menu:** Controls action mapping, WristMenu, favourites.
4. **Polish:** seam/blend tuning, shuffle, quality presets after headset testing.
5. **Spotify via PC companion:** a small PC program captures system audio output
   (loopback), computes the `AudioSnapshot` fields, and streams them to the headset
   over WebSocket on the local network. On the headset this becomes a new snapshot
   source alongside files. Optional: Spotify Web API for now-playing (track name,
   album art) and playback control in the wrist menu (control requires Premium).
   Spotify audio can't be analysed in the browser (DRM), and Spotify's audio-analysis
   API isn't available to new apps, which is why this design uses the companion.

## 8. Known risks

- **Dome texture copy cost:** Butterchurn and Three.js use separate WebGL contexts, so
  the preset image is uploaded every frame. Mitigations: lower dome resolution, update
  the dome every other frame. Measured in milestone 1.
- **Pole distortion** on the sphere mapping: accepted for v1, tune visually.
- **Performance can't be verified until the headset arrives:** a desktop GPU is far
  faster than the Quest's, so all heavy settings live in the `Quality` config.

## 9. Full-3D direction (added 2026-12-10)

The user's goal moved from "dome plus 3D extras" to an experience as close as possible to the 2D
visualizer in image quality and interest, in a full 3D environment. Decisions taken:

- **The picture is the world.** The dome is a 74k-vertex sphere displaced toward the viewer (26 m → 9 m)
  by the picture's brightness, read from `DepthField`: a 128 px, blurred, time-smoothed copy rendered each
  frame. Presets keep their full image quality and gain real stereo depth. Solid and depth-tested.
- **Tiling:** 6 mirrored copies around, 3 top to bottom (60° square tiles, ~17 px/degree at 1024 px).
- **Other layers show the picture too:** particles are coloured by the picture in their direction,
  crystals mirror it, ribbons frame the view. Colours and motion follow the preset mood.
- **Sources:** music files, a bundled demo playlist, or the microphone (analysis only, never played back).
- **Presets:** 395 (the main pack plus three extra packs loaded in the background).
- **Automatic quality** in VR (`QualityGovernor`): steps down when the frame rate stays under 85% of
  the headset's rate.
- **Testing:** `npm run test:xr` runs the VR path in an emulated Quest 3.
- **Hosting:** GitHub Pages via `.github/workflows/pages.yml`.

## 10. Stream from PC (added 2026-12-10)

The user's reference for quality is MilkDrop 3.37 on their home-theatre PC. MilkDrop 3 is a Windows/DirectX
program and can't run on the Quest, so the PC streams it instead:

- `sender.html` on the PC captures the whole screen and system audio (`getDisplayMedia`) and sends them over
  WebRTC (H264 preferred so the graphics card encodes, 15 Mbps cap, 1080p60 by default).
- Signalling uses the public PeerJS broker; media is peer-to-peer. Pairing is an 8-character code; unknown
  headsets need an explicit Allow on the PC and are then remembered.
- On the headset the stream replaces Butterchurn as the picture (`DomeLayer.setStream`): all materials share
  one picture uniform, so relief, dust, crystals and palette follow. A 16:9 video is laid out as four 90°
  copies. The stream's sound is analysed but not played (`AudioEngine.useStream`).
- This replaces the original "Spotify via PC companion" milestone: any sound the PC plays now works.

## 11. Toward MilkDrop 3 in our own engine (started 2026-12-10)

A straight port of MilkDrop 3 was ruled out (DirectX 9, HLSL compiled at runtime, no licence on its repo).
Instead the browser engine is extended in steps:

1. **Butterchurn 3 beta (WebAssembly preset maths): measured, not adopted.** On a desktop CPU the per-vertex
   warp maths took 0.83 ms per frame in 2.6.7 and 0.43 ms in the beta at the default 48×36 grid (4.4 vs 2.9 ms
   at 128×96). On a Quest that is an estimated saving of 1–2 ms per frame. Against that: 1 of 40 presets
   failed in the WebAssembly path, the per-frame values the preset mood reads are not exposed there,
   preset loading becomes asynchronous, and only the beta's own preset pack uses it. Revisit if headset
   measurements show the preset maths is the bottleneck.
2. **Preset library: done.** The `butterchurn-presets` package (MIT) contains 1,754 converted presets, of
   which its packs expose 395. `scripts/build-preset-library.mjs` publishes the other 1,338 as static
   batches of 20; the app feeds them into `PresetManager` in the background (favourites' batches first,
   then one batch every 20 s). A headless survey of all 1,360 found none that fail and 22 that render black; those are left out at
   build time (`scripts/preset-blocklist.json`), and `DullDetector` skips and remembers any that stay
   blank (all black or all white) on the device.
3. **MilkDrop 3 extras: two done.** Preset changes wait for a beat (up to 4 s past the 30 s interval). Double
   presets: about 3 in 10 changes start a blend that is held part-way (35–65%), so two presets show at once
   through Butterchurn's blend pattern; this runs both presets, so the quality governor turns it off first.
   Not started: more shapes and waves per preset, and MilkDrop 3's own preset format.

## 12. After the first headset session (2026-12-20)

First report from a real Quest 3: 90 fps (11.1 ms), depth good, but "the background is flat with occasional
pulsations" and the floating objects are "basic". Changes made in response:

- **Background.** The relief was 26 m to 9 m away, where the two eyes see nearly the same thing. It is now
  15 m to 5 m (about twice the stereo difference). The height map is blurred wider than the mesh spacing, so
  the landscape is smooth hills, not splinters. Lighting is computed per vertex from the shape actually drawn
  (slopes darken, a soft light from above), capped at 1.15 so bright presets don't burn out. The relief
  deepens with the bass, broad slow lobes heave with the volume, and each beat drops a ripple from a point
  that wanders round the sky. Nothing on the landscape comes closer than 3.4 m.
- **Touch** (`src/interaction/TouchField`). Each hand or controller pushes the landscape up to 2.6 m toward
  the viewer where it points (35% just pointing, 100% squeezing), the dust in that beam gathers and glows,
  and a trigger pull or pinch starts a ripple there. Sparks stream from the hands (`HandSparksLayer`). The
  desktop preview uses the mouse for the same.
- **Objects.** `ShapesLayer` is now morphing glass crystals plus a swarm of shards in three belts.
- The dust shell shrank from 3–30 m to 3–15 m to stay inside the nearer landscape.

**Fractal worlds** (`WorldLayer`, `worldShaders`), asked for the same day with a screenshot of a MilkDrop 3
Menger-sponge preset ("would it look like we are inside the cube"). A streamed or built-in preset is a flat
picture, so it cannot; a world traced in the headset from each eye can.

- Sphere tracing in a fragment shader, per eye, into one half-float target (both eyes side by side, at most
  768 × 832 each; rgb = colour, alpha = distance in metres), then a full-screen triangle per eye (three's eye
  layers 1 and 2; layer 0 on desktop) draws it and writes real depth, so dust and sparks sort against it.
- Sponge: endless Menger sponge, 9 m per unit; the viewer is on the axis of a 6 m tunnel, walls 3 m away and
  only receding. Glide 0.3 m/s, constant, straight (wraps every 18 m unseen); can be stopped (Glide / P).
  Landscape, crystals and ribbons are put away in this world.
- Bulb: Mandelbulb about 10 m across, centre 9.5 m ahead, nearest point over 4 m; turns 2°/s; exponent
  8 ± 1.3 drifting slowly plus slow bass. The landscape lies flat behind it.
- Colour: the mood palette, plus a mirror of the MilkDrop picture; beats send light down the tunnel; pointing
  hands light what they point at.
- Cost is unmeasured on a real Quest. The quality governor lowers the traced resolution (80%, 65%, 50%).

## 13. Future (out of scope for v1)

- **Full 3D world layers:** a first concept exists as `RibbonsLayer` (waveform rings of light with trails,
  mirrored kaleidoscope-style; `R` toggles it and `D` dims the dome on desktop). The 3D layers also follow a
  preset **mood**: flow, swirl, trail length, wobble and wave style read from Butterchurn's per-frame preset
  values (internal, not public API, read in `DomeLayer.presetFrame()`), and a three-colour palette sampled
  from the dome image. Beyond that: MilkDrop-style feedback/warp in true 3D. Idea worth
  investigating: drive 3D parameters from Butterchurn's per-frame preset equation
  outputs (zoom, rotation, colour, wave), so each preset gives the 3D scene its own
  character.
- Microphone audio source.
- Mixed-reality (passthrough) mode.
