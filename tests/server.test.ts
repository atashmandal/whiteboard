import { afterAll, beforeAll, expect, test } from "vitest";
import type { Change, Shape } from "../src/shared/board.js";
import { BAD_MESSAGE, type FromServer } from "../src/shared/messages.js";
import { Site } from "./site.js";

let site: Site;

beforeAll(async () => {
  site = await Site.start();
}, 60_000);

afterAll(() => site.stop());

const BOX: Shape = { kind: "rectangle", id: "a", color: "black", position: [0, 0], size: [9, 9] };

/** A browser without a page. */
class Client {
  private readonly messages: FromServer[] = [];
  private wake: () => void = () => {};
  readonly closed: Promise<number>;

  constructor(
    id: string,
    private readonly socket = new WebSocket(
      `${site.address.replace("http", "ws")}/api/boards/${id}/live`,
    ),
  ) {
    socket.addEventListener("message", ({ data }) => {
      this.messages.push(JSON.parse(data as string) as FromServer);
      this.wake();
    });
    this.closed = new Promise((resolve) => {
      socket.addEventListener("close", ({ code }) => resolve(code));
    });
  }

  async next(): Promise<FromServer> {
    while (this.messages.length === 0) {
      await new Promise<void>((resolve) => (this.wake = resolve));
    }
    return this.messages.shift()!;
  }

  send(...changes: Change[]): void {
    const named = changes.map((change, i) => ({ id: `c${i}`, change }));
    this.sendText(JSON.stringify({ type: "changes", changes: named }));
  }

  sendText(text: string): void {
    this.socket.send(text);
  }

  close(): void {
    this.socket.close();
  }
}

test("everyone on a board gets the changes in the same order, but other boards do not", async () => {
  const id = await site.createBoard();
  const [a, b, elsewhere] = [new Client(id), new Client(id), new Client(await site.createBoard())];
  for (const client of [a, b, elsewhere]) {
    expect(await client.next()).toEqual({ type: "board", shapes: [] });
  }
  a.send({ type: "add", shape: BOX });
  b.send({ type: "add", shape: { ...BOX, id: "b" } });
  const seen = [await a.next(), await a.next()];
  expect([await b.next(), await b.next()]).toEqual(seen);

  elsewhere.send({ type: "remove", id: "x" });
  expect(await elsewhere.next(), "the first change it hears of is its own").toMatchObject({
    changes: [{ change: { type: "remove", id: "x" } }],
  });
  [a, b, elsewhere].forEach((client) => client.close());
});

test("a board is still there after the server restarts", async () => {
  const id = await site.createBoard();
  const before = new Client(id);
  await before.next();
  before.send(
    { type: "add", shape: BOX },
    { type: "add", shape: { ...BOX, id: "b" } },
    { type: "add", shape: { ...BOX, id: "c" } },
    { type: "edit", id: "a", edit: { color: "red" } },
    { type: "remove", id: "b" },
  );
  await before.next();
  before.close();
  await site.restart();
  const after = new Client(id);
  expect(await after.next()).toEqual({
    type: "board",
    // Still the lowest one, although it was changed last.
    shapes: [{ ...BOX, color: "red" }, { ...BOX, id: "c" }],
  });
  after.close();
});

test("a board that nobody created does not exist", async () => {
  const client = new Client("A".repeat(22));
  expect(await client.next()).toEqual({ type: "missing" });
  client.send({ type: "add", shape: BOX });
  expect(await client.closed, "nothing can be added to it").toBe(BAD_MESSAGE);
  expect((await fetch(`${site.address}/api/boards/short/live`)).status).toBe(404);
  expect((await fetch(`${site.address}/api/boards`)).status).toBe(404);
});

test.each([
  ["not JSON", "{"],
  ["an unknown type", '{"type":"hello"}'],
  ["no changes", '{"type":"changes","changes":[]}'],
  ["an unknown part", message({ type: "add", shape: { ...BOX, extra: 1 } })],
  ["an unknown colour", message({ type: "edit", id: "a", edit: { color: "url(x)" } })],
  ["a huge position", message({ type: "edit", id: "a", edit: { position: [1e300, 0] } })],
  ["too much text", message({ type: "edit", id: "a", edit: { text: "x".repeat(5_001) } })],
])("a message with %s is refused", async (_name, text) => {
  const id = await site.createBoard();
  const [bad, good] = [new Client(id), new Client(id)];
  await good.next();
  bad.sendText(text);
  expect(await bad.closed).toBe(BAD_MESSAGE);
  good.send({ type: "add", shape: BOX });
  expect(await good.next(), "others are not affected").toMatchObject({ type: "changes" });
  good.close();
});

function message(change: object): string {
  return JSON.stringify({ type: "changes", changes: [{ id: "c", change }] });
}
