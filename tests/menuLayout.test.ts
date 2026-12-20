import { describe, expect, it } from 'vitest';
import type { Action } from '../src/input/actions';
import { BUTTONS, CANVAS_H, CANVAS_W, HEADER, PANEL_H, PANEL_W, fitText, hitTest } from '../src/ui/menuLayout';

describe('menuLayout', () => {
  it('panel and canvas sizes', () => {
    expect([PANEL_W, PANEL_H, CANVAS_W, CANVAS_H]).toEqual([0.24, 0.15, 512, 320]);
  });

  it('has the eight buttons in order', () => {
    expect(BUTTONS.map((b) => [b.action, b.label])).toEqual([
      ['prevPreset', '◀ Preset'],
      ['togglePlay', 'Play/Pause'],
      ['nextPreset', 'Preset ▶'],
      ['nextTrack', 'Track ▶▶'],
      ['favourite', '★ Fav'],
      ['toggleFavouritesOnly', '★ Only'],
      ['cycleWorld', 'World ▶'],
      ['toggleDrift', 'Glide'],
    ]);
  });

  it('the centre of every button hits its action', () => {
    for (const b of BUTTONS) {
      expect(hitTest(b.rect.x + b.rect.w / 2, b.rect.y + b.rect.h / 2)).toBe(b.action);
    }
  });

  it('row 1 is above row 2 (v grows upwards)', () => {
    const v = (a: Action) => BUTTONS.find((b) => b.action === a)!.rect.y;
    expect(v('nextPreset')).toBeGreaterThan(v('nextTrack'));
  });

  it('the header and the gaps hit nothing', () => {
    expect(hitTest(0.5, HEADER.y + HEADER.h / 2)).toBeNull();
    expect(hitTest(0.01, 0.5)).toBeNull(); // left margin
    expect(hitTest(0.99, 0.5)).toBeNull(); // right margin
    const [a, b] = [BUTTONS[0].rect, BUTTONS[1].rect];
    expect(hitTest((a.x + a.w + b.x) / 2, a.y + a.h / 2)).toBeNull(); // between columns
    const row2 = BUTTONS[3].rect;
    expect(hitTest(0.5, (row2.y + row2.h + a.y) / 2)).toBeNull(); // between rows
    expect(hitTest(0.5, 0.01)).toBeNull(); // bottom margin
    expect(hitTest(0.85, 0.14)).toBeNull(); // the empty third cell of the bottom row
    expect(hitTest(-0.1, 0.5)).toBeNull();
  });

  it('no two rectangles overlap, and all are inside the panel below the header', () => {
    for (const b of BUTTONS) {
      const r = b.rect;
      expect(r.x).toBeGreaterThanOrEqual(0);
      expect(r.y).toBeGreaterThanOrEqual(0);
      expect(r.x + r.w).toBeLessThanOrEqual(1);
      expect(r.y + r.h).toBeLessThanOrEqual(HEADER.y);
    }
    for (let i = 0; i < BUTTONS.length; i++) {
      for (let j = i + 1; j < BUTTONS.length; j++) {
        const p = BUTTONS[i].rect;
        const q = BUTTONS[j].rect;
        const overlap = p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h;
        expect(overlap, `${BUTTONS[i].action} vs ${BUTTONS[j].action}`).toBe(false);
      }
    }
  });
});

describe('fitText', () => {
  const measure = (s: string) => s.length; // 1 unit per char

  it('returns short text unchanged', () => {
    expect(fitText('hello', 5, measure)).toBe('hello');
  });

  it('truncates long text with an ellipsis that fits', () => {
    const out = fitText('abcdefghij', 6, measure);
    expect(out).toBe('abcde…');
    expect(measure(out)).toBeLessThanOrEqual(6);
  });

  it('degrades to a bare ellipsis when nothing fits', () => {
    expect(fitText('abcdef', 1, measure)).toBe('…');
  });
});
