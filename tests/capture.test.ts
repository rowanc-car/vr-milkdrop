import { describe, expect, it } from 'vitest';
import { captureErrorMessage, captureOptions, NO_CAPTURE_API, parseQuality, videoConstraints } from '../src/stream/capture';

describe('captureOptions', () => {
  it('asks for 1080p60 of the entire screen, with untouched system audio', () => {
    expect(captureOptions({ height: 1080, fps: 60 })).toEqual({
      video: {
        width: { ideal: 1920, max: 1920 },
        height: { ideal: 1080, max: 1080 },
        frameRate: { ideal: 60, max: 60 },
        displaySurface: 'monitor',
      },
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      systemAudio: 'include',
    });
  });

  it('follows the quality choice', () => {
    expect(videoConstraints({ height: 720, fps: 30 })).toEqual({
      width: { ideal: 1280, max: 1280 },
      height: { ideal: 720, max: 720 },
      frameRate: { ideal: 30, max: 30 },
    });
  });
});

describe('parseQuality', () => {
  it('reads a saved choice', () => {
    expect(parseQuality('{"height":720,"fps":30}')).toEqual({ height: 720, fps: 30 });
    expect(parseQuality('{"height":1080,"fps":30}')).toEqual({ height: 1080, fps: 30 });
  });

  it('falls back to 1080p60', () => {
    expect(parseQuality(null)).toEqual({ height: 1080, fps: 60 });
    expect(parseQuality('nonsense')).toEqual({ height: 1080, fps: 60 });
    expect(parseQuality('{"height":4320,"fps":144}')).toEqual({ height: 1080, fps: 60 });
    expect(parseQuality('null')).toEqual({ height: 1080, fps: 60 });
  });
});

describe('captureErrorMessage', () => {
  const named = (name: string, message = 'x') => Object.assign(new Error(message), { name });

  it('cancelled or blocked', () => {
    expect(captureErrorMessage(new DOMException('denied', 'NotAllowedError'))).toMatch(/cancelled or blocked/);
  });

  it('nothing to share, or capture failed', () => {
    expect(captureErrorMessage(named('NotFoundError'))).toBe('No screen was found to share.');
    expect(captureErrorMessage(named('NotReadableError'))).toMatch(/couldn't be captured/);
    expect(captureErrorMessage(named('AbortError'))).toMatch(/couldn't be captured/);
  });

  it('unsupported browser', () => {
    expect(captureErrorMessage(named('NotSupportedError'))).toBe(NO_CAPTURE_API);
  });

  it('anything else keeps its own message', () => {
    expect(captureErrorMessage(named('TypeError', 'bad constraints'))).toBe("Couldn't share the screen: bad constraints");
    expect(captureErrorMessage('weird')).toBe("Couldn't share the screen: weird");
  });
});
