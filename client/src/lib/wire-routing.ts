// Grid snapping utilities and wire routing
import type { TerminalOrientation } from './terminal-config';

export const GRID_SIZE = 20;

// Available wire routing styles. The A* pathfinder produces the underlying
// waypoints; the style only controls how those points are turned into an SVG
// path (except "straight", which ignores intermediate waypoints entirely).
export type WireRoutingStyle = "orthogonal" | "rounded" | "curved" | "straight";

export const WIRE_ROUTING_STYLES: { value: WireRoutingStyle; label: string; description: string }[] = [
  { value: "orthogonal", label: "Orthogonal", description: "Right-angle segments that route around components" },
  { value: "rounded", label: "Rounded", description: "Orthogonal routing with smooth rounded corners" },
  { value: "curved", label: "Curved", description: "Smooth flowing curves through the route" },
  { value: "straight", label: "Straight", description: "Direct point-to-point lines (ignores obstacles)" },
];

export const DEFAULT_WIRE_ROUTING_STYLE: WireRoutingStyle = "orthogonal";

// Direction the router prefers to travel when it has a choice.
export type WireDirectionBias = "auto" | "horizontal" | "vertical";

// Full set of routing controls. "style" is the final shape; the rest tune HOW
// the path is found (which way it travels, how far parallel wires separate, and
// how strongly wires avoid/attract each other).
export interface WireRoutingOptions {
  style: WireRoutingStyle;
  directionBias: WireDirectionBias;
  laneOffset: number;   // px between parallel wire lanes
  separation: number;   // 0..100 — how strongly wires avoid overlapping others (low = "magnetic"/bundled)
  directness: number;   // 0..100 — preference for long straight runs over turns
}

export const DEFAULT_WIRE_ROUTING_OPTIONS: WireRoutingOptions = {
  style: DEFAULT_WIRE_ROUTING_STYLE,
  directionBias: "auto",
  laneOffset: 20,
  separation: 50,
  directness: 50,
};

export function normalizeRoutingOptions(opts?: Partial<WireRoutingOptions> | null): WireRoutingOptions {
  const merged = { ...DEFAULT_WIRE_ROUTING_OPTIONS, ...(opts || {}) };
  // Lane offset must be a whole grid step to survive endpoint grid-snapping.
  merged.laneOffset = Math.max(0, Math.round(merged.laneOffset / GRID_SIZE) * GRID_SIZE);
  return merged;
}

/**
 * Build an SVG path string from a set of waypoints according to a routing style.
 */
export function buildWirePath(points: Array<{ x: number; y: number }>, style: WireRoutingStyle): string {
  if (points.length < 2) return '';

  switch (style) {
    case "straight":
      // Ignore intermediate waypoints — direct line from first to last point.
      return `M ${points[0].x} ${points[0].y} L ${points[points.length - 1].x} ${points[points.length - 1].y}`;
    case "curved":
      return createSmoothPath(points);
    case "rounded":
      return createPathWithCorners(points, 12);
    case "orthogonal":
    default:
      return createPathWithCorners(points, 0);
  }
}

/**
 * Create a smooth SVG path through a series of points using a Catmull-Rom
 * spline converted to cubic bezier segments.
 */
function createSmoothPath(points: Array<{ x: number; y: number }>): string {
  if (points.length < 2) return '';
  if (points.length === 2) {
    return `M ${points[0].x} ${points[0].y} L ${points[1].x} ${points[1].y}`;
  }

  // Clamp each control handle so a curve never bulges more than this fraction of
  // its own segment length. This keeps curves hugging the (already de-conflicted)
  // A* route instead of ballooning out and touching neighbouring wires.
  const TENSION = 1 / 6;
  const MAX_BULGE = 0.4;
  const clampHandle = (dx: number, dy: number, segLen: number): [number, number] => {
    const len = Math.hypot(dx, dy);
    const max = segLen * MAX_BULGE;
    if (len > max && len > 0) {
      const s = max / len;
      return [dx * s, dy * s];
    }
    return [dx, dy];
  };

  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] || points[i];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2] || p2;

    const segLen = Math.hypot(p2.x - p1.x, p2.y - p1.y) || 1;
    const [h1x, h1y] = clampHandle((p2.x - p0.x) * TENSION, (p2.y - p0.y) * TENSION, segLen);
    const [h2x, h2y] = clampHandle((p3.x - p1.x) * TENSION, (p3.y - p1.y) * TENSION, segLen);

    const cp1x = p1.x + h1x;
    const cp1y = p1.y + h1y;
    const cp2x = p2.x - h2x;
    const cp2y = p2.y - h2y;

    d += ` C ${cp1x} ${cp1y}, ${cp2x} ${cp2y}, ${p2.x} ${p2.y}`;
  }
  return d;
}

/**
 * Snap a coordinate to the nearest grid point
 */
export function snapToGrid(value: number, gridSize: number = GRID_SIZE): number {
  return Math.round(value / gridSize) * gridSize;
}

/**
 * Snap a point to the grid
 */
export function snapPointToGrid(x: number, y: number, gridSize: number = GRID_SIZE): { x: number; y: number } {
  return {
    x: snapToGrid(x, gridSize),
    y: snapToGrid(y, gridSize),
  };
}

// A* Node
interface Node {
  x: number;
  y: number;
  g: number; // Cost from start
  h: number; // Heuristic to end
  f: number; // Total cost
  parent: Node | null;
}

// Obstacle definition
export interface Obstacle {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Connector {
  point: { x: number; y: number };
  orientation?: TerminalOrientation;
  lane: number;
  grid: { x: number; y: number };
}

/**
 * Join a grid route to its two off-grid ends without a sideways step beside
 * them: the first and last runs of the route slide onto the terminal's own line
 * (at most half a grid step), so the difference is absorbed by the next bend.
 */
function joinToTerminals(
  route: Array<{ x: number; y: number }>, from: Connector, to: Connector,
): Array<{ x: number; y: number }> {
  const points = route.map(p => ({ ...p }));
  // Both stubs can end on the same grid point, leaving no run to slide. Each
  // still leaves its terminal the way that terminal faces.
  if (points.length < 2) {
    const stub = ({ point, orientation, grid }: Connector) =>
      orientation === 'top' || orientation === 'bottom' ? { x: point.x, y: grid.y } : { x: grid.x, y: point.y };
    const a = stub(from), b = stub(to);
    // Stubs already on one line join directly; a detour via the grid point
    // would poke out and back.
    const corner = a.x === b.x || a.y === b.y ? [] : [from.grid];
    return [from.point, a, ...corner, b, to.point];
  }

  const align = (run: Array<{ x: number; y: number }>, end: Connector) => {
    const { point, orientation, lane } = end;
    const across: 'x' | 'y' = run[0].x === run[1].x ? 'x' : 'y';
    const exit = orientation === 'top' || orientation === 'bottom' ? 'x'
      : orientation ? 'y' : across;
    // The route turns as soon as it leaves the stub: only the corner moves.
    if (across !== exit) {
      run[0][exit] = point[exit];
      return { lead: [point], count: 0, across, target: 0 };
    }
    const line = run[0][across];
    let count = 1;
    while (count < run.length && run[count][across] === line) count++;
    const target = point[across] + (orientation ? lane : 0);
    // A waypoint has no stub, so its run must also stop exactly on it.
    if (!orientation) run[0][across === 'x' ? 'y' : 'x'] = point[across === 'x' ? 'y' : 'x'];
    // Wires sharing a terminal still fan out into their own lanes.
    const lead = orientation && lane
      ? [point, across === 'x' ? { x: point.x, y: run[0].y } : { x: run[0].x, y: point.y }]
      : [point];
    return { lead, count, across, target };
  };

  const reversed = [...points].reverse();
  const head = align(points, from);
  const tail = align(reversed, to);
  const slide = (run: typeof points, side: typeof head, count = side.count) => {
    for (let i = 0; i < count; i++) run[i][side.across] = side.target;
  };

  // One straight run between two ends that do not line up: step over in the
  // middle of it, well away from both terminals.
  if (head.count === points.length && tail.count === points.length && head.target !== tail.target) {
    const along = head.across === 'x' ? 'y' : 'x';
    const a = points[0], b = points[points.length - 1];
    const middle = snapToGrid((a[along] + b[along]) / 2);
    const corner = (across: number) => (head.across === 'x'
      ? { x: across, y: middle } : { x: middle, y: across });
    return [...head.lead, { ...a, [head.across]: head.target }, corner(head.target),
      corner(tail.target), { ...b, [tail.across]: tail.target }, ...tail.lead.reverse()];
  }

  slide(points, head);
  // `reversed` shares its point objects with `points`.
  slide(reversed, tail);
  return [...head.lead, ...points, ...tail.lead.reverse()];
}

/**
 * Calculate route using A* algorithm
 */
export function calculateRoute(
  startX: number, startY: number, endX: number, endY: number,
  obstacles: Obstacle[], gridWidth = 2400, gridHeight = 1600,
  occupiedNodes: Set<string> = new Set(),
  startOrientation?: TerminalOrientation, endOrientation?: TerminalOrientation,
  routingOptions: WireRoutingOptions = DEFAULT_WIRE_ROUTING_OPTIONS,
  laneOffsets: { start: number; end: number } = { start: 0, end: 0 },
) {
  const start = { x: startX, y: startY };
  const end = { x: endX, y: endY };
  // Only the interior route belongs on the grid. Terminal anchors can be at
  // fractional coordinates, including after mirroring, rotation and dragging.
  const connector = (point: typeof start, orientation?: TerminalOrientation, lane = 0) => {
    const grid = snapPointToGrid(point.x, point.y);
    if (orientation === 'left' || orientation === 'right') {
      grid.x = orientation === 'left'
        ? Math.floor(point.x / GRID_SIZE) * GRID_SIZE - GRID_SIZE
        : Math.ceil(point.x / GRID_SIZE) * GRID_SIZE + GRID_SIZE;
      grid.y += lane;
    } else if (orientation === 'top' || orientation === 'bottom') {
      grid.y = orientation === 'top'
        ? Math.floor(point.y / GRID_SIZE) * GRID_SIZE - GRID_SIZE
        : Math.ceil(point.y / GRID_SIZE) * GRID_SIZE + GRID_SIZE;
      grid.x += lane;
    }
    return { point, orientation, lane, grid };
  };
  const from = connector(start, startOrientation, laneOffsets.start);
  const to = connector(end, endOrientation, laneOffsets.end);
  const interior = routingOptions.style === 'straight' ? null : calculateGridRoute(
    from.grid.x, from.grid.y, to.grid.x, to.grid.y, obstacles, gridWidth, gridHeight,
    occupiedNodes, startOrientation, endOrientation, routingOptions,
  );
  const points = interior
    ? joinToTerminals(interior.pathPoints, from, to)
    : [start, end];
  const pathPoints: typeof points = [];
  for (const point of points) {
    const last = pathPoints[pathPoints.length - 1];
    if (last && last.x === point.x && last.y === point.y) continue;
    const previous = pathPoints[pathPoints.length - 2];
    if (previous && last && ((previous.x === last.x && last.x === point.x && (last.y-previous.y)*(point.y-last.y) >= 0)
      || (previous.y === last.y && last.y === point.y && (last.x-previous.x)*(point.x-last.x) >= 0))) pathPoints.pop();
    pathPoints.push(point);
  }
  let labelX = start.x, labelY = start.y, labelRotation = 0, longest = -1;
  for (let i = 1; i < pathPoints.length; i++) {
    const p = pathPoints[i - 1], q = pathPoints[i];
    const length = Math.hypot(q.x - p.x, q.y - p.y);
    if (length > longest) {
      longest = length;
      labelX = (p.x + q.x) / 2;
      labelY = (p.y + q.y) / 2;
      labelRotation = Math.abs(q.x - p.x) >= Math.abs(q.y - p.y) ? 0 : 90;
    }
  }
  return { path: buildWirePath(pathPoints, routingOptions.style), pathPoints,
    pathNodes: interior?.pathNodes ?? [], labelX, labelY, labelRotation };
}

function calculateGridRoute(
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  obstacles: Obstacle[],
  gridWidth: number = 2400,
  gridHeight: number = 1600,
  occupiedNodes: Set<string> = new Set(), // Nodes occupied by other wires
  startOrientation?: TerminalOrientation,
  endOrientation?: TerminalOrientation,
  routingOptions: WireRoutingOptions = DEFAULT_WIRE_ROUTING_OPTIONS
): { path: string; labelX: number; labelY: number; labelRotation: number; pathNodes: string[]; pathPoints: Array<{ x: number; y: number }> } {

  const { style: routingStyle, directionBias, separation, directness } = routingOptions;

  // Translate the 0..100 tuning sliders into A* cost weights.
  const crossingPenalty = GRID_SIZE * Math.max(0, separation);          // default 50 -> GRID_SIZE*50
  const turnPenalty = GRID_SIZE * (Math.max(0, directness) / 25);       // default 50 -> GRID_SIZE*2
  const biasPenalty = GRID_SIZE * 0.5;                                  // nudge toward preferred axis

  const start = snapPointToGrid(startX, startY);
  const end = snapPointToGrid(endX, endY);

  // "Straight" style skips pathfinding entirely: a direct line between the
  // terminals, ignoring obstacles. This keeps both the geometry and the wire
  // length consistent with the drawn line.
  if (routingStyle === "straight") {
    const points = [start, end];
    return {
      path: buildWirePath(points, "straight"),
      labelX: (start.x + end.x) / 2,
      labelY: (start.y + end.y) / 2,
      labelRotation: Math.abs(end.x - start.x) >= Math.abs(end.y - start.y) ? 0 : 90,
      pathNodes: [],
      pathPoints: points,
    };
  }

  // Grid dimensions in nodes
  const cols = Math.ceil(gridWidth / GRID_SIZE);
  const rows = Math.ceil(gridHeight / GRID_SIZE);

  // Helper to get node key
  const getKey = (x: number, y: number) => `${x},${y}`;

  // Initialize open and closed sets
  const openSet: Node[] = [];
  const closedSet = new Set<string>();

  // Start node
  const startNode: Node = {
    x: start.x,
    y: start.y,
    g: 0,
    h: heuristic(start, end),
    f: heuristic(start, end),
    parent: null
  };
  openSet.push(startNode);

  // Obstacle map for fast lookup
  // We map grid coordinates to obstacle cost
  // 0 = free, Infinity = blocked, High = discouraged
  const obstacleMap = new Map<string, number>();

  // Mark obstacles
  obstacles.forEach(obs => {
    // Expand obstacle slightly to provide buffer
    const buffer = GRID_SIZE;
    const minX = snapToGrid(obs.x - buffer);
    const maxX = snapToGrid(obs.x + obs.width + buffer);
    const minY = snapToGrid(obs.y - buffer);
    const maxY = snapToGrid(obs.y + obs.height + buffer);

    for (let x = minX; x <= maxX; x += GRID_SIZE) {
      for (let y = minY; y <= maxY; y += GRID_SIZE) {
        // Don't block start or end points
        if ((x === start.x && y === start.y) || (x === end.x && y === end.y)) continue;
        obstacleMap.set(getKey(x, y), Infinity);
      }
    }
  });

  // Helper to unblock a path from a point in a specific direction until it clears obstacles
  const unblockExitPath = (startNode: { x: number, y: number }, orientation: TerminalOrientation | undefined) => {
    if (!orientation) return;

    let currentX = startNode.x;
    let currentY = startNode.y;

    // Unblock the start node itself first
    obstacleMap.delete(getKey(currentX, currentY));

    // Determine step direction
    let dx = 0;
    let dy = 0;
    switch (orientation) {
      case 'top': dy = -GRID_SIZE; break;
      case 'bottom': dy = GRID_SIZE; break;
      case 'left': dx = -GRID_SIZE; break;
      case 'right': dx = GRID_SIZE; break;
    }

    // March forward until we are not in an obstacle (or hit a limit to prevent infinite loops)
    // We check if the *current* position was in an obstacle. 
    // Actually, we just need to march a sufficient distance to clear any reasonable component.
    // Most components are < 200px. 10 steps (200px) should be plenty.
    // A better approach is to check if we are currently inside any obstacle definition.

    for (let i = 0; i < 20; i++) { // Increased max steps to 20 (400px)
      currentX += dx;
      currentY += dy;

      const key = getKey(currentX, currentY);

      // Always unblock the path we are walking
      if (obstacleMap.has(key)) {
        obstacleMap.delete(key);
      }

      // Check if we are still inside ANY obstacle
      const isInsideObstacle = obstacles.some(obs => {
        const buffer = GRID_SIZE;
        return currentX >= obs.x - buffer && currentX <= obs.x + obs.width + buffer &&
          currentY >= obs.y - buffer && currentY <= obs.y + obs.height + buffer;
      });

      if (!isInsideObstacle) {
        // We are out! But let's take one more step to be safe
        const nextX = currentX + dx;
        const nextY = currentY + dy;
        const nextKey = getKey(nextX, nextY);
        if (obstacleMap.has(nextKey)) obstacleMap.delete(nextKey);
        break;
      }
    }
  };

  // Apply tunneling for start and end
  unblockExitPath(start, startOrientation);
  unblockExitPath(end, endOrientation);

  // Main A* loop
  while (openSet.length > 0) {
    // Get node with lowest f score
    openSet.sort((a, b) => a.f - b.f);
    const current = openSet.shift()!;

    const currentKey = getKey(current.x, current.y);
    if (current.x === end.x && current.y === end.y) {
      return reconstructPath(current, routingStyle);
    }

    closedSet.add(currentKey);

    // Neighbors (Up, Down, Left, Right)
    const neighbors = [
      { x: current.x, y: current.y - GRID_SIZE },
      { x: current.x, y: current.y + GRID_SIZE },
      { x: current.x - GRID_SIZE, y: current.y },
      { x: current.x + GRID_SIZE, y: current.y }
    ];

    for (const neighbor of neighbors) {
      // The first grid step must not double back toward the terminal.
      if (!current.parent && ((startOrientation === 'right' && neighbor.x < current.x)
        || (startOrientation === 'left' && neighbor.x > current.x)
        || (startOrientation === 'bottom' && neighbor.y < current.y)
        || (startOrientation === 'top' && neighbor.y > current.y))) continue;
      if (neighbor.x === end.x && neighbor.y === end.y && ((endOrientation === 'right' && current.x < end.x)
        || (endOrientation === 'left' && current.x > end.x)
        || (endOrientation === 'bottom' && current.y < end.y)
        || (endOrientation === 'top' && current.y > end.y))) continue;
      const neighborKey = getKey(neighbor.x, neighbor.y);

      // Check bounds
      if (neighbor.x < 0 || neighbor.x > gridWidth || neighbor.y < 0 || neighbor.y > gridHeight) continue;

      // Check closed set
      if (closedSet.has(neighborKey)) continue;

      // Calculate cost
      let cost = current.g + GRID_SIZE;

      // Obstacle penalty
      const obstacleCost = obstacleMap.get(neighborKey) || 0;
      if (obstacleCost === Infinity) continue; // Blocked

      // Occupied node penalty (wires crossing). Higher "separation" spreads
      // wires apart; lower makes them "magnetic" and willing to share lanes.
      if (occupiedNodes.has(neighborKey)) {
        cost += crossingPenalty;
      }

      // Direction bias: nudge the router toward travelling along the preferred
      // axis first (horizontal or vertical) when the user has chosen one.
      if (directionBias === "horizontal" && neighbor.x === current.x) {
        cost += biasPenalty; // discourage vertical moves
      } else if (directionBias === "vertical" && neighbor.y === current.y) {
        cost += biasPenalty; // discourage horizontal moves
      }

      // Turn penalty (encourage straight lines)
      if (current.parent) {
        const prevDx = current.x - current.parent.x;
        const prevDy = current.y - current.parent.y;
        const currDx = neighbor.x - current.x;
        const currDy = neighbor.y - current.y;

        if (prevDx !== currDx || prevDy !== currDy) {
          cost += turnPenalty; // Penalty for turning
        }
      }

      const existingNode = openSet.find(n => n.x === neighbor.x && n.y === neighbor.y);

      if (!existingNode || cost < existingNode.g) {
        const h = heuristic(neighbor, end);
        const newNode: Node = {
          x: neighbor.x,
          y: neighbor.y,
          g: cost,
          h: h,
          f: cost + h,
          parent: current
        };

        if (!existingNode) {
          openSet.push(newNode);
        } else {
          existingNode.g = cost;
          existingNode.f = cost + h;
          existingNode.parent = current;
        }
      }
    }
  }

  // Fallback if no path found: Use simple Manhattan routing (L-shape)
  // This ensures orthogonal lines even if A* fails
  const midX = (start.x + end.x) / 2;

  // Create an L-shaped path
  // Try to respect orientation if possible, but keep it simple
  let points: { x: number, y: number }[] = [];

  if (Math.abs(start.x - end.x) > Math.abs(start.y - end.y)) {
    // Horizontal dominant
    points = [
      { x: start.x, y: start.y },
      { x: midX, y: start.y },
      { x: midX, y: end.y },
      { x: end.x, y: end.y }
    ];
  } else {
    // Vertical dominant
    points = [
      { x: start.x, y: start.y },
      { x: start.x, y: (start.y + end.y) / 2 },
      { x: end.x, y: (start.y + end.y) / 2 },
      { x: end.x, y: end.y }
    ];
  }

  const path = buildWirePath(points, routingStyle);

  return {
    path,
    labelX: (start.x + end.x) / 2,
    labelY: (start.y + end.y) / 2,
    labelRotation: 0,
    pathNodes: [],
    pathPoints: points
  };
}

function heuristic(a: { x: number, y: number }, b: { x: number, y: number }): number {
  // Manhattan distance
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

function reconstructPath(endNode: Node, routingStyle: WireRoutingStyle = DEFAULT_WIRE_ROUTING_STYLE): {
  path: string;
  labelX: number;
  labelY: number;
  labelRotation: number;
  pathNodes: string[];
  pathPoints: Array<{ x: number; y: number }>;
} {
  const points: { x: number, y: number }[] = [];
  let current: Node | null = endNode;
  const pathNodes: string[] = [];

  while (current) {
    points.unshift({ x: current.x, y: current.y });
    pathNodes.unshift(`${current.x},${current.y}`);
    current = current.parent;
  }

  // Simplify path (remove collinear points)
  const simplifiedPoints: { x: number, y: number }[] = [];
  if (points.length > 0) simplifiedPoints.push(points[0]);

  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1];
    const curr = points[i];
    const next = points[i + 1];

    const dx1 = curr.x - prev.x;
    const dy1 = curr.y - prev.y;
    const dx2 = next.x - curr.x;
    const dy2 = next.y - curr.y;

    // If direction changes, keep the point
    if (dx1 !== dx2 || dy1 !== dy2) {
      simplifiedPoints.push(curr);
    }
  }

  if (points.length > 1) simplifiedPoints.push(points[points.length - 1]);

  const path = buildWirePath(simplifiedPoints, routingStyle);

  // Calculate label position (midpoint of longest segment)
  let labelX = points[0].x;
  let labelY = points[0].y;
  let labelRotation = 0;
  let maxLength = 0;

  for (let i = 1; i < simplifiedPoints.length; i++) {
    const p1 = simplifiedPoints[i - 1];
    const p2 = simplifiedPoints[i];
    const len = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    if (len > maxLength) {
      maxLength = len;
      labelX = (p1.x + p2.x) / 2;
      labelY = (p1.y + p2.y) / 2;

      // Determine rotation
      if (Math.abs(p2.x - p1.x) > Math.abs(p2.y - p1.y)) {
        labelRotation = 0; // Horizontal
      } else {
        labelRotation = 90; // Vertical
      }
    }
  }

  return { path, labelX, labelY, labelRotation, pathNodes, pathPoints: simplifiedPoints };
}

/**
 * Create SVG path with rounded corners through a series of points
 */
function createPathWithCorners(points: Array<{ x: number, y: number }>, cornerRadius: number): string {
  if (points.length < 2) return '';

  let path = `M ${points[0].x} ${points[0].y}`;

  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1];
    const curr = points[i];
    const next = points[i + 1];

    const dx1 = curr.x - prev.x;
    const dy1 = curr.y - prev.y;
    const dx2 = next.x - curr.x;
    const dy2 = next.y - curr.y;

    const dist1 = Math.sqrt(dx1 * dx1 + dy1 * dy1);
    const dist2 = Math.sqrt(dx2 * dx2 + dy2 * dy2);

    const maxRadius = Math.min(cornerRadius, dist1 / 2, dist2 / 2);

    if (maxRadius < 2) {
      path += ` L ${curr.x} ${curr.y}`;
    } else {
      const ratio1 = maxRadius / dist1;
      const ratio2 = maxRadius / dist2;

      const beforeX = curr.x - dx1 * ratio1;
      const beforeY = curr.y - dy1 * ratio1;
      const afterX = curr.x + dx2 * ratio2;
      const afterY = curr.y + dy2 * ratio2;

      path += ` L ${beforeX} ${beforeY}`;
      path += ` Q ${curr.x} ${curr.y} ${afterX} ${afterY}`;
    }
  }

  path += ` L ${points[points.length - 1].x} ${points[points.length - 1].y}`;
  return path;
}

/**
 * Calculate the Euclidean distance between two points
 */
export function calculateDistance(x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  return Math.sqrt(dx * dx + dy * dy);
}

/**
 * Calculate wire length in feet based on pixel distance
 * Assumes ~10 pixels per inch (realistic for schematic diagrams)
 * Canvas is 2400x1600px, typical RV/boat systems are 20-30ft, so ~80-120px per foot
 */
export function calculateWireLength(x1: number, y1: number, x2: number, y2: number, pixelsPerFoot: number = 80): number {
  const distancePixels = calculateDistance(x1, y1, x2, y2);
  const distanceFeet = distancePixels / pixelsPerFoot;

  // Add 25% for routing, connections, and service loops
  return Math.round(distanceFeet * 1.25 * 10) / 10; // Round to 1 decimal place
}

/**
 * Calculate wire length from path segments (for actual routed paths)
 */
export function calculateWireLengthFromPath(pathSegments: Array<{x: number, y: number}>): number {
  if (pathSegments.length < 2) return 0;
  
  let totalPixels = 0;
  for (let i = 1; i < pathSegments.length; i++) {
    const prev = pathSegments[i - 1];
    const curr = pathSegments[i];
    totalPixels += calculateDistance(prev.x, prev.y, curr.x, curr.y);
  }
  
  const pixelsPerFoot = 80; // ~80px per foot for schematic scale
  const distanceFeet = totalPixels / pixelsPerFoot;
  
  // Add 10% for connections and service loops (routing already accounted for)
  return Math.round(distanceFeet * 1.1 * 10) / 10;
}

// Keep the old function signature for compatibility, but forward to new router if needed
// Or just keep it as a fallback?
// For now, let's export the old one too if we need it, but we'll try to use calculateRoute
export function calculateOrthogonalPathWithOrientation(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  startOrientation: TerminalOrientation,
  endOrientation: TerminalOrientation,
  wireOffset: number = 0,
  cornerRadius: number = 15
): { path: string; labelX: number; labelY: number } {
  // Simple wrapper that calls the new router with empty obstacles
  // This is just to satisfy existing imports if any
  return calculateRoute(x1, y1, x2, y2, []);
}
