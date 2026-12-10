/** PURE: quality settings, tunable from the URL query string. */
export interface Quality {
  domeSize: 512 | 1024 | 2048;
  domeEvery: 1 | 2;
  framebufferScale: number;
  hud: boolean;
  ribbons: boolean;
  /** Width of MilkDrop's warp grid (height is 3/4 of it). Finer = smoother swirls, more CPU. */
  mesh: 48 | 64 | 96 | 128;
  /** Copies of the picture around the horizon (even). More = sharper, more kaleidoscopic. */
  tiles: 4 | 6 | 8;
  /** Raise the picture into 3D relief by its brightness. */
  relief: boolean;
  /** Sometimes show two presets blended together (MilkDrop 3's double presets). Costs engine time. */
  doubles: boolean;
  /** In VR, lower quality automatically when the frame rate drops. */
  auto: boolean;
  /** 3D layers take their colours and motion from the current preset. */
  mood: boolean;
  particles: number; // 0 disables the particle layer
}

export const DEFAULT_QUALITY: Readonly<Quality> = Object.freeze({
  domeSize: 1024,
  domeEvery: 1,
  framebufferScale: 1.0,
  hud: true,
  ribbons: true,
  mesh: 48,
  tiles: 6,
  relief: true,
  mood: true,
  auto: true,
  doubles: true,
  particles: 20000,
});

export function parseQuality(search: string): Quality {
  const p = new URLSearchParams(search);
  const q: Quality = { ...DEFAULT_QUALITY };

  const dome = p.get('dome');
  if (dome === '512' || dome === '1024' || dome === '2048') {
    q.domeSize = Number(dome) as Quality['domeSize'];
  }

  const every = p.get('domeEvery');
  if (every === '1' || every === '2') q.domeEvery = Number(every) as Quality['domeEvery'];

  const scale = p.get('scale');
  if (scale !== null && scale.trim() !== '') {
    const n = Number(scale);
    if (Number.isFinite(n)) q.framebufferScale = Math.min(1.5, Math.max(0.5, n));
  }

  const hud = p.get('hud');
  if (hud === '0') q.hud = false;
  else if (hud === '1') q.hud = true;

  const particles = p.get('particles');
  if (particles !== null && /^-?\d+$/.test(particles.trim())) {
    q.particles = Math.min(100000, Math.max(0, Number(particles)));
  }

  const ribbons = p.get('ribbons');
  if (ribbons === '0') q.ribbons = false;
  else if (ribbons === '1') q.ribbons = true;

  const mesh = p.get('mesh');
  if (mesh === '48' || mesh === '64' || mesh === '96' || mesh === '128') q.mesh = Number(mesh) as Quality['mesh'];

  const tiles = p.get('tiles');
  if (tiles === '4' || tiles === '6' || tiles === '8') q.tiles = Number(tiles) as Quality['tiles'];

  const relief = p.get('relief');
  if (relief === '0') q.relief = false;
  else if (relief === '1') q.relief = true;

  const doubles = p.get('doubles');
  if (doubles === '0') q.doubles = false;
  else if (doubles === '1') q.doubles = true;

  const auto = p.get('auto');
  if (auto === '0') q.auto = false;
  else if (auto === '1') q.auto = true;

  const mood = p.get('mood');
  if (mood === '0') q.mood = false;
  else if (mood === '1') q.mood = true;

  return q;
}
