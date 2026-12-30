import { expect, test } from "vitest";
import { Board, type Shape } from "../src/shared/board.js";

const BOX: Shape = {
  kind: "rectangle",
  id: "a",
  color: "black",
  position: [0, 0],
  size: [10, 10],
};

test("edits to different parts of a shape are both kept", () => {
  const board = new Board();
  board.apply({ type: "add", shape: BOX });
  board.apply({ type: "edit", id: "a", edit: { position: [5, 5] } });
  board.apply({ type: "edit", id: "a", edit: { color: "red" } });
  expect(board.get("a")).toEqual({ ...BOX, position: [5, 5], color: "red" });
});

test("removing wins over a later edit", () => {
  const board = new Board();
  board.apply({ type: "add", shape: BOX });
  board.apply({ type: "remove", id: "a" });
  board.apply({ type: "edit", id: "a", edit: { color: "red" } });
  expect(board.size).toBe(0);
});

test("adding a shape twice changes nothing, and only text has text", () => {
  const board = new Board();
  board.apply({ type: "add", shape: BOX });
  board.apply({ type: "add", shape: { ...BOX, color: "red" } });
  board.apply({ type: "edit", id: "a", edit: { text: "no" } });
  expect([...board.shapes]).toEqual([BOX]);
});
