// Builds public/presets/: the converted MilkDrop presets that ship inside the butterchurn-presets
// package (presets/converted, ~1750 files) but are not in the packs the app already bundles.
// They are written as batches of 20 (batch-000.json = { name: preset, ... }) plus index.json
// ({ batches: [[names...], ...] }), which the app fetches in the background while it runs.
// Batches mix authors (a fixed shuffle), so each one is a varied handful. Node only.
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const BATCH_SIZE = 20;
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = dirname(require.resolve('butterchurn-presets/package.json'));
const src = join(pkg, 'presets', 'converted');
const out = join(root, 'public', 'presets');

// Names the app already has from the bundled packs.
const bundled = new Set();
for (const pack of ['butterchurnPresets', 'butterchurnPresetsExtra', 'butterchurnPresetsExtra2', 'butterchurnPresetsMD1']) {
  const mod = require(join(pkg, 'lib', `${pack}.min.js`));
  for (const name of Object.keys((mod.default ?? mod).getPresets())) bundled.add(name);
}

// Presets a headless survey found to fail or to render as a blank white or black picture.
const blocked = new Set(JSON.parse(readFileSync(join(root, 'scripts', 'preset-blocklist.json'), 'utf8')));

const isPreset = (p) =>
  p && typeof p === 'object' && p.baseVals && Array.isArray(p.shapes) && Array.isArray(p.waves) &&
  typeof p.init_eqs_str === 'string' && typeof p.frame_eqs_str === 'string' && typeof p.pixel_eqs_str === 'string' &&
  typeof p.warp === 'string' && typeof p.comp === 'string';

const presets = [];
let skipped = 0;
for (const file of readdirSync(src).sort()) {
  if (!file.endsWith('.json')) continue;
  const name = file.slice(0, -5);
  if (bundled.has(name)) continue;
  if (blocked.has(name)) {
    skipped++;
    continue;
  }
  try {
    const preset = JSON.parse(readFileSync(join(src, file), 'utf8'));
    if (!isPreset(preset)) throw new Error('not a preset');
    delete preset.pixel_eqs; // an empty placeholder in the converted files; the engine builds it from pixel_eqs_str
    presets.push([name, preset]);
  } catch {
    skipped++;
  }
}

// Fixed-seed shuffle: the same batches on every build.
let seed = 0x9e3779b9;
const rand = () => {
  seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
  return (seed >>> 0) / 0x100000000;
};
for (let i = presets.length - 1; i > 0; i--) {
  const j = Math.floor(rand() * (i + 1));
  [presets[i], presets[j]] = [presets[j], presets[i]];
}

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const batches = [];
for (let i = 0; i < presets.length; i += BATCH_SIZE) {
  const slice = presets.slice(i, i + BATCH_SIZE);
  const file = `batch-${String(batches.length).padStart(3, '0')}.json`;
  writeFileSync(join(out, file), JSON.stringify(Object.fromEntries(slice)));
  batches.push(slice.map(([name]) => name));
}
writeFileSync(join(out, 'index.json'), JSON.stringify({ batches }));
console.log(`Wrote ${presets.length} presets in ${batches.length} batches to public/presets (${skipped} left out as malformed or blocklisted, ${bundled.size} already bundled)`);
