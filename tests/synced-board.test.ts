import { describe, expect, test } from "vitest";
import { Board, type Change, COLORS, type Shape } from "../src/shared/board.js";
import { MAX_MESSAGE, type NumberedChange } from "../src/shared/messages.js";
import type { Kept } from "../src/web/keeper.js";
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
  board.load([box("a")], 0);
  board.apply(paint("a", "red"));
  board.apply(add("b"));
  expect([...board.shapes].map(({ id, color }) => [id, color])).toEqual([
    ["a", "red"],
    ["b", "black"],
  ]);
});

test("someone else's change does not move a shape that the user is dragging", () => {
  const board = new SyncedBoard();
  board.load([box("a")], 0);
  board.apply(move("a", 50));
  const mine = board.takeUnsent(200);
  board.receive([
    { change: move("a", 10) },
    { change: paint("a", "red") },
  ]);
  expect(board.get("a")).toMatchObject({ position: [50, 0], color: "red" });
  board.receive(mine);
  expect(board.get("a")).toMatchObject({ position: [50, 0], color: "red" });
});

test("a shape that someone else removed is gone, whatever the user does with it", () => {
  const board = new SyncedBoard();
  board.load([box("a")], 0);
  board.apply(move("a", 50));
  board.receive([{ change: remove("a") }]);
  expect(board.get("a")).toBeUndefined();
  expect([...board.shapes]).toEqual([]);
});

test("dragging sends the last place only, but never changes what is already sent", () => {
  const board = new SyncedBoard();
  board.apply(add("a"));
  board.apply(move("a", 1));
  board.apply(paint("a", "red"));
  expect(board.takeUnsent(200).map(({ change }) => change)).toEqual([
    { type: "add", shape: { ...box("a"), position: [1, 0], color: "red" } },
  ]);
  board.apply(move("a", 2));
  board.apply(move("a", 3));
  expect(board.takeUnsent(200).map(({ change }) => change)).toEqual([move("a", 3)]);
  expect(board.takeUnsent(200)).toEqual([]);
});

test("after connecting again, only what the server does not have is sent", () => {
  const board = new SyncedBoard();
  board.apply(add("a"));
  board.takeUnsent(200);
  board.apply(add("b"));
  board.takeUnsent(200);
  // The server got the first one, but the connection was lost before it could say so.
  // Someone else has removed that shape since.
  board.load([], 1);
  expect([...board.shapes].map(({ id }) => id)).toEqual(["b"]);
  // The second one may still arrive over the old connection, so it must stay as it is.
  board.apply(move("b", 5));
  expect(board.takeUnsent(200)).toEqual([
    { number: 2, change: add("b") },
    { number: 3, change: move("b", 5) },
  ]);
});

test("big changes are spread over several messages", () => {
  const board = new SyncedBoard();
  const text = "x".repeat(5_000);
  for (let i = 0; i < 100; i++) {
    board.apply({
      type: "add",
      shape: { kind: "text", id: `${i}`, color: "black", position: [0, 0], text },
    });
  }
  const sizes = [];
  while (board.hasUnsent) {
    const changes = board.takeUnsent(200);
    expect(JSON.stringify(changes).length).toBeLessThan(MAX_MESSAGE);
    sizes.push(changes.length);
  }
  expect(sizes.length).toBeGreaterThan(1);
  expect(sizes.reduce((a, b) => a + b)).toBe(100);
});

/** Repeatable random numbers, so that a failure can be repeated from its seed. */
function randomFrom(seed: number): (below: number) => number {
  return (below) => {
    seed = (seed * 48_271) % 2_147_483_647;
    return seed % below;
  };
}

/** Does what the board server does, without a network or storage. */
class TestServer {
  readonly board = new Board();
  readonly last = new Map<string, number>();
  readonly tabs: TestTab[] = [];

  receive(by: string, changes: NumberedChange[]): void {
    const confirmed: NumberedChange[] = [];
    for (const { number, change } of changes) {
      if (number > (this.last.get(by) ?? 0)) {
        this.board.apply(change);
        this.last.set(by, number);
        confirmed.push({ number, change });
      }
    }
    for (const tab of this.tabs.filter(({ connected }) => connected)) {
      const seen = tab.name === by ? confirmed : confirmed.map(({ change }) => ({ change }));
      tab.incoming.push(() => tab.board.receive(seen));
    }
  }
}

let names = 0;

/** A browser tab with a slow and unreliable connection. */
class TestTab {
  name = `tab${++names}`;
  board = new SyncedBoard();
  connected = false;
  /** What the server has sent and the tab has not read yet. */
  incoming: (() => void)[] = [];
  /** What the tab has sent and the server has not read yet. */
  outgoing: (() => void)[] = [];
  /** The same, from connections that the tab has already given up. */
  late: (() => void)[] = [];

  constructor(private readonly server: TestServer) {}

  connect(): void {
    if (!this.connected) {
      this.connected = true;
      const shapes = [...this.server.board.shapes];
      const last = this.server.last.get(this.name) ?? 0;
      this.incoming = [() => this.start(shapes, last)];
    }
  }

  private start(shapes: Shape[], last: number): void {
    this.started = true;
    this.board.load(shapes, last);
  }

  private started = false;

  send(): void {
    if (this.started) {
      const { name } = this;
      const changes = this.board.takeUnsent(200);
      if (changes.length > 0) {
        this.outgoing.push(() => this.server.receive(name, changes));
      }
    }
  }

  /** Of what is under way, the server gets the first `arriving` messages, but later. */
  disconnect(arriving: number): void {
    this.late.push(...this.outgoing.slice(0, arriving));
    this.connected = this.started = false;
    this.incoming = [];
    this.outgoing = [];
  }

  /** Closes the tab and opens a new one, which finds what was kept. */
  reopen(): void {
    // As it is written to the browser's storage.
    const kept = JSON.parse(JSON.stringify(this.board.unconfirmed)) as Kept | null;
    if (kept === null) {
      this.name = `tab${++names}`;
    }
    this.board = new SyncedBoard(undefined, kept);
  }
}

describe("many users with bad connections", () => {
  test.each(Array.from({ length: 500 }, (_, i) => i + 1))("end with the same board (%i)", (seed) => {
    const random = randomFrom(seed);
    const server = new TestServer();
    server.tabs.push(...Array.from({ length: 4 }, () => new TestTab(server)));
    const added = new Set<string>();
    const removed = new Set<string>();

    const act = ({ board }: TestTab): void => {
      const all = [...board.shapes];
      const id = all[random(all.length || 1)]?.id;
      const kind = random(10);
      if (id === undefined || kind < 3) {
        const shape = `shape${added.size}`;
        added.add(shape);
        board.apply(add(shape));
      } else if (kind < 6) {
        board.apply(move(id, random(1_000)));
      } else if (kind < 9) {
        board.apply(paint(id, COLORS[random(COLORS.length)]!));
      } else {
        removed.add(id);
        board.apply(remove(id));
      }
    };

    for (let step = 0; step < 600; step++) {
      const tab = server.tabs[random(server.tabs.length)]!;
      const choice = random(20);
      if (choice < 5) {
        act(tab);
      } else if (choice < 9) {
        tab.send();
      } else if (choice < 13) {
        tab.outgoing.shift()?.();
      } else if (choice < 17) {
        tab.incoming.shift()?.();
      } else if (choice < 18) {
        tab.connect();
      } else if (choice < 19) {
        tab.late.shift()?.();
      } else {
        tab.disconnect(random(tab.outgoing.length + 1));
        if (random(3) === 0) {
          tab.reopen();
        }
      }
    }

    // Everything arrives in the end, and everyone is connected again.
    const settle = (): void => {
      server.tabs.forEach((tab) => {
        while (tab.incoming.length > 0) tab.incoming.shift()!();
        tab.send();
        while (tab.outgoing.length > 0) tab.outgoing.shift()!();
      });
    };
    server.tabs.forEach((tab) => {
      tab.connect();
      while (tab.late.length > 0) tab.late.shift()!();
    });
    for (let i = 0; i < 3; i++) {
      settle();
    }

    const shapes = [...server.board.shapes];
    for (const tab of server.tabs) {
      // The order counts too: it decides which shape is on top.
      expect([...tab.board.shapes]).toEqual(shapes);
      expect(tab.board.unconfirmed, "nothing is left to send").toBeNull();
    }
    // Nothing is lost, and nothing that was removed has come back.
    const expected = [...added].filter((id) => !removed.has(id)).sort();
    expect(shapes.map(({ id }) => id).sort()).toEqual(expected);
  });
});
