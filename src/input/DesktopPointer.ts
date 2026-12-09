import { Raycaster, Vector2, type Camera } from 'three';
import type { WristMenu } from '../ui/WristMenu';
import type { ActionSink } from './actions';

const CLICK_SLOP_PX = 5;

/**
 * Desktop preview: a click (press + release with < 5 px movement, so drags still look around)
 * on the menu emits that button's action. Hover highlights the button under the mouse.
 */
export class DesktopPointer {
  private readonly raycaster = new Raycaster();
  private readonly ndc = new Vector2();
  private downX = 0;
  private downY = 0;
  private down = false;

  constructor(
    private readonly el: HTMLElement,
    private readonly camera: Camera,
    private readonly menu: WristMenu,
    private readonly bus: ActionSink,
    private readonly isActive: () => boolean,
  ) {
    el.addEventListener('pointerdown', this.onDown);
    el.addEventListener('pointermove', this.onMove);
    el.addEventListener('pointerup', this.onUp);
    el.addEventListener('pointercancel', this.onCancel);
  }

  dispose(): void {
    this.el.removeEventListener('pointerdown', this.onDown);
    this.el.removeEventListener('pointermove', this.onMove);
    this.el.removeEventListener('pointerup', this.onUp);
    this.el.removeEventListener('pointercancel', this.onCancel);
  }

  private onDown = (e: PointerEvent): void => {
    if (!this.isActive() || e.button !== 0) return;
    this.down = true;
    this.downX = e.clientX;
    this.downY = e.clientY;
  };

  private onMove = (e: PointerEvent): void => {
    if (!this.isActive() || !this.menu.visible) return;
    this.menu.setHover(this.down ? null : this.hit(e));
  };

  private onUp = (e: PointerEvent): void => {
    if (!this.down) return;
    this.down = false;
    if (!this.isActive() || Math.hypot(e.clientX - this.downX, e.clientY - this.downY) >= CLICK_SLOP_PX) return;
    const action = this.hit(e);
    if (action) this.bus.emit(action);
  };

  private onCancel = (): void => {
    this.down = false;
  };

  private hit(e: PointerEvent) {
    const r = this.el.getBoundingClientRect();
    this.ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.camera.updateMatrixWorld();
    this.raycaster.setFromCamera(this.ndc, this.camera);
    return this.menu.hitRay(this.raycaster.ray);
  }
}
