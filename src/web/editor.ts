import type { Change, Color, Drawing, Figure, Point, Shape } from "../shared/board.js";
import { MAX_COORDINATE, MAX_POINTS } from "../shared/messages.js";
import { type Camera, pan, toBoard, zoomAt } from "./camera.js";
import {
  type Box,
  boxAround,
  boxOf,
  type MeasureText,
  overlaps,
  shapeAt,
  simplify,
} from "./geometry.js";
import { History } from "./history.js";

export type Tool = "select" | "pen" | "rectangle" | "ellipse" | "arrow" | "text";

/** How close to a line a click must be, in screen pixels. */
const REACH = 8;
/** A smaller drag than this, in screen pixels, is a click. */
const CLICK = 4;

/** What the pointer is doing between pressing and releasing. */
type Action =
  | { type: "draw"; shape: Shape }
  | { type: "move"; from: Point; starts: Map<string, Point> }
  | { type: "area"; from: Point; to: Point }
  | { type: "pan"; last: Point }
  | { type: "pinch" };

export interface TextInput {
  /** Set when changing a text that is already on the board. */
  id: string | null;
  position: Point;
  color: Color;
  text: string;
}

/** What the page shows around the board. A new object each time it changes. */
export interface View {
  tool: Tool;
  color: Color;
  selected: ReadonlySet<string>;
  camera: Camera;
  textInput: TextInput | null;
  canUndo: boolean;
  canRedo: boolean;
}

/**
 * Turns what the user does into changes to the board. It does not know about React
 * or the canvas, so it can be tested without a browser.
 */
export class Editor {
  view: View = {
    tool: "pen",
    color: "black",
    selected: new Set(),
    camera: { corner: [0, 0], zoom: 1 },
    textInput: null,
    canUndo: false,
    canRedo: false,
  };

  private action: Action | null = null;
  /** Where each finger, or the mouse, is on the screen. */
  private readonly pointers = new Map<number, Point>();
  private readonly listeners = new Set<() => void>();
  private readonly history: History;

  constructor(
    readonly board: Drawing,
    private readonly measure: MeasureText,
  ) {
    this.history = new History(board);
  }

  /** Calls `listener` whenever something must be drawn again. */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Call this when someone else has changed the board. */
  boardChanged(): void {
    const selected = [...this.view.selected].filter((id) => this.board.get(id) !== undefined);
    if (selected.length < this.view.selected.size) {
      this.update({ selected: new Set(selected) });
    }
    this.redraw();
  }

  redraw(): void {
    this.listeners.forEach((listener) => listener());
  }

  /** The shape being drawn, which is not on the board yet. */
  get draft(): Shape | null {
    return this.action?.type === "draw" ? this.action.shape : null;
  }

  /** The area being dragged to select what is in it. */
  get area(): Box | null {
    return this.action?.type === "area" ? boxAround([this.action.from, this.action.to]) : null;
  }

  setTool(tool: Tool): void {
    this.finishText();
    this.update({ tool, selected: tool === "select" ? this.view.selected : new Set() });
  }

  /** Picks up a marker. Selected shapes change to its colour. */
  setColor(color: Color): void {
    for (const id of this.view.selected) {
      this.change({ type: "edit", id, edit: { color } });
    }
    this.endStep();
    const { textInput } = this.view;
    this.update({ color, textInput: textInput && { ...textInput, color } });
  }

  pointerDown(pointer: number, at: Point, { panning = false, adding = false } = {}): void {
    this.finishText();
    this.pointers.set(pointer, at);
    if (this.pointers.size > 1) {
      // A second finger: whatever the first one started was not meant.
      this.cancel();
      this.action = { type: "pinch" };
      return;
    }
    if (panning) {
      this.action = { type: "pan", last: at };
      return;
    }
    const position = toBoard(this.view.camera, at);
    const { tool, color } = this.view;
    const id = crypto.randomUUID();
    switch (tool) {
      case "select":
        this.press(position, adding);
        break;
      case "text":
        // Opened on release. Otherwise the browser would take the focus away again.
        break;
      case "pen":
        this.action = {
          type: "draw",
          shape: { kind: "stroke", id, color, position, points: [[0, 0]] },
        };
        break;
      default:
        this.action = { type: "draw", shape: { kind: tool, id, color, position, size: [0, 0] } };
    }
    this.redraw();
  }

  pointerMove(pointer: number, at: Point): void {
    const before = this.pointers.get(pointer);
    if (before === undefined) {
      return;
    }
    const { action } = this;
    if (action?.type === "pinch") {
      this.pinch(pointer, before, at);
    }
    this.pointers.set(pointer, at);
    const position = toBoard(this.view.camera, at);
    switch (action?.type) {
      case "draw":
        action.shape = extended(action.shape, position);
        break;
      case "move":
        for (const [id, start] of action.starts) {
          const moved = add(start, minus(position, action.from));
          this.change({ type: "edit", id, edit: { position: rounded(moved) } });
        }
        break;
      case "area":
        action.to = position;
        break;
      case "pan":
        this.update({ camera: pan(this.view.camera, minus(at, action.last)) });
        action.last = at;
        break;
    }
    this.redraw();
  }

  pointerUp(pointer: number): void {
    const at = this.pointers.get(pointer);
    this.pointers.delete(pointer);
    const { action } = this;
    if (at === undefined || (action?.type === "pinch" && this.pointers.size > 0)) {
      return;
    }
    this.action = null;
    if (action?.type === "draw") {
      this.finishDrawing(action.shape);
    } else if (action?.type === "area") {
      this.selectArea(boxAround([action.from, action.to]));
    } else if (action === null && this.view.tool === "text") {
      this.openText(toBoard(this.view.camera, at));
    }
    this.endStep();
  }

  /** Drops what the pointer was doing, for example when the browser takes over. */
  pointerCancel(pointer: number): void {
    this.pointers.delete(pointer);
    this.cancel();
  }

  undo(): void {
    this.travel(() => this.history.undo());
  }

  redo(): void {
    this.travel(() => this.history.redo());
  }

  doubleClick(at: Point): void {
    if (this.view.tool === "select") {
      const shape = this.shapeAt(toBoard(this.view.camera, at));
      if (shape?.kind === "text") {
        this.openText(shape.position, shape.id);
      }
    }
  }

  wheel(at: Point, moved: Point, zooming: boolean): void {
    const { camera } = this.view;
    this.update({
      camera: zooming
        ? zoomAt(camera, at, Math.exp(-moved[1] / 300))
        : pan(camera, [-moved[0], -moved[1]]),
    });
  }

  zoom(at: Point, factor: number): void {
    this.update({ camera: zoomAt(this.view.camera, at, factor) });
  }

  selectAll(): void {
    this.setTool("select");
    this.update({ selected: new Set([...this.board.shapes].map((shape) => shape.id)) });
  }

  nudge(by: Point): void {
    for (const id of this.view.selected) {
      const shape = this.board.get(id);
      if (shape !== undefined) {
        this.change({ type: "edit", id, edit: { position: rounded(add(shape.position, by)) } });
      }
    }
    this.endStep();
  }

  removeSelected(): void {
    for (const id of this.view.selected) {
      this.change({ type: "remove", id });
    }
    this.endStep();
    this.update({ selected: new Set() });
  }

  escape(): void {
    this.cancel();
    this.update({ selected: new Set(), textInput: null });
  }

  typeText(text: string): void {
    const { textInput } = this.view;
    this.update({ textInput: textInput && { ...textInput, text } });
  }

  /** Puts the text being typed on the board. An empty one is removed. */
  finishText(): void {
    const { textInput } = this.view;
    if (textInput === null) {
      return;
    }
    const { id, position, color } = textInput;
    const text = textInput.text.trimEnd();
    if (id === null) {
      if (text !== "") {
        const shape: Shape = { kind: "text", id: crypto.randomUUID(), color, position, text };
        this.change({ type: "add", shape });
      }
    } else if (text === "") {
      this.change({ type: "remove", id });
    } else {
      this.change({ type: "edit", id, edit: { text, color } });
    }
    this.endStep();
    this.update({ textInput: null });
  }

  private openText(position: Point, id: string | null = null): void {
    const shape = id === null ? undefined : this.board.get(id);
    this.update({
      selected: new Set(),
      textInput: {
        id,
        position: rounded(position),
        color: shape?.color ?? this.view.color,
        text: shape?.kind === "text" ? shape.text : "",
      },
    });
  }

  private press(position: Point, adding: boolean): void {
    const shape = this.shapeAt(position);
    let { selected } = this.view;
    if (shape === undefined) {
      selected = adding ? selected : new Set();
      this.action = { type: "area", from: position, to: position };
    } else {
      if (!selected.has(shape.id)) {
        selected = new Set(adding ? [...selected, shape.id] : [shape.id]);
      } else if (adding) {
        selected = new Set([...selected].filter((id) => id !== shape.id));
      }
      const starts = new Map<string, Point>();
      for (const id of selected) {
        const start = this.board.get(id)?.position;
        if (start !== undefined) {
          starts.set(id, start);
        }
      }
      this.action = { type: "move", from: position, starts };
    }
    this.update({ selected });
  }

  private selectArea(area: Box): void {
    const inside = [...this.board.shapes].filter((shape) =>
      overlaps(area, boxOf(shape, this.measure)),
    );
    const { zoom } = this.view.camera;
    const size = Math.max(area.right - area.left, area.bottom - area.top);
    if (size * zoom >= CLICK) {
      const ids = inside.map((shape) => shape.id);
      this.update({ selected: new Set([...this.view.selected, ...ids]) });
    }
  }

  private finishDrawing(shape: Shape): void {
    const { zoom } = this.view.camera;
    if (shape.kind === "stroke") {
      const points = simplify(shape.points, 0.5 / zoom).map(rounded);
      const position = rounded(shape.position);
      // A very long line becomes several. Each starts where the one before it ends.
      for (let start = 0; start === 0 || start < points.length - 1; start += MAX_POINTS - 1) {
        const part = points.slice(start, start + MAX_POINTS);
        const id = start === 0 ? shape.id : crypto.randomUUID();
        this.change({ type: "add", shape: { ...shape, id, position, points: part } });
      }
    } else if (shape.kind !== "text" && Math.hypot(...shape.size) * zoom >= CLICK) {
      const figure: Figure = {
        ...shape,
        position: rounded(shape.position),
        size: rounded(shape.size),
      };
      this.change({ type: "add", shape: figure });
    }
  }

  private pinch(pointer: number, before: Point, at: Point): void {
    const other = [...this.pointers].find(([id]) => id !== pointer)?.[1];
    if (other !== undefined) {
      const distance = Math.hypot(...minus(before, other));
      const factor = distance === 0 ? 1 : Math.hypot(...minus(at, other)) / distance;
      const [dx, dy] = minus(at, before);
      const middle: Point = [(at[0] + other[0]) / 2, (at[1] + other[1]) / 2];
      const moved = pan(this.view.camera, [dx / 2, dy / 2]);
      this.update({ camera: zoomAt(moved, middle, factor) });
    }
  }

  private cancel(): void {
    this.action = null;
    this.endStep();
  }

  private travel(go: () => void): void {
    // Not in the middle of a drag, which is not a complete step yet.
    if (this.action === null && this.view.textInput === null) {
      go();
      this.showHistory();
      this.boardChanged();
    }
  }

  /** Everything changed since the last call can be undone together. */
  private endStep(): void {
    this.history.endStep();
    this.showHistory();
  }

  private showHistory(): void {
    this.update({ canUndo: this.history.canUndo, canRedo: this.history.canRedo });
  }

  private shapeAt(position: Point): Shape | undefined {
    return shapeAt(this.board.shapes, position, REACH / this.view.camera.zoom, this.measure);
  }

  private change(change: Change): void {
    this.history.apply(change);
  }

  private update(view: Partial<View>): void {
    this.view = { ...this.view, ...view };
    this.redraw();
  }
}

/** The shape being drawn, now that the pointer has reached `to`. */
function extended(shape: Shape, to: Point): Shape {
  const end = minus(to, shape.position);
  switch (shape.kind) {
    case "stroke":
      return { ...shape, points: [...shape.points, end] };
    case "text":
      return shape;
    default:
      return { ...shape, size: end };
  }
}

function add(a: Point, b: Point): Point {
  return [a[0] + b[0], a[1] + b[1]];
}

function minus(a: Point, b: Point): Point {
  return [a[0] - b[0], a[1] - b[1]];
}

/** A hundredth of a pixel is enough, and keeps messages short. */
function rounded(point: Point): Point {
  const [x = 0, y = 0] = point.map((value) =>
    Math.max(-MAX_COORDINATE, Math.min(MAX_COORDINATE, Math.round(value * 100) / 100)),
  );
  return [x, y];
}
