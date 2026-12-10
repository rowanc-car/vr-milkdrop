/**
 * The big preset library: ~1350 presets beyond the bundled packs, published as static batches
 * (see scripts/build-preset-library.mjs). Nothing here is needed to start; the app pulls a batch
 * at a time while it runs, so the collection grows from 395 toward ~1750 over a session.
 */
export interface LibraryIndex {
  /** Preset names in each batch; batch i lives in `batch-00i.json`. */
  batches: string[][];
}

export type FetchJson = (url: string) => Promise<unknown>;

const defaultFetch: FetchJson = async (url) => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} for ${url}`);
  return res.json();
};

export function batchFile(i: number): string {
  return `batch-${String(i).padStart(3, '0')}.json`;
}

export function isLibraryIndex(value: unknown): value is LibraryIndex {
  const batches = (value as LibraryIndex | null)?.batches;
  return Array.isArray(batches) && batches.every((b) => Array.isArray(b) && b.every((n) => typeof n === 'string'));
}

export class PresetLibrary {
  private readonly pending: number[] = []; // batches not fetched yet, in the order they will be
  private readonly where = new Map<string, number>(); // preset name → batch

  constructor(
    /** Folder URL ending in '/', relative so the site works from a sub-path. */
    private readonly baseUrl = 'presets/',
    private readonly fetchJson: FetchJson = defaultFetch,
    private readonly rng: () => number = Math.random,
  ) {}

  /** Fetch the index. Returns how many presets the library holds. */
  async open(): Promise<number> {
    const index = await this.fetchJson(`${this.baseUrl}index.json`);
    if (!isLibraryIndex(index)) throw new Error('Preset library index is malformed');
    this.pending.length = 0;
    this.where.clear();
    index.batches.forEach((names, i) => {
      this.pending.push(i);
      for (const name of names) this.where.set(name, i);
    });
    // A different order every visit, so each session opens with different presets.
    for (let i = this.pending.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      [this.pending[i], this.pending[j]] = [this.pending[j], this.pending[i]];
    }
    return this.where.size;
  }

  /** Batches still to fetch. */
  get remaining(): number {
    return this.pending.length;
  }

  /** The next batch, or null when everything has been fetched. A failed fetch is not retried. */
  async loadNext(): Promise<Record<string, unknown> | null> {
    const i = this.pending.shift();
    return i === undefined ? null : this.load(i);
  }

  /**
   * The batches holding these presets (e.g. the user's favourites), so they are available early.
   * Names the library doesn't know, or whose batch is already fetched, are ignored.
   */
  async loadFor(names: readonly string[]): Promise<Record<string, unknown>> {
    const wanted = new Set<number>();
    for (const name of names) {
      const i = this.where.get(name);
      if (i !== undefined && this.pending.includes(i)) wanted.add(i);
    }
    const out: Record<string, unknown> = {};
    for (const i of wanted) {
      this.pending.splice(this.pending.indexOf(i), 1);
      Object.assign(out, await this.load(i));
    }
    return out;
  }

  private async load(i: number): Promise<Record<string, unknown>> {
    const batch = await this.fetchJson(`${this.baseUrl}${batchFile(i)}`);
    if (!batch || typeof batch !== 'object' || Array.isArray(batch)) throw new Error(`Preset batch ${i} is malformed`);
    return batch as Record<string, unknown>;
  }
}

export interface LibrarySink {
  addPresets(presets: Record<string, unknown>): number;
}

/**
 * Feed the whole library into `sink` in the background: favourites' batches first, then one
 * batch every `everyMs`. Never rejects; a failure is logged and feeding stops (the app carries on
 * with what it has). Resolves to the number of presets added.
 */
export async function feedLibrary(
  sink: LibrarySink,
  library: PresetLibrary,
  favourites: readonly string[],
  everyMs = 20000,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<number> {
  let added = 0;
  try {
    await library.open();
    added += sink.addPresets(await library.loadFor(favourites));
    for (;;) {
      const batch = await library.loadNext();
      if (!batch) break;
      added += sink.addPresets(batch);
      await wait(everyMs);
    }
  } catch (err) {
    console.warn("Couldn't load more of the preset library, carrying on with what is loaded.", err);
  }
  return added;
}
