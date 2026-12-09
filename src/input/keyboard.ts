export interface KeyboardActions {
  prevPreset(): void;
  nextPreset(): void;
  togglePlay(): void;
  nextTrack(): void;
}

/** Desktop-only shortcuts: ←/→ preset, Space play/pause, N next track. Returns an unbind function. */
export function bindKeyboard(actions: KeyboardActions, isActive: () => boolean): () => void {
  const onKey = (e: KeyboardEvent): void => {
    if (!isActive() || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    switch (e.key) {
      case 'ArrowLeft':
        actions.prevPreset();
        break;
      case 'ArrowRight':
        actions.nextPreset();
        break;
      case ' ':
        actions.togglePlay();
        break;
      case 'n':
      case 'N':
        actions.nextTrack();
        break;
      default:
        return;
    }
    e.preventDefault();
  };
  window.addEventListener('keydown', onKey);
  return () => window.removeEventListener('keydown', onKey);
}
