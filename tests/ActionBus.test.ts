import { afterEach, describe, expect, it, vi } from 'vitest';
import { ActionBus } from '../src/input/actions';

afterEach(() => vi.restoreAllMocks());

describe('ActionBus', () => {
  it('calls subscribed handlers in order with the action', () => {
    const bus = new ActionBus();
    const calls: string[] = [];
    bus.on('nextPreset', (a) => calls.push(`1:${a}`));
    bus.on('nextPreset', (a) => calls.push(`2:${a}`));
    bus.on('prevPreset', () => calls.push('prev'));
    bus.emit('nextPreset');
    expect(calls).toEqual(['1:nextPreset', '2:nextPreset']);
  });

  it('emitting an action with no handlers is a no-op', () => {
    expect(() => new ActionBus().emit('favourite')).not.toThrow();
  });

  it('unsubscribe stops further calls', () => {
    const bus = new ActionBus();
    const h = vi.fn();
    const off = bus.on('togglePlay', h);
    bus.emit('togglePlay');
    off();
    bus.emit('togglePlay');
    expect(h).toHaveBeenCalledTimes(1);
    off(); // idempotent
  });

  it('a throwing handler is logged and does not stop the others', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const bus = new ActionBus();
    const after = vi.fn();
    bus.on('nextTrack', () => {
      throw new Error('boom');
    });
    bus.on('nextTrack', after);
    expect(() => bus.emit('nextTrack')).not.toThrow();
    expect(after).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledTimes(1);
  });
});
