import { describe, expect, it } from 'vitest';
import {
  CODE_ALPHABET,
  formatCode,
  generateCode,
  generateReceiverId,
  isReceiverId,
  normaliseCode,
  peerOptionsFromLocation,
  senderPeerId,
} from '../src/stream/pairing';

/** Steps through the alphabet in order. */
const counter = () => {
  let i = 0;
  return () => (i++ % CODE_ALPHABET.length) / CODE_ALPHABET.length;
};

describe('code alphabet', () => {
  it('has no look-alike characters', () => {
    for (const ch of '01OIL') expect(CODE_ALPHABET).not.toContain(ch);
    expect(new Set(CODE_ALPHABET).size).toBe(CODE_ALPHABET.length);
  });
});

describe('generateCode', () => {
  it('makes 8 characters from the alphabet', () => {
    for (let i = 0; i < 50; i++) {
      const code = generateCode();
      expect(code).toMatch(/^[2-9A-HJKMNP-Z]{8}$/);
      expect(normaliseCode(code)).toBe(code);
    }
  });

  it('follows the rng it is given', () => {
    expect(generateCode(counter())).toBe(CODE_ALPHABET.slice(0, 8));
    expect(generateCode(() => 0)).toBe('22222222');
  });

  it('never indexes past the alphabet, even if the rng returns 1', () => {
    expect(generateCode(() => 1)).toBe('ZZZZZZZZ');
    expect(generateCode(() => 0.999999)).toBe('ZZZZZZZZ');
  });

  it('differs between calls with the default rng', () => {
    expect(new Set(Array.from({ length: 20 }, () => generateCode())).size).toBe(20);
  });
});

describe('normaliseCode', () => {
  it('accepts what a person types', () => {
    expect(normaliseCode('K7QM2XNP')).toBe('K7QM2XNP');
    expect(normaliseCode('k7qm-2xnp')).toBe('K7QM2XNP');
    expect(normaliseCode(' k7qm 2xnp ')).toBe('K7QM2XNP');
    expect(normaliseCode('K7-QM - 2X\tNP')).toBe('K7QM2XNP');
  });

  it('rejects the wrong length', () => {
    expect(normaliseCode('')).toBeNull();
    expect(normaliseCode('K7QM2XN')).toBeNull();
    expect(normaliseCode('K7QM2XNPQ')).toBeNull();
  });

  it('rejects characters outside the alphabet (rather than guessing what was meant)', () => {
    expect(normaliseCode('K7QM2XN0')).toBeNull();
    expect(normaliseCode('K7QM2XNO')).toBeNull();
    expect(normaliseCode('K7QM2XN1')).toBeNull();
    expect(normaliseCode('K7QM2XNL')).toBeNull();
    expect(normaliseCode('K7QM2XN!')).toBeNull();
    expect(normaliseCode('K7QM_2XNP')).toBeNull();
  });
});

describe('ids', () => {
  it('formats a code for display', () => {
    expect(formatCode('K7QM2XNP')).toBe('K7QM-2XNP');
  });

  it('derives the sender id from the code', () => {
    expect(senderPeerId('K7QM2XNP')).toBe('vrmd-s-K7QM2XNP');
  });

  it('makes receiver ids of vrmd-r- and 20 characters', () => {
    const id = generateReceiverId();
    expect(id).toMatch(/^vrmd-r-[2-9A-HJKMNP-Z]{20}$/);
    expect(isReceiverId(id)).toBe(true);
    expect(generateReceiverId(() => 0)).toBe('vrmd-r-' + '2'.repeat(20));
    expect(generateReceiverId()).not.toBe(id);
  });

  it('recognises only well-formed receiver ids', () => {
    expect(isReceiverId('vrmd-r-' + '2'.repeat(20))).toBe(true);
    expect(isReceiverId('vrmd-r-' + '2'.repeat(19))).toBe(false);
    expect(isReceiverId('vrmd-s-' + '2'.repeat(20))).toBe(false);
    expect(isReceiverId('vrmd-r-' + '0'.repeat(20))).toBe(false);
    expect(isReceiverId('someone-else')).toBe(false);
  });
});

describe('peerOptionsFromLocation', () => {
  it('uses the public broker by default', () => {
    expect(peerOptionsFromLocation('')).toEqual({});
    expect(peerOptionsFromLocation('?mesh=64')).toEqual({});
    expect(peerOptionsFromLocation('?peer=')).toEqual({});
  });

  it('reads host:port', () => {
    expect(peerOptionsFromLocation('?peer=localhost:9000')).toEqual({ host: 'localhost', port: 9000, path: '/' });
    expect(peerOptionsFromLocation('?mesh=64&peer=192.168.1.20:9000')).toEqual({ host: '192.168.1.20', port: 9000, path: '/' });
  });

  it('reads an optional path', () => {
    expect(peerOptionsFromLocation('?peer=pc.local:9000/myapp')).toEqual({ host: 'pc.local', port: 9000, path: '/myapp' });
  });

  it('ignores anything malformed', () => {
    for (const bad of ['localhost', 'localhost:', ':9000', 'localhost:0', 'localhost:70000', 'http://localhost:9000', 'a b:9000']) {
      expect(peerOptionsFromLocation(`?peer=${encodeURIComponent(bad)}`)).toEqual({});
    }
  });
});
