import { Board, type Change, changed, type Drawing, type Shape, shapeOf } from "../shared/board.js";
import { type ConfirmedChange, type NumberedChange, USUAL_MESSAGE } from "../shared/messages.js";
import type { Kept } from "./keeper.js";

interface Pending extends NumberedChange {
  /** Sent over the present connection. */
  sent: boolean;
  /** Sent at least once. The server may have it, so it must stay as it is. */
  fixed: boolean;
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
  private lastNumber = 0;

  constructor(
    /** Called when there is something to send. */
    private readonly onChange: () => void = () => {},
    kept: Kept | null = null,
  ) {
    if (kept !== null) {
      this.lastNumber = kept.lastNumber;
      this.pending = kept.pending.map((each) => ({ ...each, sent: false, fixed: true }));
      this.refreshPending();
    }
  }

  get shapes(): Iterable<Shape> {
    return this.visible();
  }

  get(id: string): Shape | undefined {
    return this.ahead.has(id) ? this.ahead.get(id) : this.confirmed.get(id);
  }

  /** What must survive if the tab is closed now. */
  get unconfirmed(): Kept | null {
    if (this.pending.length === 0) {
      return null;
    }
    const pending = this.pending.map(({ number, change }) => ({ number, change }));
    return { lastNumber: this.lastNumber, pending };
  }

  /** Makes a change of the user. */
  apply(change: Change): void {
    const id = shapeOf(change);
    const last = this.pending.findLast((each) => shapeOf(each.change) === id);
    const joined = last?.fixed === false ? join(last.change, change) : null;
    if (last !== undefined && joined !== null) {
      last.change = joined;
    } else {
      this.pending.push({ number: ++this.lastNumber, change, sent: false, fixed: false });
    }
    this.refresh(id);
    this.onChange();
  }

  get hasUnsent(): boolean {
    return this.pending.some((each) => !each.sent);
  }

  /**
   * Takes the next changes to send, at most `max` and not too much for one message.
   * They stay pending until the server repeats them.
   */
  takeUnsent(max: number): NumberedChange[] {
    const taken: NumberedChange[] = [];
    let length = 0;
    for (const each of this.pending) {
      if (each.sent) {
        continue;
      }
      const { number, change } = each;
      length += JSON.stringify(change).length;
      if (taken.length >= max || (taken.length > 0 && length > USUAL_MESSAGE)) {
        break;
      }
      each.sent = each.fixed = true;
      taken.push({ number, change });
    }
    return taken;
  }

  /** Forgets the changes up to `last` that are still pending. The board was full. */
  reject(last: number): void {
    this.pending = this.pending.filter(({ number }) => number > last);
    this.refreshPending();
  }

  /**
   * Starts from the board that the server has, after connecting. It already contains
   * this tab's changes up to `last`. The others must be sent, perhaps again.
   */
  load(shapes: Shape[], last: number): void {
    this.confirmed = new Board(shapes);
    this.pending = this.pending.filter(({ number }) => number > last);
    this.pending.forEach((each) => (each.sent = false));
    this.refreshPending();
  }

  /** Applies changes that the server has confirmed, from this browser or another. */
  receive(changes: ConfirmedChange[]): void {
    for (const { number, change } of changes) {
      this.confirmed.apply(change);
      if (number !== undefined) {
        this.pending = this.pending.filter((each) => each.number > number);
      }
      this.refresh(shapeOf(change));
    }
  }

  private refreshPending(): void {
    this.ahead.clear();
    this.pending.forEach(({ change }) => this.refresh(shapeOf(change)));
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
