import { afterAll, beforeAll, expect, test } from "vitest";
import type { Change, Shape } from "../src/shared/board.js";
import { BAD_MESSAGE, type FromServer, PING } from "../src/shared/messages.js";
import { Site } from "./site.js";

let site: Site;

beforeAll(async () => {
  site = await Site.start();
}, 60_000);

afterAll(() => site.stop());

const BOX: Shape = { kind: "rectangle", id: "a", color: "black", position: [0, 0], size: [9, 9] };

/** A browser without a page. */
class Client {
  private readonly messages: (FromServer | string)[] = [];
  private wake: () => void = () => {};
  private lastNumber = 0;
  readonly closed: Promise<number>;

  constructor(
    id: string,
    name: string = crypto.randomUUID(),
    private readonly socket = new WebSocket(
      `${site.address.replace("http", "ws")}/api/boards/${id}/live?name=${name}`,
    ),
  ) {
    socket.addEventListener("message", ({ data }) => {
      this.messages.push(data === PING.answer ? data : (JSON.parse(data as string) as FromServer));
      this.wake();
    });
    this.closed = new Promise((resolve) => {
      socket.addEventListener("close", ({ code }) => resolve(code));
    });
  }

  async next(): Promise<FromServer | string> {
    while (this.messages.length === 0) {
      await new Promise<void>((resolve) => (this.wake = resolve));
    }
    return this.messages.shift()!;
  }

  send(...changes: Change[]): void {
    this.sendFrom(this.lastNumber + 1, ...changes);
  }

  sendFrom(first: number, ...changes: Change[]): void {
    const numbered = changes.map((change, i) => ({ number: first + i, change }));
    this.lastNumber = first + changes.length - 1;
    this.sendText(JSON.stringify({ type: "changes", changes: numbered }));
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
    expect(await client.next()).toEqual({ type: "board", shapes: [], last: 0 });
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
    last: 0,
    // Still the lowest one, although it was changed last.
    shapes: [{ ...BOX, color: "red" }, { ...BOX, id: "c" }],
  });
  after.close();
});

test("changes that are sent again are applied once, also after a restart", async () => {
  const id = await site.createBoard();
  const first = new Client(id, "tab");
  const other = new Client(id);
  await Promise.all([first.next(), other.next()]);
  first.send({ type: "add", shape: BOX });
  await other.next();
  first.close();
  other.send({ type: "remove", id: "a" });
  await other.next();
  await site.restart();

  // The tab never heard that its first change had arrived.
  const again = new Client(id, "tab");
  expect(await again.next()).toEqual({ type: "board", shapes: [], last: 1 });
  again.sendFrom(1, { type: "add", shape: BOX }, { type: "add", shape: { ...BOX, id: "b" } });
  expect(await again.next()).toEqual({
    type: "changes",
    changes: [{ by: "tab", number: 2, change: { type: "add", shape: { ...BOX, id: "b" } } }],
  });
  again.close();
});

test("a connection can be checked", async () => {
  const client = new Client(await site.createBoard());
  await client.next();
  client.sendText(PING.question);
  expect(await client.next()).toBe(PING.answer);
  client.close();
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
  return JSON.stringify({ type: "changes", changes: [{ number: 1, change }] });
}
