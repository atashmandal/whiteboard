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

/** All shapes on a board, from the lowest to the highest. */
export class Board {
  private readonly byId = new Map<string, Shape>();

  get shapes(): Iterable<Shape> {
    return this.byId.values();
  }

  get size(): number {
    return this.byId.size;
  }

  get(id: string): Shape | undefined {
    return this.byId.get(id);
  }

  /**
   * Applies a change. Boards that apply the same changes in the same order are equal.
   *
   * Someone may edit a shape that another person has just removed. That edit is
   * ignored, so removing wins.
   */
  apply(change: Change): void {
    switch (change.type) {
      case "add":
        if (!this.byId.has(change.shape.id)) {
          this.byId.set(change.shape.id, change.shape);
        }
        break;
      case "edit": {
        const shape = this.byId.get(change.id);
        if (shape !== undefined) {
          this.byId.set(change.id, edited(shape, change.edit));
        }
        break;
      }
      case "remove":
        this.byId.delete(change.id);
        break;
    }
  }
}

function edited(shape: Shape, { position, color, text }: Edit): Shape {
  const common = { position: position ?? shape.position, color: color ?? shape.color };
  // Only text has text. Other shapes ignore that part of an edit.
  return shape.kind === "text"
    ? { ...shape, ...common, text: text ?? shape.text }
    : { ...shape, ...common };
}
