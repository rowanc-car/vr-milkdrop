// Minimal ambient types for butterchurn@2.6.7 and butterchurn-presets@2.4.7 (neither ships types).

declare module 'butterchurn' {
  export interface VisualizerOptions {
    width?: number;
    height?: number;
    pixelRatio?: number;
    textureRatio?: number;
    meshWidth?: number;
    meshHeight?: number;
  }

  export interface Visualizer {
    connectAudio(node: AudioNode): void;
    disconnectAudio(node: AudioNode): void;
    loadPreset(preset: unknown, blendTime: number): void;
    setRendererSize(width: number, height: number, opts?: VisualizerOptions): void;
    render(): void;
    /**
     * Internals (not public API): after render(), the current preset's per-frame equation outputs
     * (zoom, rot, warp, decay, wave_mode, ...). Read defensively.
     */
    renderer?: {
      presetEquationRunner?: { mdVSFrame?: Record<string, number> };
      /** Preset blending: progress = (time - blendStartTime) / blendDuration while `blending`. */
      time?: number;
      blending?: boolean;
      blendStartTime?: number;
      blendDuration?: number;
    };
  }

  export interface Butterchurn {
    createVisualizer(
      context: AudioContext,
      canvas: HTMLCanvasElement,
      opts?: VisualizerOptions,
    ): Visualizer;
  }

  const butterchurn: Butterchurn;
  export default butterchurn;
}

declare module 'butterchurn-presets' {
  export interface ButterchurnPresets {
    getPresets(): Record<string, unknown>;
  }
  const presets: ButterchurnPresets;
  export default presets;
}

// The extra packs in butterchurn-presets/lib/ are UMD bundles of the same shape as the main one
// (module.exports is a class with a static getPresets()). Loaded lazily by presets/extraPresets.ts.
declare module 'butterchurn-presets/lib/butterchurnPresetsExtra.min.js' {
  const presets: import('butterchurn-presets').ButterchurnPresets;
  export default presets;
}

declare module 'butterchurn-presets/lib/butterchurnPresetsExtra2.min.js' {
  const presets: import('butterchurn-presets').ButterchurnPresets;
  export default presets;
}

declare module 'butterchurn-presets/lib/butterchurnPresetsMD1.min.js' {
  const presets: import('butterchurn-presets').ButterchurnPresets;
  export default presets;
}
