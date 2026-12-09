import {
  CanvasTexture,
  DoubleSide,
  MathUtils,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Quaternion,
  SRGBColorSpace,
  Vector3,
  type Camera,
  type Object3D,
  type Ray,
  type Scene,
} from 'three';
import type { Action } from '../input/actions';
import { BUTTONS, CANVAS_H, CANVAS_W, HEADER, PANEL_H, PANEL_W, fitText, hitTest, type Rect } from './menuLayout';

export interface MenuState {
  presetName: string;
  trackName: string;
  isFavourite: boolean;
  favouritesOnly: boolean;
  playing: boolean;
}

/** What the menu is parented to; decides the local offset. */
export type MenuAnchorKind = 'grip' | 'wrist';

const DESKTOP_DISTANCE = 0.6; // m in front of the camera
const ANCHOR_OFFSET = 0.08; // m "above" the grip / back of the palm
const PAD = 16; // px

/**
 * The small control panel: a canvas-textured plane, always drawn on top.
 * Lives on the left grip / wrist in VR, or floats where it was opened on desktop. Hidden by default.
 */
export class WristMenu {
  readonly mesh: Mesh<PlaneGeometry, MeshBasicMaterial>;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx2d: CanvasRenderingContext2D;
  private readonly texture: CanvasTexture;
  private readonly state: MenuState = { presetName: '', trackName: '', isFavourite: false, favouritesOnly: false, playing: false };
  private hover: Action | null = null;
  private anchored = false;
  // Preallocated scratch for hitRay / placement.
  private readonly inv = new Matrix4();
  private readonly o = new Vector3();
  private readonly d = new Vector3();
  private readonly q = new Quaternion();

  constructor(private readonly scene: Scene) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = CANVAS_W;
    this.canvas.height = CANVAS_H;
    const c = this.canvas.getContext('2d');
    if (!c) throw new Error('2D canvas unavailable');
    this.ctx2d = c;

    this.texture = new CanvasTexture(this.canvas);
    this.texture.colorSpace = SRGBColorSpace;
    const material = new MeshBasicMaterial({
      map: this.texture,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      side: DoubleSide,
    });
    this.mesh = new Mesh(new PlaneGeometry(PANEL_W, PANEL_H), material);
    this.mesh.renderOrder = 10;
    this.mesh.visible = false;
    scene.add(this.mesh);
    this.draw();
  }

  get visible(): boolean {
    return this.mesh.visible;
  }

  setVisible(on: boolean): void {
    this.mesh.visible = on;
  }

  /** Open/close. When not anchored to a hand/controller, opening places it in front of `camera`. */
  toggle(camera: Camera): void {
    if (this.mesh.visible) this.mesh.visible = false;
    else this.show(camera);
  }

  show(camera: Camera): void {
    if (!this.anchored) this.placeInFront(camera);
    this.mesh.visible = true;
  }

  hide(): void {
    this.mesh.visible = false;
  }

  /** Parent to the left grip or wrist joint, or back to the scene (null; also hides it). */
  attachTo(anchor: Object3D | null, kind: MenuAnchorKind = 'grip'): void {
    if (!anchor) {
      if (this.anchored) this.mesh.visible = false;
      this.scene.add(this.mesh);
      this.anchored = false;
      return;
    }
    anchor.add(this.mesh);
    this.anchored = true;
    if (kind === 'grip') {
      // Above the controller, tilted 45° back toward the face.
      this.mesh.position.set(0, ANCHOR_OFFSET, 0);
      this.mesh.rotation.set(-Math.PI / 4, 0, 0);
    } else {
      // WebXR joint frame: -Y points out of the palm, -Z toward the fingers. With the palm up, the panel
      // floats above the palm, faces up-and-back toward the face, and its top points toward the fingers.
      this.mesh.position.set(0, -ANCHOR_OFFSET, 0);
      this.mesh.rotation.set(MathUtils.degToRad(135), Math.PI, 0, 'YXZ');
    }
  }

  /** Redraws only if something changed. */
  setState(s: MenuState): void {
    const c = this.state;
    if (
      c.presetName === s.presetName &&
      c.trackName === s.trackName &&
      c.isFavourite === s.isFavourite &&
      c.favouritesOnly === s.favouritesOnly &&
      c.playing === s.playing
    ) {
      return;
    }
    c.presetName = s.presetName;
    c.trackName = s.trackName;
    c.isFavourite = s.isFavourite;
    c.favouritesOnly = s.favouritesOnly;
    c.playing = s.playing;
    this.draw();
  }

  setHover(action: Action | null): void {
    if (action === this.hover) return;
    this.hover = action;
    this.draw();
  }

  /** Button under a mesh intersection's UV (three's PlaneGeometry: v grows upwards). */
  hitTest(uv: { x: number; y: number } | undefined): Action | null {
    return uv ? hitTest(uv.x, uv.y) : null;
  }

  /** Allocation-free ray → button test against the visible panel. */
  hitRay(ray: Ray): Action | null {
    if (!this.mesh.visible) return null;
    this.mesh.updateWorldMatrix(true, false);
    this.inv.copy(this.mesh.matrixWorld).invert();
    const o = this.o.copy(ray.origin).applyMatrix4(this.inv);
    const d = this.d.copy(ray.direction).transformDirection(this.inv);
    if (Math.abs(d.z) < 1e-6) return null;
    const t = -o.z / d.z;
    if (t <= 0) return null;
    return hitTest((o.x + d.x * t) / PANEL_W + 0.5, (o.y + d.y * t) / PANEL_H + 0.5);
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.texture.dispose();
  }

  private placeInFront(camera: Camera): void {
    this.scene.add(this.mesh);
    camera.updateWorldMatrix(true, false);
    camera.getWorldPosition(this.o);
    camera.getWorldQuaternion(this.q);
    this.d.set(0, 0, -1).applyQuaternion(this.q);
    this.mesh.position.copy(this.o).addScaledVector(this.d, DESKTOP_DISTANCE);
    this.mesh.quaternion.copy(this.q);
  }

  private draw(): void {
    const g = this.ctx2d;
    const s = this.state;
    g.clearRect(0, 0, CANVAS_W, CANVAS_H);
    g.fillStyle = 'rgba(16, 10, 32, 0.88)';
    roundRect(g, 0, 0, CANVAS_W, CANVAS_H, 24);
    g.fill();

    // Header: preset name (★ when favourite) and track name.
    const header = toPx(HEADER);
    const maxW = CANVAS_W - 2 * PAD;
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    g.font = 'bold 28px system-ui, sans-serif';
    const star = s.isFavourite ? '★ ' : '';
    g.fillStyle = s.isFavourite ? '#ffd34d' : '#ffffff';
    const measure = (t: string): number => g.measureText(t).width;
    g.fillText(fitText(star + (s.presetName || '—'), maxW, measure), PAD, header.y + header.h * 0.33);
    g.font = '22px system-ui, sans-serif';
    g.fillStyle = '#b8b0d0';
    const track = `${s.playing ? '♪' : 'Paused ·'} ${s.trackName || 'No track'}`;
    g.fillText(fitText(track, maxW, measure), PAD, header.y + header.h * 0.75);

    // Buttons.
    g.textAlign = 'center';
    g.font = 'bold 28px system-ui, sans-serif';
    for (const b of BUTTONS) {
      const r = toPx(b.rect);
      const on = b.action === 'toggleFavouritesOnly' && s.favouritesOnly;
      g.fillStyle = b.action === this.hover ? '#7a4dff' : on ? '#8a6a00' : '#2c2350';
      roundRect(g, r.x, r.y, r.w, r.h, 14);
      g.fill();
      if (on) {
        g.strokeStyle = '#ffd34d';
        g.lineWidth = 3;
        g.stroke();
      }
      g.fillStyle = '#ffffff';
      g.fillText(b.label, r.x + r.w / 2, r.y + r.h / 2);
    }
    this.texture.needsUpdate = true;
  }
}

/** Panel UV rect (v up) → canvas pixel rect (y down). */
function toPx(r: Rect): { x: number; y: number; w: number; h: number } {
  return { x: r.x * CANVAS_W, y: (1 - r.y - r.h) * CANVAS_H, w: r.w * CANVAS_W, h: r.h * CANVAS_H };
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}
