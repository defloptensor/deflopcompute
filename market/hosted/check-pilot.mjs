import { chromium } from "playwright";
import assert from "node:assert/strict";
const b = await chromium.launch({ channel: "chrome" });
try {
  const p = await b.newPage();
  p.setDefaultTimeout(13000);
  p.on("pageerror", (e) => console.log(e.message));
  await p.goto((process.argv[2] || "http://127.0.0.1:8924/") + "#autopilot");
  await p.waitForSelector("#apFiles");
  await p.setInputFiles("#apFiles", [
    "hosted/deflop-market/public/deflop-gpus.png",
    "hosted/deflop-market/public/deflop-models.png",
  ]);
  await p.click("#apStart");
  await p.waitForFunction(() =>
    ["Finished", "Paused"].includes(
      document.querySelector("#apState").innerText,
    ),
  );
  console.log(await p.innerText("#pilotStatus"), await p.innerText("#apQueue"));
  await p.selectOption("#apMode", "remote");
  await p.click("#apRefresh");
  await p.waitForFunction(
    () =>
      document.querySelector("#apOffers").textContent ||
      document.querySelector("#pilotStatus").textContent,
  );
  console.log(
    await p.innerText("#apOffers"),
    await p.innerText("#pilotStatus"),
  );
  for (const width of [390, 1240]) {
    await p.setViewportSize({ width, height: 840 });
    console.log(
      await p
        .locator("#pilot")
        .evaluate((el) => [
          el.clientWidth,
          el.scrollWidth,
          el.getBoundingClientRect().x,
        ]),
    );
  }
} finally {
  await b.close();
}
