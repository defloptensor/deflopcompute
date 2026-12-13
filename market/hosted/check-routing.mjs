import { chromium } from "playwright";
import fs from "node:fs";
import { build } from "esbuild";
import assert from "node:assert/strict";
const source = (
  await build({
    entryPoints: ["hosted/autopilot.js"],
    bundle: true,
    write: false,
    format: "iife",
    globalName: "pilotTest",
  })
).outputFiles[0].text;
const b = await chromium.launch({ channel: "chrome" });
try {
  const p = await b.newPage();
  p.on("dialog", (d) => d.accept());
  await p.route("**/*", (r) =>
    r.fulfill({
      contentType: "text/html",
      body: fs.readFileSync("hosted/autopilot.html", "utf8"),
    }),
  );
  await p.goto("http://localhost:8924/");
  await p.addScriptTag({ content: source });
  await p.evaluate(() => {
    const offers = ["me", "a", "b", "c"].map((provider, i) => ({
      provider,
      id: provider,
      tier: "Gold",
      amount: 10000 + i * 1000,
      expires: Date.now() + 60000,
    }));
    window.requests = [];
    pilotTest.setupPilot({
      user: () => "me",
      check: () => {},
      wrap: (f) => f,
      price: String,
      hash: async () => "image",
      decode: (x) => x,
      api: async (a, p) => {
        if (a === "network") return { offers };
        if (a !== "aiRequest") throw Error(a);
        requests.push(p.id);
        return {
          ...offers.find((x) => x.id === p.id),
          buyer: "me",
          status: p.id === "a" ? "Cancelled" : "Review",
          result: { verified: true, sha256: "ok" },
          inputHash: "image",
        };
      },
    });
  });
  await p.selectOption("#apMode", "remote");
  await p.fill("#apDay", "0.023");
  await p.selectOption("#apRetry", "1");
  await p.setInputFiles("#apFiles", [
    "hosted/deflop-market/public/deflop-gpus.png",
    "hosted/deflop-market/public/deflop-models.png",
  ]);
  await p.click("#apStart");
  await p.waitForFunction(
    () => document.querySelector("#apState").textContent === "Paused",
    null,
    { timeout: 5000 },
  );
  assert.deepEqual(await p.evaluate(() => requests), ["a", "b"]);
  assert.match(await p.innerText("#apQueue"), /Verified/);
  await p.click("#apStart");
  assert.match(await p.innerText("#pilotStatus"), /Budget exhausted/);
  assert.deepEqual(await p.evaluate(() => requests), ["a", "b"]);
  console.log(
    "Self exclusion, cancellation fallback, result review and daily limits passed with synthetic offers.",
  );
} finally {
  await b.close();
}
