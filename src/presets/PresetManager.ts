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
  private readonly bad = new Set<string>();
  private readonly interval: number;
  private readonly blend: number;
  private position = -1;
  private timer = 0;
  private pool: Set<string> | null = null;

  constructor(
    private readonly presets: Record<string, unknown>,
    private readonly load: PresetLoader,
    opts: PresetManagerOptions = {},
  ) {
    this.interval = opts.interval ?? 30;
    this.blend = opts.blend ?? 2.5;
    this.order = shuffle(Object.keys(presets), opts.rng ?? Math.random);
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
    const known = new Set((names ?? []).filter((n) => Object.hasOwn(this.presets, n)));
    this.pool = known.size > 0 ? known : null;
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
        this.load(this.presets[name], blend);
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
