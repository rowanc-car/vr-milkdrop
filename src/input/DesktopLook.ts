import { MathUtils, type Camera } from 'three';

const MAX_PITCH = MathUtils.degToRad(85);
const RAD_PER_PX = 0.005;

/** Desktop preview: pointer-drag to yaw/pitch the camera. */
export class DesktopLook {
  private yaw = 0;
  private pitch = 0;
  private dragging = false;
  private lastX = 0;
  private lastY = 0;
  private enabled = false;

  constructor(private readonly camera: Camera, private readonly el: HTMLElement) {
    el.addEventListener('pointerdown', this.onDown);
    el.addEventListener('pointermove', this.onMove);
    el.addEventListener('pointerup', this.onUp);
    el.addEventListener('pointercancel', this.onUp);
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    this.dragging = false;
    if (on) this.apply();
  }

  dispose(): void {
    this.el.removeEventListener('pointerdown', this.onDown);
    this.el.removeEventListener('pointermove', this.onMove);
    this.el.removeEventListener('pointerup', this.onUp);
    this.el.removeEventListener('pointercancel', this.onUp);
  }

  private onDown = (e: PointerEvent): void => {
    if (!this.enabled) return;
    this.dragging = true;
    this.lastX = e.clientX;
    this.lastY = e.clientY;
    this.el.setPointerCapture(e.pointerId);
  };

  private onMove = (e: PointerEvent): void => {
    if (!this.enabled || !this.dragging) return;
    this.yaw += (e.clientX - this.lastX) * RAD_PER_PX;
    this.pitch = MathUtils.clamp(this.pitch + (e.clientY - this.lastY) * RAD_PER_PX, -MAX_PITCH, MAX_PITCH);
    this.lastX = e.clientX;
    this.lastY = e.clientY;
    this.apply();
  };

  private onUp = (e: PointerEvent): void => {
    this.dragging = false;
    if (this.el.hasPointerCapture(e.pointerId)) this.el.releasePointerCapture(e.pointerId);
  };

  private apply(): void {
    this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
  }
}
