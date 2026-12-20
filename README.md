# VR MilkDrop

An immersive music visualizer for the Meta Quest 3 that runs in the Quest browser (WebXR).

Each MilkDrop preset (rendered by [Butterchurn](https://github.com/jberg/butterchurn)) becomes a 3D
landscape around you: the picture is wrapped around the viewer kaleidoscope-style and raised into
relief by its own brightness, so bright forms rise toward you with real depth. The landscape heaves
with the music and every beat sends a ring rippling across it. Dust particles take the picture's
colours, glass crystals and a swarm of shards mirror it, and ribbons of light trace the music's
waveform. Point a hand at the landscape and it swells toward you; pull the trigger (or pinch) and a
ripple spreads from that spot; sparks trail from your hands. Every preset change reshapes and
recolours the whole world.

There are two more worlds to step into, both real 3D geometry drawn for each eye from where your
head is: the inside of an endless Menger sponge, which you glide through, and a Mandelbulb (the
Mandelbrot set's 3D cousin) that turns and folds in front of you. Both take their colours and
reflections from the current MilkDrop preset.

**Live: <https://rowanc-car.github.io/vr-milkdrop/>** (open it in the Quest browser, or in Chrome or Edge on a computer)

Design: [docs/superpowers/specs/2026-12-09-vr-milkdrop-visualizer-design.md](docs/superpowers/specs/2026-12-09-vr-milkdrop-visualizer-design.md)

## Run it

```bash
npm install
npm run dev   # first writes two synthetic demo tracks to public/demo/ (npm run make-test-track)
```

Open <http://localhost:5173/>, pick a sound source, then click **Desktop preview** (or **Enter VR** on a headset):

- **Load music**: your own audio files.
- **Play demo track**: the two synthetic 30-second test tracks, as a playlist. They are generated, not
  committed, and `npm run build` generates them into `dist/demo/` too.
- **Use microphone**: the visuals follow whatever the microphone hears, so a headset with no music on it
  can visualize a speaker in the room. It plays nothing itself and never sends the microphone to the
  speakers. Needs a secure page (`https://` or `localhost`) and the browser's permission; click again to turn it off.

For development, `?audio=` preloads tracks: <http://localhost:5173/?audio=/demo/test-track.wav>.

```bash
npm test        # unit tests
npm run build   # demo tracks + type-check + production build into dist/
```

## MilkDrop 3 from a PC, in VR

The headset app can use a PC's screen as its picture, so the real MilkDrop 3 (a Windows program that can't
run on the Quest) becomes the 3D landscape, and whatever the PC plays drives the beat.

1. **On the PC** (Chrome or Edge): start MilkDrop 3 full screen and play music. Open
   <https://rowanc-car.github.io/vr-milkdrop/sender.html>, click **Start sharing**, choose **Entire screen**
   and tick **Also share system audio**. The page shows an 8-character code.
2. **In the headset:** open the app, choose **Stream from PC**, type the code and press **Connect**.
3. **On the PC, the first time only:** the sender page asks whether to allow the headset. Click **Allow**.
   It remembers that headset, and the headset remembers the code.
4. Press **Enter VR**.

**Music from a PC folder.** The same page has a second mode, **A music folder**: choose a folder on the PC
(or a shared drive it can see) and the songs play in the headset, in stereo, with the headset's own visuals.
Next track and play/pause on the headset's menu control the PC. The files stay on the PC; only the sound is
sent. `npm run test:music` checks this end to end.

How it connects: a public connection service (PeerJS) introduces the two devices to each other. The picture
and sound then travel directly between them over the home network. Nothing is sent to a headset that hasn't
been allowed on the PC, and **New code** on the sender page forgets all headsets.

While streaming, preset changes happen on the PC (MilkDrop's own keys), not in the headset. If the PC stops
sharing, the headset falls back to its own picture and picks the stream up again when sharing resumes.

`npm run test:stream` (with the dev server running) checks all of this between the sender page and an
emulated Quest. **Not yet tested for real:** capturing MilkDrop 3 itself, a full-HD stream from the actual
PC, and playback on a real Quest.

## Controls

| | Desktop preview | VR controllers | VR hands |
|---|---|---|---|
| Look around | drag with the mouse | move your head | move your head |
| Previous / next preset | ← / → | flick a thumbstick | pinch and swipe (right hand) |
| Menu | M | A or X | turn the left palm up |
| Press a menu button | click | point + trigger | point + pinch |
| Push on the landscape | move the mouse over it | point at it; squeeze trigger or grip to push harder | point at it; hold a pinch to push harder |
| Send out a ripple | click | pull the trigger | pinch |
| Next world (landscape → sponge → Mandelbulb) | W | flick a thumbstick up or down, or menu | menu |
| Glide through the sponge on / off | P | menu (Glide) | menu (Glide) |
| Play / pause | Space | menu | menu |
| Next track | N | menu | menu |
| Favourite this preset | F | menu | menu |
| Favourites only | O | menu | menu |
| Ribbons on / off | R | not yet | not yet |
| Picture: bright → dim → off | D | not yet | not yet |
| Picture flat / 3D relief (to compare) | T | not yet | not yet |
| Camera drift, to show depth on a monitor | P (on by default) | not needed | not needed |

## Tuning from the address bar

| Parameter | Values | Default | What it does |
|---|---|---|---|
| `dome` | 512, 1024, 2048 | 1024 | Resolution of the MilkDrop image on the dome |
| `mesh` | 48, 64, 96, 128 | 48 | MilkDrop's warp grid: finer gives smoother swirls and costs more CPU |
| `domeEvery` | 1, 2 | 1 | Update the dome every frame, or every second frame |
| `particles` | 0–100000 | 20000 | Number of particles (0 turns them off) |
| `scale` | 0.5–1.5 | 1.0 | VR render resolution scale |
| `mood` | 0, 1 | 1 | 3D layers take their colours and motion from the current preset |
| `ribbons` | 0, 1 | 1 | The waveform ribbons |
| `relief` | 0, 1 | 1 | Raise the picture into 3D relief (0 = a flat dome) |
| `tiles` | 4, 6, 8 | 6 | Copies of the picture around you: more is sharper and more kaleidoscopic |
| `doubles` | 0, 1 | 1 | Sometimes show two presets blended together (costs engine time; the first thing dropped when the frame rate is low) |
| `auto` | 0, 1 | 1 | In VR, lower quality automatically when the frame rate drops (shown as Q1–Q5 in the readout) |
| `hud` | 0, 1 | 1 | Debug readout: FPS, frame time, audio levels, beat count |
| `audio` | URL list | none | Preload tracks by URL (comma-separated), for development, e.g. `/demo/test-track.wav` |

Example for a struggling headset: `?dome=512&domeEvery=2&particles=5000&scale=0.8`

Best picture on a fast PC: `?dome=2048&mesh=128`

## On the headset

The Quest browser needs a secure page for VR. Two ways to reach the dev server:

- **Wireless:** `cloudflared tunnel --url http://localhost:5173` gives a temporary `https://` address to open on the Quest.
  Anyone with that address can open the page while the tunnel runs.
- **USB:** with Developer Mode on and Android platform-tools installed, run `adb reverse tcp:5173 tcp:5173`,
  then open `http://localhost:5173` in the Quest browser.

### What has and hasn't been tested

`npm run test:xr` (with the dev server running) drives the app inside an emulated Quest 3
([IWER](https://github.com/meta-quest/immersive-web-emulation-runtime)) in headless Chromium: entering
VR, stereo rendering, thumbstick and A/X input, the wrist menu, hand tracking (palm-up menu,
pinch-swipe), the quality governor and leaving VR. Set `CHROME_PATH` to a Chromium binary if Playwright's
isn't installed.

**Still untested on a real headset:** frame rate, comfort, how the relief depth feels, the exact wrist-menu
placement, the microphone and the Quest file picker.

## How it's put together

- `src/audio/`: sources (`AudioEngine`: the playlist, or the microphone), and per-frame analysis into an
  `AudioSnapshot` (bass, mid, treble, volume, beat, waveform). Every visual reads only that snapshot.
  Both sources feed one tap node that the analyser and Butterchurn read; only the files reach the speakers.
- `src/layers/`: the visuals. Each one implements `Layer` (`init`, `update(dt, audio)`, `setEnabled`, `dispose`):
  `DomeLayer` (Butterchurn's picture as a relief landscape; `DepthField` is its smoothed height map),
  `ParticleLayer`, `ShapesLayer` (glass crystals and shards), `RibbonsLayer` (the waveform as rings of
  light with trails) and `HandSparksLayer` (sparks from the hands), and `WorldLayer` (the fractal worlds: traced per eye into a
  small picture with distances, then drawn with true depth so the dust passes in front and behind). New visuals are new layers.
- `src/interaction/`: `TouchField`, the one shared record of ripples (from beats, triggers and pinches)
  and of where each hand is pointing. The landscape and the dust read it in their shaders.
- `src/presets/`: the preset library (`PresetLibrary`: about 1,750 presets, the first 395 bundled and the rest
  fetched in the background a batch at a time; `DullDetector` skips any that render black), preset cycling and favourites (the main pack's 100 presets at startup; the extra packs'
  ~300 more load in the background a moment later), plus the preset "mood" (`PresetMood`, `palette`): each
  preset's zoom, rotation, decay, warp and wave mode, and the dome image's dominant colours, which the 3D
  layers use so that a preset change reshapes and recolours the whole scene.
- `src/input/`: all input becomes named actions on an `ActionBus`; nothing else reads raw input.
- `src/stream/`: streaming from a PC. `StreamSender` (the PC page, `sender.html`) and `StreamReceiver` (the
  headset) pair with a code, need approval on the PC, and reconnect on their own.
- `src/ui/`: start screen, wrist menu, debug HUD.
- `tests/`: unit tests for the pure logic, plus beat detection run offline against the synthetic tracks.
