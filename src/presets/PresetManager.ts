export type PresetLoader = (preset: unknown, blendSeconds: number) => void;

export interface PresetManagerOptions {
  interval?: number; // seconds between auto-advances
  blend?: number; // blend seconds for advances
  rng?: () => number;
}

const MAX_ATTEMPTS = 10;

/** Preset order, auto-cycle timer, next/prev, skip-on-error. Knows nothing about Butterchurn. */
export class PresetManager {
  readonly order: string[];
  // A Map, not the caller's object: addPresets() grows it, and a preset named "__proto__" stays a preset.
  private readonly presets = new Map<string, unknown>();
  private readonly bad = new Set<string>();
  private readonly interval: number;
  private readonly blend: number;
  private readonly rng: () => number;
  private position = -1;
  private timer = 0;
  private pool: Set<string> | null = null;
  private poolNames: string[] | null = null; // as last requested, so names that arrive later can join

  constructor(
    presets: Record<string, unknown>,
    private readonly load: PresetLoader,
    opts: PresetManagerOptions = {},
  ) {
    this.interval = opts.interval ?? 30;
    this.blend = opts.blend ?? 2.5;
    this.rng = opts.rng ?? Math.random;
    for (const name of Object.keys(presets)) this.presets.set(name, presets[name]);
    this.order = shuffle(Object.keys(presets), this.rng);
  }

  get currentName(): string | undefined {
    return this.order[this.position];
  }

  start(): void {
    this.position = -1;
    this.step(1, 0);
  }

  update(dt: number): void {
    if (this.order.length === 0) return;
    this.timer += dt;
    if (this.timer >= this.interval) this.next();
  }

  /**
   * Restrict cycling to `names` (null = all presets). Unknown names are ignored; a pool with no known
   * names behaves like null. The current preset stays until the next advance.
   */
  setPool(names: string[] | null): void {
    this.poolNames = names ? [...names] : null;
    const known = new Set((names ?? []).filter((n) => this.presets.has(n)));
    this.pool = known.size > 0 ? known : null;
  }

  /**
   * Add presets that arrive after startup (lazily loaded packs). Names already known are ignored.
   * Each new one goes to a random place after the current position, so it comes up before the
   * order wraps round and the current preset doesn't change. Returns how many were added.
   */
  addPresets(presets: Record<string, unknown>): number {
    let added = 0;
    for (const name of Object.keys(presets)) {
      if (this.presets.has(name)) continue;
      this.presets.set(name, presets[name]);
      // Uniform over the slots after the current preset (position -1: anywhere).
      const slots = this.order.length - this.position;
      const at = this.position + 1 + Math.floor(this.rng() * slots);
      this.order.splice(at, 0, name);
      added++;
    }
    // A favourites pool may name presets from the pack that just arrived.
    if (added > 0 && this.poolNames) this.setPool(this.poolNames);
    return added;
  }

  next(): void {
    this.step(1, this.blend);
  }

  prev(): void {
    this.step(-1, this.blend);
  }

  private step(dir: 1 | -1, blend: number): void {
    this.timer = 0;
    const n = this.order.length;
    if (n === 0) return;
    let pos = this.position < 0 && dir < 0 ? 0 : this.position;
    let attempts = 0;
    // Visit each preset at most once per call; bad and out-of-pool ones are skipped without counting.
    for (let visited = 0; visited < n && attempts < MAX_ATTEMPTS; visited++) {
      pos = (((pos + dir) % n) + n) % n;
      const name = this.order[pos];
      if (this.bad.has(name) || (this.pool && !this.pool.has(name))) continue;
      attempts++;
      try {
        this.load(this.presets.get(name), blend);
        this.position = pos;
        return;
      } catch (err) {
        console.warn(`Preset failed to load, skipping: ${name}`, err);
        this.bad.add(name);
      }
    }
  }
}

/** Fisher-Yates, using `rng` in [0, 1). */
function shuffle<T>(items: T[], rng: () => number): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
