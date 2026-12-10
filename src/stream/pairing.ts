/**
 * Pairing codes and PeerJS ids for "Stream from PC".
 *
 * The PC's sender page registers with the broker as `vrmd-s-<code>`; the headset finds it by the
 * code a person reads off the PC screen and types in. Codes avoid characters that look alike
 * (0/O, 1/I/L) because they are read across a room and typed with a VR keyboard.
 */

export const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const CODE_LENGTH = 8;
const RECEIVER_ID_LENGTH = 20;
const SENDER_PREFIX = 'vrmd-s-';
const RECEIVER_PREFIX = 'vrmd-r-';

/** 8 characters from an unambiguous alphabet (no 0/O/1/I/L), e.g. "K7QM2XNP". */
export function generateCode(rng: () => number = secureRandom): string {
  return randomChars(CODE_LENGTH, rng);
}

/** Accepts what a person types: lower case, spaces, dashes. Returns the canonical 8 chars, or null. */
export function normaliseCode(input: string): string | null {
  const code = input.toUpperCase().replace(/[\s-]+/g, '');
  if (code.length !== CODE_LENGTH) return null;
  for (const ch of code) if (!CODE_ALPHABET.includes(ch)) return null;
  return code;
}

/** "K7QM-2XNP" for display. */
export function formatCode(code: string): string {
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

export function senderPeerId(code: string): string {
  return SENDER_PREFIX + code;
}

/** `vrmd-r-` + 20 chars: long enough that nobody can guess a remembered headset's id. */
export function generateReceiverId(rng: () => number = secureRandom): string {
  return RECEIVER_PREFIX + randomChars(RECEIVER_ID_LENGTH, rng);
}

/** True for ids made by generateReceiverId(); the sender ignores anything else. */
export function isReceiverId(id: string): boolean {
  if (!id.startsWith(RECEIVER_PREFIX)) return false;
  const rest = id.slice(RECEIVER_PREFIX.length);
  return rest.length === RECEIVER_ID_LENGTH && [...rest].every((ch) => CODE_ALPHABET.includes(ch));
}

/** Where the PeerJS broker is: empty means PeerJS's public cloud broker. */
export interface BrokerOptions {
  host?: string;
  port?: number;
  path?: string;
}

/**
 * `?peer=host:port` (optionally `host:port/path`) points both ends at a self-hosted PeerServer,
 * for testing without the public broker. Anything malformed falls back to the public broker.
 */
export function peerOptionsFromLocation(search: string): BrokerOptions {
  const value = new URLSearchParams(search).get('peer')?.trim();
  if (!value) return {};
  const m = /^([A-Za-z0-9.-]+):(\d{1,5})(\/[A-Za-z0-9._~/-]*)?$/.exec(value);
  if (!m) return {};
  const port = Number(m[2]);
  if (port < 1 || port > 65535) return {};
  return { host: m[1], port, path: m[3] ?? '/' };
}

function randomChars(n: number, rng: () => number): string {
  let out = '';
  for (let i = 0; i < n; i++) {
    // Clamp so an rng that returns exactly 1 can't index past the end.
    const k = Math.min(CODE_ALPHABET.length - 1, Math.floor(rng() * CODE_ALPHABET.length));
    out += CODE_ALPHABET[k];
  }
  return out;
}

/** Codes guard who can watch the PC's screen, so prefer the browser's cryptographic randomness. */
function secureRandom(): number {
  const c = globalThis.crypto;
  if (c?.getRandomValues) return c.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;
  return Math.random();
}
