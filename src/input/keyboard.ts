import type { Action, ActionSink } from './actions';

/** Desktop-only shortcuts (keys are matched case-insensitively). */
export const KEY_ACTIONS: Readonly<Record<string, Action>> = {
  ArrowLeft: 'prevPreset',
  ArrowRight: 'nextPreset',
  ' ': 'togglePlay',
  n: 'nextTrack',
  f: 'favourite',
  m: 'toggleMenu',
  o: 'toggleFavouritesOnly',
  r: 'toggleRibbons',
  d: 'cycleDome',
  t: 'toggleRelief',
  p: 'toggleDrift',
  w: 'cycleWorld',
};

/**
 * ←/→ preset, Space play/pause, N next track, F favourite, M menu, O favourites only,
 * R ribbons on/off, D dome bright → dim → off, T relief on/off, P camera drift (and the glide through the sponge) on/off,
 * W next world (landscape → sponge → Mandelbulb).
 * Emits Actions to the bus. Returns an unbind function.
 */
export function bindKeyboard(bus: ActionSink, isActive: () => boolean): () => void {
  const onKey = (e: KeyboardEvent): void => {
    if (!isActive() || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const action = Object.hasOwn(KEY_ACTIONS, key) ? KEY_ACTIONS[key] : undefined;
    if (!action) return;
    e.preventDefault();
    bus.emit(action);
  };
  window.addEventListener('keydown', onKey);
  return () => window.removeEventListener('keydown', onKey);
}
