import { beforeEach, describe, expect, test } from "vitest";
import { Board, type Change, type Point, type Shape } from "../src/shared/board.js";
import { toBoard, toScreen, zoomAt } from "../src/web/camera.js";
import { Editor, type Tool } from "../src/web/editor.js";
import { simplify } from "../src/web/geometry.js";

let board: Board;
let editor: Editor;
let changes: Change[];

beforeEach(() => {
  changes = [];
  board = new (class extends Board {
    override apply(change: Change): void {
      super.apply(change);
      changes.push(change);
    }
  })();
  editor = new Editor(board, (text) => [text.length * 10, 30]);
});

function drag(points: Point[], options?: { adding?: boolean; panning?: boolean }): void {
  editor.pointerDown(1, points[0]!, options);
  points.slice(1).forEach((point) => editor.pointerMove(1, point));
  editor.pointerUp(1);
}

function drawn(tool: Tool, ...points: Point[]): Shape {
  editor.setTool(tool);
  drag(points);
  return [...board.shapes].at(-1)!;
}

const selected = (): string[] => [...editor.view.selected];

describe("drawing", () => {
  test("a shape in any direction", () => {
    expect(drawn("rectangle", [100, 100], [40, 160])).toMatchObject({
      kind: "rectangle",
      color: "black",
      position: [100, 100],
      size: [-60, 60],
    });
  });

  test("a line, without the points that do not matter", () => {
    const line = drawn("pen", [10, 10], [20, 10], [30, 10], [40, 10], [40, 50]);
    expect(line).toMatchObject({
      position: [10, 10],
      points: [[0, 0], [30, 0], [30, 40]],
    });
  });

  test("a click with the pen is a dot, but a click with a shape is nothing", () => {
    drawn("pen", [5, 5]);
    drawn("ellipse", [5, 5], [6, 6]);
    expect(board.size).toBe(1);
  });

  test("the place on the board, when zoomed and moved", () => {
    editor.zoom([0, 0], 2);
    editor.wheel([0, 0], [100, 40], false);
    expect(drawn("arrow", [0, 0], [20, 20])).toMatchObject({ position: [50, 20], size: [10, 10] });
  });

  test("every change is reported, so that others can be told", () => {
    const { id } = drawn("rectangle", [0, 0], [50, 50]);
    editor.setTool("select");
    drag([[0, 20], [10, 20]]);
    editor.setColor("red");
    editor.removeSelected();
    expect(changes.map((change) => change.type)).toEqual(["add", "edit", "edit", "remove"]);
    const copy = new Board();
    changes.slice(0, 3).forEach((change) => copy.apply(change));
    expect(copy.get(id)).toMatchObject({ position: [10, 0], color: "red" });
  });
});

describe("selecting", () => {
  test("a line inside a rectangle can be reached", () => {
    const line = drawn("pen", [50, 50], [70, 50]);
    const around = drawn("rectangle", [0, 0], [100, 100]);
    editor.setTool("select");
    drag([[60, 52]]);
    expect(selected()).toEqual([line.id]);
    drag([[20, 80]]);
    expect(selected()).toEqual([around.id]);
    drag([[300, 300]]);
    expect(selected()).toEqual([]);
  });

  test("with shift and by dragging an area", () => {
    const a = drawn("rectangle", [0, 0], [20, 20]);
    const b = drawn("rectangle", [100, 0], [120, 20]);
    editor.setTool("select");
    drag([[10, 10]]);
    drag([[110, 10]], { adding: true });
    expect(selected()).toEqual([a.id, b.id]);
    drag([[10, 10]], { adding: true });
    expect(selected()).toEqual([b.id]);
    drag([[-10, 40], [50, 5]]);
    expect(selected()).toEqual([a.id]);
  });

  test("moving several shapes together, then with the keyboard", () => {
    const a = drawn("rectangle", [0, 0], [20, 20]);
    const b = drawn("rectangle", [100, 0], [120, 20]);
    editor.selectAll();
    drag([[10, 10], [15, 15], [30, 20]]);
    editor.nudge([1, 0]);
    expect(board.get(a.id)?.position).toEqual([21, 10]);
    expect(board.get(b.id)?.position).toEqual([121, 10]);
  });

  test("a shape that someone else removes while it is moved stays removed", () => {
    const { id } = drawn("rectangle", [0, 0], [20, 20]);
    editor.setTool("select");
    editor.pointerDown(1, [10, 10]);
    board.apply({ type: "remove", id });
    editor.boardChanged();
    expect(selected()).toEqual([]);
    editor.pointerMove(1, [50, 50]);
    editor.pointerUp(1);
    expect(board.size).toBe(0);
  });
});

describe("text", () => {
  test("is written, changed and removed when empty", () => {
    editor.setTool("text");
    drag([[10, 10]]);
    editor.typeText("Hello\n");
    editor.setTool("select");
    const [text] = board.shapes;
    expect(text).toMatchObject({ kind: "text", text: "Hello", position: [10, 10] });

    editor.doubleClick([20, 20]);
    expect(editor.view.textInput?.text).toBe("Hello");
    editor.setColor("green");
    editor.typeText("Bye");
    editor.finishText();
    expect(board.get(text!.id)).toMatchObject({ text: "Bye", color: "green" });

    editor.doubleClick([20, 20]);
    editor.typeText(" ");
    editor.finishText();
    expect(board.size).toBe(0);
  });

  test("escape keeps the board as it was", () => {
    editor.setTool("text");
    drag([[10, 10]]);
    editor.typeText("Hello");
    editor.escape();
    expect(changes).toEqual([]);
  });
});

describe("undo and redo", () => {
  test("a whole drag of several shapes is one step", () => {
    const a = drawn("rectangle", [0, 0], [20, 20]);
    const b = drawn("rectangle", [100, 0], [120, 20]);
    editor.selectAll();
    drag([[10, 10], [15, 15], [30, 20]]);
    editor.setColor("red");
    editor.undo();
    expect(board.get(a.id)).toMatchObject({ color: "black", position: [20, 10] });
    editor.undo();
    expect([...board.shapes]).toEqual([a, b]);
    editor.redo();
    editor.redo();
    expect(board.get(b.id)).toMatchObject({ color: "red", position: [120, 10] });
    expect(editor.view).toMatchObject({ canUndo: true, canRedo: false });
  });

  test("removed shapes and text come back", () => {
    const line = drawn("pen", [0, 0], [50, 50]);
    editor.selectAll();
    editor.removeSelected();
    editor.undo();
    expect([...board.shapes]).toEqual([line]);
    editor.undo();
    expect(board.size).toBe(0);
    expect(editor.view.canUndo).toBe(false);
    editor.redo();
    expect([...board.shapes]).toEqual([line]);
  });

  test("a new change ends what can be repeated", () => {
    drawn("pen", [0, 0], [50, 50]);
    editor.undo();
    drawn("pen", [9, 9], [50, 50]);
    editor.redo();
    expect(board.size).toBe(1);
  });

  test("what someone else did later is left alone", () => {
    const { id } = drawn("rectangle", [0, 0], [20, 20]);
    editor.selectAll();
    drag([[10, 10], [20, 20]]);
    editor.setColor("red");
    board.apply({ type: "edit", id, edit: { position: [500, 500] } });
    editor.undo();
    expect(board.get(id)).toMatchObject({ color: "black", position: [500, 500] });
    // Their move is newer than the user's, so the next step to undo is the drawing.
    editor.undo();
    expect(board.size).toBe(0);
  });

  test("a shape that someone else removed does not come back", () => {
    const { id } = drawn("rectangle", [0, 0], [20, 20]);
    editor.selectAll();
    editor.setColor("red");
    board.apply({ type: "remove", id });
    editor.undo();
    expect(board.size).toBe(0);
  });

  test("nothing happens in the middle of a drag", () => {
    const { id } = drawn("rectangle", [0, 0], [20, 20]);
    editor.setTool("select");
    editor.pointerDown(1, [10, 10]);
    editor.pointerMove(1, [20, 20]);
    editor.undo();
    editor.pointerUp(1);
    expect(board.get(id)?.position).toEqual([10, 10]);
    editor.undo();
    expect(board.get(id)?.position).toEqual([0, 0]);
  });
});

describe("two fingers", () => {
  test("zoom and move, and draw nothing", () => {
    editor.pointerDown(1, [100, 100]);
    editor.pointerMove(1, [110, 100]);
    editor.pointerDown(2, [210, 100]);
    const under = toBoard(editor.view.camera, [210, 100]);
    editor.pointerMove(2, [310, 100]);
    editor.pointerUp(1);
    editor.pointerMove(2, [400, 400]);
    editor.pointerUp(2);
    expect(board.size).toBe(0);
    expect(editor.view.camera.zoom).toBeCloseTo(2);
    const [x, y] = toScreen(editor.view.camera, under);
    expect(x).toBeCloseTo(310);
    expect(y).toBeCloseTo(100);
    drag([[0, 0], [50, 50]]);
    expect(board.size, "one finger draws again").toBe(1);
  });
});

test("zooming keeps the place under the pointer and has limits", () => {
  let camera = editor.view.camera;
  const place = toBoard(camera, [300, 200]);
  for (let i = 0; i < 50; i++) {
    camera = zoomAt(camera, [300, 200], 1.3);
  }
  expect(camera.zoom).toBe(8);
  expect(toBoard(camera, [300, 200])[0]).toBeCloseTo(place[0]);
});

test("a simplified line stays close to the original, even when it is very long", () => {
  const wave = Array.from({ length: 20_000 }, (_, i): Point => [i / 10, Math.sin(i / 100) * 50]);
  const short = simplify(wave, 0.5);
  expect(short.length).toBeLessThan(1_000);
  expect(short[0]).toEqual(wave[0]);
  expect(short.at(-1)).toEqual(wave.at(-1));
  let next = 1;
  for (const [x, y] of wave) {
    while (short[next]![0] < x) next++;
    const [ax, ay] = short[next - 1]!;
    const [bx, by] = short[next]!;
    const line = ay + ((by - ay) * (x - ax)) / (bx - ax);
    // Measured straight up, which is more than the real distance on steep parts.
    expect(Math.abs(line - y)).toBeLessThan(3);
  }
});
