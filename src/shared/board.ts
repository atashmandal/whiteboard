/** The rules of a board. The server and every browser run this same code. */

export type Point = readonly [x: number, y: number];

export const COLORS = ["black", "blue", "red", "green", "orange", "purple"] as const;
export type Color = (typeof COLORS)[number];

interface Common {
  id: string;
  color: Color;
  position: Point;
}

/** A line drawn by hand. The points are relative to the position. */
export interface Stroke extends Common {
  kind: "stroke";
  points: readonly Point[];
}

/** The size is negative when it was drawn towards the left or the top. */
export interface Figure extends Common {
  kind: "rectangle" | "ellipse" | "arrow";
  size: Point;
}

export interface Text extends Common {
  kind: "text";
  text: string;
}

export type Shape = Stroke | Figure | Text;

/** The parts of a shape that can change. Each one is replaced as a whole. */
export interface Edit {
  position?: Point;
  color?: Color;
  text?: string;
}

export type Change =
  | { type: "add"; shape: Shape }
  | { type: "edit"; id: string; edit: Edit }
  | { type: "remove"; id: string };

/** The id of the shape that a change is about. */
export function shapeOf(change: Change): string {
  return change.type === "add" ? change.shape.id : change.id;
}

/**
 * Returns a shape after a change. `undefined` means that it is not on the board.
 *
 * Someone may edit a shape that another person has just removed. That edit is
 * ignored, so removing wins.
 */
export function changed(shape: Shape | undefined, change: Change): Shape | undefined {
  switch (change.type) {
    case "add":
      return shape ?? change.shape;
    case "edit":
      return shape && edited(shape, change.edit);
    case "remove":
      return undefined;
  }
}

function edited(shape: Shape, { position, color, text }: Edit): Shape {
  const common = { position: position ?? shape.position, color: color ?? shape.color };
  // Only text has text. Other shapes ignore that part of an edit.
  return shape.kind === "text"
    ? { ...shape, ...common, text: text ?? shape.text }
    : { ...shape, ...common };
}

/** What the page needs to show a board and change it. */
export interface Drawing {
  /** All shapes, from the lowest to the highest. */
  readonly shapes: Iterable<Shape>;
  get(id: string): Shape | undefined;
  apply(change: Change): void;
}

/** Boards that apply the same changes in the same order are equal. */
export class Board implements Drawing {
  private readonly byId: Map<string, Shape>;

  constructor(shapes: Iterable<Shape> = []) {
    this.byId = new Map(Array.from(shapes, (shape) => [shape.id, shape]));
  }

  get shapes(): Iterable<Shape> {
    return this.byId.values();
  }

  get size(): number {
    return this.byId.size;
  }

  get(id: string): Shape | undefined {
    return this.byId.get(id);
  }

  apply(change: Change): void {
    const id = shapeOf(change);
    const shape = changed(this.byId.get(id), change);
    if (shape === undefined) {
      this.byId.delete(id);
    } else {
      this.byId.set(id, shape);
    }
  }
}
