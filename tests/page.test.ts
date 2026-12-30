import { expect, test } from "vitest";
import { button, drag, inkAt, open, page, picture, site } from "./browser.js";

test("drawing, writing, moving and removing", async () => {
  await button("Rectangle").click();
  await button("blue marker").click();
  await drag([200, 150], [420, 270]);
  await page.keyboard.press("o");
  await button("green marker").click();
  await drag([620, 140], [820, 280]);
  await page.keyboard.press("a");
  await button("black marker").click();
  await drag([430, 210], [610, 210]);
  await page.keyboard.press("p");
  await button("red marker").click();
  const wave = Array.from({ length: 40 }, (_, i): [number, number] => [
    200 + i * 15,
    400 + Math.sin(i / 3) * 30,
  ]);
  await drag(...wave);

  await page.keyboard.press("t");
  await page.mouse.click(260, 195);
  // These letters are also shortcuts, which must not work while typing.
  await page.keyboard.type("Report");
  await button("purple marker").click();
  await page.keyboard.type(" a\nvat");
  await page.keyboard.press("Escape");
  expect(await inkAt(280, 210)).toBe(true);
  expect(await inkAt(200, 200)).toBe(true);
  await picture("drawing");

  await page.keyboard.press("v");
  await drag([200, 170], [200, 420]);
  expect(await inkAt(200, 160)).toBe(false);
  await picture("selected");
  await page.keyboard.press("Control+A");
  await button("Delete").click();
  expect(await inkAt(700, 140)).toBe(false);
  expect(await button("Delete").isDisabled()).toBe(true);
});

test("a new board is started from the first page", async () => {
  await page.goto(site.address);
  await picture("start");
  await button("New board").click();
  await page.getByLabel("Board").waitFor();
  expect(new URL(page.url()).pathname).toMatch(/^\/b\/[\w-]{22}$/);
  await page.goto(`${site.address}/b/${"A".repeat(22)}`);
  await page.getByText("This board does not exist.").waitFor();
});

test("zooming and moving the board", async () => {
  await page.keyboard.press("r");
  await drag([640, 400], [700, 460]);
  await page.mouse.move(640, 400);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -208);
  await page.keyboard.up("Control");
  await button("Back to 100%").getByText("200%").waitFor();
  expect(await inkAt(760, 520), "the corner moved away from the pointer").toBe(true);
  await page.mouse.wheel(0, 100);
  expect(await inkAt(760, 420)).toBe(true);
  await page.keyboard.down(" ");
  await drag([300, 300], [200, 300]);
  await page.keyboard.up(" ");
  expect(await inkAt(660, 420)).toBe(true);
});

test("a marker that is picked up can be seen completely", async () => {
  await button("purple marker").click();
  await button("green marker").focus();
  // Choosing a marker used to scroll the tray, which cut off all of them.
  expect(await page.locator(".markers").evaluate((element) => element.scrollTop)).toBe(0);
});

test("text can be changed by double-clicking it", async () => {
  await page.keyboard.press("t");
  await page.mouse.click(300, 300);
  await page.keyboard.type("Helo");
  await page.keyboard.press("Escape");
  await page.keyboard.press("v");
  await page.mouse.dblclick(320, 316);
  await page.getByRole("textbox").fill("Hello");
  await page.keyboard.press("Escape");
  expect(await inkAt(350, 316)).toBe(true);
});

test("it works on a phone", async () => {
  await page.close();
  await open({ viewport: { width: 390, height: 844 }, hasTouch: true, deviceScaleFactor: 2 });
  await button("Text").tap();
  await page.touchscreen.tap(60, 200);
  await page.keyboard.type("Hello from a phone");
  await button("Draw").tap();
  expect(await inkAt(100, 216)).toBe(true);
  for (const each of await page.getByRole("button").all()) {
    const box = (await each.boundingBox())!;
    expect(box.x, await each.getAttribute("aria-label") ?? "").toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
  }
  await picture("phone");
});
