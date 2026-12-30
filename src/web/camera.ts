import type { Point } from "../shared/board.js";

/** Which part of the endless board is on the screen. */
export interface Camera {
  /** The place on the board at the top left corner of the screen. */
  corner: Point;
  zoom: number;
}

const MIN_ZOOM = 0.1;
const MAX_ZOOM = 8;

export function toBoard({ corner, zoom }: Camera, [x, y]: Point): Point {
  return [corner[0] + x / zoom, corner[1] + y / zoom];
}

export function toScreen({ corner, zoom }: Camera, [x, y]: Point): Point {
  return [(x - corner[0]) * zoom, (y - corner[1]) * zoom];
}

/** Moves what is on the screen by a number of screen pixels. */
export function pan({ corner, zoom }: Camera, [x, y]: Point): Camera {
  return { corner: [corner[0] - x / zoom, corner[1] - y / zoom], zoom };
}

/** Zooms so that the place under `at` stays where it is on the screen. */
export function zoomAt(camera: Camera, at: Point, factor: number): Camera {
  const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, camera.zoom * factor));
  const [x, y] = toBoard(camera, at);
  return { corner: [x - at[0] / zoom, y - at[1] / zoom], zoom };
}
