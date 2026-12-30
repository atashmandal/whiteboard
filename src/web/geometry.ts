import type { Point, Shape } from "../shared/board.js";
import { MAX_COORDINATE } from "../shared/messages.js";

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Says how wide and high a text is, which depends on the font. */
export type MeasureText = (text: string) => Point;

export function boxAround(points: readonly Point[]): Box {
  const box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  // Not Math.min(...points), which fails for very long lines.
  for (const [x, y] of points) {
    box.left = Math.min(box.left, x);
    box.top = Math.min(box.top, y);
    box.right = Math.max(box.right, x);
    box.bottom = Math.max(box.bottom, y);
  }
  return box;
}

export function boxOf(shape: Shape, measure: MeasureText): Box {
  const [x, y] = shape.position;
  if (shape.kind === "stroke") {
    const { left, top, right, bottom } = boxAround(shape.points);
    return { left: left + x, top: top + y, right: right + x, bottom: bottom + y };
  }
  const [width, height] = shape.kind === "text" ? measure(shape.text) : shape.size;
  return boxAround([shape.position, [x + width, y + height]]);
}

export function overlaps(a: Box, b: Box): boolean {
  return a.left <= b.right && b.left <= a.right && a.top <= b.bottom && b.top <= a.bottom;
}

function contains(box: Box, [x, y]: Point, margin = 0): boolean {
  return (
    x >= box.left - margin &&
    x <= box.right + margin &&
    y >= box.top - margin &&
    y <= box.bottom + margin
  );
}

/**
 * Finds the shape at a point. A line close to the point comes first, so that a
 * shape inside a big rectangle can still be reached.
 */
export function shapeAt(
  shapes: Iterable<Shape>,
  point: Point,
  reach: number,
  measure: MeasureText,
): Shape | undefined {
  const fromTop = [...shapes].reverse();
  return (
    fromTop.find((shape) => touchesLine(shape, point, reach, measure)) ??
    fromTop.find(
      (shape) =>
        (shape.kind === "rectangle" || shape.kind === "ellipse") &&
        contains(boxOf(shape, measure), point),
    )
  );
}

function touchesLine(shape: Shape, point: Point, reach: number, measure: MeasureText): boolean {
  const box = boxOf(shape, measure);
  if (!contains(box, point, reach)) {
    return false;
  }
  if (shape.kind === "text") {
    return true;
  }
  return distanceToLine(point, outline(shape, box)) <= reach;
}

/** The lines of a shape as points on the board. */
function outline(shape: Exclude<Shape, { kind: "text" }>, box: Box): Point[] {
  const [x, y] = shape.position;
  const { left, top, right, bottom } = box;
  switch (shape.kind) {
    case "stroke":
      return shape.points.map(([px, py]) => [x + px, y + py]);
    case "arrow":
      return [shape.position, [x + shape.size[0], y + shape.size[1]]];
    case "rectangle":
      return [
        [left, top],
        [right, top],
        [right, bottom],
        [left, bottom],
        [left, top],
      ];
    case "ellipse":
      return Array.from({ length: 49 }, (_, i) => {
        const angle = (i / 48) * 2 * Math.PI;
        return [
          (left + right) / 2 + (Math.cos(angle) * (right - left)) / 2,
          (top + bottom) / 2 + (Math.sin(angle) * (bottom - top)) / 2,
        ];
      });
  }
}

function distanceToLine(point: Point, line: readonly Point[]): number {
  let nearest = Infinity;
  line.forEach((end, i) => {
    nearest = Math.min(nearest, distanceToSegment(point, line[i - 1] ?? end, end));
  });
  return nearest;
}

function distanceToSegment([px, py]: Point, [ax, ay]: Point, [bx, by]: Point): number {
  const [dx, dy] = [bx - ax, by - ay];
  const length = dx * dx + dy * dy;
  // How far along the segment the nearest place is, from 0 to 1.
  const along =
    length === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length));
  return Math.hypot(px - ax - along * dx, py - ay - along * dy);
}

/**
 * Removes points that hardly change a line (the Ramer-Douglas-Peucker method):
 * keep the point furthest from the straight line between the ends, then do the
 * same for both halves, until all are closer than `tolerance`.
 */
export function simplify(points: readonly Point[], tolerance: number): Point[] {
  const keep = new Set([0, points.length - 1]);
  // A list of work instead of recursion, which could go too deep for a long line.
  const parts: [number, number][] = [[0, points.length - 1]];
  for (let part = parts.pop(); part !== undefined; part = parts.pop()) {
    const [first, last] = part;
    let furthest = first;
    let distance = tolerance;
    for (let i = first + 1; i < last; i++) {
      const d = distanceToSegment(points[i]!, points[first]!, points[last]!);
      if (d > distance) {
        furthest = i;
        distance = d;
      }
    }
    if (furthest !== first) {
      keep.add(furthest);
      parts.push([first, furthest], [furthest, last]);
    }
  }
  return points.filter((_, i) => keep.has(i));
}

/** A hundredth of a pixel is enough, and keeps messages short. */
export function rounded(point: Point): Point {
  const [x = 0, y = 0] = point.map((value) =>
    Math.max(-MAX_COORDINATE, Math.min(MAX_COORDINATE, Math.round(value * 100) / 100)),
  );
  return [x, y];
}
