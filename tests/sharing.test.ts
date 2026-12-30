import { expect, test } from "vitest";
import { button, context, drag, dragOn, inkAt, openOther, page, picture, reopen, visit } from "./browser.js";

test("two browsers see each other's changes live, and later visitors see the board", async () => {
  const other = await openOther();
  await page.keyboard.press("r");
  await drag([200, 150], [420, 270]);
  await expect.poll(() => inkAt(200, 200, other)).toBe(true);

  // Selected in one browser and removed in the other.
  await page.keyboard.press("Control+A");
  await other.keyboard.press("Control+A");
  await other.keyboard.press("Delete");
  await expect.poll(() => inkAt(200, 200)).toBe(false);
  expect(await button("Delete").isDisabled()).toBe(true);

  await other.keyboard.press("o");
  await dragOn(other, [600, 150], [800, 270]);
  await expect.poll(() => inkAt(600, 210)).toBe(true);
  await other.close();
  await page.reload();
  await expect.poll(() => inkAt(600, 210)).toBe(true);
});

test("changes made offline are kept, even if the tab is closed, and sent later", async () => {
  const path = new URL(page.url()).pathname;
  const other = await openOther();

  await context.setOffline(true);
  await page.getByText("Not connected.").waitFor();
  await picture("offline");
  await page.keyboard.press("r");
  await drag([200, 150], [420, 270]);
  await other.keyboard.press("r");
  await dragOn(other, [600, 150], [800, 270]);
  await other.waitForTimeout(500);
  expect(await inkAt(200, 200, other)).toBe(false);

  await context.setOffline(false);
  await expect.poll(() => inkAt(200, 200, other)).toBe(true);
  await expect.poll(() => inkAt(600, 200)).toBe(true);
  await page.getByText("Not connected.").waitFor({ state: "detached" });

  await context.setOffline(true);
  await page.keyboard.press("o");
  await drag([200, 350], [420, 470]);
  await page.close();
  expect(await inkAt(200, 410, other)).toBe(false);
  await context.setOffline(false);
  await reopen(path);
  await expect.poll(() => inkAt(200, 410, other)).toBe(true);
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage))).toEqual([]);
  await other.close();
});

test("changes from two closed tabs are both sent by the next one", async () => {
  const path = new URL(page.url()).pathname;
  const second = await context.newPage();
  await visit(path, second);
  await context.setOffline(true);
  await page.bringToFront();
  await page.keyboard.press("r");
  await drag([200, 150], [420, 270]);
  await second.bringToFront();
  await second.keyboard.press("r");
  await dragOn(second, [600, 150], [800, 270]);
  await page.close();
  await second.close();
  await context.setOffline(false);
  await reopen(path);
  await expect.poll(() => inkAt(200, 200)).toBe(true);
  await expect.poll(() => inkAt(600, 200)).toBe(true);
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage))).toEqual([]);
});

test("undo does not touch what someone else drew", async () => {
  const other = await openOther();
  await page.keyboard.press("r");
  await drag([200, 150], [420, 270]);
  await expect.poll(() => inkAt(200, 200, other)).toBe(true);
  await other.keyboard.press("r");
  await dragOn(other, [600, 150], [800, 270]);
  await expect.poll(() => inkAt(600, 200)).toBe(true);
  await page.keyboard.press("Control+Z");
  await expect.poll(() => inkAt(200, 200, other)).toBe(false);
  expect(await inkAt(600, 200)).toBe(true);
  expect(await button("Undo").isDisabled()).toBe(true);
  await button("Redo").click();
  await expect.poll(() => inkAt(200, 200, other)).toBe(true);
  await other.close();
});
