import { chromium } from "playwright";
import assert from "node:assert/strict";
const b = await chromium.launch({ channel: "chrome" });
try {
  const p = await b.newPage();
  p.setDefaultTimeout(12000);
  p.on("pageerror", (e) => console.error(e.message));
  await p.goto(process.argv[2] + "/proofs.html");
  await p.waitForSelector("#records button");
  await p.waitForFunction(
    () => !document.querySelector("#status").textContent.includes("Checking"),
  );
  console.log(await p.innerText("#status"));
  for (const item of await p.locator("#records button").all()) {
    if (!(await item.innerText()).includes("BROWSER DEMO")) continue;
    await item.click();
    await p.getByText("Verify demo output").click();
    await p.waitForSelector("#check.good");
    console.log(await p.innerText("#check"));
  }
  await p.fill("#search", "ReLU");
  assert.equal(await p.locator("#records button").count(), 1);
  await p.setInputFiles("input[type=file]", {
    name: "altered.f32",
    mimeType: "application/octet-stream",
    buffer: Buffer.from("edited"),
  });
  await p.waitForSelector("#check.bad");
  await p.setViewportSize({ width: 390, height: 844 });
  assert.equal(
    await p.evaluate(() => document.documentElement.scrollWidth),
    390,
  );
  console.log("Search, mismatched tensor and mobile width passed.");
} finally {
  await b.close();
}
