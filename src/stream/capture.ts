/** Screen capture settings and messages for the PC's sender page. */

export interface Quality {
  height: 1080 | 720;
  fps: 60 | 30;
}

export const DEFAULT_QUALITY: Quality = { height: 1080, fps: 60 };

/**
 * Chrome's system-audio hint isn't in TypeScript's DOM types yet. 'include' offers the
 * "Also share system audio" box ticked-by-default where the browser supports it.
 */
export type DisplayMediaOptions = DisplayMediaStreamOptions & { systemAudio?: 'include' | 'exclude' };

export function captureOptions(q: Quality): DisplayMediaOptions {
  return {
    video: { ...videoConstraints(q), displaySurface: 'monitor' },
    // Music for beat analysis, untouched: the voice-call processing would flatten and gate it.
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    systemAudio: 'include',
  };
}

/**
 * Also used to change quality while sharing. `max` as well as `ideal`, so a 4K desktop is scaled
 * down to the chosen size rather than sent at full size.
 */
export function videoConstraints(q: Quality): MediaTrackConstraints {
  const width = q.height === 1080 ? 1920 : 1280;
  return {
    width: { ideal: width, max: width },
    height: { ideal: q.height, max: q.height },
    frameRate: { ideal: q.fps, max: q.fps },
  };
}

/** A saved quality choice; anything unrecognised reads as the default. */
export function parseQuality(text: string | null): Quality {
  try {
    const v = JSON.parse(text ?? 'null') as { height?: unknown; fps?: unknown } | null;
    return {
      height: v?.height === 720 ? 720 : 1080,
      fps: v?.fps === 30 ? 30 : 60,
    };
  } catch {
    return { ...DEFAULT_QUALITY };
  }
}

export const NO_AUDIO_WARNING = "No sound is being shared, so the visuals in the headset won't follow the music.";

export const NO_CAPTURE_API = "This browser can't share the screen. Use Chrome or Edge on the PC.";

/** A message a person can act on, for a failed getDisplayMedia() call. */
export function captureErrorMessage(err: unknown): string {
  switch ((err as { name?: unknown } | null | undefined)?.name) {
    case 'NotAllowedError':
      // Also what Chrome reports when the person clicks Cancel in its picker.
      return 'Sharing was cancelled or blocked. Click Start sharing to try again.';
    case 'NotFoundError':
      return 'No screen was found to share.';
    case 'NotReadableError':
    case 'AbortError':
      return "The screen couldn't be captured. Another app may be blocking it; try again.";
    case 'NotSupportedError':
      return NO_CAPTURE_API;
    default:
      return `Couldn't share the screen: ${err instanceof Error ? err.message : String(err)}`;
  }
}
