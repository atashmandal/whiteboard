import { describe, expect, test } from "vitest";
import { Board, type Change, COLORS, type Shape } from "../src/shared/board.js";
import type { NamedChange } from "../src/shared/messages.js";
import { SyncedBoard } from "../src/web/synced-board.js";

function box(id: string): Shape {
  return { kind: "rectangle", id, color: "black", position: [0, 0], size: [10, 10] };
}

const add = (id: string): Change => ({ type: "add", shape: box(id) });
const paint = (id: string, color: Shape["color"]): Change => ({ type: "edit", id, edit: { color } });
const move = (id: string, x: number): Change => ({ type: "edit", id, edit: { position: [x, 0] } });
const remove = (id: string): Change => ({ type: "remove", id });

test("the user's own changes show at once", () => {
  const board = new SyncedBoard();
  board.load([box("a")]);
  board.apply(paint("a", "red"));
  board.apply(add("b"));
  expect([...board.shapes].map(({ id, color }) => [id, color])).toEqual([
    ["a", "red"],
    ["b", "black"],
  ]);
});

test("someone else's change does not move a shape that the user is dragging", () => {
  const board = new SyncedBoard();
  board.load([box("a")]);
  board.apply(move("a", 50));
  const mine = board.takeUnsent();
  board.receive([
    { id: "other-1", change: move("a", 10) },
    { id: "other-2", change: paint("a", "red") },
  ]);
  expect(board.get("a")).toMatchObject({ position: [50, 0], color: "red" });
  board.receive(mine);
  expect(board.get("a")).toMatchObject({ position: [50, 0], color: "red" });
});

test("a shape that someone else removed is gone, whatever the user does with it", () => {
  const board = new SyncedBoard();
  board.load([box("a")]);
  board.apply(move("a", 50));
  board.receive([{ id: "other-1", change: remove("a") }]);
  expect(board.get("a")).toBeUndefined();
  expect([...board.shapes]).toEqual([]);
});

test("dragging sends the last place only, but never changes what is already sent", () => {
  const board = new SyncedBoard();
  board.apply(add("a"));
  board.apply(move("a", 1));
  board.apply(paint("a", "red"));
  expect(board.takeUnsent().map(({ change }) => change)).toEqual([
    { type: "add", shape: { ...box("a"), position: [1, 0], color: "red" } },
  ]);
  board.apply(move("a", 2));
  board.apply(move("a", 3));
  expect(board.takeUnsent().map(({ change }) => change)).toEqual([move("a", 3)]);
  expect(board.takeUnsent()).toEqual([]);
});

/** Repeatable random numbers, so that a failure can be repeated from its seed. */
function randomFrom(seed: number): (below: number) => number {
  return (below) => {
    seed = (seed * 48_271) % 2_147_483_647;
    return seed % below;
  };
}

describe("many users", () => {
  test.each(Array.from({ length: 300 }, (_, i) => i + 1))("end with the same board (%i)", (seed) => {
    const random = randomFrom(seed);
    const server = new Board();
    const users = Array.from({ length: 4 }, (_, i) => ({
      board: new SyncedBoard(undefined, `user${i}`),
      toServer: [] as NamedChange[][],
      toUser: [] as NamedChange[][],
    }));
    let shapes = 0;

    // Messages wait for a random time, but those of one connection stay in order.
    const deliverOne = (user: (typeof users)[number]): void => {
      const sent = user.toServer.shift();
      if (sent !== undefined) {
        sent.forEach(({ change }) => server.apply(change));
        users.forEach((each) => each.toUser.push(sent));
      }
    };
    const act = ({ board }: (typeof users)[number]): void => {
      const all = [...board.shapes];
      const id = all[random(all.length || 1)]?.id;
      const kind = random(10);
      if (id === undefined || kind < 3) {
        board.apply(add(`shape${++shapes}`));
      } else if (kind < 6) {
        board.apply(move(id, random(1_000)));
      } else if (kind < 9) {
        board.apply(paint(id, COLORS[random(COLORS.length)]!));
      } else {
        board.apply(remove(id));
      }
    };

    for (let step = 0; step < 400; step++) {
      const user = users[random(users.length)]!;
      switch (random(4)) {
        case 0:
          act(user);
          break;
        case 1: {
          const changes = user.board.takeUnsent();
          if (changes.length > 0) {
            user.toServer.push(changes);
          }
          break;
        }
        case 2:
          deliverOne(user);
          break;
        case 3:
          user.board.receive(user.toUser.shift() ?? []);
          break;
      }
    }
    for (const user of users) {
      user.toServer.push(user.board.takeUnsent());
      while (user.toServer.length > 0) {
        deliverOne(user);
      }
    }
    for (const user of users) {
      user.toUser.forEach((changes) => user.board.receive(changes));
      // The order counts too: it decides which shape is on top.
      expect([...user.board.shapes]).toEqual([...server.shapes]);
    }
    expect(shapes).toBeGreaterThan(5);
  });
});
