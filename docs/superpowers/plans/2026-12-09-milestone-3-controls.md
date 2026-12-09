# Milestone 3 — Controls, wrist menu, favourites: Implementation Plan

Spec: `docs/superpowers/specs/2026-12-09-vr-milkdrop-visualizer-design.md` (§2 item 7, §3 Controls / WristMenu).
Builds on milestone 2 (commit `5e88d15`). Read `src/main.ts`, `src/input/keyboard.ts`, `src/input/DesktopLook.ts`,
`src/presets/PresetManager.ts`, `src/audio/AudioEngine.ts` and `src/ui/PerfHud.ts` first, and copy their patterns.

**Outcome:** in VR, controllers or hands can skip presets, open a small menu on the left wrist,
play/pause, skip tracks, favourite the current preset and switch to "favourites only" cycling.
In desktop preview the same actions work from the keyboard and mouse, including the same menu.

## Core rule

Raw input never reaches the visuals or the audio. Everything goes **input → `Action` → `ActionBus` → handlers** in `main.ts`.
The decision logic (what counts as a flick, a swipe or a palm-up, and which button was hit) lives in **pure, unit-tested modules**.
The Three.js/WebXR glue is thin.

## Actions

```ts
type Action = 'nextPreset' | 'prevPreset' | 'togglePlay' | 'nextTrack'
            | 'toggleMenu' | 'favourite' | 'toggleFavouritesOnly';
```

## Files

```
src/input/actions.ts          Action type + ActionBus (pure; tested)
src/input/stickFlick.ts       PURE thumbstick flick detector with hysteresis (tested)
src/input/pinchSwipe.ts       PURE hand pinch-swipe detector (tested)
src/input/palmUp.ts           PURE palm-up detector with hysteresis (tested)
src/input/XRControls.ts       three/WebXR glue: controllers, hands, rays, haptics, menu raycast
src/input/keyboard.ts         emits Actions to the bus (adds F, M, O)
src/input/DesktopPointer.ts   mouse click → raycast the menu (desktop only)
src/presets/Favourites.ts     PURE favourites store over an injected Storage-like object (tested)
src/presets/PresetManager.ts  + favourites-only pool (tested)
src/ui/menuLayout.ts          PURE button rectangles + hitTest(uv) (tested)
src/ui/WristMenu.ts           canvas-texture panel, hover highlight, redraws only on change
src/main.ts                   wire the bus to the handlers; attach the menu to the wrist or in front of the camera
```

## Unit details

### `ActionBus` (pure)
- `on(action, handler)` returns an unsubscribe function. `emit(action)` calls the handlers in order, and an exception in one handler
  is caught and logged without stopping the others.
- Tests: subscribe, emit, unsubscribe, error isolation.

### `stickFlick` (pure)
- `class StickFlick { update(x: number): 'left' | 'right' | null }`. It fires once when `|x|` rises past **0.7**, then re-arms only after `|x|` drops below **0.3**.
- One instance per controller. Right gives `nextPreset`, left gives `prevPreset`. Either hand works.
- Tests: a single flick fires once, holding doesn't repeat, re-arm requires the stick to return to the middle, and quick left-then-right works after re-arming.

### `pinchSwipe` (pure)
- `class PinchSwipe { start(x: number); move(x: number): 'left'|'right'|null; end() }`. `x` is the hand's horizontal position in metres,
  in the head's frame (right is positive).
- It fires once per pinch when the displacement from the start passes **0.15 m**.
  A pinch released before reaching that is a plain "select", which the menu uses. `end()` resets it.
- Tests: small moves don't fire, crossing the threshold fires once, moving back doesn't fire a second time, and end resets it.
- Conflict rule: if the pinch began with the ray on the menu, the swipe detector is not started for that pinch.

### `palmUp` (pure)
- `class PalmUp { update(palmNormalY: number): boolean }`, where `palmNormalY` is the world-up component of the left palm normal.
  It becomes true above **0.75** and false below **0.5** (hysteresis).
- With hand tracking, the menu is **visible while the left palm faces up**. With controllers, A or X toggles it.
- Tests: the thresholds and the hysteresis band.

### `Favourites` (pure)
- `constructor(storage: { getItem(k): string|null; setItem(k, v): void }, key = 'vrmd.favourites')`.
  `has(name)`, `toggle(name): boolean` (returns the new state), `list(): string[]`. It persists as a JSON array.
  Corrupt JSON in storage is treated as empty and doesn't throw.
- Tests: a fake storage, round-trip persistence, toggle on and off, and corrupt data.

### `PresetManager` changes
- `setPool(names: string[] | null)`: `null` means all presets. Otherwise cycling only visits presets that are in both `order` and the pool.
  If the current preset isn't in the new pool, it doesn't jump straight away; the next advance picks a pool member.
  An empty pool behaves like `null`.
- Keep all existing tests passing and add tests for pool behaviour.

### `menuLayout` (pure)
- The panel is 0.24 m × 0.15 m. The canvas is 512 × 320.
- A header strip shows the current preset name (truncated with an ellipsis) and the track name, with a ★ when the preset is a favourite.
- Button row 1: `◀ Preset` (prevPreset) · `⏯` (togglePlay) · `Preset ▶` (nextPreset).
- Button row 2: `⏭ Track` (nextTrack) · `★ Fav` (favourite) · `★ Only` (toggleFavouritesOnly, drawn highlighted when on).
- `BUTTONS: {action, label, rect: {x, y, w, h}}[]` in normalised panel UV, and `hitTest(u, v): Action | null`.
- Tests: the centre of every button hits its action, the gaps and the header hit nothing, and no two rectangles overlap.

### `WristMenu`
- A plane mesh 0.24 × 0.15 m, with a `CanvasTexture` (SRGB), `transparent: true`, `depthTest: false` and `renderOrder` 10 so it's always readable.
- `setState({presetName, trackName, isFavourite, favouritesOnly, playing})` redraws only if something changed.
  `setHover(action|null)` redraws the highlight. `hitTest(intersection.uv)` uses menuLayout.
- Placement:
  - **VR with controllers:** a child of the left controller **grip**, about 8 cm above it, tilted 45° toward the face.
  - **VR with hands:** a child of the left **wrist joint**, with the same offset.
  - **Desktop:** placed 0.6 m in front of the camera when opened, then left fixed in the world (not following the head).
- Hidden by default.

### `XRControls` (glue)
- Uses `renderer.xr.getController(i)`, `getControllerGrip(i)` and `getHand(i)` for i = 0 and 1. Handedness comes from the `connected` event's `data.handedness`.
- Each controller gets a thin ray line, 2 m long, shown only while the menu is visible.
- Each frame (call `update(frame)` from the render loop, in VR only):
  - For each `session.inputSources` with a gamepad: `axes[2]` (thumbstick x, xr-standard mapping) goes to its StickFlick.
    `buttons[4]` (A/X) toggles the menu on its rising edge.
  - Hands: the left wrist joint's orientation gives the palm normal, which goes to PalmUp and sets menu visibility.
    The right index tip x position (in the head's frame) feeds PinchSwipe while a pinch is held.
  - With the menu visible: raycast from each controller or hand ray to the menu mesh, then `setHover`.
- `selectstart`/`selectend` events (trigger or pinch): a select that starts on a menu button emits that button's action on `selectend`
  if it's still over the same button. Otherwise the select starts PinchSwipe (hands only).
- Haptics: on any emitted action from a controller, `gamepad.hapticActuators?.[0]?.pulse?.(0.4, 30)`, guarded with optional chaining.
- Per-frame allocation-free: preallocated `Raycaster`, `Matrix4`, `Vector3` and `Quaternion`.

### Desktop
- Keyboard emits to the bus: ←/→, Space, N, plus **F** = favourite, **M** = toggle menu and **O** = toggleFavouritesOnly.
  Document the keys in the start screen hint.
- `DesktopPointer`: a click (pointerdown → pointerup with < 5 px movement, so drags still look around) raycasts the menu and emits the hit action.
  Pointer-move hover is optional.

### `main.ts`
- Create the ActionBus, register handlers (preset next/prev, audio togglePlay/nextTrack, menu toggle, favourite → `Favourites.toggle(currentName)`,
  favouritesOnly → `presetManager.setPool(on ? favourites.list() : null)`, refreshing the pool on favourite toggles while it's on).
- Feed the menu state each frame cheaply (only call `setState` when a value changed, or let WristMenu compare).
- `AudioEngine.onTrackChange` currently accepts one callback. If you need several listeners, make it additive and mention this in your report.
- The start screen gains a one-line controls hint.

## Done when
1. `npm test` passes (existing plus new tests). `npm run build` has 0 TS errors.
2. No per-frame allocations in `XRControls.update` or `WristMenu` hover handling.
3. Desktop: M opens the menu in front of the camera, clicking its buttons performs the actions, F toggles the ★ in the header,
   and O with at least one favourite cycles only favourites. Favourites survive a page reload (localStorage).
4. The lead's verification: headless Chromium screenshots of the open menu, plus a scripted click on "Preset ▶" that changes the preset name in the header.
