/** Same shape as localStorage (and as Favourites' StorageLike), so either can be passed in. */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** Remembering more headsets than this is surely stale; the oldest are forgotten first. */
const MAX_REMEMBERED = 20;

/**
 * Headsets the person at the PC has allowed, by receiver id, so a remembered headset reconnects
 * without another Allow click. Persisted as a JSON array; corrupt storage reads as empty.
 */
export class AllowList {
  private ids: string[];

  constructor(private readonly storage: StorageLike, private readonly key = 'vrmd.stream.allowed') {
    this.ids = load(storage, key);
  }

  has(id: string): boolean {
    return this.ids.includes(id);
  }

  add(id: string): void {
    this.ids = [...this.ids.filter((x) => x !== id), id].slice(-MAX_REMEMBERED);
    this.save();
  }

  clear(): void {
    this.ids = [];
    this.save();
  }

  list(): string[] {
    return [...this.ids];
  }

  private save(): void {
    try {
      this.storage.setItem(this.key, JSON.stringify(this.ids));
    } catch (err) {
      console.warn("Couldn't save the remembered headsets", err);
    }
  }
}

/** localStorage when the browser allows it, else memory (nothing survives a reload). */
export function defaultStorage(): StorageLike {
  try {
    const s = globalThis.localStorage;
    if (s) {
      s.getItem('vrmd.probe');
      return s;
    }
  } catch {
    // Storage blocked (e.g. some privacy modes): fall through.
  }
  return memoryStorage();
}

export function memoryStorage(): StorageLike {
  const data = new Map<string, string>();
  return {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
  };
}

/** A string from storage, or null; storage that throws reads as empty. */
export function readItem(storage: StorageLike, key: string): string | null {
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

/** Saves a string, ignoring storage that throws (full, or blocked). */
export function writeItem(storage: StorageLike, key: string, value: string): void {
  try {
    storage.setItem(key, value);
  } catch (err) {
    console.warn(`Couldn't save ${key}`, err);
  }
}

function load(storage: StorageLike, key: string): string[] {
  try {
    const parsed: unknown = JSON.parse(storage.getItem(key) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return [...new Set(parsed.filter((n): n is string => typeof n === 'string'))].slice(-MAX_REMEMBERED);
  } catch {
    return [];
  }
}
