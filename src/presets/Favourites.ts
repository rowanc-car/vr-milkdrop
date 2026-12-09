export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** Favourite preset names, persisted as a JSON array. Corrupt storage reads as empty. */
export class Favourites {
  private readonly names: string[];

  constructor(private readonly storage: StorageLike, private readonly key = 'vrmd.favourites') {
    this.names = load(storage, key);
  }

  has(name: string): boolean {
    return this.names.includes(name);
  }

  /** Returns the new state. */
  toggle(name: string): boolean {
    const i = this.names.indexOf(name);
    if (i >= 0) this.names.splice(i, 1);
    else this.names.push(name);
    this.save();
    return i < 0;
  }

  list(): string[] {
    return [...this.names];
  }

  private save(): void {
    try {
      this.storage.setItem(this.key, JSON.stringify(this.names));
    } catch (err) {
      console.warn("Couldn't save favourites", err);
    }
  }
}

function load(storage: StorageLike, key: string): string[] {
  try {
    const parsed: unknown = JSON.parse(storage.getItem(key) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return [...new Set(parsed.filter((n): n is string => typeof n === 'string'))];
  } catch {
    return [];
  }
}
