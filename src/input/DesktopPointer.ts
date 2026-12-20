import { Raycaster, Vector2, type Camera } from 'three';
import type { WristMenu } from '../ui/WristMenu';
import type { TouchField } from '../interaction/TouchField';
import type { ActionSink } from './actions';

const CLICK_SLOP_PX = 5;

/**
 * Desktop preview: a click (press + release with < 5 px movement, so drags still look around)
 * on the menu emits that button's action. Hover highlights the button under the mouse.
 * Away from the menu the mouse stands in for a pointing hand: the surroundings swell under it and
 * a click sends out a ripple.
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
    private readonly touch?: TouchField,
  ) {
    el.addEventListener('pointerdown', this.onDown);
    el.addEventListener('pointermove', this.onMove);
    el.addEventListener('pointerup', this.onUp);
    el.addEventListener('pointercancel', this.onCancel);
    el.addEventListener('pointerleave', this.onLeave);
  }

  dispose(): void {
    this.el.removeEventListener('pointerdown', this.onDown);
    this.el.removeEventListener('pointermove', this.onMove);
    this.el.removeEventListener('pointerup', this.onUp);
    this.el.removeEventListener('pointercancel', this.onCancel);
    this.el.removeEventListener('pointerleave', this.onLeave);
  }

  private onDown = (e: PointerEvent): void => {
    if (!this.isActive() || e.button !== 0) return;
    this.down = true;
    this.downX = e.clientX;
    this.downY = e.clientY;
  };

  private onMove = (e: PointerEvent): void => {
    if (!this.isActive()) return this.touch?.clearPointer(0);
    const action = this.hit(e); // also aims the raycaster at the mouse
    if (this.menu.visible) this.menu.setHover(this.down ? null : action);
    const d = this.raycaster.ray.direction;
    // The preview camera sits (nearly) at the viewer's centre, so its ray is the aimed direction.
    if (action || this.down) this.touch?.clearPointer(0);
    else this.touch?.setAim(0, d.x, d.y, d.z);
  };

  private onLeave = (): void => {
    this.touch?.clearPointer(0);
  };

  private onUp = (e: PointerEvent): void => {
    if (!this.down) return;
    this.down = false;
    if (!this.isActive() || Math.hypot(e.clientX - this.downX, e.clientY - this.downY) >= CLICK_SLOP_PX) return;
    const action = this.hit(e);
    const d = this.raycaster.ray.direction;
    if (action) this.bus.emit(action);
    else this.touch?.addRipple(d.x, d.y, d.z);
  };

  private onCancel = (): void => {
    this.down = false;
  };

  private hit(e: PointerEvent) {
    const r = this.el.getBoundingClientRect();
    this.ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.camera.updateMatrixWorld();
    this.raycaster.setFromCamera(this.ndc, this.camera);
    return this.menu.visible ? this.menu.hitRay(this.raycaster.ray) : null;
  }
}
