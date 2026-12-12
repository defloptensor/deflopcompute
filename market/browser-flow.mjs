import { chromium } from "playwright";
import assert from "node:assert/strict";
const b = await chromium.launch({ channel: "chrome" });
try {
  const p = await b.newPage();
  p.setDefaultTimeout(16000);
  p.on("pageerror", (e) => console.log(e.message));
  await p.goto("http://127.0.0.1:8842/");
  await p.waitForSelector("#quote strong");
  assert.doesNotMatch(await p.innerText("body"), /reflopd|\.venv|torch.matmul/);
  await p.click("#localRun");
  await p.setInputFiles("#upload", {
    name: "zero.f32",
    mimeType: "application/octet-stream",
    buffer: Buffer.alloc(128 * 128 * 4),
  });
  await p.waitForFunction(() => document.querySelector("#n").disabled);

  await p.click("#submit");

  await p.waitForSelector("#receipt");
  assert.match(await p.innerText("#detail"), /Input SHA-256/);
  const tensor = await p.request.get(
    new URL(await p.getAttribute("#detail a", "href"), p.url()).href,
  );
  assert.ok((await tensor.body()).equals(Buffer.alloc(128 * 128 * 4)));
  await p.click('nav a[href="#market"]');
  await p.click("#clearFile");
  await p.click("#cloudStart");
  await p.waitForSelector("#cloudSetup");
  await p.fill("#invite", "bad");
  await p.click("#pair");
  await p.waitForFunction(() =>
    document.querySelector("#pairStatus").textContent.includes("valid"),
  );
  await p.setViewportSize({ width: 375, height: 800 });
  assert.equal(
    await p.evaluate(() => document.documentElement.scrollWidth),
    375,
  );
  console.log(
    "Uploaded matrix, signed job result, byte comparison, pairing validation and cloud navigation passed.",
  );
} finally {
  await b.close();
}
