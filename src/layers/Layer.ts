import { Vector3, type Camera, type Scene, type Texture, type Vector2, type WebGLRenderer } from 'three';
import type { AudioSnapshot } from '../audio/types';
import type { Quality } from '../config/quality';
import type { Mood } from '../presets/PresetMood';
import type { TouchField } from '../interaction/TouchField';

/**
 * Where the viewer's head is: `local-floor` puts the head ~1.6 m above the origin in VR,
 * and the desktop camera is placed here too. Layers centre their content on it. Do not mutate.
 */
export const VIEWER_CENTER = new Vector3(0, 1.6, 0);

/** What a layer needs from the audio side: the context and the node to tap. */
export interface LayerAudio {
  context: AudioContext;
  sourceNode: AudioNode;
}

export interface LayerContext {
  scene: Scene;
  camera: Camera;
  renderer: WebGLRenderer;
  audio: LayerAudio;
  quality: Quality;
  /** The current preset's character. One live object, updated in place every frame. */
  mood: Mood;
  /**
   * The picture (Butterchurn's, or a video stream from the PC) and its tiling, set once the dome
   * exists. `uniform` is one shared shader-uniform object: every material that shows the picture
   * uses this same object, so swapping its value swaps the picture everywhere at once.
   */
  picture?: { uniform: { value: Texture }; tiles: Vector2 };
  /** Ripples and pointing hands (see TouchField). One live object shared by every layer. */
  touch?: TouchField;
}

export interface Layer {
  init(ctx: LayerContext): Promise<void>; // scene, renderer, audio graph
  update(dt: number, audio: AudioSnapshot): void;
  setEnabled(on: boolean): void;
  dispose(): void;
}
