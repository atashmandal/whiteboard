import type { Color, Point, Shape } from "../shared/board.js";
import type { Editor } from "./editor.js";
import { boxAround, boxOf } from "./geometry.js";

export const INK: Record<Color, string> = {
  black: "#20262e",
  blue: "#1557c0",
  red: "#cf2e2e",
  green: "#15803d",
  orange: "#d9650b",
  purple: "#7a3db8",
};
export const FONT = '"Shantell Sans", sans-serif';
export const FONT_SIZE = 24;
export const LINE_HEIGHT = 32;
const LINE_WIDTH = 3.5;

const ruler = typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");

export function measureText(text: string): Point {
  const lines = text.split("\n");
  if (ruler === null) {
    return [0, lines.length * LINE_HEIGHT];
  }
  ruler.font = `${FONT_SIZE}px ${FONT}`;
  const width = Math.max(...lines.map((line) => ruler.measureText(line).width));
  return [width, lines.length * LINE_HEIGHT];
}

/** Draws the part of the board that the camera sees. */
export function draw(canvas: HTMLCanvasElement, editor: Editor): void {
  const context = canvas.getContext("2d");
  if (context === null) {
    return;
  }
  // The canvas has as many pixels as the screen really has, so lines stay sharp.
  const ratio = devicePixelRatio;
  const width = Math.round(canvas.clientWidth * ratio);
  const height = Math.round(canvas.clientHeight * ratio);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const { camera, selected, textInput } = editor.view;
  const scale = camera.zoom * ratio;
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.clearRect(0, 0, width, height);
  context.setTransform(scale, 0, 0, scale, -camera.corner[0] * scale, -camera.corner[1] * scale);
  context.lineCap = "round";
  context.lineJoin = "round";

  for (const shape of editor.board.shapes) {
    // The text being typed is shown by the page instead.
    if (shape.id !== textInput?.id) {
      drawShape(context, shape);
    }
  }
  if (editor.draft !== null) {
    drawShape(context, editor.draft);
  }

  context.strokeStyle = INK.blue;
  context.lineWidth = 1 / camera.zoom;
  context.setLineDash([5 / camera.zoom, 4 / camera.zoom]);
  const margin = 6 / camera.zoom;
  for (const id of selected) {
    const shape = editor.board.get(id);
    if (shape !== undefined) {
      const { left, top, right, bottom } = boxOf(shape, measureText);
      context.strokeRect(
        left - margin,
        top - margin,
        right - left + 2 * margin,
        bottom - top + 2 * margin,
      );
    }
  }
  const { area } = editor;
  if (area !== null) {
    context.strokeRect(area.left, area.top, area.right - area.left, area.bottom - area.top);
  }
  context.setLineDash([]);
}

/** Makes a small picture of everything on a board, or `null` if it is empty. */
export function pictureOf(shapes: Iterable<Shape>): string | null {
  const all = [...shapes];
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  if (all.length === 0 || context === null) {
    return null;
  }
  const boxes = all.map((shape) => boxOf(shape, measureText));
  const { left, top, right, bottom } = boxAround(
    boxes.flatMap((box): Point[] => [
      [box.left, box.top],
      [box.right, box.bottom],
    ]),
  );
  canvas.width = 400;
  canvas.height = 250;
  const margin = 20;
  const scale = Math.min(
    1,
    (canvas.width - 2 * margin) / Math.max(1, right - left),
    (canvas.height - 2 * margin) / Math.max(1, bottom - top),
  );
  context.translate(canvas.width / 2, canvas.height / 2);
  context.scale(scale, scale);
  context.translate(-(left + right) / 2, -(top + bottom) / 2);
  context.lineCap = "round";
  context.lineJoin = "round";
  // Lines would be too thin to see on a big board.
  all.forEach((shape) => drawShape(context, shape, Math.max(LINE_WIDTH, 2 / scale)));
  return canvas.toDataURL("image/webp", 0.8);
}

function drawShape(
  context: CanvasRenderingContext2D,
  shape: Shape,
  lineWidth = LINE_WIDTH,
): void {
  const [x, y] = shape.position;
  context.strokeStyle = context.fillStyle = INK[shape.color];
  context.lineWidth = lineWidth;
  context.beginPath();
  switch (shape.kind) {
    case "stroke":
      strokePath(context, shape.position, shape.points);
      break;
    case "rectangle":
      context.rect(x, y, ...shape.size);
      break;
    case "ellipse": {
      const [width, height] = shape.size;
      const radii = [Math.abs(width / 2), Math.abs(height / 2)] as const;
      context.ellipse(x + width / 2, y + height / 2, ...radii, 0, 0, 2 * Math.PI);
      break;
    }
    case "arrow":
      arrowPath(context, shape.position, shape.size);
      break;
    case "text":
      context.font = `${FONT_SIZE}px ${FONT}`;
      context.textBaseline = "middle";
      shape.text.split("\n").forEach((line, i) => {
        context.fillText(line, x, y + (i + 0.5) * LINE_HEIGHT);
      });
      break;
  }
  context.stroke();
}

/** Curves through the middle of each pair of points, which hides the corners. */
function strokePath(
  context: CanvasRenderingContext2D,
  [x, y]: Point,
  points: readonly Point[],
): void {
  const [first = [0, 0]] = points;
  context.moveTo(x + first[0], y + first[1]);
  for (let i = 1; i < points.length - 1; i++) {
    const [ax, ay] = points[i]!;
    const [bx, by] = points[i + 1]!;
    context.quadraticCurveTo(x + ax, y + ay, x + (ax + bx) / 2, y + (ay + by) / 2);
  }
  const last = points.at(-1) ?? first;
  // A canvas does not draw a line of no length. A tiny one makes a single click a dot.
  const dot = points.length < 2 ? 0.01 : 0;
  context.lineTo(x + last[0] + dot, y + last[1]);
}

function arrowPath(context: CanvasRenderingContext2D, [x, y]: Point, [dx, dy]: Point): void {
  const [endX, endY] = [x + dx, y + dy];
  const length = Math.hypot(dx, dy);
  const head = Math.min(18, length / 2);
  const angle = Math.atan2(dy, dx);
  context.moveTo(x, y);
  context.lineTo(endX, endY);
  for (const side of [-1, 1]) {
    const back = angle + side * 0.5;
    context.moveTo(endX, endY);
    context.lineTo(endX - Math.cos(back) * head, endY - Math.sin(back) * head);
  }
}
