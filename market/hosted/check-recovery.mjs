import { chromium } from "playwright";
import assert from "node:assert/strict";
import fs from "node:fs";
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--enable-unsafe-swiftshader"],
});
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(20000);
  page.on("dialog", (d) => d.accept());
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto((process.argv[2] || "https://deflop.live") + "/#recovery", {
    waitUntil: "domcontentloaded",
  });
  await page.waitForSelector("#tpPersist");
  await page.route("**/pipeline-worker.js", (route) => route.abort(), {
    times: 1,
  });
  await page.check("#tpPersist");
  await page.click("#tpRun");
  await page.waitForSelector("#tpSave:enabled");
  console.log(
    await page.innerText("#tpStatus"),
    await page.innerText("#tpRecovery"),
  );
  assert.match(await page.innerText("#tpStatus"), /All 4 stages verified/);
  async function receipt() {
    const download = page.waitForEvent("download");
    await page.click("#tpSave");
    return JSON.parse(fs.readFileSync(await (await download).path()));
  }
  const before = await receipt();
  assert.equal(before.recoveries.length, 1);
  assert(before.stages.some((t) => t.device === "cpu"));
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.click("#tpRestore");
  await page.waitForSelector("#tpSave:enabled");
  const restored = await receipt();
  assert.equal(restored.reusedStages.length, 4);
  assert.deepEqual(restored.stages, before.stages);
  assert.equal(restored.paid, 0);
  console.log(await page.innerText("#tpRecovery"));
  await page.click("#tpClear");
  await page.waitForFunction(() =>
    document.getElementById("tpRecovery").textContent.includes("deleted"),
  );
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.click("#tpRestore");
  await page.waitForFunction(() =>
    document.getElementById("tpRecovery").textContent.includes("No checkpoint"),
  );
  await page.setViewportSize({ width: 390, height: 844 });
  console.log(
    "Mobile width",
    await page.evaluate(() => document.documentElement.scrollWidth),
  );
  assert.deepEqual(errors, []);
  console.log(
    "Browser GPU unavailable → CPU retry, reload, verified restore and deletion passed",
  );
} finally {
  await browser.close();
}
