import { GRID_SIZE } from './wire-routing';

const snap = (value: number) => Math.round(value / GRID_SIZE) * GRID_SIZE;

/** A part's top-left corner always lands on the canvas grid. */
export function snapPosition(x: number, y: number) {
  return { x: snap(x), y: snap(y) };
}

/**
 * Round a drag so the grabbed part lands on the grid. The same delta moves the
 * rest of a selection, so their spacing is kept.
 */
export function snapDragDelta(anchor: { x: number; y: number }, dx: number, dy: number) {
  return { x: snap(anchor.x + dx) - anchor.x, y: snap(anchor.y + dy) - anchor.y };
}

/** Apply one bounded delta to the whole selection, preserving its spacing. */
export function constrainDragDelta(positions: Array<{ x: number; y: number }>, dx: number, dy: number) {
  if (!positions.length) return { x: dx, y: dy };
  return {
    x: Math.max(dx, -Math.min(...positions.map(p => p.x))),
    y: Math.max(dy, -Math.min(...positions.map(p => p.y))),
  };
}
