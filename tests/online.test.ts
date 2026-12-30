/** Tests what is different when the site is online. */

import { chromium } from "playwright-core";
import { afterEach, expect, test } from "vitest";
import { Site } from "./site.js";

let site: Site;

afterEach(() => site?.stop());

/** Opens a board and returns the type of the first message. */
function firstMessage(id: string): Promise<{ type: string; close: () => void }> {
  const address = site.address.replace("http", "ws");
  const socket = new WebSocket(`${address}/api/boards/${id}/live?tab=${crypto.randomUUID()}`);
  return new Promise((resolve) => {
    socket.addEventListener("message", ({ data }) => {
      const { type } = JSON.parse(data as string) as { type: string };
      resolve({ type, close: () => socket.close() });
    });
  });
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("a board is deleted when nobody has opened it for some time", async () => {
  const seconds = 3;
  site = await Site.start({ unusedDays: seconds / (24 * 60 * 60) });
  const [used, unused] = [await site.createBoard(), await site.createBoard()];
  const visit = await firstMessage(used);
  expect(visit.type).toBe("board");
  await wait((seconds + 2) * 1000);
  const late = await firstMessage(unused);
  expect(late.type).toBe("missing");
  late.close();
  // Someone is still there, so this one stays, and the time starts again.
  visit.close();
  await wait(1000);
  const again = await firstMessage(used);
  expect(again.type).toBe("board");
  again.close();
}, 60_000);

test("one address can only start so many boards", async () => {
  site = await Site.start({ perMinute: 3 });
  const create = async () => (await fetch(`${site.address}/api/boards`, { method: "POST" })).status;
  const answers = [];
  for (let i = 0; i < 8; i++) {
    answers.push(await create());
  }
  expect(answers.slice(0, 3)).toEqual([201, 201, 201]);
  expect(answers.at(-1)).toBe(429);
}, 60_000);

test("the built page works with its security rules", async () => {
  site = await Site.start({ built: true });
  const browser = await chromium.launch({ channel: process.env["BROWSER_CHANNEL"] ?? "msedge" });
  try {
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(site.address);
    await page.getByRole("button", { name: "New board" }).click();
    await page.getByRole("button", { name: "Undo" }).waitFor();
    await page.mouse.click(400, 300);
    await page.waitForTimeout(500);
    expect(await page.getByRole("button", { name: "Undo" }).isEnabled()).toBe(true);
    const response = await page.reload();
    const headers = await response!.allHeaders();
    expect(headers["content-security-policy"]).toContain("default-src 'none'");
    expect(headers["referrer-policy"]).toBe("no-referrer");
    expect(headers["x-robots-tag"]).toBe("noindex");
    await page.getByRole("link", { name: "All boards" }).click();
    await page.locator(".boards img").waitFor();
    await page.evaluate(() => document.fonts.ready);
    expect(await page.evaluate(() => document.fonts.check("16px 'Shantell Sans'"))).toBe(true);
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
  }
}, 60_000);
