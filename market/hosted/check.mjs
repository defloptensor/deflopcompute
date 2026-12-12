import { chromium } from "playwright";
import assert from "node:assert/strict";
const b = await chromium.launch({
  channel: "chrome",
  args: ["--enable-unsafe-swiftshader"],
});
try {
  const p = await b.newPage();
  p.on("pageerror", (e) => console.log("error", e.message));
  p.setDefaultTimeout(10000);
  await p.goto(process.argv[2]);
  await p.waitForSelector("#devices button");
  console.log(await p.innerText("#devices"));
  const aliases = await p
    .locator("#alias option")
    .evaluateAll((o) => o.map((x) => x.value));
  for (let alias of aliases) {
    await p.selectOption("#alias", alias);
    await p.selectOption("#n", "128");
    await p.selectOption("#steps", "1");
    await p.selectOption("#op", alias === "cpu" ? "attention" : "mlp");
    await p.waitForTimeout(200);
    await p.click("#submit");
    await p.waitForFunction(
      () =>
        location.hash === "#jobs" || !document.getElementById("alert").hidden,
    );
    console.log(await p.innerText("#alert"), await p.innerText("#net"));
    assert.match(await p.innerText("#detail"), /signature verified/);
    const [file] = await Promise.all([
      p.waitForEvent("download"),
      p.click("#detail a"),
    ]);
    console.log(file.suggestedFilename());
    await p.click(".brand");
  }
  await p.reload();
  await p.waitForSelector("#recent .row");
  console.log("saved", await p.innerText("#count"));
} finally {
  await b.close();
}
