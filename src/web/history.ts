import type { Change, Drawing, Edit, Shape } from "../shared/board.js";
import { shapeOf } from "../shared/board.js";

type Part = keyof Edit;
const PARTS: Part[] = ["position", "color", "text"];
const MAX_STEPS = 200;

/** What one step did to one shape. `undefined` means that it was not on the board. */
interface Difference {
  before: Shape | undefined;
  after: Shape | undefined;
  /** The parts that the user changed. Someone else may have changed others meanwhile. */
  parts: Set<Part>;
}

type Step = Map<string, Difference>;

/**
 * Undoes and repeats the user's own changes.
 *
 * What someone else has changed since then is left alone. If the user moved a shape and
 * another person moved it again, undoing does not take that away from them.
 */
export class History {
  private readonly done: Step[] = [];
  private undone: Step[] = [];
  /** Everything since the last `endStep`, such as all moves of one drag. */
  private current: Step = new Map();

  constructor(private readonly board: Drawing) {}

  get canUndo(): boolean {
    return this.done.length > 0;
  }

  get canRedo(): boolean {
    return this.undone.length > 0;
  }

  /** Makes a change that can be undone. */
  apply(change: Change): void {
    const id = shapeOf(change);
    const before = this.board.get(id);
    this.board.apply(change);
    const after = this.board.get(id);
    if (after === before) {
      return;
    }
    const difference = this.current.get(id) ?? { before, after, parts: new Set() };
    difference.after = after;
    if (change.type === "edit") {
      PARTS.filter((part) => part in change.edit).forEach((part) => difference.parts.add(part));
    }
    this.current.set(id, difference);
  }

  /** Makes everything since the last call one step. */
  endStep(): void {
    if (this.current.size > 0) {
      this.done.push(this.current);
      this.done.splice(0, this.done.length - MAX_STEPS);
      this.current = new Map();
      this.undone = [];
    }
  }

  undo(): void {
    this.go(this.done, this.undone, ({ before, after, parts }) => ({ from: after, to: before, parts }));
  }

  redo(): void {
    this.go(this.undone, this.done, ({ before, after, parts }) => ({ from: before, to: after, parts }));
  }

  private go(source: Step[], target: Step[], direction: (each: Difference) => Way): void {
    // A step that can do nothing any more is passed over. Otherwise the key would
    // seem to be broken.
    for (let step = source.pop(); step !== undefined; step = source.pop()) {
      const changes = [...step].flatMap(([id, difference]) =>
        back(id, this.board.get(id), direction(difference)),
      );
      if (changes.length > 0) {
        target.push(step);
        changes.forEach((change) => this.board.apply(change));
        return;
      }
    }
  }
}

interface Way {
  from: Shape | undefined;
  to: Shape | undefined;
  parts: Set<Part>;
}

/** The changes that bring a shape to `to`, where it still is as the user left it. */
function back(id: string, now: Shape | undefined, { from, to, parts }: Way): Change[] {
  if (to === undefined) {
    return now === undefined ? [] : [{ type: "remove", id }];
  }
  if (from === undefined) {
    return now === undefined ? [{ type: "add", shape: to }] : [];
  }
  if (now === undefined) {
    return [];
  }
  const edit: Record<string, unknown> = {};
  for (const part of parts) {
    if (same(valueOf(now, part), valueOf(from, part))) {
      edit[part] = valueOf(to, part);
    }
  }
  return Object.keys(edit).length === 0 ? [] : [{ type: "edit", id, edit: edit as Edit }];
}

function valueOf(shape: Shape, part: Part): unknown {
  return (shape as unknown as Record<Part, unknown>)[part];
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
