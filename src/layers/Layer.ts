import type { Camera, Scene, WebGLRenderer } from 'three';
import type { AudioSnapshot } from '../audio/types';
import type { Quality } from '../config/quality';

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
}

export interface Layer {
  init(ctx: LayerContext): Promise<void>; // scene, renderer, audio graph
  update(dt: number, audio: AudioSnapshot): void;
  setEnabled(on: boolean): void;
  dispose(): void;
}
