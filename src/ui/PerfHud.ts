import type { AudioSnapshot } from '../audio/types';
import { CanvasTexture, Mesh, MeshBasicMaterial, PlaneGeometry, SRGBColorSpace, type Camera } from 'three';

const W = 256;
const H = 96;
const REDRAW_EVERY = 0.5; // s

/**
 * Small debug readout parented to the camera, visible in VR: FPS and frame time, plus the audio
 * levels and a running beat count so sync and levels can be judged (and reported) on the headset.
 */
export class PerfHud {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx2d: CanvasRenderingContext2D;
  private readonly texture: CanvasTexture;
  private readonly mesh: Mesh<PlaneGeometry, MeshBasicMaterial>;
  private frames = 0;
  private elapsed = 0;
  private beats = 0;
  /** Shown after the frame time, e.g. the governor's quality level. */
  note = '';

  constructor(camera: Camera, visible: boolean) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = W;
    this.canvas.height = H;
    const c = this.canvas.getContext('2d');
    if (!c) throw new Error('2D canvas unavailable');
    this.ctx2d = c;

    this.texture = new CanvasTexture(this.canvas);
    this.texture.colorSpace = SRGBColorSpace;
    const material = new MeshBasicMaterial({ map: this.texture, transparent: true, depthTest: false, depthWrite: false });
    this.mesh = new Mesh(new PlaneGeometry(0.2, 0.075), material);
    this.mesh.position.set(0, -0.25, -1);
    this.mesh.renderOrder = 1000;
    this.mesh.visible = visible;
    camera.add(this.mesh);
    this.draw('-- fps', '-- ms', '');
  }

  update(dt: number, audio: AudioSnapshot): void {
    if (!this.mesh.visible) return;
    if (audio.beat) this.beats++;
    this.frames++;
    this.elapsed += dt;
    if (this.elapsed < REDRAW_EVERY) return;
    const fps = this.frames / this.elapsed;
    const ms = (this.elapsed / this.frames) * 1000;
    this.draw(
      `${fps.toFixed(0)} fps`,
      `${ms.toFixed(1)} ms${this.note}`,
      `b ${audio.bass.toFixed(2)} m ${audio.mid.toFixed(2)} t ${audio.treble.toFixed(2)} beats ${this.beats}`,
    );
    this.frames = 0;
    this.elapsed = 0;
  }

  setVisible(on: boolean): void {
    this.mesh.visible = on;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.texture.dispose();
  }

  private draw(left: string, right: string, bottom: string): void {
    const g = this.ctx2d;
    g.clearRect(0, 0, W, H);
    g.fillStyle = 'rgba(0, 0, 0, 0.6)';
    g.fillRect(0, 0, W, H);
    g.fillStyle = '#7fff7f';
    g.font = 'bold 28px monospace';
    g.textBaseline = 'middle';
    g.textAlign = 'left';
    g.fillText(left, 12, 30);
    g.textAlign = 'right';
    g.fillText(right, W - 12, 30);
    g.font = '13px monospace';
    g.textAlign = 'left';
    g.fillText(bottom, 12, 72);
    this.texture.needsUpdate = true;
  }
}
