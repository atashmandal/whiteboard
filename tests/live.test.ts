/**
 * Many users make random changes on the real site, and their connections break.
 * In the end, all must see the same board.
 *
 * Runs only when asked, because it uses the site's daily limits:
 * LIVE_SITE=https://... npx vitest run tests/live.test.ts
 */

import { expect, test } from "vitest";
import { COLORS } from "../src/shared/board.js";
import { Connection } from "../src/web/connection.js";

const SITE = process.env["LIVE_SITE"] ?? "";
const USERS = 8;
const SECONDS = 20;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const random = (below: number) => Math.floor(Math.random() * below);
const shapesOf = ({ board }: Connection) => [...board.shapes];

function open(id: string, onUpdate: () => void = () => {}): Connection {
  const keeper = { name: crypto.randomUUID(), kept: null, save: () => true };
  const address = `${SITE.replace("http", "ws")}/api/boards/${id}/live`;
  return new Connection(address, keeper, onUpdate, "Test");
}

async function newBoard(): Promise<string> {
  const response = await fetch(`${SITE}/api/boards`, { method: "POST" });
  return ((await response.json()) as { id: string }).id;
}

function changeSomething({ board }: Connection): void {
  const shapes = [...board.shapes];
  const id = shapes[random(shapes.length || 1)]?.id;
  const position = [random(1_000), random(1_000)] as const;
  const color = COLORS[random(COLORS.length)]!;
  const kind = random(10);
  if (id === undefined || kind < 3) {
    board.apply({
      type: "add",
      shape: { kind: "rectangle", id: crypto.randomUUID(), color, position, size: [9, 9] },
    });
  } else if (kind < 9) {
    board.apply({ type: "edit", id, edit: kind < 6 ? { position } : { color } });
  } else {
    board.apply({ type: "remove", id });
  }
}

test.skipIf(SITE === "")("everyone ends with the same board", async () => {
  const id = await newBoard();
  const users = Array.from({ length: USERS }, () => open(id));
  await expect.poll(() => users.every(({ status }) => status === "open")).toBe(true);
  let [changes, drops] = [0, 0];
  const end = Date.now() + SECONDS * 1_000;
  while (Date.now() < end) {
    const user = users[random(USERS)]!;
    if (random(50) === 0) {
      user.disconnected();
      drops++;
    } else {
      changeSomething(user);
      changes++;
    }
    await wait(20);
  }
  const done = (user: Connection) => user.status === "open" && user.board.unconfirmed === null;
  await expect.poll(() => users.every(done), { timeout: 30_000 }).toBe(true);
  // What the others have sent last may still be on its way.
  await wait(2_000);
  const late = open(id);
  await expect.poll(() => late.status).toBe("open");
  const stored = shapesOf(late);
  for (const user of users) {
    expect(shapesOf(user)).toEqual(stored);
  }
  expect(stored.length).toBeGreaterThan(0);
  // Written directly, because the test runner may hide what tests print.
  process.stdout.write(`\n${changes} changes, ${drops} lost connections, ${stored.length} shapes left\n`);
  [...users, late].forEach((each) => each.close());
}, 90_000);

/** Measures how long new shapes take from one user to another, in milliseconds. */
async function measure(from: Connection, to: Connection, count: number): Promise<string> {
  const times: number[] = [];
  for (let i = 0; i < count; i++) {
    const id = crypto.randomUUID();
    const start = performance.now();
    from.board.apply({
      type: "add",
      shape: { kind: "rectangle", id, color: "red", position: [i, i], size: [9, 9] },
    });
    while (to.board.get(id) === undefined) {
      await wait(1);
    }
    times.push(performance.now() - start);
    // Longer than the pause between two messages, which would count otherwise.
    await wait(150);
  }
  times.sort((a, b) => a - b);
  const within = (part: number) => Math.round(times[Math.ceil(count * part) - 1]!);
  return `half within ${within(0.5)} ms, 95% within ${within(0.95)} ms`;
}

test.skipIf(SITE === "").each([2, 5, 15, 30])(
  "how long a change takes with %i busy people",
  async (people) => {
    const id = await newBoard();
    const users = Array.from({ length: people }, () => open(id));
    await expect
      .poll(() => users.every(({ status }) => status === "open"), { timeout: 20_000 })
      .toBe(true);
    const [from, to, ...busy] = users as [Connection, Connection, ...Connection[]];
    // Each of the others moves the pointer all the time and makes two changes a second.
    const timers = busy.flatMap((user) => [
      setInterval(() => user.pointTo([random(1_000), random(1_000)]), 50),
      setInterval(() => changeSomething(user), 500),
    ]);
    await wait(1_000);
    const result = await measure(from, to, 40);
    timers.forEach(clearInterval);
    process.stdout.write(`\n${people} people: ${result}\n`);
    expect(users.every(({ status }) => status === "open")).toBe(true);
    users.forEach((user) => user.close());
  },
  60_000,
);
