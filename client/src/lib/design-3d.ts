import type { SchematicComponent, Wire } from '@shared/schema';
import { getComponentDimensions, getComponentTerminals } from './terminal-config';
import { buildSchematicRoutes } from './schematic-routing';
import { wireGaugeAreaMm2 } from './wire-calculator';
import { calculateRoute, type WireRoutingOptions } from './wire-routing';

export function componentDepth(type: string) {
  if (type === 'cerbo') return 16;
  if (type === 'multiplus') return 64;
  if (type === 'quattro') return 82;
  if (type.startsWith('busbar') || type === 'fuse' || type === 'solar-panel') return 12;
  if (['battery', 'inverter'].includes(type)) return 48;
  return 28;
}

/** Visual radius follows conductor area; added jacket thickness keeps fine wires readable. */
export function cableRadius(gauge: string | undefined) {
  return 0.6 + Math.sqrt((wireGaugeAreaMm2(gauge) ?? 5.26) / Math.PI) * 0.65;
}

type Point = { x: number; y: number };
function pointSegmentDistance(p: Point, a: Point, b: Point) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}
function segmentDistance(a: Point, b: Point, c: Point, d: Point) {
  const cross = (p: Point, q: Point, r: Point) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const abC = cross(a, b, c), abD = cross(a, b, d), cdA = cross(c, d, a), cdB = cross(c, d, b);
  if (abC * abD < 0 && cdA * cdB < 0) return 0;
  return Math.min(pointSegmentDistance(a, c, d), pointSegmentDistance(b, c, d),
    pointSegmentDistance(c, a, b), pointSegmentDistance(d, a, b));
}
export function cableRoutesConflict(a: Point[], b: Point[], clearance: number) {
  for (let i = 1; i < a.length; i++) for (let j = 1; j < b.length; j++) {
    if (segmentDistance(a[i - 1], a[i], b[j - 1], b[j]) < clearance) return true;
  }
  return false;
}

/** The board reaches just past the parts and cables, wherever the design sits on the canvas. */
function boardBounds(
  parts: Array<{ component: SchematicComponent; width: number; height: number }>,
  paths: Array<{ points: Point[]; radius: number }>,
) {
  const margin = 50;
  const xs = [...parts.flatMap(p => [p.component.x, p.component.x + p.width]), ...paths.flatMap(p => p.points.flatMap(v => [v.x - p.radius, v.x + p.radius]))];
  const ys = [...parts.flatMap(p => [p.component.y, p.component.y + p.height]), ...paths.flatMap(p => p.points.flatMap(v => [v.y - p.radius, v.y + p.radius]))];
  const range = (values: number[], smallest: number) => {
    if (!values.length) return [0, smallest];
    const low = Math.min(...values) - margin, high = Math.max(...values) + margin;
    const extra = Math.max(0, smallest - (high - low)) / 2;
    return [low - extra, high + extra];
  };
  const [minX, maxX] = range(xs, 400), [minY, maxY] = range(ys, 300);
  return { minX, minY, maxX, maxY };
}

/**
 * Closest camera that keeps every point inside the view. Points are measured
 * along the camera's own right and up axes, and `toward` the camera. The limits
 * are the tangents of the view angle on each side, so a side can be kept clear
 * for a toolbar. Returns the distance and how far to slide right and up.
 */
export function closestCamera(
  points: Array<{ right: number; up: number; toward: number }>,
  limits: { left: number; right: number; top: number; bottom: number },
) {
  const reach = (value: (p: typeof points[number]) => number) => points.reduce((most, p) => Math.max(most, value(p)), -Infinity);
  const right = reach(p => p.right + limits.right * p.toward), left = reach(p => -p.right + limits.left * p.toward);
  const top = reach(p => p.up + limits.top * p.toward), bottom = reach(p => -p.up + limits.bottom * p.toward);
  const distance = Math.max((right + left) / (limits.right + limits.left), (top + bottom) / (limits.top + limits.bottom));
  // Spare room on the looser axis is split evenly between its two sides.
  return {
    distance,
    right: ((right - limits.right * distance) - (left - limits.left * distance)) / 2,
    up: ((top - limits.top * distance) - (bottom - limits.bottom * distance)) / 2,
  };
}

export function build3DLayout(components: SchematicComponent[], wires: Wire[], options: WireRoutingOptions) {
  const parts = components.map(component => {
    const dimensions = getComponentDimensions(component.type, component.properties);
    // Family silhouettes are illustrative, while IDs and the 2D layout stay intact.
    const heightScale = component.type === 'cerbo' ? 0.65 : component.type === 'multiplus' ? 1.55 : component.type === 'quattro' ? 1.5 : 1;
    return { component, width: dimensions.width, height: dimensions.height * heightScale,
      depth: componentDepth(component.type),
      terminals: getComponentTerminals(component.type, component.properties).map(terminal => ({ ...terminal, y: terminal.y * heightScale })),
    };
  });
  const byId = new Map(parts.map(part => [part.component.id, part]));
  const assigned: Array<{ points: Point[]; level: number; radius: number }> = [];
  const step = Math.max(8, ...wires.map(w => cableRadius(w.gauge) * 2 + 5));
  const baseHeight = Math.max(...parts.map(p => p.depth), 30) + 18;
  const paths = buildSchematicRoutes(parts, wires, options).map(({wire, pathPoints: points}) => {
    const from = byId.get(wire.fromComponentId)!, to = byId.get(wire.toComponentId)!;
    const start = points[0], end = points[points.length - 1];
    const radius = cableRadius(wire.gauge);
    let level = 0;
    while (assigned.some(other => other.level === level && cableRoutesConflict(points, other.points, radius + other.radius + 4))) level++;
    assigned.push({ points, level, radius });
    const height = baseHeight + level * step;
    // Fan out from the actual terminals instead of stacking vertical risers.
    // A direct wire still needs an elevated span to separate crossings.
    const interior = points.length > 2 ? points.slice(1, -1) : [0.15, 0.85].map(t => ({
      x: start.x + (end.x - start.x) * t, y: start.y + (end.y - start.y) * t,
    }));
    return { wire, radius, level, points: [
      { ...start, z: from.depth + 5 }, ...interior.map(p => ({ ...p, z: height })),
      { ...end, z: to.depth + 5 },
    ] };
  });
  return { parts, paths, bounds: boardBounds(parts, paths), omittedWires: wires.length - paths.length };
}
