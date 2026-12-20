import type { Action } from '../input/actions';

/** Panel size in metres and canvas size in pixels (same 1.6 aspect). */
export const PANEL_W = 0.24;
export const PANEL_H = 0.15;
export const CANVAS_W = 512;
export const CANVAS_H = 320;

/** Rectangle in normalised panel UV: u left→right, v bottom→top (three's PlaneGeometry UVs). */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface MenuButton {
  action: Action;
  label: string;
  rect: Rect;
}

/** The header strip (preset + track names) — not clickable. */
export const HEADER: Rect = { x: 0, y: 0.7, w: 1, h: 0.3 };

const MARGIN = 0.03;
const GAP = 0.03;
const COL_W = (1 - 2 * MARGIN - 2 * GAP) / 3;
const ROW_H = 0.19;
const ROW1_Y = 0.485;
const ROW2_Y = 0.265;
const ROW3_Y = 0.045;

function cell(col: number, y: number): Rect {
  return { x: MARGIN + col * (COL_W + GAP), y, w: COL_W, h: ROW_H };
}

export const BUTTONS: readonly MenuButton[] = [
  { action: 'prevPreset', label: '◀ Preset', rect: cell(0, ROW1_Y) },
  { action: 'togglePlay', label: 'Play/Pause', rect: cell(1, ROW1_Y) },
  { action: 'nextPreset', label: 'Preset ▶', rect: cell(2, ROW1_Y) },
  { action: 'nextTrack', label: 'Track ▶▶', rect: cell(0, ROW2_Y) },
  { action: 'favourite', label: '★ Fav', rect: cell(1, ROW2_Y) },
  { action: 'toggleFavouritesOnly', label: '★ Only', rect: cell(2, ROW2_Y) },
  { action: 'cycleWorld', label: 'World ▶', rect: cell(0, ROW3_Y) },
  { action: 'toggleDrift', label: 'Glide', rect: cell(1, ROW3_Y) },
];

export function inRect(r: Rect, u: number, v: number): boolean {
  return u >= r.x && u <= r.x + r.w && v >= r.y && v <= r.y + r.h;
}

/** Which button (if any) is at panel UV (u, v). */
export function hitTest(u: number, v: number): Action | null {
  for (const b of BUTTONS) if (inRect(b.rect, u, v)) return b.action;
  return null;
}

/** Truncate `text` with an ellipsis so `measure(result) <= maxWidth`. */
export function fitText(text: string, maxWidth: number, measure: (s: string) => number): string {
  if (measure(text) <= maxWidth) return text;
  let lo = 0;
  let hi = text.length;
  // Longest prefix whose "prefix…" fits.
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (measure(text.slice(0, mid) + '…') <= maxWidth) lo = mid;
    else hi = mid - 1;
  }
  return text.slice(0, lo).trimEnd() + '…';
}
