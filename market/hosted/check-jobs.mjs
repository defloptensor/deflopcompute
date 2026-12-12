import { chromium } from "playwright";
import assert from "node:assert/strict";
const b = await chromium.launch({ channel: "chrome" });
try {
  const p = await b.newPage();
  p.setDefaultTimeout(6000);
  p.on("pageerror", (e) => console.log(e.message));
  await p.goto(process.argv[2] + "#jobs");
  const rows = p.locator("#examples .row");
  await rows.first().waitFor();
  assert.equal(await p.locator("#archive .row").count(), 15);
  assert.equal(await p.textContent("#count"), "15");
  for (const r of await p.locator("#archive .row").all()) {
    await r.click();
    assert.match(await p.innerText("#detail"), /Archived run/);
  }
  assert.equal(await rows.count(), 3);
  const files = new Set();
  for (const row of await rows.all()) {
    await row.click();
    await p
      .locator("#detail")
      .filter({ hasText: "signature verified" })
      .waitFor();
    const [f] = await Promise.all([
      p.waitForEvent("download"),
      p.click("#detail a"),
    ]);
    files.add(f.suggestedFilename());
  }
  assert.equal(files.size, 3);
  await p.setViewportSize({ width: 375, height: 812 });
  assert.equal(
    await p.evaluate(() => document.documentElement.scrollWidth),
    375,
  );
  console.log(
    "Verified all three benchmark downloads, receipts and mobile width",
  );
} finally {
  await b.close();
}
