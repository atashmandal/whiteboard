import { Board, type Change, changed, type Drawing, type Shape, shapeOf } from "../shared/board.js";
import { MAX_CHANGES, type NamedChange } from "../shared/messages.js";

interface Pending extends NamedChange {
  sent: boolean;
}

/**
 * A board that shows the user's changes at once, before the server has them.
 *
 * It keeps the board as the server has confirmed it, and the user's changes that are
 * not confirmed yet. What the user sees is the second on top of the first. When all
 * changes are confirmed, every browser sees what the server has.
 */
export class SyncedBoard implements Drawing {
  private confirmed = new Board();
  private pending: Pending[] = [];
  /** The shapes with pending changes, as the user sees them. */
  private readonly ahead = new Map<string, Shape | undefined>();
  private lastId = 0;

  constructor(
    /** Called when there is something to send. */
    private readonly onChange: () => void = () => {},
    /** Makes the ids of changes different from those of other browsers. */
    private readonly name: string = crypto.randomUUID(),
  ) {}

  get shapes(): Iterable<Shape> {
    return this.visible();
  }

  get(id: string): Shape | undefined {
    return this.ahead.has(id) ? this.ahead.get(id) : this.confirmed.get(id);
  }

  /** Makes a change of the user. */
  apply(change: Change): void {
    const id = shapeOf(change);
    const last = this.pending.findLast((each) => shapeOf(each.change) === id);
    const joined = last?.sent === false ? join(last.change, change) : null;
    if (last !== undefined && joined !== null) {
      last.change = joined;
    } else {
      this.pending.push({ id: `${this.name}-${++this.lastId}`, change, sent: false });
    }
    this.refresh(id);
    this.onChange();
  }

  /** Takes the next changes to send. They stay pending until the server repeats them. */
  takeUnsent(): NamedChange[] {
    const unsent = this.pending.filter((each) => !each.sent).slice(0, MAX_CHANGES);
    unsent.forEach((each) => (each.sent = true));
    return unsent.map(({ id, change }) => ({ id, change }));
  }

  /** Replaces the confirmed board with the one that the server has. */
  load(shapes: Shape[]): void {
    this.confirmed = new Board(shapes);
    this.pending.forEach(({ change }) => this.refresh(shapeOf(change)));
  }

  /** Applies changes that the server has confirmed, from this browser or another. */
  receive(changes: NamedChange[]): void {
    for (const { id, change } of changes) {
      this.confirmed.apply(change);
      // Changes come back in the order they were sent, so it can only be the first.
      if (this.pending[0]?.id === id) {
        this.pending.shift();
      }
      this.refresh(shapeOf(change));
    }
  }

  private refresh(id: string): void {
    const changes = this.pending.filter((each) => shapeOf(each.change) === id);
    if (changes.length === 0) {
      this.ahead.delete(id);
    } else {
      const start = this.confirmed.get(id);
      this.ahead.set(id, changes.reduce((shape, each) => changed(shape, each.change), start));
    }
  }

  private *visible(): Generator<Shape> {
    for (const { id } of this.confirmed.shapes) {
      const shape = this.get(id);
      if (shape !== undefined) {
        yield shape;
      }
    }
    // The server will add these last, so they are on top.
    for (const [id, shape] of this.ahead) {
      if (shape !== undefined && this.confirmed.get(id) === undefined) {
        yield shape;
      }
    }
  }
}

/** Makes one change of two, so that dragging a shape does not send every step. */
function join(first: Change, second: Change): Change | null {
  if (second.type !== "edit") {
    return null;
  }
  if (first.type === "edit") {
    return { ...first, edit: { ...first.edit, ...second.edit } };
  }
  const shape = changed(undefined, first);
  const after = shape && changed(shape, second);
  return after === undefined ? null : { type: "add", shape: after };
}
