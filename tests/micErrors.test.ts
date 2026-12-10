import { describe, expect, it } from 'vitest';
import { micErrorMessage } from '../src/audio/micErrors';

const named = (name: string, message = 'x') => Object.assign(new Error(message), { name });

describe('micErrorMessage', () => {
  it('permission refused', () => {
    for (const name of ['NotAllowedError', 'SecurityError']) {
      expect(micErrorMessage(named(name))).toMatch(/blocked/);
    }
  });

  it('no device', () => {
    for (const name of ['NotFoundError', 'OverconstrainedError']) {
      expect(micErrorMessage(named(name))).toBe('No microphone was found.');
    }
  });

  it('device busy or failed to start', () => {
    for (const name of ['NotReadableError', 'AbortError']) {
      expect(micErrorMessage(named(name))).toMatch(/Another app/);
    }
  });

  it('anything else keeps its own message', () => {
    expect(micErrorMessage(named('TypeError', 'bad constraints'))).toBe("Couldn't start the microphone: bad constraints");
    expect(micErrorMessage('weird')).toBe("Couldn't start the microphone: weird");
    expect(micErrorMessage(undefined)).toBe("Couldn't start the microphone: undefined");
  });

  it('works with real DOMExceptions', () => {
    expect(micErrorMessage(new DOMException('denied', 'NotAllowedError'))).toMatch(/blocked/);
  });
});
