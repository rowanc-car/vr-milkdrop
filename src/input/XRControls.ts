import {
  BufferGeometry,
  Line,
  LineBasicMaterial,
  Matrix4,
  Quaternion,
  Raycaster,
  Vector3,
  type Camera,
  type Scene,
  type WebGLRenderer,
  type XRGripSpace,
  type XRHandSpace,
  type XRTargetRaySpace,
} from 'three';
import type { TouchField } from '../interaction/TouchField';
import { VIEWER_CENTER } from '../layers/Layer';
import type { WristMenu } from '../ui/WristMenu';
import type { Action, ActionSink } from './actions';
import { PalmUp } from './palmUp';
import { PinchSwipe } from './pinchSwipe';
import { StickFlick } from './stickFlick';

const RAY_LENGTH = 2; // m
const THUMBSTICK_X = 2; // xr-standard axes index
const THUMBSTICK_Y = 3;
const BUTTON_A_X = 4; // xr-standard buttons index (A on the right, X on the left)

/** One of three's two controller slots (0 / 1) and the input source currently connected to it. */
interface Slot {
  ray: XRTargetRaySpace;
  grip: XRGripSpace;
  hand: XRHandSpace;
  line: Line;
  source: XRInputSource | null;
  flick: StickFlick;
  flickY: StickFlick;
  swipe: PinchSwipe;
  buttonWasDown: boolean;
  hover: Action | null;
  pressed: Action | null; // menu button under the ray at selectstart
  selecting: boolean; // trigger or pinch held
}

interface HapticPulse {
  pulse?: (intensity: number, durationMs: number) => unknown;
}

/**
 * Thin three/WebXR glue: turns controller and hand input into Actions.
 * The decisions (flick, swipe, palm-up, menu hit) live in the pure detectors and menuLayout.
 */
export class XRControls {
  private readonly slots: Slot[] = [];
  private readonly palmUp = new PalmUp();
  private menuAnchor: Slot | null = null;
  // Preallocated per-frame scratch.
  private readonly raycaster = new Raycaster();
  private readonly headInv = new Matrix4();
  private readonly v = new Vector3();
  private readonly q = new Quaternion();

  constructor(
    renderer: WebGLRenderer,
    scene: Scene,
    private readonly camera: Camera,
    private readonly bus: ActionSink,
    private readonly menu: WristMenu,
    private readonly touch?: TouchField,
  ) {
    const lineGeometry = new BufferGeometry().setFromPoints([new Vector3(0, 0, 0), new Vector3(0, 0, -RAY_LENGTH)]);
    const lineMaterial = new LineBasicMaterial({ color: 0xb59bff, transparent: true, opacity: 0.7 });
    for (let i = 0; i < 2; i++) {
      const line = new Line(lineGeometry, lineMaterial);
      line.visible = false;
      const slot: Slot = {
        ray: renderer.xr.getController(i),
        grip: renderer.xr.getControllerGrip(i),
        hand: renderer.xr.getHand(i),
        line,
        source: null,
        flick: new StickFlick(),
        flickY: new StickFlick(),
        swipe: new PinchSwipe(),
        buttonWasDown: false,
        hover: null,
        pressed: null,
        selecting: false,
      };
      slot.ray.add(line);
      scene.add(slot.ray, slot.grip, slot.hand);
      slot.ray.addEventListener('connected', (e) => this.onConnected(slot, e.data));
      slot.ray.addEventListener('disconnected', () => this.onDisconnected(slot));
      slot.ray.addEventListener('selectstart', () => this.onSelectStart(slot));
      slot.ray.addEventListener('selectend', () => this.onSelectEnd(slot));
      this.slots.push(slot);
    }
  }

  /** Call once per XR frame from the render loop (VR only). */
  update(frame: XRFrame | undefined): void {
    if (!frame) return;
    const menuVisible = this.menu.visible;
    let hover: Action | null = null;

    for (const slot of this.slots) {
      const source = slot.source;
      if (!source) continue;

      if (source.hand) {
        this.updateHand(slot, source.handedness);
      } else {
        this.updateGamepad(slot, source.gamepad);
      }

      slot.line.visible = this.menu.visible;
      slot.hover = null;
      if (menuVisible && slot.ray.visible) {
        slot.ray.updateWorldMatrix(true, false);
        this.raycaster.setFromXRController(slot.ray);
        slot.hover = this.menu.hitRay(this.raycaster.ray);
        if (slot.hover) hover = slot.hover;
      }
      this.updateTouch(slot);
    }
    this.menu.setHover(hover);
  }

  // ---- Per-frame helpers ----

  /** Tell the surroundings where this hand or controller is and what it is aiming at. */
  private updateTouch(slot: Slot): void {
    const touch = this.touch;
    if (!touch) return;
    const i = this.slots.indexOf(slot);
    // Not while it is busy with the menu: aiming at a button, or holding the menu up.
    const holdingMenu = this.menu.visible && this.menuAnchor === slot && !!slot.source?.hand;
    if (!slot.ray.visible || slot.hover || slot.pressed || holdingMenu) return touch.clearPointer(i);
    slot.ray.updateWorldMatrix(true, false);
    const e = slot.ray.matrixWorld.elements; // column 3 = position, column 2 = +Z (the ray runs along -Z)
    const buttons = slot.source?.hand ? undefined : slot.source?.gamepad?.buttons;
    const squeeze = Math.max(slot.selecting ? 1 : 0, buttons?.[0]?.value ?? 0, buttons?.[1]?.value ?? 0);
    touch.setPointer(
      i,
      e[12], e[13], e[14],
      -e[8], -e[9], -e[10],
      VIEWER_CENTER.x, VIEWER_CENTER.y, VIEWER_CENTER.z,
      squeeze,
    );
  }

  private updateGamepad(slot: Slot, gamepad: Gamepad | undefined): void {
    if (!gamepad) return;
    const dir = slot.flick.update(gamepad.axes[THUMBSTICK_X] ?? 0);
    if (dir) this.emit(slot, dir === 'right' ? 'nextPreset' : 'prevPreset');
    // Up or down: the next world. (Sideways is presets; one flick never does both.)
    else if (slot.flickY.update(gamepad.axes[THUMBSTICK_Y] ?? 0)) this.emit(slot, 'cycleWorld');
    const down = gamepad.buttons[BUTTON_A_X]?.pressed ?? false;
    if (down && !slot.buttonWasDown) this.emit(slot, 'toggleMenu');
    slot.buttonWasDown = down;
  }

  private updateHand(slot: Slot, handedness: XRHandedness): void {
    if (handedness === 'left') {
      // Menu is visible while the left palm faces up. WebXR joint frames: -Y points out of the palm.
      const wrist = slot.hand.joints['wrist'];
      let up = false;
      if (wrist?.visible) {
        wrist.getWorldQuaternion(this.q);
        up = this.palmUp.update(this.v.set(0, -1, 0).applyQuaternion(this.q).y);
      } else {
        this.palmUp.reset();
      }
      if (this.menuAnchor === slot) this.menu.setVisible(up);
    } else if (handedness === 'right' && slot.swipe.isActive) {
      const tip = slot.hand.joints['index-finger-tip'];
      if (!tip?.visible) return;
      const dir = slot.swipe.move(this.tipX(tip));
      if (dir) this.emit(slot, dir === 'right' ? 'nextPreset' : 'prevPreset');
    }
  }

  /** Horizontal position of an object in the head's frame (right is +). */
  private tipX(obj: { getWorldPosition(target: Vector3): Vector3 }): number {
    this.camera.updateWorldMatrix(true, false);
    this.headInv.copy(this.camera.matrixWorld).invert();
    return obj.getWorldPosition(this.v).applyMatrix4(this.headInv).x;
  }

  // ---- Events ----

  private onConnected(slot: Slot, source: XRInputSource): void {
    slot.source = source;
    slot.flick.reset();
    slot.flickY.reset();
    slot.swipe.end();
    slot.buttonWasDown = false;
    slot.pressed = null;
    slot.selecting = false;
    if (source.handedness === 'left') {
      this.menuAnchor = slot;
      if (source.hand) {
        const wrist = slot.hand.joints['wrist'];
        this.menu.attachTo(wrist ?? slot.hand, 'wrist');
        this.menu.hide();
        this.palmUp.reset();
      } else {
        this.menu.attachTo(slot.grip, 'grip');
      }
    }
  }

  private onDisconnected(slot: Slot): void {
    slot.source = null;
    slot.line.visible = false;
    slot.swipe.end();
    slot.pressed = null;
    slot.hover = null;
    slot.selecting = false;
    this.touch?.clearPointer(this.slots.indexOf(slot));
    if (this.menuAnchor === slot) {
      this.menuAnchor = null;
      this.menu.attachTo(null);
    }
  }

  private onSelectStart(slot: Slot): void {
    slot.pressed = this.menu.visible ? slot.hover : null;
    if (slot.pressed) return; // a press on the menu never starts a swipe
    slot.selecting = true;
    // A trigger pull or pinch sends a ripple out from wherever this hand is aiming.
    if (this.touch?.rippleAtPointer(this.slots.indexOf(slot))) this.pulse(slot, 0.25, 20);
    const tip = slot.hand.joints['index-finger-tip'];
    if (slot.source?.hand && slot.source.handedness === 'right' && tip) slot.swipe.start(this.tipX(tip));
  }

  private onSelectEnd(slot: Slot): void {
    const pressed = slot.pressed;
    slot.pressed = null;
    slot.selecting = false;
    slot.swipe.end();
    if (!pressed || !this.menu.visible) return;
    slot.ray.updateWorldMatrix(true, false);
    this.raycaster.setFromXRController(slot.ray);
    if (this.menu.hitRay(this.raycaster.ray) === pressed) this.emit(slot, pressed);
  }

  private emit(slot: Slot, action: Action): void {
    this.bus.emit(action);
    this.pulse(slot, 0.4, 30);
  }

  private pulse(slot: Slot, intensity: number, ms: number): void {
    const actuators = (slot.source?.gamepad as (Gamepad & { hapticActuators?: readonly HapticPulse[] }) | undefined)
      ?.hapticActuators;
    void actuators?.[0]?.pulse?.(intensity, ms);
  }
}
