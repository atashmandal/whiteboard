import { join } from "node:path";
import { type Browser, type BrowserContext, chromium, type Page } from "playwright-core";
import { afterAll, afterEach, beforeAll, beforeEach, expect } from "vitest";
import { Site } from "./site.js";

/** Set this to a folder to save pictures of the page there. */
const SCREENSHOTS = process.env["SCREENSHOTS"];

export let site: Site;
let browser: Browser;
export let context: BrowserContext;
export let page: Page;
let errors: string[];

beforeAll(async () => {
  site = await Site.start();
  // Uses a browser that is already installed.
  browser = await chromium.launch({ channel: process.env["BROWSER_CHANNEL"] ?? "msedge" });
}, 60_000);

afterAll(async () => {
  await browser?.close();
  await site?.stop();
});

export async function open(options: Parameters<Browser["newPage"]>[0]): Promise<void> {
  errors = [];
  // Its own context, which stays when the page is closed.
  context = await browser.newContext(options);
  page = await context.newPage();
  page.setDefaultTimeout(10_000);
  page.on("console", (message) => {
    // The browser itself reports this for each try to connect while offline.
    if (message.type() === "error" && !message.text().includes("ERR_INTERNET_DISCONNECTED")) {
      errors.push(message.text());
    }
  });
  page.on("pageerror", (error) => errors.push(error.message));
  await visit(`/b/${await site.createBoard()}`);
}

export async function visit(path: string, target = page): Promise<void> {
  await target.goto(site.address + path);
  await target.getByLabel("Board", { exact: true }).waitFor();
  await target.getByText("Opening the board").waitFor({ state: "detached" });
  await target.evaluate(() => document.fonts.ready);
}

beforeEach(() => open({ viewport: { width: 1280, height: 800 } }));

afterEach(async () => {
  await context.close();
  expect(errors, "errors in the browser console").toEqual([]);
});

export const button = (name: string) => page.getByRole("button", { name, exact: true });

export function drag(...points: [number, number][]): Promise<void> {
  return dragOn(page, ...points);
}

export async function dragOn(target: Page, ...points: [number, number][]): Promise<void> {
  await target.mouse.move(...points[0]!);
  await target.mouse.down();
  for (const point of points.slice(1)) {
    await target.mouse.move(...point, { steps: 4 });
  }
  await target.mouse.up();
}

/** Another person on the same board, with their own browser storage. */
export async function openOther(): Promise<Page> {
  const other = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await visit(new URL(page.url()).pathname, other);
  return other;
}

/** Opens the board again in a new tab, after `page` was closed. */
export async function reopen(path: string): Promise<void> {
  page = await context.newPage();
  await visit(path);
}

/** Whether anything is drawn within 6 pixels of a place on the screen. */
export function inkAt(x: number, y: number, target = page): Promise<boolean> {
  return target.evaluate(
    async ([x, y]) => {
      // Wait until the latest change is on the screen.
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      const canvas = document.querySelector("canvas")!;
      const scale = canvas.width / canvas.clientWidth;
      const size = 12 * scale;
      const corner = [(x! - 6) * scale, (y! - 6) * scale] as const;
      const { data } = canvas.getContext("2d")!.getImageData(...corner, size, size);
      return data.some((value, i) => i % 4 === 3 && value > 0);
    },
    [x, y],
  );
}

export async function picture(name: string): Promise<void> {
  if (SCREENSHOTS !== undefined) {
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(SCREENSHOTS, `${name}.png`) });
  }
}

