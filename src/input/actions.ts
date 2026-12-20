/** Everything the user can ask for. Raw input is translated to these; only handlers touch visuals/audio. */
export type Action =
  | 'nextPreset'
  | 'prevPreset'
  | 'togglePlay'
  | 'nextTrack'
  | 'toggleMenu'
  | 'favourite'
  | 'toggleFavouritesOnly'
  | 'toggleRibbons'
  | 'cycleDome'
  | 'toggleRelief'
  | 'toggleDrift'
  | 'cycleWorld';

export type ActionHandler = (action: Action) => void;

/** Anything that can emit actions (keyboard, XR controls, pointer). */
export interface ActionSink {
  emit(action: Action): void;
}

/** Tiny synchronous pub/sub. A throwing handler is logged and doesn't stop the others. */
export class ActionBus implements ActionSink {
  private readonly handlers = new Map<Action, ActionHandler[]>();

  /** Subscribe; returns an unsubscribe function. */
  on(action: Action, handler: ActionHandler): () => void {
    const list = this.handlers.get(action) ?? [];
    list.push(handler);
    this.handlers.set(action, list);
    return () => {
      const current = this.handlers.get(action);
      const i = current?.indexOf(handler) ?? -1;
      if (current && i >= 0) current.splice(i, 1);
    };
  }

  emit(action: Action): void {
    const list = this.handlers.get(action);
    if (!list) return;
    for (const handler of [...list]) {
      try {
        handler(action);
      } catch (err) {
        console.error(`Action handler for "${action}" failed`, err);
      }
    }
  }
}
