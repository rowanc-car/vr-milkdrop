# VR MilkDrop

An immersive music visualizer for the Meta Quest 3 that runs in the Quest browser (WebXR).
You stand inside a dome of live MilkDrop presets (rendered by [Butterchurn](https://github.com/jberg/butterchurn)),
with beat-reactive 3D particles and glowing shapes floating between you and the dome.

Design: [docs/superpowers/specs/2026-12-09-vr-milkdrop-visualizer-design.md](docs/superpowers/specs/2026-12-09-vr-milkdrop-visualizer-design.md)

## Run it

```bash
npm install
npm run make-test-track   # writes two synthetic test tracks to public/dev/
npm run dev
```

Open <http://localhost:5173/?audio=/dev/test-track.wav>, or open <http://localhost:5173/> and use **Load music**
to pick your own files. Click **Desktop preview** (or **Enter VR** on a headset).

```bash
npm test        # unit tests
npm run build   # type-check + production build into dist/
```

## Controls

| | Desktop preview | VR controllers | VR hands |
|---|---|---|---|
| Look around | drag with the mouse | move your head | move your head |
| Previous / next preset | ← / → | flick a thumbstick | pinch and swipe (right hand) |
| Menu | M | A or X | turn the left palm up |
| Press a menu button | click | point + trigger | point + pinch |
| Play / pause | Space | menu | menu |
| Next track | N | menu | menu |
| Favourite this preset | F | menu | menu |
| Favourites only | O | menu | menu |
| Ribbons on / off | R | not yet | not yet |
| Dome: dim → off → bright | D | not yet | not yet |

## Tuning from the address bar

| Parameter | Values | Default | What it does |
|---|---|---|---|
| `dome` | 512, 1024, 2048 | 1024 | Resolution of the MilkDrop image on the dome |
| `domeEvery` | 1, 2 | 1 | Update the dome every frame, or every second frame |
| `particles` | 0–100000 | 20000 | Number of particles (0 turns them off) |
| `scale` | 0.5–1.5 | 1.0 | VR render resolution scale |
| `mood` | 0, 1 | 1 | 3D layers take their colours and motion from the current preset |
| `ribbons` | 0, 1 | 1 | The light-ribbons 3D concept layer (the dome starts dimmed when it's on) |
| `hud` | 0, 1 | 1 | Debug readout: FPS, frame time, audio levels, beat count |
| `audio` | URL list | none | Preload tracks by URL (comma-separated), for development |

Example for a struggling headset: `?dome=512&domeEvery=2&particles=5000&scale=0.8`

## On the headset

The Quest browser needs a secure page for VR. Two ways to reach the dev server:

- **Wireless:** `cloudflared tunnel --url http://localhost:5173` gives a temporary `https://` address to open on the Quest.
  Anyone with that address can open the page while the tunnel runs.
- **USB:** with Developer Mode on and Android platform-tools installed, run `adb reverse tcp:5173 tcp:5173`,
  then open `http://localhost:5173` in the Quest browser.

**Not yet tested on a real headset:** frame rate, the Enter VR flow, controller and hand input, and where the wrist menu sits.

## How it's put together

- `src/audio/`: playback and playlist (`AudioEngine`), and per-frame analysis into an `AudioSnapshot`
  (bass, mid, treble, volume, beat, waveform). Every visual reads only that snapshot.
- `src/layers/`: the visuals. Each one implements `Layer` (`init`, `update(dt, audio)`, `setEnabled`, `dispose`):
  `DomeLayer` (Butterchurn on a sphere), `ParticleLayer`, `ShapesLayer`, and `RibbonsLayer` (a concept for the
  full-3D direction: the waveform as rings of light around you, with trails). New visuals are new layers.
- `src/presets/`: preset cycling and favourites, plus the preset "mood" (`PresetMood`, `palette`): each
  preset's zoom, rotation, decay, warp and wave mode, and the dome image's dominant colours, which the 3D
  layers use so that a preset change reshapes and recolours the whole scene.
- `src/input/`: all input becomes named actions on an `ActionBus`; nothing else reads raw input.
- `src/ui/`: start screen, wrist menu, debug HUD.
- `tests/`: unit tests for the pure logic, plus beat detection run offline against the synthetic tracks.
