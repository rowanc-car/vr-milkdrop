import type { ButterchurnPresets } from 'butterchurn-presets';

/** Where loaded presets go: PresetManager. */
export interface PresetSink {
  addPresets(presets: Record<string, unknown>): number;
}

export interface PresetPack {
  name: string;
  load: () => Promise<unknown>;
}

/**
 * The butterchurn-presets packs beyond the main one's 100: ~300 more presets (some names repeat across
 * packs), but ~1.7 MB of minified JS,
 * so they are fetched only once the visualizer is running, never as part of startup.
 */
export const EXTRA_PACKS: PresetPack[] = [
  { name: 'Extra', load: () => import('butterchurn-presets/lib/butterchurnPresetsExtra.min.js') },
  { name: 'Extra2', load: () => import('butterchurn-presets/lib/butterchurnPresetsExtra2.min.js') },
  { name: 'MD1', load: () => import('butterchurn-presets/lib/butterchurnPresetsMD1.min.js') },
];

// A pack is parsed and unpacked on the main thread (tens of ms on a headset). Waiting a moment keeps
// that out of the first frames and, in VR, out of the session start.
const START_DELAY_MS = 1000;

/**
 * Load `packs` one after another into `sink`. A pack that fails is logged with console.warn and
 * skipped; this never rejects. Resolves to the number of presets added.
 */
export async function loadExtraPresets(
  sink: PresetSink,
  packs: readonly PresetPack[] = EXTRA_PACKS,
  delayMs = START_DELAY_MS,
): Promise<number> {
  if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
  let added = 0;
  for (const pack of packs) {
    try {
      added += sink.addPresets(presetsOf(await pack.load()));
    } catch (err) {
      console.warn(`Couldn't load the "${pack.name}" preset pack, carrying on without it.`, err);
    }
  }
  return added;
}

/** A UMD pack arrives as the export itself or wrapped in { default } (CommonJS interop). */
export function presetsOf(mod: unknown): Record<string, unknown> {
  for (const candidate of [(mod as { default?: unknown } | null | undefined)?.default, mod]) {
    const pack = candidate as Partial<ButterchurnPresets> | null | undefined;
    if (typeof pack?.getPresets === 'function') return pack.getPresets();
  }
  throw new Error('Not a butterchurn-presets pack: no getPresets()');
}
