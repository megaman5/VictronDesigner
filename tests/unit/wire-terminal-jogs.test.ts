import { describe, it, expect } from 'vitest';
import { calculateRoute, DEFAULT_WIRE_ROUTING_OPTIONS, GRID_SIZE } from '@/lib/wire-routing';
import { snapDragDelta, snapPosition } from '@/lib/canvas-placement';

type Side = 'top' | 'bottom' | 'left' | 'right';
type Point = { x: number; y: number };
const SIDES: Side[] = ['top', 'bottom', 'left', 'right'];
const route = (a: Point, b: Point, from?: Side, to?: Side, lanes = { start: 0, end: 0 }) =>
  calculateRoute(a.x, a.y, b.x, b.y, [], 2400, 1600, new Set(), from, to,
    DEFAULT_WIRE_ROUTING_OPTIONS, lanes).pathPoints;
const segments = (points: Point[]) => points.slice(1).map((p, i) => ({ dx: p.x - points[i].x, dy: p.y - points[i].y }));

describe('wires leaving off-grid terminals', () => {
  it('runs straight out of a terminal instead of stepping onto the grid', () => {
    // The reported case: a solar panel wire stepped a few pixels sideways.
    const start = { x: 488, y: 136 }, end = { x: 762, y: 142 };
    const points = route(start, end, 'bottom', 'bottom');
    expect(points[0]).toEqual(start);
    expect(points[1].x).toBe(start.x);
    expect(points[1].y - start.y).toBeGreaterThanOrEqual(GRID_SIZE);
    expect(points.at(-2)!.x).toBe(end.x);
  });

  it('never leaves a short step or doubles back, whatever the sub-grid offset', () => {
    for (const from of SIDES) for (const to of SIDES) for (const off of [1, 4, 7, 9, 10, 13, 17, 19.6]) {
      const points = route({ x: 400 + off, y: 400 + off }, { x: 800 - off, y: 700 + off / 2 }, from, to);
      const parts = segments(points);
      const label = `${from}->${to} off ${off}`;
      parts.forEach((s, i) => {
        expect(s.dx === 0 || s.dy === 0, `${label} diagonal`).toBe(true);
        expect(Math.abs(s.dx + s.dy), `${label} short step ${JSON.stringify(points)}`).toBeGreaterThanOrEqual(GRID_SIZE / 2);
        const next = parts[i + 1];
        if (next) expect(s.dx * next.dx + s.dy * next.dy, `${label} doubles back`).toBeLessThanOrEqual(0);
      });
    }
  });

  it('still leaves close facing terminals the way they face', () => {
    // Both stubs end on the same grid point here.
    const start = { x: 404, y: 136 }, end = { x: 397, y: 184 };
    expect(route(start, end, 'bottom', 'top')).toEqual(
      [start, { x: 404, y: 160 }, { x: 397, y: 160 }, end]);
    const aligned = { x: start.x, y: end.y };
    expect(route(start, aligned, 'bottom', 'top')).toEqual([start, aligned]);
  });

  it('keeps a full lane step for wires that share a terminal', () => {
    const start = { x: 488, y: 136 };
    const points = route(start, { x: 900, y: 600 }, 'bottom', 'top', { start: GRID_SIZE, end: 0 });
    expect(points[1].x).toBe(start.x);
    expect(points[2]).toEqual({ x: start.x + GRID_SIZE, y: points[1].y });
  });

  it('steps over mid-run when facing terminals do not line up', () => {
    const start = { x: 404, y: 100 }, end = { x: 397, y: 500 };
    const points = route(start, end, 'bottom', 'top');
    expect(points[1].x).toBe(start.x);
    expect(points[1].y - start.y).toBeGreaterThan(100);
    expect(points.at(-2)!.x).toBe(end.x);
    expect(segments(points).every(s => s.dx === 0 || s.dy === 0)).toBe(true);
  });

  it('passes exactly through an off-grid waypoint', () => {
    const waypoint = { x: 611, y: 333 };
    const before = route({ x: 404, y: 100 }, waypoint, 'bottom');
    const after = route(waypoint, { x: 900, y: 600 }, undefined, 'top');
    expect(before.at(-1)).toEqual(waypoint);
    expect(after[0]).toEqual(waypoint);
    for (const points of [before, after]) {
      expect(segments(points).every(s => (s.dx === 0 || s.dy === 0) && Math.abs(s.dx + s.dy) >= GRID_SIZE / 2)).toBe(true);
    }
  });
});

describe('snapping parts to the grid', () => {
  it('snaps a dropped part', () => {
    expect(snapPosition(431.6, 108)).toEqual({ x: 440, y: 100 });
  });

  it('lands the dragged part on the grid with one delta for the selection', () => {
    const anchor = { x: 203, y: 97 };
    const delta = snapDragDelta(anchor, 55.4, -31);
    expect({ x: anchor.x + delta.x, y: anchor.y + delta.y }).toEqual({ x: 260, y: 60 });
  });
});
