import { afterAll, beforeAll, expect, test } from "vitest";
import type { Change, Shape } from "../src/shared/board.js";
import { BAD_MESSAGE, type FromServer, MAX_PEOPLE, PING, TOO_FAST } from "../src/shared/messages.js";
import { Site } from "./site.js";

let site: Site;

beforeAll(async () => {
  site = await Site.start();
}, 60_000);

afterAll(() => site?.stop());

const BOX: Shape = { kind: "rectangle", id: "a", color: "black", position: [0, 0], size: [9, 9] };

/** A browser without a page. */
class Client {
  private readonly messages: (FromServer | string)[] = [];
  private wake: () => void = () => {};
  private lastNumber = 0;
  readonly closed: Promise<number>;

  constructor(
    id: string,
    tab: string = crypto.randomUUID(),
    private readonly socket = new WebSocket(
      `${site.address.replace("http", "ws")}/api/boards/${id}/live?tab=${tab}`,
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
  const changes = async (client: Client): Promise<unknown[]> =>
    [await client.next(), await client.next()].map(
      (each) => typeof each === "object" && each.type === "changes" && each.changes[0]?.change,
    );
  const seen = await changes(a);
  expect(seen).toHaveLength(2);
  expect(await changes(b)).toEqual(seen);

  elsewhere.send({ type: "remove", id: "x" });
  expect(await elsewhere.next(), "the first change it hears of is its own").toMatchObject({
    changes: [{ change: { type: "remove", id: "x" } }],
  });
  [a, b, elsewhere].forEach((client) => client.close());
});

test("shapes stay in order when the highest one is replaced", async () => {
  const id = await site.createBoard();
  const client = new Client(id);
  await client.next();
  for (const each of ["a", "b"]) {
    client.send({ type: "add", shape: { ...BOX, id: each } });
  }
  client.send({ type: "remove", id: "b" });
  client.send({ type: "add", shape: { ...BOX, id: "c" } }, { type: "remove", id: "a" });
  client.send({ type: "add", shape: { ...BOX, id: "a" } });
  for (let i = 0; i < 5; i++) {
    await client.next();
  }
  client.close();
  await site.restart();
  const later = new Client(id);
  expect(await later.next()).toMatchObject({ shapes: [{ id: "c" }, { id: "a" }] });
  later.close();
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
    changes: [{ number: 2, change: { type: "add", shape: { ...BOX, id: "b" } } }],
  });
  again.close();
});

test("people see each other come, move and go", async () => {
  const id = await site.createBoard();
  const [a, b] = [new Client(id, "secret-a"), new Client(id, "secret-b")];
  await Promise.all([a.next(), b.next()]);
  a.sendText(JSON.stringify({ type: "me", name: "Asha" }));
  expect(await a.next()).toEqual({ type: "people", people: [] });
  const asha = { id: expect.any(String), name: "Asha", color: "blue" };
  expect(await b.next()).toEqual({ type: "people", people: [asha] });
  b.sendText(JSON.stringify({ type: "me", name: "Ben" }));
  const ben = { id: expect.any(String), name: "Ben", color: "red" };
  expect(await a.next()).toEqual({ type: "people", people: [ben] });
  expect(await b.next()).toEqual({ type: "people", people: [asha] });

  a.sendText(JSON.stringify({ type: "cursor", position: [3, 4] }));
  const moved = await b.next();
  expect(moved).toEqual({ type: "cursor", id: expect.any(String), position: [3, 4] });
  b.send({ type: "add", shape: BOX });
  const change = await a.next();
  expect(change).toEqual({ type: "changes", changes: [{ change: { type: "add", shape: BOX } }] });
  expect(JSON.stringify([moved, change]), "tab names stay secret").not.toContain("secret");
  await b.next();

  // The same tab again, while its old connection still seems to be there.
  const again = new Client(id, "secret-a");
  await again.next();
  expect(await b.next()).toEqual({ type: "people", people: [] });
  again.sendText(JSON.stringify({ type: "me", name: "Asha" }));
  expect(await b.next()).toEqual({ type: "people", people: [asha] });
  again.close();
  expect(await b.next()).toEqual({ type: "people", people: [] });
  b.close();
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
  client.close();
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
  ["a very long name", JSON.stringify({ type: "me", name: "x".repeat(31) })],
  ["an empty name", JSON.stringify({ type: "me", name: " " })],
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

test("a full board takes nothing more until something is removed", async () => {
  const id = await site.createBoard();
  const client = new Client(id);
  const other = new Client(id);
  await Promise.all([client.next(), other.next()]);
  const points = Array.from({ length: 5_000 }, (_, i) => [i + 1_000_000.25, -i - 1_000_000.25] as const);
  const line = (name: string): Change => ({
    type: "add",
    shape: { kind: "stroke", id: name, color: "black", position: [0, 0], points },
  });
  let count = 0;
  let answer: FromServer | string;
  do {
    client.send(line(`line${++count}`));
    answer = await client.next();
  } while (typeof answer === "object" && answer.type === "changes" && count < 100);
  expect(answer).toEqual({ type: "full", last: count });
  for (let i = 1; i < count; i++) {
    await other.next();
  }

  // Some of these fit and others do not.
  client.send(
    { type: "edit", id: "line1", edit: { color: "red" } },
    line("too-much"),
    { type: "remove", id: "line1" },
    line("fits"),
  );
  const made = await client.next();
  expect(made).toMatchObject({ type: "changes", changes: [{}, {}, { change: { type: "add" } }] });
  expect(await client.next()).toEqual({ type: "full", last: count + 4 });
  expect(await other.next(), "the others hear of nothing else").toMatchObject({
    changes: [{ change: { type: "edit" } }, { change: { type: "remove" } }, {}],
  });
  client.close();

  const later = new Client(id);
  const board = await later.next();
  const ids = typeof board === "object" && board.type === "board" && board.shapes.map((s) => s.id);
  expect(ids).toContain("fits");
  expect(ids).not.toContain("too-much");
  later.close();
  other.close();
});

test("who sends too much is stopped", async () => {
  const id = await site.createBoard();
  const [changes, messages] = [new Client(id), new Client(id)];
  await Promise.all([changes.next(), messages.next()]);
  for (let i = 0; i < 4; i++) {
    changes.send(...Array.from({ length: 100 }, () => ({ type: "remove", id: "x" }) as const));
  }
  for (let i = 0; i < 400; i++) {
    messages.sendText(JSON.stringify({ type: "cursor", position: null }));
  }
  expect(await changes.closed).toBe(TOO_FAST);
  expect(await messages.closed).toBe(TOO_FAST);
});

test("a board lets in only so many people at once", async () => {
  const id = await site.createBoard();
  const clients = Array.from({ length: MAX_PEOPLE }, () => new Client(id));
  await Promise.all(clients.map((each) => each.next()));
  const late = new Client(id);
  expect(await late.next()).toEqual({ type: "crowded" });
  late.close();
  clients[0]!.close();
  await expect
    .poll(async () => {
      const next = new Client(id);
      const answer = await next.next();
      next.close();
      return answer;
    })
    .toMatchObject({ type: "board" });
  clients.forEach((each) => each.close());
});
