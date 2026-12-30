import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Allowance } from "../src/shared/allowance.js";
import type { Change } from "../src/shared/board.js";
import { BAD_MESSAGE, type FromBrowser, type FromServer, PING, SERVER_SPEED } from "../src/shared/messages.js";
import { Connection } from "../src/web/connection.js";
import type { Keeper, Kept } from "../src/web/keeper.js";

/** Stands in for the browser's WebSocket, so that the test decides what happens. */
class FakeSocket extends EventTarget {
  static all: FakeSocket[] = [];
  readonly sent: string[] = [];
  closed = false;

  constructor(readonly address: string) {
    super();
    FakeSocket.all.push(this);
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.closed = true;
  }

  receive(message: FromServer | string): void {
    const data = typeof message === "string" ? message : JSON.stringify(message);
    this.dispatchEvent(new MessageEvent("message", { data }));
  }

  drop(code = 1006): void {
    this.dispatchEvent(Object.assign(new Event("close"), { code }));
  }
}

const EMPTY: FromServer = { type: "board", shapes: [], last: 0 };
const ADD: Extract<Change, { type: "add" }> = {
  type: "add",
  shape: { kind: "rectangle", id: "a", position: [0, 0], size: [10, 10], color: "black" },
};

let saved: Kept | null;
let full: boolean;
let keeper: Keeper;
let connection: Connection;
const latest = () => FakeSocket.all.at(-1)!;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("WebSocket", FakeSocket);
  FakeSocket.all = [];
  saved = null;
  full = false;
  keeper = {
    name: "tab",
    kept: null,
    save: (kept) => {
      if (!full) {
        saved = kept;
      }
      return !full;
    },
  };
  connection = new Connection("ws://test", keeper, () => {});
});

afterEach(() => {
  connection.close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("a lost connection is opened again, and what was not confirmed is sent again", () => {
  latest().receive(EMPTY);
  connection.board.apply(ADD);
  vi.advanceTimersByTime(100);
  const [first] = FakeSocket.all;
  expect(first!.sent).toHaveLength(1);
  first!.drop();
  expect(connection.status).toBe("offline");
  vi.advanceTimersByTime(500);
  expect(FakeSocket.all).toHaveLength(2);
  latest().receive(EMPTY);
  vi.advanceTimersByTime(100);
  expect(connection.status).toBe("open");
  expect(latest().sent).toEqual(first!.sent);
});

test("it waits longer after each failure, but not for ever", () => {
  const waits = Array.from({ length: 20 }, () => {
    latest().drop();
    const start = Date.now();
    vi.advanceTimersToNextTimer();
    return Date.now() - start;
  });
  expect(FakeSocket.all).toHaveLength(21);
  expect(waits[0]).toBeLessThanOrEqual(500);
  expect(waits.at(-1)).toBeGreaterThanOrEqual(7_500);
  expect(Math.max(...waits)).toBeLessThanOrEqual(15_000);
});

test("a connection that died without a word is noticed", () => {
  latest().receive(EMPTY);
  vi.advanceTimersByTime(25_000);
  expect(latest().sent).toEqual([PING.question]);
  latest().receive(PING.answer);
  vi.advanceTimersByTime(24_000);
  expect(connection.status).toBe("open");
  vi.advanceTimersByTime(1_000 + 10_000);
  expect(connection.status).toBe("offline");
});

test("unconfirmed changes are kept until the server has them", () => {
  latest().receive(EMPTY);
  connection.board.apply(ADD);
  vi.advanceTimersByTime(300);
  expect(saved).toEqual({ lastNumber: 1, pending: [{ number: 1, change: ADD }] });
  latest().receive({ type: "changes", changes: [{ number: 1, change: ADD }] });
  expect(saved).toBeNull();
});

test("the pointer is only sent when someone is there to see it", () => {
  latest().receive(EMPTY);
  connection.pointTo([1, 1]);
  vi.advanceTimersByTime(1_000);
  expect(latest().sent).toEqual([]);
  latest().receive({ type: "people", people: [{ id: "p", name: "Asha", color: "blue" }] });
  vi.advanceTimersByTime(100);
  for (let x = 0; x < 50; x++) {
    connection.pointTo([x, 0]);
    vi.advanceTimersByTime(10);
  }
  vi.advanceTimersByTime(100);
  const sent = latest().sent.map((each) => JSON.parse(each) as FromBrowser);
  expect(sent[0], "who has just come sees it").toEqual({ type: "cursor", position: [1, 1] });
  expect(sent.at(-1)).toEqual({ type: "cursor", position: [49, 0] });
  expect(sent.length, "ten times a second").toBeLessThanOrEqual(8);
  latest().drop();
  expect(connection.others.list).toEqual([]);
});

test("many changes are sent at the speed that the server allows", () => {
  latest().receive(EMPTY);
  const server = new Allowance(SERVER_SPEED.max, SERVER_SPEED.perSecond);
  for (let i = 0; i < 500; i++) {
    connection.board.apply({ type: "add", shape: { ...ADD.shape, id: `${i}` } });
  }
  let sent = 0;
  for (let tenths = 0; tenths < 150; tenths++) {
    vi.advanceTimersByTime(100);
    for (const each of latest().sent.splice(0)) {
      const message = JSON.parse(each) as FromBrowser;
      const { length } = message.type === "changes" ? message.changes : [];
      expect(server.take(length)).toBe(true);
      sent += length;
    }
    if (tenths === 1) {
      expect(sent, "the first ones go at once").toBeGreaterThanOrEqual(200);
    }
  }
  expect(sent).toBe(500);
});

test("what does not fit on a full board is taken back", () => {
  latest().receive(EMPTY);
  connection.board.apply(ADD);
  vi.advanceTimersByTime(300);
  latest().receive({ type: "full", last: 1 });
  expect(connection.board.get("a")).toBeUndefined();
  expect(connection.full).toBe(true);
  expect(saved).toBeNull();
});

test("it tries again when too many people are there", () => {
  latest().receive({ type: "crowded" });
  expect(connection.status).toBe("crowded");
  vi.advanceTimersByTime(500);
  latest().receive(EMPTY);
  expect(connection.status).toBe("open");
});

test("it says so if changes cannot be kept", () => {
  full = true;
  latest().drop();
  connection.board.apply(ADD);
  vi.advanceTimersByTime(300);
  expect(connection.kept).toBe(false);
});

test("a change that the server refuses is not sent for ever", () => {
  latest().receive(EMPTY);
  connection.board.apply(ADD);
  vi.advanceTimersByTime(300);
  latest().drop(BAD_MESSAGE);
  vi.advanceTimersByTime(60_000);
  expect(connection.status).toBe("refused");
  expect(FakeSocket.all).toHaveLength(1);
  expect(saved).toBeNull();
});
