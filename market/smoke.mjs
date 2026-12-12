import { chromium } from "playwright";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--no-sandbox"],
});
try {
  const page = await browser.newPage({
    viewport: { width: 1320, height: 920 },
  });
  page.setDefaultTimeout(18000);
  page.on("pageerror", console.error);
  page.on("console", (m) => console.log(m.text()));
  await page.goto("http://127.0.0.1:8842/");
  await page.waitForSelector("#devices button");
  await page.waitForSelector("#quote strong");
  for (const [alias, op] of [
    ["cpu", "attention"],
    ["metal", "mlp"],
    ["metal", "mm"],
  ]) {
    await page.selectOption("#alias", alias);
    await page.selectOption("#op", op);
    await page.waitForTimeout(250);
    await page.click("#submit");
    await page.waitForSelector("#receipt");
    assert.match(await page.innerText("#detail"), /signature verified/);
    const resp = await page.request.get(
      new URL(await page.getAttribute("#detail a", "href"), page.url()).href,
    );
    const hash = createHash("sha256")
      .update(await resp.body())
      .digest("hex");
    assert.ok((await page.innerText("#detail")).includes(hash));
    console.log(await page.innerText("#detail"));
    await page.click("nav a:first-of-type");
  }
  await page.screenshot({ path: "/tmp/rfshot.png" });
  await page.setViewportSize({ width: 375, height: 800 });
  for (const a of await page.locator("nav a:nth-of-type(-n+4)").all()) {
    await a.click();
    await page.waitForTimeout(200);
    console.log(
      page.url(),
      await page.evaluate(() => document.documentElement.scrollWidth),
    );
  }
} finally {
  await browser.close();
}
